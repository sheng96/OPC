import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { CoreRpcRouter } from './coreRpcRouter';
import { RemoteEventHub } from './eventHub';

function makeRouter(
  speechOverrides: Record<string, unknown> = {},
  getBuddyAvatar?: ConstructorParameters<typeof CoreRpcRouter>[0]['getBuddyAvatar'],
  library?: ConstructorParameters<typeof CoreRpcRouter>[0]['library'],
) {
  const emitDeviceEvent = vi.fn();
  const owners = new Map<string, number | string>();
  const speech = {
    startStream: vi.fn(async (ownerId: number | string, _input: unknown, emit: (e: unknown) => void) => {
      owners.set('sess-1', ownerId);
      emit({ sessionId: 'sess-1', type: 'partial', itemId: 's1', text: 'hello' });
      return { ok: true, sessionId: 'sess-1', mode: 'realtime', sampleRate: 16000, model: 'test-asr' };
    }),
    getStreamOwnerId: vi.fn((sessionId: string) => owners.get(sessionId)),
    pushAudio: vi.fn(),
    stopStream: vi.fn(async () => ({ ok: true })),
    cancelStream: vi.fn(),
    ...speechOverrides,
  };

  const router = new CoreRpcRouter(
    {
      chat: {} as never,
      work: {} as never,
      threads: {} as never,
      schedules: {} as never,
      company: {} as never,
      getBuddyAvatar,
      library,
      speech: speech as never,
      workspaceRoot: '/tmp',
      getAppInfo: () => ({ name: 'Buddy', version: '0.1.0', platform: 'darwin' }) as never,
      startGoal: vi.fn() as never,
      signRemoteAssetPath: (p) => p,
      issueHttpToken: (dev) => ({ httpToken: `tok-${dev}`, expiresAt: Date.now() + 60_000 }),
      saveUploadedAttachment: (bytes, name, mimeType) => ({
        id: 'att-up-1',
        name,
        path: `/tmp/${name}`,
        size: bytes.length,
        ...(mimeType ? { mimeType } : {}),
        source: 'file',
        availability: 'available',
      }),
      emitDeviceEvent,
    },
    ['/tmp'],
  );

  return { router, speech, emitDeviceEvent };
}

it.each([true, false, undefined, 'true'])('文档下载选项仅接受布尔值 true 并沿用签名文件地址 %s', async (forDownload) => {
  const openSession = vi.fn().mockReturnValue({
    ok: true, sessionId: 'download', docUrl: 'opc-doc://asset/download',
  });
  const router = new CoreRpcRouter({
    docPreview: { openSession },
    signRemoteAssetPath: (path: string) => `${path}?signed`,
  } as never, []);
  const source = { kind: 'artifact', taskId: 't1', relPath: 'report.zip', forDownload };
  await expect(router.dispatch('docPreview.openSession', source, {
    deviceId: 'phone', deviceName: 'Phone', tier: 'standard',
  })).resolves.toMatchObject({ ok: true, docUrl: '/api/doc/asset/download?signed' });
  expect(openSession).toHaveBeenCalledWith(source, { forDownload: forDownload === true });
});

it('allows paired mobile and desktop devices to read the avatar without a separate write method', async () => {
  const image = { mimeType: 'image/webp', base64: 'QUJD' } as const;
  const getBuddyAvatar = vi.fn<() => typeof image | null>().mockReturnValue(null);
  const { router } = makeRouter({}, getBuddyAvatar);
  const phone = { deviceId: 'phone', deviceName: 'Phone', tier: 'standard' as const };
  const desktop = { deviceId: 'desktop', deviceName: 'Desktop', tier: 'desktop' as const };

  await expect(router.dispatch('avatar.get', {}, phone)).resolves.toBeNull();
  getBuddyAvatar.mockReturnValue(image);
  await expect(router.dispatch('avatar.get', {}, phone)).resolves.toEqual(image);
  await expect(router.dispatch('avatar.get', {}, desktop)).resolves.toEqual(image);
  await expect(router.dispatch('avatar.set', image, phone)).rejects.toThrow('无权调用');
  await expect(router.dispatch('avatar.set', image, desktop)).rejects.toThrow('无权调用');
});

