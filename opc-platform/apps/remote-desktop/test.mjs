import { build } from 'vite';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { readFile, access, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import policy from './updatePolicy.cjs';
import shortcuts from './shortcuts.cjs';
import wallpaper from './wallpaper.cjs';
import favicon from './favicon.cjs';
import files from './files.cjs';
import browserCapability from './browserCapability.cjs';
import cdpBrowserCapability from './cdpBrowserCapability.cjs';
import localCapabilities from './localCapabilities.cjs';
import singleInstance from './singleInstance.cjs';
const here = import.meta.dirname;
const out = resolve(here, '.checks');
const root = resolve(here, '../..');
const manifest = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'));
assert.equal(manifest.main, './apps/remote-desktop/dist/main.cjs');
assert.equal(manifest.scripts.build, 'node apps/remote-desktop/build.mjs');
assert.equal(manifest.scripts.start, 'node apps/remote-desktop/launch.mjs');
assert.equal(manifest.scripts.dev, 'node apps/remote-desktop/launch.mjs --build');
assert.equal(manifest.scripts.prebuild, undefined); assert.equal(manifest.scripts.postinstall, undefined);
assert.equal(manifest.devDependencies['electron-vite'], undefined);
assert.equal(manifest.dependencies['electron-updater'], undefined);
await assert.rejects(access(resolve(root, 'electron.vite.config.ts')));
const entry = await readFile(resolve(here, '../renderer/src/main.tsx'), 'utf8');
assert.ok(entry.includes('<RemoteDesktopRoot />')); assert.ok(!entry.includes('bootstrap()')); assert.ok(!entry.includes('isRemoteDesktop'));
const builder = await readFile(resolve(root, 'electron-builder.yml'), 'utf8');
assert.ok(builder.includes('app: apps/remote-desktop/dist')); assert.ok(builder.includes('output: release/remote-desktop')); assert.ok(builder.includes('npmRebuild: false')); assert.ok(!builder.includes('resources/ocr'));
// 打包清单必须覆盖全部主进程模块，避免新增 .cjs 后安装包启动即报 Cannot find module。
const builderFiles = builder.split('files:')[1].split('assets/')[0];
const { readdir } = await import('node:fs/promises');
for (const name of await readdir(here)) {
  if (!name.endsWith('.cjs')) continue;
  assert.ok(builderFiles.includes("'*.cjs'") || builderFiles.includes(`'${name}'`), `${name} 未进入安装包清单`);
}
await build({ configFile: false, resolve: { preserveSymlinks: true }, build: { ssr: true, outDir: out, emptyOutDir: true, rollupOptions: { input: resolve(here, '../renderer/src/remote/desktopRpcTransport.checks.ts'), output: { entryFileNames: 'checks.mjs' } } }, logLevel: 'warn' });
const { runDesktopTransportChecks } = await import(pathToFileURL(resolve(out, 'checks.mjs')).href);
console.log(await runDesktopTransportChecks());
console.log('Remote-only entry/build/package checks passed.');

const primaryEvents = [];
const primaryApp = {
  requestSingleInstanceLock: () => true,
  on: (event, listener) => primaryEvents.push([event, listener]),
  exit: (code) => assert.fail(`首实例不应退出: ${code}`),
};
let secondActivations = 0;
assert.equal(singleInstance.acquirePrimaryInstance({ app: primaryApp, onSecondInstance: () => { secondActivations += 1; } }), true);
assert.equal(primaryEvents.length, 1);
assert.equal(primaryEvents[0][0], 'second-instance');
primaryEvents[0][1]();
assert.equal(secondActivations, 1);
const secondaryExitCodes = [];
let secondaryListenerCount = 0;
const secondaryApp = {
  requestSingleInstanceLock: () => false,
  on: () => { secondaryListenerCount += 1; },
  exit: (code) => secondaryExitCodes.push(code),
};
assert.equal(singleInstance.acquirePrimaryInstance({ app: secondaryApp, onSecondInstance: () => assert.fail('次实例不应接管激活') }), false);
assert.deepEqual(secondaryExitCodes, [0]);
assert.equal(secondaryListenerCount, 0);
let smokeLockRequests = 0;
assert.equal(singleInstance.acquirePrimaryInstance({
  app: {
    requestSingleInstanceLock: () => { smokeLockRequests += 1; return true; },
    on: () => assert.fail('冒烟模式不应注册二次激活'),
    exit: () => assert.fail('冒烟模式不应退出'),
  },
  skip: true,
  onSecondInstance: () => assert.fail('冒烟模式不应收到二次激活'),
}), true);
assert.equal(smokeLockRequests, 0);
const mainSource = await readFile(resolve(here, 'main.cjs'), 'utf8');
assert.ok(mainSource.includes('acquirePrimaryInstance({'));
assert.ok(mainSource.includes('if (!primary) return;'));
console.log('Desktop single-instance checks passed.');

assert.equal(policy.isDesktopReleaseTag('v0.1.2'), true);
assert.equal(policy.isDesktopReleaseTag('android-v0.1.2'), false);
assert.equal(policy.isDesktopReleaseTag('relay-latest'), false);
assert.equal(policy.compareVersions('0.2.0', '0.1.9'), 1);
assert.equal(policy.compareVersions('0.1.2', '0.1.2'), 0);
assert.equal(policy.compareVersions('0.1.2-beta.1', '0.1.2'), -1);
const releases = [
  { tag_name: 'v0.1.2', draft: false, prerelease: false, name: 'Buddy 0.1.2', html_url: 'https://github.com/sheng96/OPC/releases/tag/v0.1.2', assets: [
    { name: 'Buddy-0.1.2-win-x64.exe', size: 128, browser_download_url: 'https://example.test/win.exe', digest: 'sha256:abc' },
    { name: 'Buddy-0.1.2-mac-arm64.dmg', size: 145, browser_download_url: 'https://example.test/mac.dmg' },
    { name: 'Buddy-0.1.2-linux-x86_64.AppImage', size: 149, browser_download_url: 'https://example.test/app.AppImage' },
  ] },
  { tag_name: 'android-v0.9.0', draft: false, prerelease: false, assets: [] },
  { tag_name: 'v0.2.0', draft: false, prerelease: true, assets: [] },
  { tag_name: 'v0.1.3', draft: true, prerelease: false, assets: [] },
];
const newest = policy.selectNewestRelease(releases, '0.1.1');
assert.equal(newest?.version, '0.1.2');
assert.equal(policy.selectNewestRelease(releases, '0.1.2'), null);
assert.equal(policy.selectPlatformAsset(newest, { platform: 'win32', arch: 'x64' })?.name, 'Buddy-0.1.2-win-x64.exe');
assert.equal(policy.selectPlatformAsset(newest, { platform: 'darwin', arch: 'arm64' })?.name, 'Buddy-0.1.2-mac-arm64.dmg');
assert.equal(policy.selectPlatformAsset(newest, { platform: 'linux', arch: 'x64' })?.name, 'Buddy-0.1.2-linux-x86_64.AppImage');
assert.equal(policy.resolveInstallMode({ platform: 'win32', packaged: true }), 'auto');
assert.equal(policy.resolveInstallMode({ platform: 'darwin', packaged: true }), 'manual-dmg');
assert.equal(policy.resolveInstallMode({ platform: 'linux', packaged: true, appImagePath: '/tmp/a.AppImage' }), 'auto');
assert.equal(policy.resolveInstallMode({ platform: 'linux', packaged: true }), 'release-page');
assert.equal(policy.resolveInstallMode({ platform: 'win32', packaged: false }), 'release-page');
assert.deepEqual(policy.sanitizeUpdatePrefs({ autoCheck: 'x', skippedVersion: ' 0.1.2 ', remindAfter: 'later' }), { autoCheck: true, skippedVersion: '0.1.2', remindAfter: null });
console.log('Desktop update policy checks passed.');

assert.ok(builder.includes("assets/**/*"));
const preloadSource = await readFile(resolve(here, 'preload.cjs'), 'utf8');
assert.ok(preloadSource.includes('remote-local:invoke'));
assert.equal(shortcuts.normalizeShortcutCombo('ctrl+shift+n'), 'Mod+Shift+N');
assert.equal(shortcuts.isValidAppShortcutCombo('Mod+Shift+N'), true);
assert.equal(shortcuts.isValidAppShortcutCombo('Mod+C'), false);
assert.equal(shortcuts.toElectronAccelerator('Alt+Shift+B'), 'Alt+Shift+B');
const prefDir = await mkdtemp(join(tmpdir(), 'buddy-shortcuts-'));
try {
  await writeFile(join(prefDir, 'shortcuts.json'), JSON.stringify({
    bindings: { toggleBuddy: 'Mod+Shift+B', goChat: 'Mod+Shift+1' },
  }));
  const snapshots = [];
  const service = shortcuts.createShortcutService({
    prefsPath: join(prefDir, 'shortcuts.json'),
    isHeadless: true,
    onChanged: snapshot => snapshots.push(snapshot),
  });
  const initial = service.getSnapshot();
  assert.equal(initial.bindings.toggleBuddy, undefined);
  assert.equal(initial.bindings.goChat, 'Mod+Shift+1');
  assert.equal(shortcuts.DEFAULT_SHORTCUT_BINDINGS.toggleBuddy, undefined);
  assert.equal(initial.globalSummon.accelerator, 'Alt+Shift+B');
  const updated = service.update({ bindings: { goChat: 'Mod+Shift+1' }, globalSummon: { enabled: false } });
  assert.equal(updated.bindings.goChat, 'Mod+Shift+1');
  assert.equal(updated.globalSummon.enabled, false);
  assert.throws(() => service.update({ bindings: { goChat: 'Mod+C' } }), /无效或系统保留/);
  const reloaded = shortcuts.createShortcutService({ prefsPath: join(prefDir, 'shortcuts.json'), isHeadless: true });
  assert.equal(reloaded.getSnapshot().bindings.goChat, 'Mod+Shift+1');
  assert.equal(service.reset().bindings.goChat, undefined);
  service.dispose(); reloaded.dispose();
  assert.ok(snapshots.length >= 2);
} finally {
  await rm(prefDir, { recursive: true, force: true });
}
assert.equal(wallpaper.resolveWallpaperAssetPath('/tmp/wp', '../secret.png'), null);
assert.equal(wallpaper.resolveWallpaperAssetPath('/tmp/wp', 'wp-abc.png'), resolve('/tmp/wp', 'wp-abc.png'));
assert.deepEqual(wallpaper.parseByteRange('bytes=0-3', 10), { invalid: false, start: 0, end: 3 });
assert.deepEqual(wallpaper.parseByteRange('bytes=8-', 10), { invalid: false, start: 8, end: 9 });
const wpDir = await mkdtemp(join(tmpdir(), 'buddy-wp-'));
try {
  const source = join(wpDir, 'source.png');
  await writeFile(source, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const store = wallpaper.createWallpaperService(join(wpDir, 'store'));
  const imported = await store.importFromPath(source);
  assert.equal(imported.ok, true);
  assert.equal(imported.asset.mediaKind, 'image');
  assert.equal(store.getCurrent()?.filename, imported.asset.filename);
  const withPoster = store.savePoster({ filename: imported.asset.filename, dataUrl: 'data:image/webp;base64,aGVsbG8=', width: 12, height: 8 });
  assert.ok(withPoster?.posterFilename?.endsWith('.webp'));
  assert.equal(store.clear().ok, true);
  assert.equal(store.getCurrent(), null);
  assert.equal((await store.importFromPath(join(wpDir, 'missing.png'))).ok, false);
} finally {
  await rm(wpDir, { recursive: true, force: true });
}
assert.equal(favicon.normalizeFaviconHost('https://github.com/foo'), 'github.com');
assert.equal(favicon.normalizeFaviconHost('localhost'), null);
assert.equal(favicon.normalizeFaviconHost('http://192.168.1.2'), null);
assert.equal(favicon.normalizeFaviconHost('10.0.0.1'), null);
assert.ok(preloadSource.includes('app:openLocalPath'));
assert.ok(preloadSource.includes('local-capabilities:list'));
assert.ok(preloadSource.includes('app:revealLocalPath'));
assert.equal(files.sanitizeSuggestedName('../report.pdf'), 'report.pdf');
assert.equal(files.sanitizeSuggestedName('a/b\\c?.txt'), 'c_.txt');
assert.equal(files.sanitizeSuggestedName('   '), 'download.bin');
const fileDir = await mkdtemp(join(tmpdir(), 'buddy-files-'));
const outsideDir = await mkdtemp(join(tmpdir(), 'buddy-files-outside-'));
try {
  const events = [];
  let saveTarget = join(fileDir, 'saved.bin');
  const fileService = files.createFileService({
    allowedRoots: [fileDir],
    tempDir: fileDir,
    showSaveDialog: async () => ({ canceled: false, filePath: saveTarget }),
    openPath: async target => { events.push(`open:${target}`); return ''; },
    showItemInFolder: target => events.push(`reveal:${target}`),
  });
  const saved = await fileService.saveAs(null, { defaultName: 'report.pdf', dataBase64: Buffer.from('hello').toString('base64') });
  assert.equal(saved.ok, true);
  assert.equal(await readFile(saved.path, 'utf8'), 'hello');
  assert.equal((await fileService.openLocalPath(saved.path)).ok, true);
  assert.equal(fileService.revealLocalPath(saved.path).ok, true);
  assert.equal(events.length, 2);
  assert.equal((await fileService.openTemp({ defaultName: 'preview.txt', dataBase64: Buffer.from('temp').toString('base64') })).ok, true);
  assert.equal((await fileService.openTemp({ defaultName: 'bad.exe', dataBase64: Buffer.from('bad').toString('base64') })).ok, false);
  saveTarget = join(fileDir, 'usage.csv');
  const savedText = await fileService.saveAs(null, { defaultName: '../usage.csv', text: 'a,b', bom: true });
  assert.equal(savedText.ok, true);
  assert.equal(await readFile(savedText.path, 'utf8'), '\uFEFFa,b');
  const cancelled = files.createFileService({ allowedRoots: [fileDir], showSaveDialog: async () => ({ canceled: true }) });
  assert.deepEqual(await cancelled.saveAs(null, { defaultName: 'x', text: 'x' }), { ok: false, error: '已取消' });
  const outside = join(outsideDir, 'secret.txt');
  await writeFile(outside, 'secret');
  assert.equal((await fileService.openLocalPath(outside)).ok, false);
  const executable = join(fileDir, 'tool.exe');
  await writeFile(executable, 'binary');
  const blocked = await fileService.openLocalPath(executable);
  assert.equal(blocked.blockedExecutable, true);
  assert.equal(fileService.revealLocalPath(executable).ok, true);
  assert.equal((await fileService.saveAs(null, { defaultName: 'x', dataBase64: '!' })).ok, false);
  assert.equal((await fileService.saveAs(null, { defaultName: 'x' })).ok, false);
} finally {
  await rm(fileDir, { recursive: true, force: true });
  await rm(outsideDir, { recursive: true, force: true });
}
assert.equal(browserCapability.normalizeBrowserUrl('https://example.com/a'), 'https://example.com/a');
for (const bad of ['', 'javascript:alert(1)', 'file:///etc/passwd', 'https://user@example.com', 'not-a-url']) {
  assert.throws(() => browserCapability.normalizeBrowserUrl(bad));
}
assert.equal(cdpBrowserCapability.normalizeCdpEndpoint('9222'), 'http://127.0.0.1:9222');
assert.equal(cdpBrowserCapability.normalizeCdpEndpoint('127.0.0.1:9333/'), 'http://127.0.0.1:9333');
for (const bad of ['ftp://127.0.0.1:9222', 'http://user@127.0.0.1:9222', 'http://user@127.0.0.1:9222']) {
  assert.throws(() => cdpBrowserCapability.normalizeCdpEndpoint(bad));
}
const browserEvents = [];
const fakeWin = {
  destroyed: false,
  isDestroyed() { return this.destroyed; },
  show() {}, focus() {},
  getTitle() { return 'Example'; },
  on() {},
  close() { this.destroyed = true; },
  webContents: {
    loaded: '',
    setWindowOpenHandler() {},
    async loadURL(url) { this.loaded = url; },
    getURL() { return this.loaded; },
    reload() {},
    async capturePage() {
      return {
        getSize: () => ({ width: 800, height: 600 }),
        resize() { return this; },
        toJPEG: () => Buffer.from([0xff, 0xd8, 0xff]),
      };
    },
    navigationHistory: {
      canGoBack: () => true,
      canGoForward: () => true,
      goBack() { browserEvents.push('goBack'); },
      goForward() { browserEvents.push('goForward'); },
    },
    async executeJavaScript(script) {
      browserEvents.push(script);
      if (script === 'document.readyState') return 'complete';
      if (script.includes('el.tagName !== \'SELECT\'')) return { ok: true, value: 'b', label: '选项B' };
      if (script.includes('mouseover')) return { ok: true };
      if (script.includes('scrollBy')) return { ok: true, scrollX: 0, scrollY: 500 };
      if (script.includes('keydown')) return { ok: true };
      if (script.includes('data-buddy-ref="e1"')) return { ok: true };
      if (script.includes('getBoundingClientRect')) return { title: 'Example', url: this.loaded, text: 'hello', elements: [{ ref: '@e1', tag: 'a', label: 'More' }] };
      if (script.includes('innerText')) return 'page body';
      return { ok: true };
    },
  },
};
const browserCap = browserCapability.createBrowserCapability({ createWindow: () => fakeWin, sleep: async () => {} });
assert.equal((await browserCap.open({ url: 'https://example.com' })).url, 'https://example.com/');
assert.equal((await browserCap.snapshot()).elements[0].ref, '@e1');
assert.equal((await browserCap.read()).text, 'page body');
assert.equal((await browserCap.click({ ref: 'e1' })).ok, true);
assert.equal((await browserCap.fill({ ref: 'e1', value: 'abc' })).filled, '@e1');
assert.equal((await browserCap.hover({ ref: 'e1' })).hovered, '@e1');
assert.equal((await browserCap.select({ ref: 'e1', value: '选项B' })).value, 'b');
assert.equal((await browserCap.press({ key: 'Enter' })).pressed, 'Enter');
assert.equal((await browserCap.scroll({ direction: 'down' })).scrollY, 500);
assert.equal((await browserCap.wait({ ms: 25 })).waited, 25);
assert.equal((await browserCap.back()).wentBack, true);
assert.equal((await browserCap.forward()).wentForward, true);
const shot = await browserCap.screenshot({ annotate: true });
assert.equal(shot.mimeType, 'image/jpeg');
assert.equal(shot.annotated, true);
assert.equal(shot.imageBase64, Buffer.from([0xff, 0xd8, 0xff]).toString('base64'));
await assert.rejects(() => browserCap.click({ ref: 'bad' }), /元素编号无效/);
assert.equal((await browserCap.close()).closed, true);

// 多标签页 + 下载/上传 mock 验证（不启动真实 Electron）
const makeTabWindow = (title) => {
  const win = {
    destroyed: false,
    title,
    loaded: 'about:blank',
    closedCb: null,
    isDestroyed() { return this.destroyed; },
    show() {}, focus() {},
    getTitle() { return this.title; },
    on(event, cb) { if (event === 'closed') this.closedCb = cb; },
    close() { this.destroyed = true; this.closedCb?.(); },
    webContents: {
      setWindowOpenHandler() {},
      async loadURL(url) { this.loaded = url; },
      getURL() { return this.loaded; },
      reload() {},
      async executeJavaScript(script) {
        if (script === 'document.readyState') return 'complete';
        if (script.includes('getBoundingClientRect')) return { title: 'Tab', url: this.loaded, text: 'tab', elements: [{ ref: '@e1', tag: 'a', label: 'More' }] };
        return { ok: true };
      },
    },
  };
  return win;
};
const tabCap = browserCapability.createBrowserCapability({
  createWindow: () => makeTabWindow('Tab'),
  sleep: async () => {},
});
await tabCap.open({ url: 'https://example.com' });
assert.equal((await tabCap.tabs({ action: 'list' })).tabs.length, 1);
const newTab = await tabCap.tabs({ action: 'new', url: 'https://example.com/next' });
assert.equal(newTab.active, 2);
assert.equal((await tabCap.tabs({ action: 'list' })).tabs.length, 2);
assert.equal((await tabCap.tabs({ action: 'switch', target: '1' })).switched, 1);
assert.equal((await tabCap.tabs({ action: 'close', target: '2' })).closed, 2);
assert.equal((await tabCap.tabs({ action: 'list' })).tabs.length, 1);
tabCap.dispose();

let willDownloadListener = null;
let uploadWritten = null;
const transferWin = makeTabWindow('Transfer');
transferWin.webContents.session = {
  once(event, listener) { if (event === 'will-download') willDownloadListener = listener; },
  removeListener(event, listener) { if (event === 'will-download' && willDownloadListener === listener) willDownloadListener = null; },
  setDownloadPath() {},
};
transferWin.webContents.debugger = {
  attached: false,
  isAttached() { return this.attached; },
  attach() { this.attached = true; },
  detach() { this.attached = false; },
  async sendCommand(method, params) {
    if (method === 'DOM.getDocument') return { root: { nodeId: 1 } };
    if (method === 'DOM.querySelector') return { nodeId: 7 };
    if (method === 'DOM.setFileInputFiles') {
      uploadWritten = await readFile(params.files[0], 'utf8');
      return {};
    }
    return {};
  },
};
transferWin.webContents.executeJavaScript = async (script) => {
  if (script === 'document.readyState') return 'complete';
  if (script.includes('getBoundingClientRect')) return { title: 'Transfer', url: 'https://example.com/file', text: 'file', elements: [{ ref: '@e1', tag: 'a', label: '下载' }] };
  if (script.includes('el.click()')) {
    const item = {
      getFilename: () => 'sample.txt',
      setSavePath(savePath) { item.savePath = savePath; },
      once(event, cb) {
        if (event === 'done') {
          void writeFile(item.savePath, 'hello-download').then(() => cb({}, 'completed'));
        }
      },
    };
    willDownloadListener?.({}, item);
    return { ok: true };
  }
  return { ok: true };
};
const transferCap = browserCapability.createBrowserCapability({
  createWindow: () => transferWin,
  sleep: async () => {},
});
await transferCap.open({ url: 'https://example.com/file' });
const downloaded = await transferCap.download({ ref: 'e1' });
assert.equal(downloaded.fileName, 'sample.txt');
assert.equal(downloaded.mimeType, 'text/plain');
assert.equal(Buffer.from(downloaded.dataBase64, 'base64').toString('utf8'), 'hello-download');
assert.equal(willDownloadListener, null);
const uploaded = await transferCap.upload({
  ref: 'e1',
  fileName: 'upload.txt',
  dataBase64: Buffer.from('upload-content').toString('base64'),
});
assert.equal(uploaded.uploaded, 'upload.txt');
assert.equal(uploadWritten, 'upload-content');
transferCap.dispose();

const capDir = await mkdtemp(join(tmpdir(), 'buddy-capabilities-'));
try {
  const prefsPath = join(capDir, 'local-capabilities.json');
  const changed = [];
  const fakeBrowser = {
    disposeCalled: false,
    async open() { return { opened: true }; },
    async openWindow() { return { ok: true }; },
    dispose() { this.disposeCalled = true; },
  };
  const service = localCapabilities.createLocalCapabilityService({
    prefsPath,
    browser: fakeBrowser,
    onChanged: views => changed.push(views),
  });
  assert.equal(service.list()[0].enabled, false);
  assert.equal((await service.invoke({ capability: 'browser', action: 'open', args: { url: 'https://example.com' } })).ok, false);
  const enabled = service.setEnabled('browser', true);
  assert.equal(enabled[0].enabled, true);
  assert.equal(changed.length, 1);
  const pendingApproval = await service.invoke({ capability: 'browser', action: 'open', args: { url: 'https://example.com' } });
  assert.equal(pendingApproval.code, 'approval_required');
  assert.equal(pendingApproval.approval.category, 'navigation');
  assert.deepEqual(
    await service.invoke({ capability: 'browser', action: 'open', args: { url: 'https://example.com' }, approved: true }),
    { ok: true, result: { opened: true } },
  );
  assert.deepEqual(await service.invoke({ capability: 'browser', action: 'open', args: { url: 'https://example.com' } }), { ok: true, result: { opened: true } });
  assert.deepEqual(await service.openWindow(), { ok: true });
  const builtinConnection = await service.testConnection();
  assert.equal(builtinConnection.ok, true);
  assert.equal((await service.invoke({ capability: 'browser', action: 'missing' })).ok, false);
  assert.equal((await service.invoke({ capability: 'unknown', action: 'open' })).ok, false);
  const initialConfig = service.getConfig().browser;
  assert.equal(initialConfig.mode, 'managed');
  assert.equal(initialConfig.attachMethod, 'auto-connect');
  assert.deepEqual(initialConfig.requireApprovalFor, ['external-submit', 'download', 'upload', 'authentication', 'destructive']);
  assert.equal(initialConfig.allowAllDomains, false);
  const savedConfig = service.setConfig({ browser: { mode: 'cdp', cdpEndpoint: '9223' } });
  assert.equal(savedConfig.browser.mode, 'attach');
  assert.equal(savedConfig.browser.attachMethod, 'cdp');
  assert.equal(savedConfig.browser.cdpEndpoint, 'http://127.0.0.1:9223');
  assert.throws(() => service.setConfig({ browser: { mode: 'bad', cdpEndpoint: '9222' } }));
  assert.throws(() => service.setConfig({ browser: { mode: 'attach', cdpEndpoint: 'ftp://127.0.0.1:9222' } }));
  const reloaded = localCapabilities.createLocalCapabilityService({ prefsPath, browser: fakeBrowser });
  assert.equal(reloaded.list()[0].enabled, true);
  assert.equal(reloaded.getConfig().browser.mode, 'attach');
  assert.equal(reloaded.getConfig().browser.cdpEndpoint, 'http://127.0.0.1:9223');
  service.dispose();
  assert.equal(fakeBrowser.disposeCalled, true);
} finally {
  await rm(capDir, { recursive: true, force: true });
}
const switchDir = await mkdtemp(join(tmpdir(), 'buddy-capabilities-switch-'));
try {
  const disposed = [];
  let cdpEndpoint = null;
  const service = localCapabilities.createLocalCapabilityService({
    prefsPath: join(switchDir, 'local-capabilities.json'),
    testCdpEndpoint: async endpoint => ({ ok: true, message: `tested ${endpoint}` }),
    detectBrowsers: () => [],
    createBuiltinBrowser: () => ({
      dispose() { disposed.push('builtin'); },
      async invoke(input) { return { provider: 'builtin', action: input.action }; },
    }),
    createCdpBrowser: ({ endpoint }) => {
      cdpEndpoint = endpoint;
      return {
        dispose() { disposed.push('cdp'); },
        async invoke(input) { return { provider: 'cdp', endpoint, action: input.action }; },
      };
    },
  });
  service.setEnabled('browser', true);
  service.setConfig({ browser: { allowAllDomains: true } });
  assert.equal((await service.invoke({ capability: 'browser', action: 'read' })).result.provider, 'builtin');
  service.setConfig({ browser: { mode: 'cdp', cdpEndpoint: '9333' } });
  assert.equal(cdpEndpoint, 'http://127.0.0.1:9333');
  assert.deepEqual(disposed, ['builtin']);
  assert.deepEqual(await service.testConnection(), { ok: true, message: 'tested http://127.0.0.1:9333' });
  await assert.rejects(() => service.openWindow(), /不支持直接打开内置窗口/);
  const viaCdp = await service.invoke({ capability: 'browser', action: 'read' });
  assert.equal(viaCdp.result.provider, 'cdp');
  assert.equal(viaCdp.result.endpoint, 'http://127.0.0.1:9333');
  service.dispose();
  assert.deepEqual(disposed, ['builtin', 'cdp']);
} finally {
  await rm(switchDir, { recursive: true, force: true });
}
const policyDir = await mkdtemp(join(tmpdir(), 'buddy-capabilities-policy-'));
try {
  const provider = {
    async open(args) { return { opened: true, url: args.url }; },
    async click(args) { return { clicked: `@${args.ref}` }; },
    async fill(args) { return { filled: `@${args.ref}` }; },
    async download() { return { fileName: 'a.txt', mimeType: 'text/plain', size: 1, dataBase64: 'YQ==' }; },
    async classifyClick() { return { preview: '提交订单' }; },
    async classifyInput() { return { preview: 'password 密码' }; },
    dispose() {},
  };
  const service = localCapabilities.createLocalCapabilityService({
    prefsPath: join(policyDir, 'local-capabilities.json'),
    browser: provider,
  });
  service.setEnabled('browser', true);
  let res = await service.invoke({ capability: 'browser', action: 'open', args: { url: 'https://example.com/a' } });
  assert.equal(res.code, 'approval_required');
  assert.equal(res.approval.category, 'navigation');
  res = await service.invoke({ capability: 'browser', action: 'open', args: { url: 'https://example.com/a' }, approved: true });
  assert.equal(res.ok, true);
  assert.equal(res.result.url, 'https://example.com/a');
  res = await service.invoke({ capability: 'browser', action: 'open', args: { url: 'https://example.com/a' } });
  assert.equal(res.ok, true);
  service.setConfig({ browser: { allowAllDomains: true, blockedDomains: ['blocked.example'] } });
  res = await service.invoke({ capability: 'browser', action: 'open', args: { url: 'https://blocked.example/' } });
  assert.equal(res.ok, false);
  assert.match(res.error, /阻止/);
  service.setConfig({ browser: { allowAllDomains: false, allowedDomains: ['allowed.example'], blockedDomains: [] } });
  res = await service.invoke({ capability: 'browser', action: 'open', args: { url: 'https://allowed.example/' } });
  assert.equal(res.ok, true);
  res = await service.invoke({ capability: 'browser', action: 'click', args: { ref: 'e1' } });
  assert.equal(res.code, 'approval_required');
  assert.equal(res.approval.category, 'external-submit');
  res = await service.invoke({ capability: 'browser', action: 'click', args: { ref: 'e1' }, approved: true });
  assert.equal(res.ok, true);
  res = await service.invoke({ capability: 'browser', action: 'fill', args: { ref: 'e1', value: 'secret' } });
  assert.equal(res.ok, false);
  assert.match(res.error, /敏感/);
  service.setConfig({ browser: { requireApprovalFor: ['download'] } });
  res = await service.invoke({ capability: 'browser', action: 'download', args: { ref: 'e1' } });
  assert.equal(res.code, 'approval_required');
  assert.equal(res.approval.category, 'download');
  res = await service.invoke({ capability: 'browser', action: 'download', args: { ref: 'e1' }, approved: true });
  assert.equal(res.ok, true);
  res = await service.invoke({ capability: 'browser', action: 'policy' });
  assert.equal(res.ok, true);
  assert.equal(res.result.allowAllDomains, false);
  service.dispose();
} finally {
  await rm(policyDir, { recursive: true, force: true });
}
console.log('Desktop local feature checks passed.');
