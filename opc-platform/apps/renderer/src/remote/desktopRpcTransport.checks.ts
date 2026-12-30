import assert from 'node:assert/strict';
import { IPC } from '@opc/shared/ipc';
import { encodeDesktopValue, decodeDesktopValue, SYSTEM_NOTIFICATION_EVENT } from '@opc/shared/desktopTransport';
import type { RemoteOpcBridge } from '../../../mobile/src/transport/remoteOpcBridge';
import { DesktopRpcTransport } from './desktopRpcTransport';
import { createRemoteDesktopBridge } from './createRemoteDesktopBridge';
import { canRunRemoteDesktop } from './remoteMode';

export async function runDesktopTransportChecks() {
  assert.equal(canRunRemoteDesktop({ phase: 'unpaired', tier: 'desktop', connectionEpoch: 0 }, null), false);
  assert.equal(canRunRemoteDesktop({ phase: 'connected', tier: 'standard', connectionEpoch: 1 }, 1), false);
  assert.equal(canRunRemoteDesktop({ phase: 'authenticating', tier: 'desktop', connectionEpoch: 1 }, 1), false);
  assert.equal(canRunRemoteDesktop({ phase: 'connected', tier: 'desktop', connectionEpoch: 2 }, 1), false);
  assert.equal(canRunRemoteDesktop({ phase: 'connected', tier: 'desktop', connectionEpoch: 2 }, 2), true);
  const calls: Array<{ method: string; params: unknown }> = [];
  let listener: ((value: unknown) => void) | undefined;
  let unsubscribed = 0;
  let response: unknown = encodeDesktopValue({ name: 'Server company' });
  let http = true;
  const fake = {
    call: async (method: string, params: unknown) => { calls.push({ method, params }); return method === 'docPreview.readAsset' ? { ok: true, base64: 'aGVsbG8=', mimeType: 'text/plain' } : response; },
    on: (_topic: string, callback: (value: unknown) => void) => { listener = callback; return () => { unsubscribed += 1; }; },
    getState: () => ({ activeEndpoint: { httpBaseUrl: http ? 'https://server.test' : null } }),
    resolveAssetUrl: (path: string) => `https://server.test${path}`,
    uploadAttachment: async (_file: File, name: string) => ({ id: name, path: '/server/upload/authorized', name }),
  } as unknown as RemoteOpcBridge;
  const rpc = new DesktopRpcTransport(fake);
  const company = await rpc.invoke(IPC.company.get);
  assert.deepEqual(company, { name: 'Server company' });
  assert.equal(calls[0]?.method, 'server.invoke');
  assert.deepEqual(calls[0]?.params, { channel: IPC.company.get, args: [] });
  const bytes = new Uint8Array([0, 1, 255]); response = encodeDesktopValue({ bytes });
  const decoded = await rpc.invoke<{ bytes: Uint8Array }>(IPC.company.update, undefined);
  assert.deepEqual(decoded.bytes, bytes);
  assert.deepEqual(decodeDesktopValue((calls[1]?.params as { args: unknown }).args), [undefined]);
  let event: unknown; const handler = (_event: undefined, payload: unknown) => { event = payload; };
  rpc.on(IPC.company.changedEvent, handler);
  listener?.({ channel: IPC.company.changedEvent, payload: encodeDesktopValue({ bytes }) });
  assert.deepEqual(event, { bytes });
  rpc.off(IPC.company.changedEvent, handler); assert.equal(unsubscribed, 1);
  const previous = calls.length;
  await assert.rejects(rpc.invoke(IPC.models.getKey, 'secret'), /不支持本机能力/);
  await assert.rejects(rpc.invoke(IPC.app.openLocalPath, 'C:/sensitive'), /不支持本机能力/);
  await assert.rejects(rpc.invoke(IPC.desktop.install), /不支持本机能力/);
  assert.equal(calls.length, previous);
  response = { ok: true, url: '/api/media/token?sig=secret', token: 'token' };
  const media = await rpc.invoke<{ url: string }>(IPC.chatMedia.register, { kind: 'image' });
  assert.equal(media.url, 'https://server.test/api/media/token?sig=secret');
  assert.equal(calls.at(-1)?.method, 'chatMedia.register');
  http = false; response = { ok: true, dataUrl: 'data:image/png;base64,AA==' };
  const relay = await rpc.invoke<{ url: string }>(IPC.chatMedia.register, { kind: 'image' });
  assert.equal(relay.url, 'data:image/png;base64,AA=='); assert.equal(calls.at(-1)?.method, 'chatMedia.read');
  response = { ok: true }; await rpc.invoke(IPC.chat.sendMessage, { text: 'hello', attachments: [] });
  assert.equal(calls.at(-1)?.method, 'chat.sendMessage');
  response = { ok: true, sessionId: 'doc1', docUrl: '/api/doc/asset/doc1?sig=signed', kind: 'text', canSaveAs: true };
  const document = await rpc.invoke<{ docUrl: string; canSaveAs: boolean }>(IPC.docPreview.openSession, { kind: 'staged', attachmentId: 'uploaded' });
  assert.ok(document.docUrl.startsWith('blob:')); assert.equal(document.canSaveAs, true);
  assert.equal(await (await fetch(document.docUrl)).text(), 'hello');
  await rpc.invoke(IPC.docPreview.closeSession, 'doc1'); await assert.rejects(fetch(document.docUrl));
  const uploaded = await rpc.uploadFiles([new File(['data'], 'my-file.txt')]);
  assert.equal(uploaded[0]?.path, '/server/upload/authorized');
  const localCalls: string[] = [];
  const local = { platform: 'win32', app: { getInfo: async () => { localCalls.push('info'); return {}; }, openExternal: async () => ({ ok: true }) }, window: { minimize: async () => { localCalls.push('minimize'); }, toggleMaximize: async () => true, close: async () => undefined } };
  const bridge = createRemoteDesktopBridge(rpc, local as unknown as Parameters<typeof createRemoteDesktopBridge>[1]);
  assert.equal('buddy' in bridge, false);
  assert.equal('buddy' in IPC, false);
  const cursor = { source: 'message' as const, beforeRowId: 42 };
  response = { artifacts: [], messages: [], nextCursor: null };
  assert.deepEqual(await bridge.artifacts.listLibrary(cursor), response);
  assert.deepEqual(calls.at(-1), { method: 'artifacts.listLibrary', params: { cursor } });
  await bridge.window.minimize(); await bridge.app.getInfo(); assert.deepEqual(localCalls, ['minimize', 'info']);
  let systemAlert: unknown;
  const stopAlerts = bridge.systemNotifications.onAlert((alert) => { systemAlert = alert; });
  listener?.({ channel: SYSTEM_NOTIFICATION_EVENT, payload: encodeDesktopValue({ id: 'watchdog:task-1', source: 'watchdog', category: 'error', title: '任务', body: '失败', createdAt: 1 }) });
  assert.deepEqual(systemAlert, { id: 'watchdog:task-1', source: 'watchdog', category: 'error', title: '任务', body: '失败', createdAt: 1 });
  stopAlerts();
  assert.throws(() => bridge.speech.pushAudio('session', bytes), /不支持实时音频流/);
  const localInvokes: Array<{ channel: string; args: unknown[] }> = [];
  let localListener: ((payload: unknown) => void) | undefined;
  const localIpc = {
    invoke: async (channel: string, ...args: unknown[]) => { localInvokes.push({ channel, args }); return channel === IPC.wallpaper.getCurrent ? { filename: 'wp.png' } : channel === IPC.app.getFavicon ? 'data:image/png;base64,AA==' : { ok: true }; },
    on: (_channel: string, listener: (payload: unknown) => void) => { localListener = listener; return () => { localListener = undefined; }; },
  };
  const localRpc = new DesktopRpcTransport(fake, { ...(local as object), ipc: localIpc } as unknown as ConstructorParameters<typeof DesktopRpcTransport>[1]);
  assert.deepEqual(await localRpc.invoke(IPC.wallpaper.getCurrent), { filename: 'wp.png' });
  assert.equal(await localRpc.invoke(IPC.app.getFavicon, 'github.com'), 'data:image/png;base64,AA==');
  assert.deepEqual(localInvokes.map(entry => entry.channel), [IPC.wallpaper.getCurrent, IPC.app.getFavicon]);
  response = encodeDesktopValue({ ok: true, fileName: 'report.pdf', dataBase64: 'aGVsbG8=' });
  const artifactSaved = await localRpc.invoke(IPC.artifacts.saveAs, 'task-1', 'report.pdf');
  assert.deepEqual(artifactSaved, { ok: true });
  assert.equal(localInvokes.at(-1)?.channel, 'file:saveAs');
  assert.deepEqual(localInvokes.at(-1)?.args[0], { defaultName: 'report.pdf', dataBase64: 'aGVsbG8=' });
  response = encodeDesktopValue({ ok: true, fileName: 'buddy-usage.csv', text: 'a,b', mimeType: 'text/csv' });
  assert.equal(await localRpc.invoke(IPC.usage.exportCsv, { startAt: 0, endAt: 1 }), true);
  assert.equal(localInvokes.at(-1)?.channel, 'file:saveAs');
  assert.deepEqual(localInvokes.at(-1)?.args[0], { defaultName: 'buddy-usage.csv', text: 'a,b', bom: true });
  await localRpc.invoke(IPC.app.openLocalPath, '/tmp/report.pdf');
  assert.equal(localInvokes.at(-1)?.channel, IPC.app.openLocalPath);
  assert.deepEqual(localInvokes.at(-1)?.args, ['/tmp/report.pdf']);
  let shortcutEvent: unknown;
  const shortcutHandler = (_event: undefined, payload: unknown) => { shortcutEvent = payload; };
  localRpc.on(IPC.shortcuts.changedEvent, shortcutHandler);
  localListener?.({ globalRegistered: true });
  assert.deepEqual(shortcutEvent, { globalRegistered: true });
  localRpc.off(IPC.shortcuts.changedEvent, shortcutHandler);
  assert.equal(localListener, undefined);
  await localRpc.invoke(IPC.desktop.install);
  assert.equal(localInvokes.at(-1)?.channel, IPC.desktop.install);
  localRpc.dispose();
  const capCalls: Array<{ method: string; params: unknown }> = [];
  let capEpoch = 1;
  const capChanged = new Map<string, () => void>();
  let pendingLocalResult: Promise<unknown> | undefined;
  let capListener: ((value: unknown) => void) | undefined;
  const capRemote = {
    call: async (method: string, params: unknown) => { capCalls.push({ method, params }); return { ok: true }; },
    on: (_topic: string, callback: (value: unknown) => void) => { capListener = callback; return () => { capListener = undefined; }; },
    getState: () => ({ connectionEpoch: capEpoch, activeEndpoint: { httpBaseUrl: 'https://server.test' } }),
    resolveAssetUrl: (path: string) => `https://server.test${path}`,
    uploadAttachment: async (_file: File, name: string) => ({ id: name, path: '/server/upload/authorized', name }),
  } as unknown as RemoteOpcBridge;
  const capLocalInvocations: Array<{ channel: string; args: unknown[] }> = [];
  const capLocal = {
    ...(local as object),
    ipc: {
      invoke: async (channel: string, ...args: unknown[]) => {
        capLocalInvocations.push({ channel, args });
        if (pendingLocalResult && channel === 'local-capability:invoke') return pendingLocalResult;
        return { ok: true, result: { opened: true, url: 'https://example.com/' } };
      },
      on: (channel: string, callback: () => void) => { capChanged.set(channel, callback); return () => { capChanged.delete(channel); }; },
    },
  } as unknown as ConstructorParameters<typeof DesktopRpcTransport>[1];
  const capRpc = new DesktopRpcTransport(capRemote, capLocal);
  const stopCapabilities = capRpc.startLocalCapabilities();
  const browserSession = { taskId: 'browser-task', sessionId: 'browser-session', expiresAt: Date.now() + 60_000 };
  assert.equal(capCalls.at(-1)?.method, 'localCapability.changed');
  capListener?.({
    channel: 'localCapability:request',
    payload: encodeDesktopValue({ requestId: 'req-1', capability: 'browser', action: 'open', args: { url: 'https://example.com' }, session: browserSession }),
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(capLocalInvocations.at(-1)?.channel, 'local-capability:invoke');
  assert.deepEqual(capLocalInvocations.at(-1)?.args[0], { capability: 'browser', action: 'open', args: { url: 'https://example.com' }, session: browserSession });
  assert.deepEqual(capCalls.at(-1), {
    method: 'localCapability.respond',
    params: { requestId: 'req-1', ok: true, result: { opened: true, url: 'https://example.com/' } },
  });
  capListener?.({
    channel: 'localCapability:request',
    payload: encodeDesktopValue({
      requestId: 'req-2',
      capability: 'browser',
      action: 'open',
      args: { url: 'https://example.com' },
      approved: true,
    }),
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(capLocalInvocations.at(-1)?.args[0], {
    capability: 'browser',
    action: 'open',
    args: { url: 'https://example.com' },
    approved: true,
  });
  capChanged.get('local-capabilities:changed')?.();
  assert.equal(capCalls.at(-1)?.method, 'localCapability.changed');
  capChanged.get(IPC.desktop.changedEvent)?.();
  assert.equal(capCalls.at(-1)?.method, 'localCapability.changed');
  capListener?.({
    channel: 'localCapability:request',
    payload: encodeDesktopValue({ requestId: 'desktop-1', capability: 'desktop', action: 'state' }),
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(capLocalInvocations.at(-1)?.args[0], { capability: 'desktop', action: 'state', args: {} });
  let finishLocal: (value: unknown) => void = () => {};
  pendingLocalResult = new Promise(resolve => { finishLocal = resolve; });
  capListener?.({
    channel: 'localCapability:request',
    payload: encodeDesktopValue({ requestId: 'desktop-old', capability: 'desktop', action: 'listApps' }),
  });
  const repliesBeforeReconnect = capCalls.length;
  const invocationsBeforeReconnect = capLocalInvocations.length;
  capEpoch = 2;
  finishLocal({ ok: true, result: [] });
  for (const changed of capChanged.values()) changed();
  capListener?.({
    channel: 'localCapability:request',
    payload: encodeDesktopValue({ requestId: 'stale', capability: 'desktop', action: 'listApps' }),
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(capCalls.length, repliesBeforeReconnect);
  assert.equal(capLocalInvocations.length, invocationsBeforeReconnect);
  stopCapabilities();
  assert.equal(capListener, undefined);
  assert.equal(capChanged.size, 0);
  assert.ok(capLocalInvocations.some(entry => entry.channel === 'local-capabilities:disconnect'));
  assert.equal(capLocalInvocations.at(-1)?.channel, 'desktop:disconnect');
  capRpc.dispose();
  rpc.dispose();
  return 'Desktop transport checks passed: RPC envelope, binary/undefined codec, events/unsubscribe, native refusal, signed media, relay media, attachment send routing, local window bridge, unsupported audio.';
}
