import type {
  DesktopAppView,
  DesktopInstallProgress,
  DesktopPreviewResult,
  DesktopSettings,
  DesktopStatus,
  DesktopWindowView,
} from "@opc/shared/ipc";
import type { DesktopRefMeta } from "../desktop/policy";
import type {
  DesktopCaptureFrame,
  PreparedDesktopScreenshot,
} from "../desktop/vision";
import type { McpConnection } from "../mcp/connection";

export interface DesktopSessionInput {
  taskId: string;
  workerId: string;
  appId?: string;
  windowId?: string;
}
export interface DesktopResult {
  ok: boolean;
  text: string;
  data?: unknown;
  details?: Record<string, unknown>;
}
export interface DesktopWindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface DesktopWindowDetail extends DesktopWindowView {
  visible?: boolean;
  accessible?: boolean;
  focused?: boolean;
  bounds?: DesktopWindowBounds;
}
export interface DesktopDisplayDetail {
  id: string;
  isPrimary: boolean;
  scale: number;
  bounds: DesktopWindowBounds;
}

// 原生执行器由宿主注入，核心业务只依赖统一的桌面能力接口。
export interface DesktopBroker {
  readonly platform?: NodeJS.Platform;
  refreshRemote?(): Promise<void>;
  forTask?(taskId: () => string | undefined): DesktopBroker;
  setTaskWorkspaceResolver(
    resolver: (taskId: string) => string | undefined,
  ): void;
  setArtifactRegistrar(
    registrar: (taskId: string, absolutePath: string) => void,
  ): void;
  status: () => DesktopStatus;
  settings: () => DesktopSettings;
  setSettings: (patch: Partial<DesktopSettings>) => DesktopSettings;
  installRuntime: (
    onProgress?: (progress: DesktopInstallProgress) => void,
  ) => Promise<DesktopStatus>;
  initialize: () => Promise<DesktopStatus>;
  probeMcp: () => Promise<DesktopStatus>;
  uninstallRuntime: (deleteRuntime?: boolean) => Promise<DesktopStatus>;
  doctor: () => DesktopStatus;
  permissions: () => Promise<DesktopStatus>;
  permissionsGuide: () => Promise<DesktopStatus>;
  setMcpStatus(input: {
    healthy: boolean;
    toolCount?: number;
    error?: string;
  }): void;
  assertAppAllowed(
    target:
      | {
          app?: string;
          bundleId?: string;
          process?: string;
        }
      | string
      | undefined,
  ): void;
  lookupRefMeta(taskId: string, refId: string): DesktopRefMeta | undefined;
  lastCaptureFrame(taskId: string): DesktopCaptureFrame | undefined;
  connectMcp(workerId: string): Promise<McpConnection>;
  listApps(): Promise<DesktopAppView[]>;
  listWindowDetails(appFilter?: string): Promise<DesktopWindowDetail[]>;
  listWindows(): Promise<DesktopWindowView[]>;
  listDisplays(): Promise<DesktopDisplayDetail[]>;
  execute(
    input: DesktopSessionInput,
    command: string,
    args?: readonly string[],
    options?: {
      appId?: string;
      windowId?: string;
      stdin?: string;
      headed?: boolean;
    },
  ): Promise<DesktopResult>;
  captureScreenshot(
    input: DesktopSessionInput,
    options?: {
      app?: string;
      windowId?: string;
      screen?: number;
      grid?: boolean;
    },
  ): Promise<{
    ok: boolean;
    text: string;
    path?: string;
    relPath?: string;
    frame?: DesktopCaptureFrame;
    preparedImage?: PreparedDesktopScreenshot;
  }>;
  capturePreview(taskId: string, appId?: string): Promise<DesktopPreviewResult>;
  inspect(input: DesktopSessionInput): Promise<DesktopResult>;
  show(taskId: string, appId?: string): Promise<void>;
  hide(taskId?: string): Promise<void>;
  disposeTask(taskId: string): Promise<void>;
  disposeSessions(): Promise<void>;
  dispose(): Promise<void>;
}

export function formatDesktopScreenshotError(
  rawText: string,
  platform: NodeJS.Platform = process.platform,
): string {
  const trimmed = rawText.trim();
  if (/screen\s*recording/i.test(trimmed)) {
    if (platform === "darwin") {
      return "桌面截图失败：尚未授予 macOS「屏幕录制」权限。请打开「系统设置 → 隐私与安全性 → 屏幕与系统音频录制」，勾选「Buddy」（若从开发终端/IDE 启动，请同时勾选对应的终端/IDE 与 Electron），然后完全退出并重启应用后重试。";
    }
    return `桌面截图失败：缺少系统屏幕录制权限（${trimmed}）。请在系统权限设置中授权并重启应用后重试。`;
  }
  return trimmed || "桌面截图失败";
}
