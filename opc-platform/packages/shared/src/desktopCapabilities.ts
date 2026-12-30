import type { DesktopSettings, DesktopStatus } from "./ipc";

export interface DesktopCapabilityState {
  platform: "win32" | "darwin" | "linux";
  status: DesktopStatus;
  settings: DesktopSettings;
}

export const DESKTOP_CAPABILITY_ACTIONS = [
  "state",
  "listApps",
  "listWindowDetails",
  "listDisplays",
  "execute",
  "captureScreenshot",
  "inspect",
  "show",
  "hide",
  "disposeTask",
] as const;

export const DESKTOP_REMOTE_COMMANDS = [
  "snapshot",
  "get",
  "find",
  "list-surfaces",
  "focus",
  "focus-window",
  "click",
  "double-click",
  "right-click",
  "hover",
  "check",
  "uncheck",
  "select",
  "toggle",
  "expand",
  "collapse",
  "scroll",
  "scroll-to",
  "type",
  "clear",
  "press",
  "mouse-click",
  "mouse-wheel",
  "drag",
  "wait",
  "launch",
  "close-app",
  "resize-window",
  "move-window",
  "minimize",
  "maximize",
  "restore",
  "clipboard-get",
  "clipboard-set",
] as const;
