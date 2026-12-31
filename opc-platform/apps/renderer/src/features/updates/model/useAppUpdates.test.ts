import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAppUpdates } from './useAppUpdates';

afterEach(() => {
  vi.unstubAllGlobals();
  useAppUpdates.setState({ snapshot: null, actionError: null });
});

describe('桌面端应用内更新', () => {
  it('仅在用户选择更新，且自动安装包就绪后请求安装', async () => {
    const snapshot = { state: 'ready', installMode: 'auto' };
    const install = vi.fn().mockResolvedValue({ ok: true });
    const updates = { check: async () => snapshot, download: async () => snapshot, install };
    vi.stubGlobal('window', { opcRemoteLocal: { updates } });
    await useAppUpdates.getState().check();
    expect(install).not.toHaveBeenCalled();
    await useAppUpdates.getState().download();
    expect(install).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['error', 'auto'],
    ['available', 'release-page'],
    ['ready', 'manual-dmg'],
  ])('状态 %s 且安装模式 %s 时不自动退出', async (state, installMode) => {
    const install = vi.fn();
    const updates = { download: async () => ({ state, installMode }), install };
    vi.stubGlobal('window', { opcRemoteLocal: { updates } });
    await useAppUpdates.getState().download();
    expect(install).not.toHaveBeenCalled();
  });
});
