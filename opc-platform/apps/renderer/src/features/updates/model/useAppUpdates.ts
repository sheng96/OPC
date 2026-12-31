import { useEffect } from 'react';
import { create } from 'zustand';
import type { AppUpdateSnapshot } from '@opc/shared/domain';

interface AppUpdatesState {
  snapshot: AppUpdateSnapshot | null;
  actionError: string | null;
  initialized: boolean;
  init: () => () => void;
  check: () => Promise<void>;
  download: () => Promise<void>;
  install: () => Promise<void>;
  skipVersion: (version?: string) => Promise<void>;
  remindLater: (hours?: number) => Promise<void>;
  dismissPrompt: () => Promise<void>;
  setAutoCheck: (enabled: boolean) => Promise<void>;
  openReleasePage: (version?: string) => Promise<void>;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function updatesBridge() {
  return window.opcRemoteLocal?.updates;
}

/** 桌面客户端本地更新状态：来自本机窗口桥，与服务端无关。 */
export const useAppUpdates = create<AppUpdatesState>((set, get) => ({
  snapshot: null,
  actionError: null,
  initialized: false,

  init: () => {
    const bridge = updatesBridge();
    if (!bridge) return () => undefined;
    if (!get().initialized) {
      set({ initialized: true });
      void bridge
        .getSnapshot()
        .then((snapshot) => set({ snapshot, actionError: snapshot.error ?? null }))
        .catch(() => undefined);
    }
    return bridge.onChanged((snapshot) => {
      set({ snapshot, actionError: snapshot.error ?? null });
    });
  },

  check: async () => {
    const bridge = updatesBridge();
    if (!bridge) return;
    set({ actionError: null });
    try {
      const snapshot = await bridge.check();
      set({ snapshot, actionError: snapshot.error ?? null });
    } catch (error) {
      set({ actionError: errorMessage(error) });
    }
  },

  download: async () => {
    const bridge = updatesBridge();
    if (!bridge) return;
    set({ actionError: null });
    try {
      const snapshot = await bridge.download();
      set({ snapshot, actionError: snapshot.error ?? null });
      if (snapshot.state === 'ready' && snapshot.installMode === 'auto') {
        const result = await bridge.install();
        if (!result.ok) set({ actionError: result.error ?? '安装更新失败' });
      }
    } catch (error) {
      set({ actionError: errorMessage(error) });
    }
  },

  install: async () => {
    const bridge = updatesBridge();
    if (!bridge) return;
    set({ actionError: null });
    try {
      const result = await bridge.install();
      if (!result.ok) set({ actionError: result.error ?? '安装更新失败' });
    } catch (error) {
      set({ actionError: errorMessage(error) });
    }
  },

  skipVersion: async (version) => {
    const bridge = updatesBridge();
    if (!bridge) return;
    set({ actionError: null });
    try {
      const snapshot = await bridge.skipVersion(version);
      set({ snapshot, actionError: snapshot.error ?? null });
    } catch (error) {
      set({ actionError: errorMessage(error) });
    }
  },

  remindLater: async (hours) => {
    const bridge = updatesBridge();
    if (!bridge) return;
    set({ actionError: null });
    try {
      const snapshot = await bridge.remindLater(hours);
      set({ snapshot, actionError: snapshot.error ?? null });
    } catch (error) {
      set({ actionError: errorMessage(error) });
    }
  },

  dismissPrompt: async () => {
    const bridge = updatesBridge();
    if (!bridge) return;
    try {
      const snapshot = await bridge.dismissPrompt();
      set({ snapshot });
    } catch {
      // 关闭提醒的瞬时失败无需打断用户。
    }
  },

  setAutoCheck: async (enabled) => {
    const bridge = updatesBridge();
    if (!bridge) return;
    set({ actionError: null });
    try {
      const snapshot = await bridge.setAutoCheck(enabled);
      set({ snapshot, actionError: snapshot.error ?? null });
    } catch (error) {
      set({ actionError: errorMessage(error) });
    }
  },

  openReleasePage: async (version) => {
    await updatesBridge()?.openReleasePage(version);
  },
}));

/** 应用外壳挂载一次，让更新弹窗和设置页共享同一份状态。 */
export function useAppUpdatesSync(): void {
  const init = useAppUpdates((state) => state.init);
  useEffect(() => init(), [init]);
}
