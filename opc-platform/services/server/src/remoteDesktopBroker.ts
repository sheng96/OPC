import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { DesktopSettings, DesktopStatus } from "@opc/shared/ipc";
import type { DesktopCapabilityState } from "@opc/shared/desktopCapabilities";
import type {
  DesktopBroker,
  DesktopResult,
  DesktopSessionInput,
  DesktopWindowDetail,
  DesktopDisplayDetail,
} from "@opc/core/ports/desktop";
import { isAppBlocked, type DesktopRefMeta } from "@opc/core/desktop/policy";
import type {
  DesktopCaptureFrame,
  PreparedDesktopScreenshot,
} from "@opc/core/desktop/vision";
import type { LocalCapabilityHub } from "./localCapabilityHub";

const OFFLINE_SETTINGS: DesktopSettings = {
  enabled: false,
  controlMode: "background",
  cursorOverlay: true,
  blockedApps: [],
  requireApprovalFor: [
    "send-message",
    "destructive",
    "payment",
    "quit-app",
    "system-settings",
  ],
};
const OFFLINE_STATUS: DesktopStatus = {
  enabled: false,
  runtimeHealthy: false,
  healthy: false,
  mcpHealthy: false,
  mcpToolCount: 0,
  installState: "uninstalled",
  supportedSurfaces: [],
  permissions: {
    accessibility: "unknown",
    screenRecording: "unknown",
    automation: "unknown",
  },
  error:
    "没有唯一在线且已开启桌面控制的电脑，请在目标电脑设置中开启，其他电脑保持关闭",
};

interface SharedState {
  devices: Map<string, DesktopCapabilityState>;
  tasks: Map<string, string>;
  refs: Map<string, Map<string, DesktopRefMeta>>;
  frames: Map<string, DesktopCaptureFrame>;
  needsObservation: Set<string>;
  workspace?: (taskId: string) => string | undefined;
  register?: (taskId: string, absolutePath: string) => void;
  refreshedAt: number;
  revision: number;
  refreshing?: Promise<void>;
}

function validState(raw: unknown): raw is DesktopCapabilityState {
  if (!raw || typeof raw !== "object") return false;
  const state = raw as DesktopCapabilityState;
  return (
    ["darwin", "win32", "linux"].includes(state.platform) &&
    typeof state.status?.runtimeHealthy === "boolean" &&
    typeof state.settings?.enabled === "boolean" &&
    ["hybrid", "background"].includes(state.settings.controlMode) &&
    Array.isArray(state.settings.blockedApps) &&
    Array.isArray(state.settings.requireApprovalFor)
  );
}

export class RemoteDesktopBroker implements DesktopBroker {
  constructor(
    private readonly hub: () => LocalCapabilityHub | null,
    private readonly shared: SharedState = {
      devices: new Map(),
      tasks: new Map(),
      refs: new Map(),
      frames: new Map(),
      needsObservation: new Set(),
      refreshedAt: 0,
      revision: 0,
    },
    private readonly currentTask?: () => string | undefined,
    private readonly selectedDeviceId?: string,
  ) {}

  private target(taskId = this.currentTask?.()): string | undefined {
    const pinned =
      (taskId ? this.shared.tasks.get(taskId) : undefined) ??
      (taskId ? this.hub()?.taskDevice(taskId) : undefined) ??
      this.selectedDeviceId;
    if (pinned) return pinned;
    const online = new Set(
      this.hub()
        ?.listDesktopDevices()
        .map((device) => device.deviceId),
    );
    const candidates = [...this.shared.devices].filter(
      ([id, state]) =>
        online.has(id) && state.settings.enabled && state.status.runtimeHealthy,
    );
    return candidates.length === 1 ? candidates[0]?.[0] : undefined;
  }

  private device(): DesktopCapabilityState | undefined {
    const id = this.target();
    if (
      !id ||
      !this.hub()
        ?.listDesktopDevices()
        .some((device) => device.deviceId === id)
    )
      return undefined;
    return this.shared.devices.get(id);
  }

  get platform(): NodeJS.Platform {
    return this.device()?.platform ?? "linux";
  }
  status(): DesktopStatus {
    return this.device()?.status ?? OFFLINE_STATUS;
  }
  settings(): DesktopSettings {
    return this.device()?.settings ?? OFFLINE_SETTINGS;
  }
  forTask(taskId: () => string | undefined): DesktopBroker {
    return new RemoteDesktopBroker(
      this.hub,
      this.shared,
      taskId,
      this.target(taskId()),
    );
  }

