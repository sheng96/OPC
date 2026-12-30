import crypto from "node:crypto";
import { encodeDesktopValue } from "@opc/shared/desktopTransport";
import { createLogger } from "@opc/core/logging/logger";
import type {
  BrowserCapabilityState,
  LocalCapabilityBrowserApprovalCategory,
  LocalCapabilityTaskSession,
} from "@opc/shared/localCapabilities";
import {
  LocalCapabilityApprovalRequiredError,
  type LocalCapabilityInvokeInput,
} from "@opc/core/ports/localCapabilities";

export interface LocalCapabilityDevice {
  deviceId: string;
  deviceName: string;
  tier: "standard" | "desktop";
}

export interface LocalCapabilityGateway {
  sendDeviceEvent(
    deviceId: string,
    topic: "server:event",
    payload: unknown,
  ): void;
  listConnectedDevices(): LocalCapabilityDevice[];
}

const log = createLogger("capability");

interface PendingCall {
  deviceId: string;
  taskId?: string;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface BrowserBinding {
  deviceId?: string;
  sessionId: string;
  needsObservation: boolean;
  revision: number;
  queue: Promise<void>;
}

const OBSERVATION_ACTIONS = new Set([
  "open",
  "snapshot",
  "read",
  "screenshot",
  "policy",
  "close",
]);

export interface LocalCapabilityFallback {
  invoke(input: LocalCapabilityInvokeInput): Promise<unknown>;
}

/**
 * 服务端到桌面客户端的本机能力调用协调器。
 * 任务固定执行位置，浏览器只在首次选择时允许使用服务端实现。
 */
export class LocalCapabilityHub {
  private readonly pending = new Map<string, PendingCall>();
  private readonly computerTasks = new Map<string, string>();
  private readonly browserTasks = new Map<string, BrowserBinding>();
  private readonly browserOwners = new Map<string, string>();
  private readonly selecting = new Map<string, Promise<BrowserBinding>>();
  private topologyRevision = 0;

  constructor(
    private readonly gateway: LocalCapabilityGateway,
    private readonly options: {
      timeoutMs?: number;
      fallback?: LocalCapabilityFallback;
    } = {},
  ) {}

  async invoke(input: LocalCapabilityInvokeInput): Promise<unknown> {
    if (input.capability === "browser") return this.invokeBrowser(input);
    const devices = this.listDesktopDevices();
    if (devices.length > 1)
      throw new Error("存在多台在线电脑，本机能力必须明确指定目标电脑");
    const target = devices[0];
    if (!target) throw new Error("没有已连接的桌面客户端，无法调用本机能力");
    return this.invokeDesktop(target.deviceId, input);
  }

  taskDevice(taskId: string): string | undefined {
    return this.computerTasks.get(taskId);
  }

  pinTaskDevice(taskId: string, deviceId: string): void {
    const pinned = this.computerTasks.get(taskId);
    if (pinned && pinned !== deviceId)
      throw new Error("该任务已绑定另一台电脑，不能切换操作目标");
    this.computerTasks.set(taskId, deviceId);
  }

  private async createBrowserBinding(
    taskId: string,
    isCurrent: () => boolean,
  ): Promise<BrowserBinding> {
    const revision = this.topologyRevision;
    const pinned = this.taskDevice(taskId);
    const devices = this.listDesktopDevices();
    if (pinned && !devices.some((device) => device.deviceId === pinned))
      throw new Error("任务绑定的电脑已离线或授权已撤销，浏览器操作已停止");
    const candidates = pinned
      ? devices.filter((device) => device.deviceId === pinned)
      : devices;
    const states = await Promise.all(
      candidates.map(async (device) => {
        try {
          const raw = await this.invokeOnDevice(
            device.deviceId,
            { capability: "browser", action: "state" },
            3000,
          );
          const state = raw as Partial<BrowserCapabilityState> | null;
          if (
            !state ||
            typeof state.enabled !== "boolean" ||
            typeof state.available !== "boolean"
          )
            return undefined;
          return { device, state };
        } catch {
          return undefined;
        }
      }),
    );
    if (
      !isCurrent() ||
      revision !== this.topologyRevision ||
      pinned !== this.taskDevice(taskId)
    )
      throw new Error("电脑连接或权限已变化，请重新发起浏览器操作");
    if (states.some((state) => !state))
      throw new Error(
        "无法确认在线电脑的浏览器状态，请更新客户端或恢复连接后重试",
      );
    const enabled = states.filter((state) => state?.state.enabled);
    if (enabled.length > 1)
      throw new Error("多台电脑同时开启了本机浏览器，请只在目标电脑开启后重试");
    const selected = enabled[0];
    if (selected && !selected.state.available)
      throw new Error("目标电脑的浏览器运行时未就绪");
    if (!selected && pinned)
      throw new Error(
        "任务绑定的电脑未开启本机浏览器，不能切换到其他电脑或服务器",
      );
    if (!selected && !this.options.fallback)
      throw new Error("没有已连接且开启本机浏览器的桌面客户端");
    const deviceId = selected?.device.deviceId;
    const key = deviceId ? "device:" + deviceId : "server";
    const owner = this.browserOwners.get(key);
    if (owner)
      throw new Error("目标浏览器正在被另一个任务使用或清理，请等待该任务结束");
    if (deviceId) this.pinTaskDevice(taskId, deviceId);
    const binding: BrowserBinding = {
      deviceId,
      sessionId: crypto.randomUUID(),
      needsObservation: true,
      revision: 0,
      queue: Promise.resolve(),
    };
    this.browserOwners.set(key, taskId);
    this.browserTasks.set(taskId, binding);
    log.info("浏览器任务已固定执行位置", {
      taskId,
      deviceId: deviceId ?? "server",
    });
    return binding;
  }

