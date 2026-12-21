import crypto from 'node:crypto';
import { encodeDesktopValue } from '@opc/shared/desktopTransport';
import type { LocalCapabilityInvokeInput } from '@opc/core/ports/localCapabilities';

export interface LocalCapabilityDevice {
  deviceId: string;
  deviceName: string;
  tier: 'standard' | 'desktop';
}

export interface LocalCapabilityGateway {
  sendDeviceEvent(deviceId: string, topic: 'server:event', payload: unknown): void;
  listConnectedDevices(): LocalCapabilityDevice[];
}

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * 服务端到桌面客户端的本机能力调用协调器。
 * 只选择已授予 desktop 权限的在线客户端，避免手机端或未授权设备执行本机动作。
 */
export class LocalCapabilityHub {
  private readonly pending = new Map<string, PendingCall>();

  constructor(
    private readonly gateway: LocalCapabilityGateway,
    private readonly options: { timeoutMs?: number } = {},
  ) {}

  async invoke(input: LocalCapabilityInvokeInput): Promise<unknown> {
    const desktopDevices = this.gateway.listConnectedDevices().filter((device) => device.tier === 'desktop');
    const target = desktopDevices.at(-1);
    if (!target) throw new Error('没有已连接的桌面客户端，无法调用本机能力');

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
      this.gateway.sendDeviceEvent(target.deviceId, 'server:event', {
        channel: 'localCapability:request',
        payload: encodeDesktopValue({
          requestId,
          capability: input.capability,
          action: input.action,
          args: input.args ?? {},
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
      ? (payload as { ok?: unknown; result?: unknown; error?: unknown })
      : null;
    if (!record) {
      pending.reject(new Error('本机能力返回格式非法'));
      return;
    }
    if (record.ok === true) {
      pending.resolve(record.result);
      return;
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