  async refreshRemote(): Promise<void> {
    if (this.shared.refreshing) return this.shared.refreshing;
    if (Date.now() - this.shared.refreshedAt < 1000) return;
    const hub = this.hub();
    if (!hub) return;
    const revision = this.shared.revision;
    this.shared.refreshing = (async () => {
      const states = await Promise.all(
        hub.listDesktopDevices().map(async (device) => {
          try {
            const state = await hub.invokeOnDevice(
              device.deviceId,
              { capability: "desktop", action: "state" },
              3000,
            );
            return validState(state)
              ? ([device.deviceId, state] as const)
              : undefined;
          } catch {
            return undefined;
          }
        }),
      );
      if (revision !== this.shared.revision) return;
      this.shared.devices = new Map(
        states.filter(
          (entry): entry is readonly [string, DesktopCapabilityState] =>
            Boolean(entry),
        ),
      );
      this.shared.refreshedAt = Date.now();
    })();
    try {
      await this.shared.refreshing;
    } finally {
      this.shared.refreshing = undefined;
    }
  }

  invalidateDevice(deviceId: string): void {
    this.shared.revision += 1;
    this.shared.devices.delete(deviceId);
    this.shared.refreshedAt = 0;
    for (const [taskId, targetId] of this.shared.tasks) {
      if (targetId !== deviceId) continue;
      this.shared.refs.delete(taskId);
      this.shared.frames.delete(taskId);
      this.shared.needsObservation.add(taskId);
    }
  }

  setTaskWorkspaceResolver(
    resolver: (taskId: string) => string | undefined,
  ): void {
    this.shared.workspace = resolver;
  }
  setArtifactRegistrar(
    registrar: (taskId: string, absolutePath: string) => void,
  ): void {
    this.shared.register = registrar;
  }
  setSettings(_patch: Partial<DesktopSettings>): DesktopSettings {
    throw new Error("请在目标电脑的设置中修改桌面控制权限");
  }
  async initialize() {
    await this.refreshRemote();
    return this.status();
  }
  async probeMcp() {
    return this.status();
  }
  async installRuntime(): Promise<DesktopStatus> {
    throw new Error("请在目标电脑安装桌面运行时");
  }
  async uninstallRuntime(): Promise<DesktopStatus> {
    throw new Error("请在目标电脑卸载桌面运行时");
  }
  doctor() {
    return this.status();
  }
  async permissions() {
    return this.status();
  }
  async permissionsGuide(): Promise<DesktopStatus> {
    throw new Error("请在目标电脑授予系统权限");
  }
  setMcpStatus(): void {
    /* 健康状态由实际执行桌面动作的客户端报告。 */
  }
  async connectMcp(): Promise<never> {
    throw new Error("远程桌面不开放原始 MCP 连接");
  }
  assertAppAllowed(
    target: Parameters<DesktopBroker["assertAppAllowed"]>[0],
  ): void {
    if (target && isAppBlocked(target, this.settings().blockedApps))
      throw new Error("目标应用在本机受保护名单中");
  }
  lookupRefMeta(taskId: string, refId: string) {
    return this.shared.refs.get(taskId)?.get(refId);
  }
  lastCaptureFrame(taskId: string) {
    return this.shared.frames.get(taskId);
  }

  private async invoke<T>(
    action: string,
    input?: DesktopSessionInput,
    extra: Record<string, unknown> = {},
  ): Promise<T> {
    const taskId = input?.taskId ?? this.currentTask?.();
    if (!taskId) throw new Error("桌面动作必须绑定正在运行的任务");
    const deviceId = this.target(taskId);
    if (!deviceId) throw new Error(OFFLINE_STATUS.error);
    const hub = this.hub();
    if (!hub) throw new Error("本机能力通道尚未就绪");
    if (
      !hub.listDesktopDevices().some((device) => device.deviceId === deviceId)
    ) {
      throw new Error("目标电脑已离线或授权已撤销，桌面操作已停止");
    }
    // 第一次操作后固定任务目标，后续断线或新电脑上线都不会切换目标。
    if (action !== "disposeTask") hub.pinTaskDevice(taskId, deviceId);
    this.shared.tasks.set(taskId, deviceId);
    const revision = this.shared.revision;
    const result = await hub.invokeOnDevice(
      deviceId,
      {
        capability: "desktop",
        action,
        args: {
          ...extra,
          input: input ?? { taskId, workerId: "desktop" },
          expiresAt: Date.now() + 120_000,
        },
      },
      120_000,
    );
    if (
      revision !== this.shared.revision ||
      this.shared.tasks.get(taskId) !== deviceId
    ) {
      throw new Error("电脑连接或权限已变化，旧结果已丢弃，请重新观察界面");
    }
    return result as T;
  }