  private async browserBinding(taskId: string): Promise<BrowserBinding> {
    const existing = this.browserTasks.get(taskId);
    if (existing) return existing;
    const selecting = this.selecting.get(taskId);
    if (selecting) return selecting;
    const pending: Promise<BrowserBinding> = Promise.resolve().then(() =>
      this.createBrowserBinding(
        taskId,
        () => this.selecting.get(taskId) === pending,
      ),
    );
    this.selecting.set(taskId, pending);
    try {
      return await pending;
    } finally {
      if (this.selecting.get(taskId) === pending) this.selecting.delete(taskId);
    }
  }

  private async invokeBrowser(
    input: LocalCapabilityInvokeInput,
  ): Promise<unknown> {
    const taskId = input.taskId;
    if (typeof taskId !== "string" || !taskId.trim() || taskId.length > 200)
      throw new Error("浏览器操作必须绑定正在执行的任务");
    const binding = await this.browserBinding(taskId);
    const acceptedRevision = binding.revision;
    const result = binding.queue.then(async () => {
      if (
        this.browserTasks.get(taskId) !== binding ||
        acceptedRevision !== binding.revision
      )
        throw new Error("浏览器连接已重置，旧操作已取消，请重新获取页面快照");
      if (binding.needsObservation && !OBSERVATION_ACTIONS.has(input.action))
        throw new Error("请先重新获取浏览器页面快照，再执行输入或点击");
      const value = binding.deviceId
        ? await this.invokeDesktop(binding.deviceId, input, undefined, {
            taskId,
            sessionId: binding.sessionId,
            expiresAt: Date.now() + 60_000,
          })
        : await this.options.fallback!.invoke(input);
      if (
        this.browserTasks.get(taskId) !== binding ||
        acceptedRevision !== binding.revision
      )
        throw new Error(
          "浏览器连接或权限已变化，旧结果已丢弃，请重新获取页面快照",
        );
      if (input.action === "snapshot") binding.needsObservation = false;
      if (input.action === "close") binding.needsObservation = true;
      return value;
    });
    binding.queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  listDesktopDevices(): LocalCapabilityDevice[] {
    return this.gateway
      .listConnectedDevices()
      .filter((device) => device.tier === "desktop");
  }

  async invokeOnDevice(
    deviceId: string,
    input: LocalCapabilityInvokeInput,
    timeoutMs?: number,
  ): Promise<unknown> {
    if (
      !this.listDesktopDevices().some((device) => device.deviceId === deviceId)
    ) {
      throw new Error("目标电脑已离线或授权已撤销，桌面操作已停止");
    }
    return this.invokeDesktop(deviceId, input, timeoutMs);
  }

  private async invokeDesktop(
    deviceId: string,
    input: LocalCapabilityInvokeInput,
    requestedTimeout?: number,
    session?: LocalCapabilityTaskSession,
  ): Promise<unknown> {
    if (
      !this.listDesktopDevices().some((device) => device.deviceId === deviceId)
    )
      throw new Error("目标电脑已离线或授权已撤销，操作已停止");
    const requestId = crypto.randomUUID();
    const timeoutMs = requestedTimeout ?? this.options.timeoutMs ?? 60_000;
    const promise = new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        reject(
          new Error(`本机能力调用超时（${Math.round(timeoutMs / 1000)} 秒）`),
        );
      }, timeoutMs);
      this.pending.set(requestId, {
        deviceId,
        taskId: input.taskId,
        resolve,
        reject,
        timer,
      });
    });

    try {
      this.gateway.sendDeviceEvent(deviceId, "server:event", {
        channel: "localCapability:request",
        payload: encodeDesktopValue({
          requestId,
          capability: input.capability,
          action: input.action,
          args: input.args ?? {},
          ...(input.approved === true ? { approved: true } : {}),
          ...(session ? { session } : {}),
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

  handleResponse(requestId: string, payload: unknown, deviceId: string): void {
    const pending = this.pending.get(requestId);
    if (!pending || pending.deviceId !== deviceId) return;
    clearTimeout(pending.timer);
    this.pending.delete(requestId);
    const record =
      payload && typeof payload === "object" && !Array.isArray(payload)
        ? (payload as {
            ok?: unknown;
            result?: unknown;
            error?: unknown;
            code?: unknown;
            approval?: unknown;
          })
        : null;
    if (!record) {
      pending.reject(new Error("本机能力返回格式非法"));
      return;
    }
    if (record.ok === true) {
      pending.resolve(record.result);
      return;
    }
    if (
      record.code === "approval_required" &&
      record.approval &&
      typeof record.approval === "object"
    ) {
      const raw = record.approval as Partial<{
        category: string;
        title: string;
        preview: string;
        url: string;
      }>;
      const categories = new Set([
        "external-submit",
        "download",
        "upload",
        "authentication",
        "destructive",
        "navigation",
      ]);
      if (
        typeof raw.category === "string" &&
        categories.has(raw.category) &&
        typeof raw.title === "string"
      ) {
        pending.reject(
          new LocalCapabilityApprovalRequiredError({
            category: raw.category as LocalCapabilityBrowserApprovalCategory,
            title: raw.title,
            ...(typeof raw.preview === "string"
              ? { preview: raw.preview }
              : {}),
            ...(typeof raw.url === "string" ? { url: raw.url } : {}),
          }),
        );
        return;
      }
    }
    pending.reject(
      new Error(
        typeof record.error === "string" && record.error.trim()
          ? record.error
          : "本机能力调用失败",
      ),
    );
  }

  disconnectDevice(deviceId: string): void {
    this.invalidateDevice(deviceId);
  }

  invalidateDevice(deviceId: string): void {
    this.topologyRevision += 1;
    for (const binding of this.browserTasks.values()) {
      if (binding.deviceId !== deviceId) continue;
      binding.revision += 1;
      binding.needsObservation = true;
    }
    for (const [requestId, pending] of this.pending) {
      if (pending.deviceId !== deviceId) continue;
      clearTimeout(pending.timer);
      this.pending.delete(requestId);
      pending.reject(new Error("目标电脑已离线或权限已变化，操作已停止"));
    }
  }

  async disposeTask(taskId: string): Promise<void> {
    const binding = this.browserTasks.get(taskId);
    this.browserTasks.delete(taskId);
    this.selecting.delete(taskId);
    this.computerTasks.delete(taskId);
    for (const [id, pending] of this.pending) {
      if (pending.taskId !== taskId) continue;
      clearTimeout(pending.timer);
      this.pending.delete(id);
      pending.reject(new Error("任务已结束，浏览器操作已取消"));
    }
    if (!binding) return;
    try {
      await binding.queue;
      if (
        binding.deviceId &&
        this.listDesktopDevices().some(
          (device) => device.deviceId === binding.deviceId,
        )
      ) {
        await this.invokeDesktop(
          binding.deviceId,
          { capability: "browser", action: "releaseTask" },
          3000,
          {
            taskId,
            sessionId: binding.sessionId,
            expiresAt: Date.now() + 3000,
          },
        );
      }
    } catch {
      /* 只清理原目标，离线或超时不会改派其他电脑。 */
    } finally {
      const key = binding.deviceId ? "device:" + binding.deviceId : "server";
      if (this.browserOwners.get(key) === taskId)
        this.browserOwners.delete(key);
    }
  }

  dispose(): void {
    this.browserTasks.clear();
    this.selecting.clear();
    this.computerTasks.clear();
    this.browserOwners.clear();
    for (const [requestId, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(new Error("服务端正在关闭"));
      this.pending.delete(requestId);
    }
  }
}
