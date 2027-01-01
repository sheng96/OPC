import { IPC } from '@opc/shared/ipc';
import { describe, expect, it, vi } from 'vitest';
import type { RemoteOpcBridge } from '../../../mobile/src/transport/remoteOpcBridge';
import { DesktopRpcTransport } from './desktopRpcTransport';

function createTransport(httpBaseUrl: string | null) {
  const call = vi.fn(async (method: string) => {
    if (method === 'chatMedia.register') {
      return { ok: true, token: 'video-token', url: '/api/media/video-token' };
    }
    return { ok: true, offset: 0, totalBytes: 2, dataUrl: 'data:video/mp4;base64,AAE=' };
  });
  const bridge = {
    call,
    getState: () => ({ activeEndpoint: { httpBaseUrl }, connectionEpoch: 1 }),
    resolveAssetUrl: (path: string) => httpBaseUrl + path,
  } as unknown as RemoteOpcBridge;
  return { rpc: new DesktopRpcTransport(bridge), call };
}

describe('DesktopRpcTransport media', () => {
  it('传递幂等表情操作和指定消息查询参数', async () => {
    const { rpc, call } = createTransport('https://server.test');
    const reaction = { conversationId: 'c', messageId: 'm', emoji: '👍', active: true };
    await rpc.invoke(IPC.chat.setReaction, reaction);
    expect(call).toHaveBeenLastCalledWith('chat.setReaction', reaction);
    await rpc.invoke(IPC.chat.getMessages, 'c', ['m']);
    expect(call).toHaveBeenLastCalledWith('chat.getMessages', { conversationId: 'c', messageIds: ['m'] });
  });
  it('通过中继读取小封面，不下载原始视频', async () => {
    const { rpc, call } = createTransport(null);
    call.mockResolvedValueOnce({
      ok: true,
      thumbnailDataUrl: 'data:image/jpeg;base64,/9j/2Q==',
    } as never);
    expect(
      await rpc.invoke(IPC.chatMedia.register, { kind: 'video' }, { thumbnail: true }),
    ).toEqual({ ok: true, url: 'data:image/jpeg;base64,/9j/2Q==' });
    expect(call).toHaveBeenCalledExactlyOnceWith(
      'chatMedia.register',
      { kind: 'video', thumbnail: true },
      { timeoutMs: 35_000, connectionEpoch: 1 },
    );
  });

  it('旧服务端没有封面能力时保留占位，不把视频地址当作图片', async () => {
    const { rpc, call } = createTransport('https://server.test');
    expect(
      await rpc.invoke(IPC.chatMedia.register, { kind: 'video' }, { thumbnail: true }),
    ).toMatchObject({ ok: false });
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('passes a signed direct URL to the player', async () => {
    const { rpc, call } = createTransport('https://server.test');
    const result = await rpc.invoke(IPC.chatMedia.register, { kind: 'video' });
    expect(result).toMatchObject({ ok: true, url: 'https://server.test/api/media/video-token' });
    expect(call).toHaveBeenCalledTimes(1);
  });

  it.each([null, 'https://server.test'])(
    'reads a video Blob when direct playback is unavailable (%s)',
    async (httpBaseUrl) => {
    const { rpc, call } = createTransport(httpBaseUrl);
    const signal = new AbortController().signal;
    const { blob } = await rpc.invoke<{ ok: boolean; blob: Blob }>(
      IPC.chatMedia.register, { kind: 'video' }, { signal, preferBlob: !!httpBaseUrl },
    );
    expect(blob.type).toBe('video/mp4');
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(new Uint8Array([0, 1]));
    expect(call).toHaveBeenLastCalledWith(
      'chatMedia.read', { token: 'video-token', offset: 0 }, { connectionEpoch: 1, timeoutMs: 35_000 },
    );
  },
  );
});
