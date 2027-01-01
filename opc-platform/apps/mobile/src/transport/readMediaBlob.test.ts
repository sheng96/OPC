import { MEDIA_CHUNK_BYTES } from '@opc/shared/mediaFormats';
import { describe, expect, it, vi } from 'vitest';
import { readMediaBlob } from './readMediaBlob';

const dataUrl = (bytes: Buffer) => 'data:video/mp4;base64,' + bytes.toString('base64');

function makeBridge() {
  const call = vi.fn();
  return { call, getState: vi.fn().mockReturnValue({ connectionEpoch: 5 }) };
}

describe("readMediaBlob", () => {
  it("分段读取报告进度，整体超时或取消会结束等待", async () => {
    const bridge = makeBridge();
    const progress = vi.fn();
    bridge.call.mockResolvedValue({
      ok: true,
      offset: 0,
      totalBytes: 2,
      dataUrl: dataUrl(Buffer.from("ab")),
    });
    await readMediaBlob(
      bridge,
      "progress",
      "video",
      new AbortController().signal,
      { onProgress: progress },
    );
    expect(progress).toHaveBeenLastCalledWith({
      loadedBytes: 2,
      totalBytes: 2,
    });
    bridge.call.mockImplementation(() => new Promise(() => undefined));
    await expect(
      readMediaBlob(bridge, "timeout", "video", new AbortController().signal, {
        timeoutMs: 10,
      }),
    ).rejects.toThrow("超时");
    const controller = new AbortController();
    const pending = readMediaBlob(bridge, "cancel", "video", controller.signal);
    controller.abort();
    await expect(pending).rejects.toHaveProperty("name", "AbortError");
  });
  it("assembles consecutive parts into a Blob with the media MIME type", async () => {
    const bridge = makeBridge();
    const first = Buffer.alloc(MEDIA_CHUNK_BYTES, 2);
    const last = Buffer.from([8, 3]);
    const totalBytes = first.length + last.length;
    bridge.call
      .mockResolvedValueOnce({ ok: true, offset: 0, totalBytes, dataUrl: dataUrl(first) })
      .mockResolvedValueOnce({ ok: true, offset: first.length, totalBytes, dataUrl: dataUrl(last) });
    const blob = await readMediaBlob(bridge, 'media-token', 'video', new AbortController().signal);
    expect(blob.type).toBe('video/mp4');
    expect(Buffer.from(await blob.arrayBuffer()).equals(Buffer.concat([first, last]))).toBe(true);
    expect(bridge.call).toHaveBeenLastCalledWith(
      'chatMedia.read', { token: 'media-token', offset: MEDIA_CHUNK_BYTES },
      { timeoutMs: 35_000, connectionEpoch: 5 },
    );
  });

  it("accepts a legacy server response without range metadata", async () => {
    const bridge = makeBridge();
    bridge.call.mockResolvedValue({ ok: true, dataUrl: dataUrl(Buffer.from('video')) });
    const blob = await readMediaBlob(bridge, 'legacy', 'video', new AbortController().signal);
    expect(await blob.text()).toBe('video');
    expect(bridge.call).toHaveBeenCalledTimes(1);
  });

  it("rejects inconsistent offsets, lengths, and media types", async () => {
    const bridge = makeBridge();
    const data = dataUrl(Buffer.alloc(5));
    const signal = new AbortController().signal;
    for (const result of [
      { offset: 1, totalBytes: 5, dataUrl: data },
      { offset: 0, totalBytes: 6, dataUrl: data },
      { offset: 0, totalBytes: 5, dataUrl: data.replace('video/mp4', 'audio/mp4') },
    ]) {
      bridge.call.mockResolvedValueOnce({ ok: true, ...result });
      await expect(readMediaBlob(bridge, 'token', 'video', signal)).rejects.toThrow('媒体');
    }
    expect(bridge.call).toHaveBeenCalledTimes(3);
  });

  it("stops issuing requests when the preview closes during a read", async () => {
    const bridge = makeBridge();
    const controller = new AbortController();
    bridge.call.mockImplementation(async () => {
      controller.abort();
      return { ok: true, offset: 0, totalBytes: 1, dataUrl: dataUrl(Buffer.from('a')) };
    });
    await expect(readMediaBlob(bridge, 'token', 'video', controller.signal)).rejects.toHaveProperty('name', 'AbortError');
    expect(bridge.call).toHaveBeenCalledTimes(1);
  });
});
