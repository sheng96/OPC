import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Capacitor } from '@capacitor/core';
import { saveNativeFile, supportsNativeFileSave } from './fileSave';

const native = vi.hoisted(() => ({ saveFile: vi.fn(), stageChunk: vi.fn(), discardFile: vi.fn() }));
const { saveFile, stageChunk, discardFile } = native;
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: vi.fn(), getPlatform: vi.fn() },
  registerPlugin: () => native,
}));

class TestFileReader {
  result: string | null = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;

  readAsDataURL(blob: Blob) {
    void blob.arrayBuffer().then((bytes) => {
      this.result = `data:${blob.type};base64,${Buffer.from(bytes).toString('base64')}`;
      this.onload?.();
    });
  }
}

beforeEach(() => {
  vi.stubGlobal('FileReader', TestFileReader);
  stageChunk.mockResolvedValue({ ok: true, fileId: 'temp-id' });
  discardFile.mockResolvedValue({ ok: true });
  saveFile.mockResolvedValue({ ok: true, destination: 'downloads' });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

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
    expect(stageChunk).not.toHaveBeenCalled();
    expect(discardFile).not.toHaveBeenCalled();
  });

  it('reports unavailable native implementations', async () => {
    saveFile.mockRejectedValue(new Error('not implemented'));
    expect(await saveNativeFile({ url: 'https://host/file', fileName: 'file' })).toEqual({
      ok: false,
      error: 'native_save_unavailable',
    });
  });

  it.each([0, 4, 1024 * 1024 + 5])(
    'stages all %i bytes and only sends metadata to saveFile',
    async (size) => {
      const bytes = Uint8Array.from({ length: size }, (_, i) => i % 256);
      const blob = new Blob([bytes]);
      const metadata = { fileName: '文件.pdf', mimeType: 'application/pdf' };
      expect(await saveNativeFile({ ...metadata, blob })).toEqual({
        ok: true,
        destination: 'downloads',
      });
      let offset = 0;
      for (const [chunk] of stageChunk.mock.calls) {
        expect(chunk.fileId).toBe(offset ? 'temp-id' : undefined);
        expect(chunk.offset).toBe(offset);
        expect(chunk.dataBase64.length).toBeLessThanOrEqual(256 * 1024);
        const data = Buffer.from(chunk.dataBase64, 'base64');
        expect(data.equals(bytes.subarray(offset, offset + data.length))).toBe(true);
        offset += data.length;
      }
      expect(offset).toBe(size);
      expect(saveFile).toHaveBeenCalledWith({ ...metadata, fileId: 'temp-id' });
      expect(discardFile).toHaveBeenCalledWith({ fileId: 'temp-id' });
    },
  );

  it('discards partial bytes after a staging failure without trying to save', async () => {
    stageChunk
      .mockResolvedValueOnce({ ok: true, fileId: 'first' })
      .mockResolvedValueOnce({ ok: false });
    const blob = new Blob([new Uint8Array(256 * 1024)]);
    expect((await saveNativeFile({ blob, fileName: 'video' })).ok).toBe(false);
    expect(saveFile).not.toHaveBeenCalled();
    expect(discardFile).toHaveBeenCalledWith({ fileId: 'first' });
  });

  it('keeps bytes until native completion, then cleans up on cancellation', async () => {
    let complete!: () => void;
    saveFile.mockImplementation(
      () =>
        new Promise((resolve) => {
          complete = () => resolve({ ok: false, cancelled: true });
        }),
    );
    const pending = saveNativeFile({ blob: new Blob(['abc']), fileName: 'note' });
    await vi.waitFor(() => expect(saveFile).toHaveBeenCalledOnce());
    expect(discardFile).not.toHaveBeenCalled();
    complete();
    expect(await pending).toEqual({ ok: false, cancelled: true });
    expect(discardFile).toHaveBeenCalledWith({ fileId: 'temp-id' });
  });

  it('reports FileReader failures', async () => {
    vi.stubGlobal(
      'FileReader',
      class extends TestFileReader {
        override readAsDataURL() {
          this.onerror?.();
        }
      },
    );
    expect((await saveNativeFile({ blob: new Blob(['text']), fileName: 'file' })).ok).toBe(false);
    expect(saveFile).not.toHaveBeenCalled();
  });
});