  listApps() {
    return this.invoke<Awaited<ReturnType<DesktopBroker["listApps"]>>>(
      "listApps",
    );
  }
  listWindowDetails(app?: string) {
    return this.invoke<DesktopWindowDetail[]>("listWindowDetails", undefined, {
      app,
    });
  }
  async listWindows() {
    return this.listWindowDetails();
  }
  listDisplays() {
    return this.invoke<DesktopDisplayDetail[]>("listDisplays");
  }
  private remember(
    taskId: string,
    payload: { result: DesktopResult; refs?: DesktopRefMeta[] },
  ): DesktopResult {
    if (payload.refs)
      this.shared.refs.set(
        taskId,
        new Map(payload.refs.map((ref) => [ref.ref, ref])),
      );
    return payload.result;
  }
  async execute(
    input: DesktopSessionInput,
    command: string,
    args: readonly string[] = [],
    options: Parameters<DesktopBroker["execute"]>[3] = {},
  ) {
    if (
      this.shared.needsObservation.has(input.taskId) &&
      command !== "snapshot"
    ) {
      throw new Error(
        "电脑连接或权限已变化，请先重新观察桌面或截图，再继续操作",
      );
    }
    const result = this.remember(
      input.taskId,
      await this.invoke("execute", input, { command, args, options }),
    );
    if (command === "snapshot" && result.ok)
      this.shared.needsObservation.delete(input.taskId);
    return result;
  }
  async inspect(input: DesktopSessionInput) {
    return this.remember(input.taskId, await this.invoke("inspect", input));
  }
  async captureScreenshot(
    input: DesktopSessionInput,
    options: Parameters<DesktopBroker["captureScreenshot"]>[1] = {},
  ) {
    const shot = await this.invoke<{
      ok: boolean;
      text: string;
      dataBase64?: string;
      frame?: DesktopCaptureFrame;
      preparedImage?: PreparedDesktopScreenshot;
    }>("captureScreenshot", input, { options });
    if (!shot.ok || !shot.dataBase64)
      return { ok: false, text: shot.text || "目标电脑未回传截图" };
    if (shot.dataBase64.length > 16 * 1024 * 1024)
      throw new Error("桌面截图超过传输上限");
    const bytes = Buffer.from(shot.dataBase64, "base64");
    if (
      !bytes
        .subarray(0, 8)
        .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    )
      throw new Error("目标电脑回传的截图格式无效");
    const workspace = this.shared.workspace?.(input.taskId);
    if (!workspace) throw new Error("任务工作区不存在，无法保存桌面截图");
    const relPath = "desktop-shots/shot-" + crypto.randomUUID() + ".png";
    const absolutePath = path.join(workspace, relPath);
    fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
    fs.writeFileSync(absolutePath, bytes);
    this.shared.register?.(input.taskId, absolutePath);
    if (shot.frame) this.shared.frames.set(input.taskId, shot.frame);
    this.shared.needsObservation.delete(input.taskId);
    const preparedImage =
      shot.preparedImage &&
      ["image/png", "image/jpeg"].includes(shot.preparedImage.mimeType) &&
      typeof shot.preparedImage.data === "string" &&
      shot.preparedImage.data.length <= 512 * 1024
        ? shot.preparedImage
        : undefined;
    return {
      ok: true,
      text: shot.text,
      path: absolutePath,
      relPath,
      frame: shot.frame,
      preparedImage,
    };
  }
  async capturePreview(taskId: string, appId?: string) {
    if (!this.shared.tasks.has(taskId))
      throw new Error("该任务没有活动的桌面会话");
    const shot = await this.captureScreenshot(
      { taskId, workerId: "preview", appId },
      { app: appId },
    );
    return shot.ok
      ? { ok: true, taskId, relPath: shot.relPath, appId }
      : { ok: false, error: shot.text };
  }
  async show(taskId: string, appId?: string) {
    if (!this.shared.tasks.has(taskId))
      throw new Error("该任务没有活动的桌面会话");
    await this.invoke("show", { taskId, workerId: "desktop", appId });
  }
  async hide(taskId = this.currentTask?.()) {
    if (taskId) await this.invoke("hide", { taskId, workerId: "desktop" });
  }
  async disposeTask(taskId: string) {
    if (this.shared.tasks.has(taskId)) {
      try {
        await this.invoke("disposeTask", { taskId, workerId: "desktop" });
      } catch {
        /* 离线设备不会转发清理到其他电脑。 */
      }
    }
    this.shared.tasks.delete(taskId);
    this.shared.refs.delete(taskId);
    this.shared.frames.delete(taskId);
    this.shared.needsObservation.delete(taskId);
  }
  async disposeSessions() {
    await Promise.all(
      [...this.shared.tasks.keys()].map((taskId) => this.disposeTask(taskId)),
    );
  }
  async dispose() {
    await this.disposeSessions();
  }
}
