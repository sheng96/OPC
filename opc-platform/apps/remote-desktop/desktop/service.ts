import fs from "node:fs";
import path from "node:path";
import { nativeImage } from "electron";
import type { DesktopSettings } from "@opc/shared/ipc";
import type { DesktopCapabilityState } from "@opc/shared/desktopCapabilities";
import {
  DESKTOP_CAPABILITY_ACTIONS,
  DESKTOP_REMOTE_COMMANDS,
} from "@opc/shared/desktopCapabilities";
import type {
  LocalCapabilityInvokeRequest,
  LocalCapabilityInvokeResult,
} from "@opc/shared/localCapabilities";
import {
  DesktopBroker,
  indexSnapshotRefs,
  type DesktopSessionInput,
} from "./broker";
import { DesktopInstallService } from "./install";
import { configureNativeImageLoader } from "@opc/core/work/imageProcessor";
import { prepareDesktopScreenshot } from "@opc/core/desktop/vision";

const commands = new Set<string>(DESKTOP_REMOTE_COMMANDS);
const actions = new Set<string>(DESKTOP_CAPABILITY_ACTIONS);
const physicalCommands = new Set(["mouse-click", "mouse-wheel", "drag"]);
const MAX_SCREENSHOT_BYTES = 12 * 1024 * 1024;

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("桌面请求参数格式无效");
  return value as Record<string, unknown>;
}

function optionalString(value: unknown, maxLength = 1000): string | undefined {
  if (value === undefined) return undefined;
  if (
    typeof value !== "string" ||
    value.length > maxLength ||
    value.includes("\0")
  )
    throw new Error("桌面请求的文本参数无效");
  return value;
}

