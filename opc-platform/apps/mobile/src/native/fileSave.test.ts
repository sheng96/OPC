import { afterEach, describe, expect, it, vi } from 'vitest';
import { Capacitor } from '@capacitor/core';
import { saveNativeFile, supportsNativeFileSave } from './fileSave';

const { saveFile } = vi.hoisted(() => ({ saveFile: vi.fn() }));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: vi.fn(), getPlatform: vi.fn() },
  registerPlugin: () => ({ saveFile }),
}));

afterEach(() => vi.clearAllMocks());

describe('native file save bridge', () => {
  it.each([
    [true, 'android', true],
    [false, 'web', false],
    [true, 'ios', false],
  ])('detects native=%s platform=%s', (native, platform, expected) => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(native);
    vi.mocked(Capacitor.getPlatform).mockReturnValue(platform);
    expect(supportsNativeFileSave()).toBe(expected);
  });

  it('forwards the save request and native result', async () => {
    saveFile.mockResolvedValue({ ok: false, cancelled: true });
    const input = { url: 'https://host/video', fileName: '视频.mp4' };
    expect(await saveNativeFile(input)).toEqual({ ok: false, cancelled: true });
    expect(saveFile).toHaveBeenCalledWith(input);
  });

  it('reports unavailable native implementations', async () => {
    saveFile.mockRejectedValue(new Error('not implemented'));
    expect(await saveNativeFile({ fileName: 'file' })).toEqual({
      ok: false,
      error: 'native_save_unavailable',
    });
  });
});
