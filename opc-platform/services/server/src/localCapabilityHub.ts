import crypto from 'node:crypto';
import { encodeDesktopValue } from '@opc/shared/desktopTransport';
import { createLogger } from '@opc/core/logging/logger';
import type { LocalCapabilityBrowserApprovalCategory } from '@opc/shared/localCapabilities';
import {
  LocalCapabilityApprovalRequiredError,
  type LocalCapabilityInvokeInput,
} from '@opc/core/ports/localCapabilities';

export interface LocalCapabilityDevice {
  deviceId: string;
  deviceName: string;
  tier: 'standard' | 'desktop';
}

export interface LocalCapabilityGateway {
  sendDeviceEvent(deviceId: string, topic: 'server:event', payload: unknown): void;
  listConnectedDevices(): LocalCapabilityDevice[];
}

const log = createLogger('capability');

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}


function shouldFallbackToServer(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /未开启|客户端未实现/.test(message);
}

export interface LocalCapabilityFallback {
  invoke(input: LocalCapabilityInvokeInput): Promise<unknown>;
}

/**
 * 服务端到桌面客户端的本机能力调用协调器。
 * 优先选择已授予 desktop 权限的在线客户端；手机端单独访问或客户端未开启时由服务端兜底。
 */
export class LocalCapabilityHub {
  private readonly pending = new Map<string, PendingCall>();

  constructor(
    private readonly gateway: LocalCapabilityGateway,
    private readonly options: { timeoutMs?: number; fallback?: LocalCapabilityFallback } = {},
  ) {}

  async invoke(input: LocalCapabilityInvokeInput): Promise<unknown> {
    const desktopDevices = this.gateway.listConnectedDevices().filter((device) => device.tier === 'desktop');
    const target = desktopDevices.at(-1);
    if (target) {
      try {
        log.info('本机能力交由桌面客户端执行', {
          capability: input.capability,
          action: input.action,
          deviceId: target.deviceId,
          deviceName: target.deviceName,
        });
        return await this.invokeDesktop(target.deviceId, input);
      } catch (error) {
        if (this.options.fallback && shouldFallbackToServer(error)) {
          log.info('客户端未开启该能力，改由服务端执行', {
            capability: input.capability,
            action: input.action,
            reason: error instanceof Error ? error.message : String(error),
          });
          return this.options.fallback.invoke(input);
        }
        throw error;
      }
    }
    if (this.options.fallback) {
      log.info('没有在线桌面客户端，改由服务端执行', {
        capability: input.capability,
        action: input.action,
      });
      return this.options.fallback.invoke(input);
    }
    throw new Error('没有已连接的桌面客户端，无法调用本机能力');
  }

  private async invokeDesktop(deviceId: string, input: LocalCapabilityInvokeInput): Promise<unknown> {
    const requestId = crypto.randomUUID();
    const timeoutMs = this.options.timeoutMs ?? 60_000;
    const promise = new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new Error(`本机能力调用超时（${Math.round(timeoutMs / 1000)} 秒）`));
      }, timeoutMs);
      this.pending.set(requestId, { resolve, reject, timer });
    });

    try {
      this.gateway.sendDeviceEvent(deviceId, 'server:event', {
        channel: 'localCapability:request',
        payload: encodeDesktopValue({
          requestId,
          capability: input.capability,
          action: input.action,
          args: input.args ?? {},
          ...(input.approved === true ? { approved: true } : {}),
        }),
      });
    } catch (error) {
      const pending = this.pending.get(requestId);
      if (pending) {
        clearTimeout(pending.timer);
        this.pending.delete(requestId);
      }
      throw error;
    }
    return promise;
  }

  handleResponse(requestId: string, payload: unknown): void {
    const pending = this.pending.get(requestId);
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pending.delete(requestId);
    const record = payload && typeof payload === 'object' && !Array.isArray(payload)
      ? (payload as {
          ok?: unknown;
          result?: unknown;
          error?: unknown;
          code?: unknown;
          approval?: unknown;
        })
      : null;
    if (!record) {
      pending.reject(new Error('本机能力返回格式非法'));
      return;
    }
    if (record.ok === true) {
      pending.resolve(record.result);
      return;
    }
    if (record.code === 'approval_required' && record.approval && typeof record.approval === 'object') {
      const raw = record.approval as Partial<{
        category: string;
        title: string;
        preview: string;
        url: string;
      }>;
      const categories = new Set([
        'external-submit',
        'download',
        'upload',
        'authentication',
        'destructive',
        'navigation',
      ]);
      if (typeof raw.category === 'string' && categories.has(raw.category) && typeof raw.title === 'string') {
        pending.reject(
          new LocalCapabilityApprovalRequiredError({
            category: raw.category as LocalCapabilityBrowserApprovalCategory,
            title: raw.title,
            ...(typeof raw.preview === 'string' ? { preview: raw.preview } : {}),
            ...(typeof raw.url === 'string' ? { url: raw.url } : {}),
          }),
        );
        return;
      }
    }
    pending.reject(new Error(typeof record.error === 'string' && record.error.trim() ? record.error : '本机能力调用失败'));
  }

  dispose(): void {
    for (const [requestId, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(new Error('服务端正在关闭'));
      this.pending.delete(requestId);
    }
  }
}