export function createDesktopCapabilityService(options: {
  userDataDir: string;
  onEvent?: (channel: string, payload: unknown) => void;
  broker?: DesktopBroker;
}) {
  configureNativeImageLoader(async () => nativeImage);
  const broker =
    options.broker ??
    new DesktopBroker(
      new DesktopInstallService(options.userDataDir),
      path.join(options.userDataDir, "desktop", "artifacts"),
    );
  let activeTask: string | undefined;
  let generation = 0;
  let queue = Promise.resolve();
  let stopping = Promise.resolve();
  const systemState = { locked: false, suspended: false };
  const disconnect = () => {
    generation += 1;
    activeTask = undefined;
    // 先终止执行中的原生进程，再等待旧队列退出并清理可能刚创建的会话。
    stopping = Promise.all([stopping, broker.disposeSessions(), queue]).then(
      async () => {
        await broker.disposeSessions();
      },
    );
    return stopping;
  };
  const state = (): DesktopCapabilityState => ({
    platform: process.platform as DesktopCapabilityState["platform"],
    status:
      systemState.locked || systemState.suspended
        ? {
            ...broker.status(),
            runtimeHealthy: false,
            healthy: false,
            mcpHealthy: false,
            error: "电脑已锁定或系统已挂起，请恢复后重新观察界面",
          }
        : broker.status(),
    settings: broker.settings(),
  });
  const changed = () => {
    options.onEvent?.("desktop:changed", state().status);
  };
  const session = (raw: unknown): DesktopSessionInput => {
    const input = record(raw);
    if (
      typeof input.taskId !== "string" ||
      !input.taskId.trim() ||
      input.taskId.length > 200 ||
      typeof input.workerId !== "string" ||
      !input.workerId.trim() ||
      input.workerId.length > 200
    )
      throw new Error("桌面请求的任务信息无效");
    const appId = optionalString(input.appId);
    const windowId = optionalString(input.windowId);
    if (activeTask && activeTask !== input.taskId)
      throw new Error(
        "电脑正在被另一个任务使用，请等待该任务结束或在本机关闭桌面控制",
      );
    activeTask = input.taskId;
    return {
      taskId: input.taskId,
      workerId: input.workerId,
      ...(appId !== undefined ? { appId } : {}),
      ...(windowId !== undefined ? { windowId } : {}),
    };
  };
  const invoke = async (
    request: LocalCapabilityInvokeRequest,
  ): Promise<LocalCapabilityInvokeResult> => {
    if (request.capability !== "desktop")
      return { ok: false, error: "未知桌面能力" };
    if (request.action === "state") return { ok: true, result: state() };
    if (systemState.locked || systemState.suspended)
      return { ok: false, error: "电脑已锁定或系统已挂起，桌面操作已停止" };
    if (!broker.settings().enabled || !broker.status().runtimeHealthy) {
      return {
        ok: false,
        error: "本机桌面控制未开启、运行时未就绪或系统权限不足",
      };
    }
    try {
      if (!actions.has(request.action)) throw new Error("不支持的桌面动作");
      const args = record(request.args);
      if (
        typeof args.expiresAt !== "number" ||
        !Number.isFinite(args.expiresAt) ||
        Date.now() >= args.expiresAt
      ) {
        throw new Error("桌面请求已过期，请重新观察界面后再操作");
      }
      const rawOptions = args.options === undefined ? {} : record(args.options);
      const appId = optionalString(rawOptions.appId);
      const windowId = optionalString(rawOptions.windowId);
      const stdin = optionalString(rawOptions.stdin, 1024 * 1024);
      const physical =
        typeof args.command === "string" && physicalCommands.has(args.command);
      const opts = {
        ...(appId !== undefined ? { appId } : {}),
        ...(windowId !== undefined ? { windowId } : {}),
        ...(stdin !== undefined ? { stdin } : {}),
        ...(rawOptions.headed !== undefined || physical
          ? { headed: rawOptions.headed === true || physical }
          : {}),
      };
      if (
        rawOptions.headed !== undefined &&
        typeof rawOptions.headed !== "boolean"
      )
        throw new Error("桌面显示模式参数无效");
      const app = optionalString(args.app);
      if (
        request.action === "execute" &&
        (typeof args.command !== "string" ||
          !commands.has(args.command) ||
          !Array.isArray(args.args) ||
          args.args.length > 128 ||
          !args.args.every(
            (arg) =>
              typeof arg === "string" &&
              arg.length <= 1024 * 1024 &&
              !arg.includes("\0"),
          ) ||
          args.args.some((arg) => /^--(?:headed|session)(?:=|$)/.test(arg)))
      ) {
        throw new Error("桌面命令不在允许范围内");
      }
      const captureOptions = {
        app: optionalString(rawOptions.app),
        windowId: opts.windowId,
        screen: rawOptions.screen as number | undefined,
        grid: rawOptions.grid as boolean | undefined,
      };
      if (
        request.action === "captureScreenshot" &&
        ((captureOptions.screen !== undefined &&
          (!Number.isSafeInteger(captureOptions.screen) ||
            captureOptions.screen < 0)) ||
          (captureOptions.grid !== undefined &&
            typeof captureOptions.grid !== "boolean"))
      )
        throw new Error("桌面截图参数无效");
      const input = session(args.input);
      switch (request.action) {
        case "listApps":
          return { ok: true, result: await broker.listApps() };
        case "listWindowDetails":
          return { ok: true, result: await broker.listWindowDetails(app) };
        case "listDisplays":
          return { ok: true, result: await broker.listDisplays() };
        case "execute": {
          const command = args.command as string;
          const commandArgs = args.args as string[];
          for (const ref of commandArgs.filter((arg) => arg.startsWith("@"))) {
            broker.assertAppAllowed(
              broker.lookupRefMeta(input.taskId, ref)?.app,
            );
          }
          const result = await broker.execute(
            input,
            command,
            commandArgs,
            opts,
          );
          const refs =
            command === "snapshot" && result.ok
              ? [
                  ...indexSnapshotRefs(
                    result.data,
                    opts?.appId ?? input.appId,
                    opts?.windowId ?? input.windowId,
                  ).values(),
                ]
              : undefined;
          return { ok: true, result: { result, ...(refs ? { refs } : {}) } };
        }
        case "inspect": {
          const result = await broker.inspect(input);
          return {
            ok: true,
            result: {
              result,
              refs: [...indexSnapshotRefs(result.data).values()],
            },
          };
        }
        case "captureScreenshot": {
          const shot = await broker.captureScreenshot(input, captureOptions);
          if (!shot.ok || !shot.path)
            return { ok: true, result: { ok: false, text: shot.text } };
          try {
            if (fs.statSync(shot.path).size > MAX_SCREENSHOT_BYTES)
              throw new Error("桌面截图超过 12MB，请缩小目标窗口");
            const bytes = fs.readFileSync(shot.path);
            const preparedImage = await prepareDesktopScreenshot(bytes, {
              annotateGrid: captureOptions.grid !== false,
            });
            return {
              ok: true,
              result: {
                ok: true,
                text: "桌面截图已回传",
                frame: shot.frame,
                dataBase64: bytes.toString("base64"),
                ...(preparedImage ? { preparedImage } : {}),
              },
            };
          } finally {
            fs.rmSync(shot.path, { force: true });
          }
        }
        case "show":
          await broker.show(input.taskId, input.appId);
          return { ok: true };
        case "hide":
          await broker.hide(input.taskId);
          return { ok: true };
        case "disposeTask":
          await broker.disposeTask(input.taskId);
          activeTask = undefined;
          return { ok: true };
        default:
          throw new Error("不支持的桌面动作");
      }
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  };
  return {
    state,
    setSystemState(patch: Partial<typeof systemState>) {
      Object.assign(systemState, patch);
      changed();
      return systemState.locked || systemState.suspended
        ? disconnect()
        : Promise.resolve();
    },
    initialize: async () => {
      await broker.initialize();
      changed();
    },
    invoke(
      request: LocalCapabilityInvokeRequest,
    ): Promise<LocalCapabilityInvokeResult> {
      if (request.capability === "desktop" && request.action === "state")
        return invoke(request);
      const acceptedGeneration = generation;
      const pendingStop = stopping;
      const result = queue.then(async () => {
        await pendingStop;
        return acceptedGeneration === generation
          ? invoke(request)
          : { ok: false, error: "电脑连接已重置，旧桌面请求已取消" };
      });
      queue = result.then(
        () => undefined,
        () => undefined,
      );
      return result;
    },
    async localInvoke(channel: string, args: unknown[]) {
      switch (channel) {
        case "desktop:disconnect":
          await disconnect();
          return { ok: true };
        case "desktop:status":
          return state().status;
        case "desktop:getSettings":
          return broker.settings();
        case "desktop:setSettings": {
          const settings = broker.setSettings(
            args[0] as Partial<DesktopSettings>,
          );
          if (!settings.enabled) await disconnect();
          changed();
          return settings;
        }
        case "desktop:install": {
          await disconnect();
          const status = await broker.installRuntime((progress) =>
            options.onEvent?.("desktop:installProgress", progress),
          );
          await broker.initialize();
          changed();
          options.onEvent?.("desktop:installProgress", null);
          return status;
        }
        case "desktop:uninstall":
          await disconnect();
          await broker.uninstallRuntime(args[0] !== false);
          changed();
          return broker.status();
        case "desktop:doctor":
          broker.doctor();
          await broker.initialize();
          changed();
          return broker.status();
        case "desktop:permissions":
          await broker.permissions();
          changed();
          return broker.status();
        case "desktop:permissionsGuide":
          await broker.permissionsGuide();
          changed();
          return broker.status();
        case "desktop:listApps":
          return broker.listApps();
        case "desktop:listWindows":
          return broker.listWindows();
        default:
          throw new Error("该桌面动作必须由服务端任务发起");
      }
    },
    disconnect,
    dispose: async () => {
      await disconnect();
      await broker.dispose();
    },
  };
}
