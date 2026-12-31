import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { rolldown } from 'rolldown';
import { encodeDesktopValue, decodeDesktopValue } from '../../packages/shared/src/desktopTransport.ts';
import { findRouterModelRequest, isRouterModelRequest } from './smokeRequests.mjs';
import { BUDDY_AVATAR_ANIMATION_KEYS, parseBuddyAvatarImage } from '../../packages/shared/src/buddyAvatar.ts';

const bundle = await rolldown({ input: 'apps/mobile/src/transport/remoteOpcBridge.ts', platform: 'node' });
await bundle.write({ file: 'services/server/dist/client-test.mjs', format: 'es', codeSplitting: false });
await bundle.close();
const { RemoteOpcBridge } = await import('./dist/client-test.mjs');
const storage = new Map();
globalThis.localStorage = { getItem: (k) => storage.get(k), setItem: (k, v) => storage.set(k, v) };
const dir = mkdtempSync(path.join(tmpdir(), 'buddy-server-'));
const client = new RemoteOpcBridge();
const extraClients = [];
const host = '127.0.0.1';
const socket = createServer().listen(0, host);
await once(socket, 'listening');
const port = socket.address().port;
socket.close();
const base = `http://${host}:${port}`;
const key = randomBytes(32).toString('hex');
let requests = 0;
const modelBodies = [];
const avatarPng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j5n0AAAAASUVORK5CYII=';
const animatedAvatarSmoke = process.env.BUDDY_SMOKE_ANIMATED_AVATAR === '1';
const avatarPrompt = '请用 AVATAR_SMOKE_TEST 小狐狸替换 Buddy 的头像';
const afterAvatarPrompt = '请回复 AFTER_AVATAR_OK_TEST_REQUEST';
const stopReplyGoal = 'STOP_REPLY_WORKER 等待用户停止';
const stopReplyCorrection = 'STOP_REPLY_FIRST 我说的是自然微动，你理解错了';
const stopReplyQuestion = 'STOP_REPLY_SECOND 先不要做，你先告诉我你理解的是什么';
const stopReplyAnswer = '我理解的是保持构图不变，只让脸部自然微动。';
const stopReplyThread = Promise.withResolvers();
let stopReplyWorkerStarted = false;
let stopReplyToolResult;
const avatarToolStages = [];
let imageRequests = 0;
let videoRequests = 0;
let memoryResponseGate = null;
let heldMemoryRequests = 0;
const mock = createServer(async (req, res) => {
  if (animatedAvatarSmoke && req.url?.startsWith('/avatar-clips/')) {
    const clip = req.url.slice('/avatar-clips/'.length).replace('.mp4', '');
    if (!BUDDY_AVATAR_ANIMATION_KEYS.includes(clip)) return res.writeHead(404).end();
    res.writeHead(200, { 'Content-Type': 'video/mp4' });
    return res.end(readFileSync(new URL('../../vedios/' + clip + '.mp4', import.meta.url)));
  }
  if (req.headers.authorization !== 'Bearer server-test' && !(animatedAvatarSmoke && req.headers.authorization === 'Key server-test')) return res.writeHead(400).end();
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks).toString());
  if (animatedAvatarSmoke && req.url === '/v1/avatar-motion') {
    const clip = BUDDY_AVATAR_ANIMATION_KEYS[videoRequests++];
    assert.ok(clip);
    assert.equal(body.image_url, 'data:image/png;base64,' + avatarPng);
    assert.equal(body.generate_audio, false);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ video: { url: 'http://' + host + ':' + mock.address().port + '/avatar-clips/' + clip + '.mp4' } }));
  }
  if (req.url === '/v1/images/generations') {
    imageRequests++;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ data: [{ b64_json: avatarPng }] }));
    return;
  }
  if (req.url !== '/v1/chat/completions') return res.writeHead(400).end();
  modelBodies.push(body);
  const routerRequest = isRouterModelRequest(body);
  if (routerRequest) requests++;
  if (!routerRequest && !stopReplyWorkerStarted && body.tools?.length && JSON.stringify(body.messages).includes(stopReplyGoal)) {
    stopReplyWorkerStarted = true;
    // 保持任务运行，直到用户停止它。
    await once(res, 'close');
    return;
  }
  if (!routerRequest && memoryResponseGate) {
    heldMemoryRequests++;
    await memoryResponseGate.promise;
  }
  const last = routerRequest ? body.messages.at(-1) : null;
  const toolNames = body.tools?.map(tool => tool.function?.name) ?? [];
  const avatarToolOffered = toolNames.includes('set_buddy_avatar');
  const toolReply = (id, name, args) => [[{
    role: 'assistant', tool_calls: [{ index: 0, id, type: 'function', function: { name, arguments: JSON.stringify(args) } }],
  }, null], [{}, 'tool_calls']];
  let reply = [[{ role: 'assistant', content: routerRequest ? 'SERVER_OK' : '{}' }, null], [{}, 'stop']];
  const userInput = last?.role === 'user' ? JSON.stringify(last) : '';
  if (!stopReplyToolResult && userInput.includes(stopReplyQuestion)) {
    reply = toolReply('call_stop_reply', 'abort_line', { thread_id: await stopReplyThread.promise, reason: '用户要求先停止' });
  } else if (!stopReplyToolResult && userInput.includes(stopReplyCorrection)) {
    // 让第一条消息确定进入模型，再由第二条消息打断并合并重试。
    await once(res, 'close');
    return;
  } else if (!stopReplyWorkerStarted && userInput.includes(stopReplyGoal)) {
    reply = toolReply('call_stop_reply_open', 'open_line_of_work', {
      thread_id: await stopReplyThread.promise,
      contract: { objective: stopReplyGoal, deliverable: '文字结论' },
    });
  } else if (last?.role === 'tool' && last.tool_call_id === 'call_stop_reply') {
    stopReplyToolResult = last.content;
    reply = [[{ role: 'assistant', content: stopReplyAnswer }, null], [{}, 'stop']];
  } else if (last?.role === 'user' && JSON.stringify(last).includes(avatarPrompt)) {
    avatarToolStages.push({ stage: 'search', avatarToolOffered });
    if (toolNames.includes('tool_search')) {
      reply = toolReply('call_avatar_search', 'tool_search', { query: 'buddy avatar' });
    }
  } else if (last?.role === 'tool' && last.tool_call_id === 'call_avatar_search') {
    avatarToolStages.push({ stage: 'generate', avatarToolOffered });
    if (avatarToolOffered) {
      reply = toolReply('call_avatar', 'set_buddy_avatar', { description: 'AVATAR_SMOKE_TEST 小狐狸' });
    }
  } else if (last?.role === 'tool' && last.tool_call_id === 'call_avatar') {
    avatarToolResult = last.content;
    reply = [[{ role: 'assistant', content: 'AVATAR_UPDATED' }, null], [{}, 'stop']];
  } else if (last?.role === 'user' && JSON.stringify(last).includes(afterAvatarPrompt)) {
    avatarToolStages.push({ stage: 'after', avatarToolOffered });
    reply = [[{ role: 'assistant', content: 'AFTER_AVATAR_OK' }, null], [{}, 'stop']];
  } else if (last?.role === 'user' && JSON.stringify(last).includes('SERVER_OK_TEST_REQUEST')) {
    avatarToolStages.push({ stage: 'before', avatarToolOffered });
  }
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  for (const [delta, finish_reason] of reply) {
    const chunk = { id: 'test', object: 'chat.completion.chunk', model: 'server-model', created: 1, choices: [{ index: 0, delta, finish_reason }] };
    res.write(`data: ${JSON.stringify(chunk)}\n\n`);
  }
  res.end('data: [DONE]\n\n');
}).listen(0, host);
await once(mock, 'listening');
let child;
let avatarToolResult;
async function waitFor(check, label, timeout = 15000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    if (child.exitCode !== null) throw new Error(`Backend exited with ${child.exitCode}`);
    const result = await check();
    if (result) return result;
    await delay(100);
  }
  throw new Error(`Timed out: ${label} (model calls: ${requests})`);
}
async function start(withModel = true) {
  const template = Object.fromEntries(readFileSync(new URL('./.env.example', import.meta.url), 'utf8')
    .split(/\r?\n/).filter(line => line.startsWith('BUDDY_')).map(line => line.split('=')));
  child = spawn(process.execPath, ['services/server/dist/server.mjs'], { stdio: 'inherit', env: {
    ...process.env, ...template, TMPDIR: dir, TMP: dir, TEMP: dir, BUDDY_DATA_DIR: dir, BUDDY_MASTER_KEY: key,
    BUDDY_LOOPBACK: '1', BUDDY_PORT: String(port), BUDDY_URLS: base,
    ...(withModel ? { BUDDY_MODEL: 'server-model', BUDDY_API_KEY: 'server-test', BUDDY_BASE_URL: 'http://' + host + ':' + mock.address().port + '/v1' } : {}),
  } });
  return waitFor(() => fetch(`${base}/api/health`).then((r) => r.json()).catch(() => null), 'health');
}
async function stop() {
  if (child && child.exitCode === null && !child.signalCode) {
    const exit = once(child, 'exit');
    child.kill();
    await exit;
  }
}
async function admin(command) {
  const info = JSON.parse(readFileSync(path.join(dir, 'buddy-admin.json'), 'utf8'));
  const res = await fetch(`http://${host}:${info.port}/${command}`, {
    method: 'POST', headers: { Authorization: `Bearer ${info.token}` },
  });
  assert.equal(res.status, 200);
  return res.json();
}
try {
  const health = await start(false);
  assert.equal(health.ok, true);
  await stop();
  assert.equal((await start()).hostId, health.hostId);
  const { manualCode } = await admin('pair');
  const pairing = client.pairWithHost({ manualEndpointUrl: base, deviceName: 'Android Phone', manualCode, platform: 'android' });
  const request = await waitFor(async () => (await admin('list')).pendingPairings[0], 'pending request');
  assert.equal(request.deviceName, 'Android Phone');
  assert.equal(request.platform, 'android');
  assert.ok((await admin(`approve/${request.requestId}/standard`)).ok);
  const paired = await pairing;
  await client.waitUntilConnected();
  assert.equal(paired.hostId, health.hostId);
  assert.equal((await client.call('app.getInfo')).name, 'Buddy Server');
  assert.deepEqual(await client.call('router.listSchedules'), []);
  const schedule = await client.call('router.createSchedule', {
    title: '提醒', instruction: '检查状态', timezone: 'UTC', rule: { kind: 'once', at: Date.now() + 120_000 },
  });
  const uploaded = await client.uploadAttachment(new Blob(['test']), 'demo.txt', 'text/plain');
  assert.equal(uploaded.size, 4);
  assert.equal(uploaded.name, 'demo.txt');
  assert.ok((await client.call('chat.sendMessage', { text: '请回复 SERVER_OK_TEST_REQUEST' })).ok);
  await waitFor(async () => JSON.stringify(await client.call('chat.getSnapshot')).includes('SERVER_OK"'), 'model reply');
  assert.ok(requests > 0);
  const home = new RemoteOpcBridge();
  const office = new RemoteOpcBridge();
  extraClients.push(home, office);
  const invoke = async (remote, channel, ...args) => decodeDesktopValue(await remote.call("server.invoke", { channel, args: encodeDesktopValue(args) }));
  async function pairDesktop(remote, name) {
    storage.clear();
    const { manualCode } = await admin("pair");
    const pairing = remote.pairWithHost({ manualEndpointUrl: base, deviceName: name, manualCode, platform: 'desktop' });
    const request = await waitFor(async () => (await admin("list")).pendingPairings.find(p => p.deviceName === name), name);
    assert.ok((await admin(`approve/${request.requestId}/desktop`)).ok);
    const paired = await pairing; await remote.waitUntilConnected();
    return { paired, identity: JSON.parse(storage.get("buddy.mobile.device_identity.v1")) };
  }
  const mobileIdentity = JSON.parse(storage.get("buddy.mobile.device_identity.v1"));
  const homeHost = await pairDesktop(home, "Home PC");
  const officeHost = await pairDesktop(office, "Office PC");
  const alternate = base.replace('127.0.0.1', 'localhost');
  await office.changeServerAddress(alternate);
  await office.waitUntilConnected();
  assert.equal(office.getState().activeEndpoint.httpBaseUrl, alternate);
  const savedOffice = JSON.parse(storage.get('buddy.mobile.paired_host.v1'));
  assert.equal(savedOffice.preferredUrl, alternate);
  await assert.rejects(office.changeServerAddress('http://127.0.0.1:1'), /已保留原地址/);
  assert.equal(office.getState().activeEndpoint.httpBaseUrl, alternate);
  assert.deepEqual(JSON.parse(storage.get('buddy.mobile.paired_host.v1')), savedOffice);
  assert.ok(savedOffice.endpoints.some(endpoint => endpoint.url === alternate));
  assert.ok(savedOffice.endpoints.some(endpoint => endpoint.url === base));
  assert.equal(home.getState().activeEndpoint.httpBaseUrl, base);
  const desktopEvents = []; const mobileEvents = [];
  office.on("server:event", event => desktopEvents.push(event));
  client.on("server:event", event => mobileEvents.push(event));
  assert.equal((await invoke(home, "company:update", { userName: "Shared user" })).userName, "Shared user");
  assert.equal((await invoke(office, "company:get")).userName, "Shared user");
  assert.equal((await client.call("company.get")).userName, "Shared user");
  await waitFor(() => desktopEvents.some(e=>e.channel==="company:changed"), "desktop shared event");
  assert.equal(mobileEvents.length, 0);
  await assert.rejects(client.call("server.invoke", { channel: "company:get", args: [] }));
  await invoke(home, "chat:sendMessage", { conversationId: (await home.call("chat.ensureAssistant")), text: "Home message" });
  await waitFor(async () => JSON.stringify(await invoke(office, "chat:getSnapshot")).includes("Home message"), "office shared chat");
  assert.ok(JSON.stringify(await client.call("chat.getSnapshot")).includes("Home message"));
  assert.equal(await client.call('avatar.get'), null);
  const imageProvider = 'avatar-smoke';
  const imageModel = 'gpt-image-1';
  await invoke(home, 'models:saveProvider', {
    id: imageProvider, name: 'Avatar smoke', baseUrl: 'http://' + host + ':' + mock.address().port + '/v1',
    api: 'openai-images', isCustom: true, apiKey: 'server-test', apiKeyScope: 'image',
  });
  await invoke(home, 'models:setModels', imageProvider, [
    { id: imageModel, name: 'Avatar smoke', api: 'openai-images', capability: 'image', imageEnabled: true },
  ]);
  await invoke(home, 'models:setDefault', 'image', { providerId: imageProvider, modelId: imageModel });
  if (animatedAvatarSmoke) {
    const providerId = 'avatar-video-smoke';
    await invoke(home, 'models:saveProvider', {
      id: providerId, name: 'Avatar animation smoke', baseUrl: 'http://' + host + ':' + mock.address().port + '/v1',
      api: 'fal-queue', isCustom: true, apiKey: 'server-test', apiKeyScope: 'video',
    });
    await invoke(home, 'models:setModels', providerId, [
      { id: 'avatar-motion', name: 'Avatar animation smoke', api: 'fal-queue', capability: 'video', videoEnabled: true },
    ]);
    await invoke(home, 'models:setDefault', 'video', { providerId, modelId: 'avatar-motion' });
  }
  let mobileAvatarChanged = false;
  let desktopAvatarChanged = false;
  client.on('avatar:changed', () => { mobileAvatarChanged = true; });
  office.on('avatar:changed', () => { desktopAvatarChanged = true; });
  assert.ok((await client.call('chat.sendMessage', { text: avatarPrompt })).ok);
  await waitFor(() => {
    if (avatarToolResult && !(mobileAvatarChanged && desktopAvatarChanged)) {
      const result = JSON.stringify(avatarToolResult);
      assert.match(result, /已经生成并应用成功/, `头像生成失败（图像请求 ${imageRequests} 次，视频请求 ${videoRequests} 次）`);
    }
    return mobileAvatarChanged && desktopAvatarChanged;
  }, 'shared avatar update', animatedAvatarSmoke ? 120000 : 15000);
  assert.equal(imageRequests, 1);
  const avatar = await client.call('avatar.get');
  if (animatedAvatarSmoke) {
    assert.equal(videoRequests, 6);
    assert.ok(parseBuddyAvatarImage(avatar));
    assert.deepEqual(Object.keys(avatar.animations), [...BUDDY_AVATAR_ANIMATION_KEYS]);
    assert.equal(avatar.base64, avatarPng);
    const expectedDurations = { idle: 10000, thinking: 10000, working: 10000, waiting_user: 4000, completed: 10000, error: 7917 };
    for (const key of BUDDY_AVATAR_ANIMATION_KEYS) {
      const bytes = Buffer.from(avatar.animations[key].base64, 'base64');
      let frames = 0;
      let duration = 0;
      for (let offset = 12; offset + 8 <= bytes.length;) {
        const size = bytes.readUInt32LE(offset + 4);
        if (bytes.toString('ascii', offset, offset + 4) === 'ANMF') {
          frames++;
          duration += bytes.readUIntLE(offset + 20, 3);
        }
        offset += 8 + size + size % 2;
      }
      // 防止转码重新降到 12 帧或固定截短原始动作。
      assert.ok(Math.abs(duration - expectedDurations[key]) < 50, key + ' preserves source duration');
      assert.ok(frames >= expectedDurations[key] / 1000 * 20, key + ' preserves smooth motion');
    }
  } else {
    assert.equal(videoRequests, 0);
    assert.deepEqual(avatar, { mimeType: 'image/png', base64: avatarPng });
  }
  assert.deepEqual(await client.call('avatar.get'), avatar);
  assert.deepEqual(await office.call('avatar.get'), avatar);
  await waitFor(async () => JSON.stringify(await client.call('chat.getSnapshot')).includes('AVATAR_UPDATED"'), 'avatar reply');
  assert.match(JSON.stringify(avatarToolResult), animatedAvatarSmoke ? /六种状态的角色动画已经生成并应用成功/ : /没有可用的图生视频模型.*静态头像已经生成并应用成功/);
  assert.ok((await client.call('chat.sendMessage', { text: afterAvatarPrompt })).ok);
  await waitFor(async () => JSON.stringify(await client.call('chat.getSnapshot')).includes('AFTER_AVATAR_OK"'), 'chat after avatar update');
  assert.deepEqual(avatarToolStages, [
    { stage: 'before', avatarToolOffered: false },
    { stage: 'search', avatarToolOffered: false },
    { stage: 'generate', avatarToolOffered: true },
    { stage: 'after', avatarToolOffered: false },
  ]);
  assert.equal(imageRequests, 1);
  assert.equal(client.getState().capabilities.messageReactions, true);
  const conversationId = await client.call('chat.ensureAssistant');
  const feedbackSnapshot = await client.call('chat.getSnapshot');
  const feedbackSource = feedbackSnapshot.conversations.find(c => c.id === conversationId).messages.find(m => m.text === 'Home message');
  assert.ok(feedbackSource);
  const feedbackEvents = [];
  client.on('chat:messageUpdated', update => feedbackEvents.push(update));
  const beforeReactionRequests = requests;
  const reactionInput = { conversationId, messageId: feedbackSource.id, emoji: '👍', active: true };
  const addedReaction = await invoke(home, 'chat:setReaction', reactionInput);
  assert.equal(addedReaction.ok, true);
  assert.deepEqual(await client.call('chat.setReaction', reactionInput), addedReaction);
  await waitFor(() => feedbackEvents.some(event => event.message.id === feedbackSource.id), 'mobile reaction notification');
  await waitFor(() => desktopEvents.some(event => event.channel === 'chat:messageUpdated'), 'desktop reaction notification');
  const [refreshedFeedback] = await invoke(office, 'chat:getMessages', conversationId, [feedbackSource.id]);
  assert.deepEqual(refreshedFeedback.reactions, [{ emoji: '👍', actor: 'user', createdAt: addedReaction.message.reactions[0].createdAt }]);
  assert.equal(refreshedFeedback.reactionVersion, 1);
  const removedReaction = await client.call('chat.setReaction', { ...reactionInput, active: false });
  assert.equal(removedReaction.ok, true);
  assert.equal(removedReaction.message.reactionVersion, 2);
  assert.equal(removedReaction.message.reactions, undefined);
  assert.equal(requests, beforeReactionRequests);
  const feedbackQuote = { actor: 'user', messageId: feedbackSource.id, sourceLabel: '我' };
  assert.ok((await client.call('chat.sendMessage', { conversationId, text: '> Home message\n\n引用回复测试', quoteMeta: feedbackQuote })).ok);
  await waitFor(async () => (await client.call('chat.getSnapshot')).conversations[0].messages.at(-1)?.text === 'SERVER_OK', 'quoted reply');
  const quotedFeedback = (await invoke(office, 'chat:getSnapshot')).conversations[0].messages.find(message => message.text === '> Home message\n\n引用回复测试');
  assert.deepEqual(quotedFeedback.quoteMeta, feedbackQuote);
  async function sendCachePrompt(text) {
    await waitFor(async () => !(await client.call('chat.getContextStats')).busy, 'router idle before cache test');
    const start = modelBodies.length;
    assert.ok((await client.call('chat.sendMessage', { conversationId, text })).ok);
    // 后台记忆整理也会引用测试文字，必须按 Router 工具目录识别当前会话请求。
    const body = await waitFor(() => findRouterModelRequest(modelBodies, start, text), 'cache model request');
    await waitFor(async () => !(await client.call('chat.getContextStats')).busy, 'router idle after cache test');
    return body;
  }
  const firstCache = await sendCachePrompt('CACHE_PREFIX_ONE');
  const secondCache = await sendCachePrompt('CACHE_PREFIX_TWO');
  assert.deepEqual(secondCache.messages.slice(0, firstCache.messages.length), firstCache.messages);
  assert.ok(!JSON.stringify(secondCache.messages.at(-1)).includes('会话初始上下文'));
  assert.ok(!JSON.stringify(secondCache.messages.at(-1)).includes('[上下文更新]'));
  const preferences = await invoke(home, 'company:get');
  await invoke(home, 'company:update', { replyInstructions: 'CACHE_REPLY_PREFERENCE' });
  // 覆盖后台记忆整理已启动的时序，避免较快的本机运行掩盖 CI 上的请求交错。
  await delay(5_100);
  const changedCache = await sendCachePrompt('CACHE_PREFIX_CHANGED');
  assert.deepEqual(changedCache.messages[0], secondCache.messages[0]);
  assert.ok(JSON.stringify(changedCache.messages.at(-1)).includes('CACHE_REPLY_PREFERENCE'));
  assert.ok(JSON.stringify(changedCache.messages.at(-1)).includes('[上下文更新]'));
  await invoke(home, 'company:update', { replyInstructions: preferences.replyInstructions });
  const clearedCache = await sendCachePrompt('CACHE_PREFIX_CLEARED');
  assert.ok(JSON.stringify(clearedCache.messages.at(-1)).includes('[上下文更新]'));
  assert.ok(!JSON.stringify(clearedCache.messages.at(-1)).includes('CACHE_REPLY_PREFERENCE'));
  for (const channel of ["models:list", "billing:get", "usage:report", "memory:listDocs", "skills:list", "capabilities:list", "mcp:list"]) {
    await invoke(home, channel, ... (channel==="usage:report" ? [{ startAt: Date.now() - 86400000, endAt: Date.now() + 1000, timezone: "UTC" }] : []));
  }
  const capabilitiesView = await invoke(home, "capabilities:list");
  assert.ok(JSON.stringify(capabilitiesView).includes("local_browser_open"));
  const usageExport = await invoke(home, "usage:exportCsv", { startAt: Date.now() - 86400000, endAt: Date.now() + 1000, timezone: "UTC" });
  assert.equal(usageExport.ok, true);
  assert.equal(usageExport.fileName, "buddy-usage.csv");
  assert.ok(usageExport.text.includes("时间"));
  await invoke(home, "models:setThinking", "low");
  assert.equal(await invoke(office, "models:getThinking"), "low");
  await assert.rejects(invoke(home, "models:getKey", "buddy-server"));
  await assert.rejects(invoke(home, "chat:sendMessage", { conversationId: await home.call("chat.ensureAssistant"), text: "bad path", attachments: [{ path: "/etc/passwd", name: "secret" }] }));
  const stopReplyDeltas = [];
  const unsubscribeStopReplyDeltas = office.on('chat:delta', delta => stopReplyDeltas.push(delta));
  stopReplyThread.resolve((await invoke(home, 'threads:start', stopReplyGoal)).id);
  await waitFor(() => stopReplyWorkerStarted, 'worker running before stop');
  const beforeStopReply = modelBodies.length;
  await invoke(home, 'chat:sendMessage', { conversationId, text: stopReplyCorrection });
  await waitFor(() => findRouterModelRequest(modelBodies, beforeStopReply, stopReplyCorrection), 'first message reaches the model');
  await invoke(home, 'chat:sendMessage', { conversationId, text: stopReplyQuestion });
  const combinedStopReplyRequest = await waitFor(() => findRouterModelRequest(modelBodies, beforeStopReply, stopReplyQuestion), 'combined stop and explain request');
  assert.ok(JSON.stringify(combinedStopReplyRequest.messages.at(-1)).includes(stopReplyCorrection));
  await waitFor(() => stopReplyToolResult, 'stop tool completed');
  assert.match(String(stopReplyToolResult), /已中止工作线上的后台任务（1 个）/);
  const stopReplyMessage = await waitFor(async () => {
    const snapshot = await invoke(office, 'chat:getSnapshot');
    const replies = snapshot.conversations.find(c => c.id === conversationId).messages.filter(message => message.text === stopReplyAnswer);
    assert.ok(replies.length <= 1, 'stop and explain should only produce one reply');
    return replies.find(message => !message.streaming);
  }, 'final reply after stopping a worker');
  await waitFor(() => stopReplyDeltas.some(delta => {
    const messages = delta.fullSnapshot?.conversations.find(c => c.id === conversationId)?.messages ?? delta.conversation?.upsertedMessages;
    const append = delta.conversation?.textAppend;
    return messages?.some(message => message.id === stopReplyMessage.id && !message.streaming)
      || (append?.messageId === stopReplyMessage.id && append.streaming === false);
  }), 'desktop received finalized reply after stopping a worker');
  unsubscribeStopReplyDeltas();
  home.disconnect(); office.disconnect();
  client.disconnect();
  await stop();
  assert.equal((await start()).hostId, health.hostId);
  await client.connect(paired, mobileIdentity);
  await client.waitUntilConnected();
  await home.connect(homeHost.paired, homeHost.identity);
  await home.waitUntilConnected();
  await office.connect(savedOffice, officeHost.identity);
  await office.waitUntilConnected();
  assert.equal(office.getState().activeEndpoint.httpBaseUrl, alternate);
  assert.equal((await invoke(office, 'company:get')).userName, 'Shared user');
  office.disconnect();
  assert.equal((await invoke(home, "company:get")).userName, "Shared user");
  home.disconnect();
  assert.equal((await client.call('router.listSchedules'))[0].id, schedule.id);
  assert.deepEqual(await client.call('avatar.get'), avatar);
  const [restoredFeedback, restoredQuote] = await client.call('chat.getMessages', { conversationId, messageIds: [feedbackSource.id, quotedFeedback.id] });
  assert.equal(restoredFeedback.reactionVersion, 2);
  assert.equal(restoredFeedback.reactions, undefined);
  assert.deepEqual(restoredQuote.quoteMeta, feedbackQuote);
  const [restoredStopReply] = await client.call('chat.getMessages', { conversationId, messageIds: [stopReplyMessage.id] });
  assert.equal(restoredStopReply?.text, stopReplyAnswer);
  assert.ok(JSON.stringify(await client.call('chat.getSnapshot')).includes('SERVER_OK_TEST_REQUEST'));
  const restartedCache = await sendCachePrompt('CACHE_AFTER_RESTART');
  assert.ok(!JSON.stringify(restartedCache.messages.at(-1)).includes('会话初始上下文'));
  assert.equal((await client.call('chat.resetContext', { reflectMemory: false, clearHistory: false, abortRunningTasks: false })).ok, true);
  const resetCache = await sendCachePrompt('CACHE_AFTER_RESET');
  assert.ok(JSON.stringify(resetCache.messages.at(-1)).includes('会话初始上下文'));
  assert.ok(JSON.stringify(resetCache.messages.at(-1)).includes('当前日期'));
  // 模型持续等待时，新对话也必须完成重置并能正常收发消息。
  memoryResponseGate = Promise.withResolvers();
  const resetStartedAt = Date.now();
  let backgroundResetResult;
  let backgroundResetError;
  void client.call('chat.resetContext', { clearHistory: true }).then(
    (result) => { backgroundResetResult = result; },
    (error) => { backgroundResetError = error; },
  );
  await waitFor(() => {
    if (backgroundResetError) throw backgroundResetError;
    return backgroundResetResult;
  }, 'new chat while memory model is waiting');
  assert.equal(backgroundResetResult.ok, true);
  assert.ok(backgroundResetResult.clearedMessages > 0);
  assert.deepEqual((await client.call('chat.getSnapshot')).conversations.find(c => c.id === conversationId).messages, []);
  await waitFor(() => heldMemoryRequests > 0, 'background memory model request');
  await sendCachePrompt('CHAT_WHILE_MEMORY_IN_BACKGROUND');
  memoryResponseGate.resolve();
  memoryResponseGate = null;
  await waitFor(() => {
    const state = JSON.parse(readFileSync(path.join(dir, 'memory', '.state.json'), 'utf8'));
    return state.recentRuns.some(run => run.trigger === 'compact' && run.finishedAt >= resetStartedAt);
  }, 'background memory completion');
  assert.ok((await admin(`revoke/${request.deviceId}`)).ok);
  assert.equal((await admin('list')).devices.some(device => device.id === request.deviceId), false);
  console.log('PASS: pairing, encrypted RPC, upload, model reply, shared chat avatar, reactions, quoted replies, cache prefix, context delta, stop and explain reply, restart, reset, background memory, schedules, history, revocation');
} finally {
  memoryResponseGate?.resolve();
  for (const extra of extraClients) extra.disconnect();
  client.disconnect();
  await stop();
  mock.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 4 });
}