it('电脑和手机使用同一产出库分页接口', async () => {
  const page = { artifacts: [], messages: [], nextCursor: null };
  const listPage = vi.fn().mockReturnValue(page);
  const { router } = makeRouter({}, undefined, { listPage });
  const cursor = { source: 'message', beforeRowId: 12 };
  for (const tier of ['standard', 'desktop'] as const) {
    const device = { deviceId: tier, deviceName: tier, tier };
    await expect(router.dispatch('artifacts.listLibrary', { cursor }, device)).resolves.toEqual(page);
    expect(listPage).toHaveBeenLastCalledWith(cursor);
  }
});

it('桌面能力回传携带认证设备身份，普通手机不能上报执行器状态', async () => {
  const onLocalCapabilityResponse = vi.fn();
  const onLocalCapabilityChanged = vi.fn();
  const router = new CoreRpcRouter({ onLocalCapabilityResponse, onLocalCapabilityChanged } as never, []);
  const desktop = { deviceId: 'pc', deviceName: 'PC', tier: 'desktop' as const };
  const phone = { deviceId: 'phone', deviceName: 'Phone', tier: 'standard' as const };
  const payload = { requestId: 'r1', ok: true, result: { ok: true } };
  await router.dispatch('localCapability.respond', payload, desktop);
  expect(onLocalCapabilityResponse).toHaveBeenCalledWith('r1', payload, desktop);
  await router.dispatch('localCapability.changed', {}, desktop);
  expect(onLocalCapabilityChanged).toHaveBeenCalledWith(desktop);
  await expect(router.dispatch('localCapability.changed', {}, phone)).rejects.toThrow('无权调用');
  await expect(router.dispatch('localCapability.respond', payload, phone)).rejects.toThrow('无权调用');
});

