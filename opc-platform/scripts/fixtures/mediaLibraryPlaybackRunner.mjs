import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { build } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import assert from 'node:assert/strict';
import { createJiti } from 'jiti';
import managedBrowser from '../../apps/remote-desktop/managedBrowserCapability.cjs';

const jiti = createJiti(import.meta.url);
const { findBrowserExecutable } = await jiti.import('../../services/server/src/serverBrowser.ts');
const { CoreRpcRouter } = await jiti.import('../../packages/core/src/remote/coreRpcRouter.ts');
const { handleChatMediaRequest } = await jiti.import('../../packages/core/src/chat/mediaProtocol.ts');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-media-browser-'));
const root = path.resolve(import.meta.dirname, '../..');
const taskDir = path.join(dir, 'task');
fs.mkdirSync(taskDir);
const ffmpeg = process.env.BUDDY_FFMPEG_PATH?.trim() || 'ffmpeg';
const browser = managedBrowser.createManagedBrowserCapability({ executablePath: findBrowserExecutable(), profileDir: path.join(dir, 'profile'), headless: true, inputMode: 'instant', launchTimeoutMs: 45000 });
let server;
try {
  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=12', '-t', '3', '-an', '-c:v', 'libx264', '-threads', '2', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', path.join(taskDir, 'video-0.mp4')], { windowsHide: true, timeout: 15000 });
  for (let index = 1; index < 24; index++) fs.linkSync(path.join(taskDir, 'video-0.mp4'), path.join(taskDir, 'video-' + index + '.mp4'));
  const router = new CoreRpcRouter({ workspaceRoot: dir, work: { getTask: () => ({ workspaceRelPath: 'task', artifacts: Array.from({ length: 24 }, (_, index) => ({ relPath: 'video-' + index + '.mp4' })) }) }, signRemoteAssetPath: value => value }, []);
  const bundle = await build({
    configFile: false, root, logLevel: 'error',
    resolve: { preserveSymlinks: true, alias: { '@': path.join(root, 'apps/renderer/src') } },
    plugins: [react(), tailwindcss()],
    build: { write: false, reportCompressedSize: false, cssCodeSplit: false, rolldownOptions: { input: path.join(root, 'scripts/fixtures/mediaLibraryPlayback.tsx'), output: { entryFileNames: 'fixture.js', assetFileNames: '[name][extname]' } } },
  });
  const assets = new Map(bundle.output.map(asset => ['/' + asset.fileName, asset]));
  const css = bundle.output.filter(asset => asset.fileName.endsWith('.css')).map(asset => '<link rel="stylesheet" href="/' + asset.fileName + '">').join('');
  server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname === '/media-fixture') {
        res.setHeader('content-type', 'text/html; charset=utf-8');
        res.end('<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>媒体产出库验证</title>' + css + '</head><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>'); return;
      }
      if (url.pathname === '/media-fixture-rpc') {
        const chunks = []; for await (const chunk of req) chunks.push(chunk);
        const { method, params } = JSON.parse(Buffer.concat(chunks).toString());
        const value = await router.dispatch(method, params, { deviceId: 'test', deviceName: '测试设备', tier: 'standard' });
        res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(value)); return;
      }
      if (url.pathname === '/media-fixture-stall.mp4') {
        res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': '999999' }); res.flushHeaders(); return;
      }
      if (url.pathname.startsWith('/api/media/')) {
        const controller = new AbortController(); res.once('close', () => controller.abort());
        const response = await handleChatMediaRequest(url.pathname.split('/').pop(), { method: req.method, rangeHeader: req.headers.range ?? null, signal: controller.signal });
        res.writeHead(response.status, Object.fromEntries(response.headers)); res.end(Buffer.from(await response.arrayBuffer())); return;
      }
      const asset = assets.get(url.pathname);
      if (asset) {
        res.setHeader('content-type', url.pathname.endsWith('.js') ? 'text/javascript' : url.pathname.endsWith('.css') ? 'text/css' : 'application/octet-stream');
        res.end(asset.type === 'chunk' ? asset.code : asset.source); return;
      }
      res.statusCode = 404; res.end();
    } catch (error) { res.statusCode = 500; res.end(String(error)); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  if (process.env.BUDDY_MEDIA_FIXTURE_ONLY === '1') {
    process.stderr.write('MEDIA_FIXTURE_URL=' + base + '/media-fixture\n');
    await new Promise(() => undefined);
  }
  const results = {};
  for (const scenario of ['list-relay', 'direct', 'mobile-relay', 'mobile-cover', 'expiry', 'stall']) {
    process.stderr.write('验证场景 ' + scenario + '\n');
    await browser.invoke({ capability: 'browser', action: 'open', args: { url: base + '/media-fixture?scenario=' + scenario } });
    const deadline = Date.now() + (scenario === 'stall' ? 60000 : 25000);
    let lastText = '';
    while (Date.now() < deadline) {
      const { text } = await browser.invoke({ capability: 'browser', action: 'read' });
      lastText = text;
      const match = /MEDIA_RESULT=([^\n]+)/.exec(text);
      if (match) { results[scenario] = JSON.parse(match[1]); break; }
      await new Promise(resolve => setTimeout(resolve, 300));
    }
    assert.ok(results[scenario], '场景未完成 ' + scenario + '\n' + lastText);
    const value = results[scenario];
    if (scenario.startsWith('list')) { assert.equal(value.videos, 0); assert.ok(value.posters > 0); assert.ok(value.peak <= 2); assert.equal(value.reads, 0); }
    else if (scenario === 'mobile-cover') assert.ok(value.posters > 0);
    else { assert.ok(value.frames >= 2); assert.ok(value.currentTime > 0); }
    if (scenario === 'stall') { assert.equal(value.blob, true); assert.equal(value.registrations, 3); }
    if (scenario === 'mobile-relay') assert.ok(value.progressEvents > 0);
    if (scenario === 'expiry') assert.ok(value.registrations >= 2);
    if (process.env.BUDDY_MEDIA_EVIDENCE_DIR && scenario === 'list-relay') {
      fs.mkdirSync(process.env.BUDDY_MEDIA_EVIDENCE_DIR, { recursive: true });
      const screenshot = await browser.invoke({ capability: 'browser', action: 'screenshot', args: {} });
      fs.writeFileSync(path.join(process.env.BUDDY_MEDIA_EVIDENCE_DIR, 'media-library-covers.jpg'), Buffer.from(screenshot.imageBase64, 'base64'));
    }
  }
  if (process.env.BUDDY_MEDIA_EVIDENCE_DIR) fs.writeFileSync(path.join(process.env.BUDDY_MEDIA_EVIDENCE_DIR, 'media-library-fixed.json'), JSON.stringify(results, null, 2) + '\n');
} finally {
  await browser.stop();
  server?.closeAllConnections();
  await new Promise(resolve => server ? server.close(resolve) : resolve());
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