describe('CoreRpcRouter remote speech streaming', () => {
  it('routes speech.startStream events to the owning device and enforces stream ownership', async () => {
    const { router, speech, emitDeviceEvent } = makeRouter();
    const devA = { deviceId: 'dev-a', deviceName: 'Phone A', tier: 'standard' as const };
    const devB = { deviceId: 'dev-b', deviceName: 'Phone B', tier: 'standard' as const };

    const startRes = await router.dispatch('speech.startStream', { language: 'auto' }, devA);
    expect(startRes).toMatchObject({ ok: true, sessionId: 'sess-1', sampleRate: 16000 });
    expect(emitDeviceEvent).toHaveBeenCalledWith('dev-a', 'speech:stream', {
      sessionId: 'sess-1',
      type: 'partial',
      itemId: 's1',
      text: 'hello',
    });

    const pcmB64 = Buffer.from([10, 20, 30, 40]).toString('base64');
    await expect(
      router.dispatch('speech.pushAudio', { sessionId: 'sess-1', pcm16Base64: pcmB64 }, devB),
    ).resolves.toEqual({ ok: false });
    expect(speech.pushAudio).not.toHaveBeenCalled();

    await expect(
      router.dispatch('speech.pushAudio', { sessionId: 'sess-1', pcm16Base64: pcmB64 }, devA),
    ).resolves.toEqual({ ok: true });
    expect(speech.pushAudio).toHaveBeenCalledWith('sess-1', new Uint8Array([10, 20, 30, 40]));

    await expect(router.dispatch('speech.cancelStream', { sessionId: 'sess-1' }, devB)).resolves.toEqual({ ok: true });
    expect(speech.cancelStream).not.toHaveBeenCalled();

    await expect(router.dispatch('speech.stopStream', { sessionId: 'sess-1' }, devA)).resolves.toEqual({ ok: true });
    expect(speech.stopStream).toHaveBeenCalledWith('sess-1');
  });

  it('supports auth.refreshHttpToken, attachments.upload, and chatMedia.read for Relay/WebView fallback', async () => {
    const devA = { deviceId: 'dev-a', deviceName: 'Phone A', tier: 'standard' as const };
    const { router } = makeRouter();

    await expect(router.dispatch('auth.refreshHttpToken', {}, devA)).resolves.toMatchObject({
      httpToken: 'tok-dev-a',
    });

    const uploadRes = await router.dispatch(
      'attachments.upload',
      {
        name: 'note.md',
        mimeType: 'text/markdown',
        dataBase64: Buffer.from('# Hello', 'utf8').toString('base64'),
      },
      devA,
    );
    expect(uploadRes).toMatchObject({
      ok: true,
      attachment: {
        id: 'att-up-1',
        name: 'note.md',
        size: 7,
      },
    });

    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-media-read-'));
    try {
      const taskRel = path.join('tasks', 't1');
      const mediaFile = path.join(tmpRoot, taskRel, 'out.png');
      fs.mkdirSync(path.dirname(mediaFile), { recursive: true });
      const pngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
      fs.writeFileSync(mediaFile, pngBytes);
      const videoBytes = Buffer.alloc(13 * 1024 * 1024 + 19, 0x7f);
      for (let i = 0; i < videoBytes.length; i += 512 * 1024) videoBytes[i] = i / (512 * 1024);
      fs.writeFileSync(path.join(tmpRoot, taskRel, 'out.mp4'), videoBytes);

      const mediaRouter = new CoreRpcRouter(
        {
          chat: {} as never,
          work: {
            getTask: (id: string) =>
              id === 't1'
                ? {
                    id: 't1',
                    workspaceRelPath: taskRel,
                    artifacts: [
                      { id: 'a1', relPath: 'out.png', bytes: pngBytes.length, sha256: 'x' },
                      { id: 'a2', relPath: 'out.mp4', bytes: videoBytes.length, sha256: 'x' },
                    ],
                  }
                : undefined,
          } as never,
          threads: {} as never,
          schedules: {} as never,
          company: {} as never,
          speech: {} as never,
          workspaceRoot: tmpRoot,
          getAppInfo: () => ({ name: 'Buddy', version: '0.1.0', platform: 'darwin' }) as never,
          startGoal: vi.fn() as never,
          signRemoteAssetPath: (p) => p,
        },
        [tmpRoot],
      );

      const readRes = await mediaRouter.dispatch(
        'chatMedia.read',
        { kind: 'image', taskId: 't1', relPath: './out.png' },
        devA,
      );
      expect(readRes).toEqual({
        ok: true,
        mimeType: 'image/png',
        dataUrl: `data:image/png;base64,${pngBytes.toString('base64')}`,
      });

      const { token } = await mediaRouter.dispatch('chatMedia.register', {
        kind: 'video', taskId: 't1', relPath: 'out.mp4',
      }, devA) as { token: string };
      expect(token).toBeTruthy();
      const parts: Buffer[] = [];
      for (let offset = 0; offset < videoBytes.length;) {
        const part = await mediaRouter.dispatch('chatMedia.read', { token, offset }, devA) as {
          ok: boolean; dataUrl: string; mimeType: string; totalBytes: number; offset: number;
        };
        expect(part).toMatchObject({ ok: true, mimeType: 'video/mp4', totalBytes: videoBytes.length, offset });
        const bytes = Buffer.from(part.dataUrl.split(',')[1]!, 'base64');
        expect(bytes.length).toBe(Math.min(512 * 1024, videoBytes.length - offset));
        parts.push(bytes);
        offset += bytes.length;
      }
      expect(Buffer.concat(parts).equals(videoBytes)).toBe(true);
      for (const offset of [-1, 0.5, '0', videoBytes.length]) {
        await expect(mediaRouter.dispatch('chatMedia.read', { token, offset }, devA)).resolves.toMatchObject({ ok: false });
      }
      await expect(mediaRouter.dispatch('chatMedia.read', { token: 'unknown', offset: 0 }, devA)).resolves.toMatchObject({ ok: false });

      const docRouter = new CoreRpcRouter(
        {
          chat: {} as never,
          work: {} as never,
          threads: {} as never,
          schedules: {} as never,
          company: {} as never,
          speech: {} as never,
          workspaceRoot: tmpRoot,
          docPreview: {
            resolveProtocolFile: (id: string) =>
              id === 'doc-sess-1' ? { filePath: mediaFile, mimeType: 'image/png' } : undefined,
          } as never,
          getAppInfo: () => ({ name: 'Buddy', version: '0.1.0', platform: 'darwin' }) as never,
          startGoal: vi.fn() as never,
          signRemoteAssetPath: (p) => p,
        },
        [tmpRoot],
      );
      await expect(
        docRouter.dispatch('docPreview.readAsset', { sessionId: 'doc-sess-1' }, devA),
      ).resolves.toEqual({
        ok: true,
        mimeType: 'image/png',
        base64: pngBytes.toString('base64'),
      });
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('routes artifacts.delete and artifacts.deleteBatch with validation and trashFile support', async () => {
    const devA = { deviceId: 'dev-a', deviceName: 'Phone A', tier: 'standard' as const };
    const trashArtifactFile = vi.fn(async () => undefined);
    const deleteArtifacts = vi.fn(async (items: ReadonlyArray<{ taskId: string; relPath: string }>) => ({
      ok: true,
      deleted: items.length,
      failed: [],
    }));
    const router = new CoreRpcRouter(
      {
        chat: {} as never,
        work: { deleteArtifacts } as never,
        threads: {} as never,
        schedules: {} as never,
        company: {} as never,
        speech: {} as never,
        workspaceRoot: '/tmp',
        getAppInfo: () => ({ name: 'Buddy', version: '0.1.0', platform: 'darwin' }) as never,
        startGoal: vi.fn() as never,
        signRemoteAssetPath: (p) => p,
        trashArtifactFile,
      },
      ['/tmp'],
    );

    await expect(
      router.dispatch('artifacts.delete', { taskId: 't-1', relPath: 'out/report.pdf' }, devA),
    ).resolves.toEqual({ ok: true, trashed: true });
    expect(deleteArtifacts).toHaveBeenLastCalledWith(
      [{ taskId: 't-1', relPath: 'out/report.pdf' }],
      { trashFile: trashArtifactFile },
    );

    await expect(
      router.dispatch(
        'artifacts.deleteBatch',
        {
          items: [
            { taskId: 't-1', relPath: 'out/a.png' },
            { taskId: 't-2', relPath: 'out/b.pdf' },
          ],
        },
        devA,
      ),
    ).resolves.toEqual({ ok: true, deleted: 2, failed: [] });

    await expect(router.dispatch('artifacts.delete', { taskId: 123 }, devA)).rejects.toThrow(
      'artifacts.delete 参数非法',
    );
    await expect(
      router.dispatch('artifacts.deleteBatch', { items: [{ taskId: 't-1' }] }, devA),
    ).rejects.toThrow('artifacts.deleteBatch 条目格式非法');
  });

  it('deduplicates chat.sendMessage by clientMessageId and serves revision-aware chat.getSnapshot', async () => {
    const devA = { deviceId: 'dev-a', deviceName: 'Phone A', tier: 'standard' as const };
    const devB = { deviceId: 'dev-b', deviceName: 'Phone B', tier: 'standard' as const };
    const eventHub = new RemoteEventHub(0);
    const sendMessage = vi.fn();

    let snapshot = {
      agents: [],
      conversations: [
        {
          id: 'dm-router',
          title: '助手',
          kind: 'dm',
          memberIds: ['router'],
          lastMessage: '你好',
          timestamp: '10:00',
          messages: [
            { id: 'm1', kind: 'text', senderId: 'router', senderName: '助手', timestamp: '10:00', text: '你好' },
          ],
        },
      ],
      hasOlderMessagesByConversation: { 'dm-router': false },
      typingByConversation: {},
      activityByConversation: { 'dm-router': { phase: 'idle', updatedAt: 1 } },
    };

    const router = new CoreRpcRouter(
      {
        chat: {
          getSnapshot: () => snapshot,
          ensureAssistant: () => 'dm-router',
          sendMessage,
        } as never,
        work: {} as never,
        threads: {} as never,
        schedules: {} as never,
        company: {} as never,
        speech: {} as never,
        eventHub,
        workspaceRoot: '/tmp',
        getAppInfo: () => ({ name: 'Buddy', version: '0.1.0', platform: 'darwin' }) as never,
        startGoal: vi.fn() as never,
        signRemoteAssetPath: (p) => p,
      },
      ['/tmp'],
    );

    // 1. Idempotent chat.sendMessage per device
    await expect(
      router.dispatch(
        'chat.sendMessage',
        { conversationId: 'dm-router', text: '帮我查天气', clientMessageId: 'cmsg-1' },
        devA,
      ),
    ).resolves.toEqual({ ok: true });
    await expect(
      router.dispatch(
        'chat.sendMessage',
        { conversationId: 'dm-router', text: '帮我查天气', clientMessageId: 'cmsg-1' },
        devA,
      ),
    ).resolves.toEqual({ ok: true, deduplicated: true });
    // Another device using the same id string is scoped independently.
    await expect(
      router.dispatch(
        'chat.sendMessage',
        { conversationId: 'dm-router', text: '帮我查天气', clientMessageId: 'cmsg-1' },
        devB,
      ),
    ).resolves.toEqual({ ok: true });
    expect(sendMessage).toHaveBeenCalledTimes(2);

    // 2. Revision-aware chat.getSnapshot: full -> unchanged -> deltas
    eventHub.publish('chat:snapshot', snapshot);
    const fullRes = (await router.dispatch('chat.getSnapshot', { knownRev: 0 }, devA)) as {
      mode: string;
      rev: number;
      snapshot?: unknown;
    };
    expect(fullRes.mode).toBe('full');
    expect(fullRes.rev).toBe(1);

    const unchangedRes = (await router.dispatch('chat.getSnapshot', { knownRev: fullRes.rev }, devA)) as {
      mode: string;
      rev: number;
    };
    expect(unchangedRes).toEqual({ mode: 'unchanged', rev: 1 });

    // Append a streaming delta while phone is roaming.
    snapshot = {
      ...snapshot,
      conversations: [
        {
          ...snapshot.conversations[0]!,
          lastMessage: '助手: 你好世界',
          messages: [
            {
              ...snapshot.conversations[0]!.messages[0]!,
              text: '你好世界',
            },
          ],
        },
      ],
    };
    eventHub.publish('chat:snapshot', snapshot);

    const deltaRes = (await router.dispatch('chat.getSnapshot', { knownRev: 1 }, devA)) as {
      mode: string;
      rev: number;
      deltas?: Array<{ conversation?: { textAppend?: { delta: string } } }>;
    };
    expect(deltaRes.mode).toBe('deltas');
    expect(deltaRes.rev).toBe(2);
    expect(deltaRes.deltas?.[0]?.conversation?.textAppend?.delta).toBe('世界');

    // Legacy call without `knownRev` still returns plain ChatSnapshot.
    const legacy = await router.dispatch('chat.getSnapshot', {}, devA);
    expect(legacy).toEqual(snapshot);
    eventHub.dispose();
  });
});
