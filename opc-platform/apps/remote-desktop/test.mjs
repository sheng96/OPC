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
await build({ configFile: false, resolve: { preserveSymlinks: true }, build: { ssr: true, outDir: out, emptyOutDir: true, rollupOptions: { input: resolve(here, '../renderer/src/remote/desktopRpcTransport.checks.ts'), output: { entryFileNames: 'checks.mjs' } } }, logLevel: 'warn' });
const { runDesktopTransportChecks } = await import(pathToFileURL(resolve(out, 'checks.mjs')).href);
console.log(await runDesktopTransportChecks());
console.log('Remote-only entry/build/package checks passed.');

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

assert.ok(builder.includes("'shortcuts.cjs'"));
assert.ok(builder.includes("'wallpaper.cjs'"));
assert.ok(builder.includes("'tray.cjs'"));
assert.ok(builder.includes("'favicon.cjs'"));
assert.ok(builder.includes("'files.cjs'"));
assert.ok(builder.includes("'browserCapability.cjs'"));
assert.ok(builder.includes("'cdpBrowserCapability.cjs'"));
assert.ok(builder.includes("'localCapabilities.cjs'"));
assert.ok(builder.includes("assets/**/*"));
const preloadSource = await readFile(resolve(here, 'preload.cjs'), 'utf8');
assert.ok(preloadSource.includes('remote-local:invoke'));
assert.equal(shortcuts.normalizeShortcutCombo('ctrl+shift+n'), 'Mod+Shift+N');
assert.equal(shortcuts.isValidAppShortcutCombo('Mod+Shift+N'), true);
assert.equal(shortcuts.isValidAppShortcutCombo('Mod+C'), false);
assert.equal(shortcuts.toElectronAccelerator('Alt+Shift+B'), 'Alt+Shift+B');
const prefDir = await mkdtemp(join(tmpdir(), 'buddy-shortcuts-'));
try {
  const snapshots = [];
  const service = shortcuts.createShortcutService({
    prefsPath: join(prefDir, 'shortcuts.json'),
    isHeadless: true,
    onChanged: snapshot => snapshots.push(snapshot),
  });
  const initial = service.getSnapshot();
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
assert.equal(wallpaper.resolveWallpaperAssetPath('/tmp/wp', 'wp-abc.png'), '/tmp/wp/wp-abc.png');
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
const capDir = await mkdtemp(join(tmpdir(), 'buddy-capabilities-'));
try {
  const prefsPath = join(capDir, 'local-capabilities.json');
  const changed = [];
  const fakeBrowser = {
    disposeCalled: false,
    async open() { return { opened: true }; },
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
  assert.deepEqual(await service.invoke({ capability: 'browser', action: 'open', args: { url: 'https://example.com' } }), { ok: true, result: { opened: true } });
  assert.equal((await service.invoke({ capability: 'browser', action: 'missing' })).ok, false);
  assert.equal((await service.invoke({ capability: 'unknown', action: 'open' })).ok, false);
  assert.deepEqual(service.getConfig(), { browser: { mode: 'builtin', cdpEndpoint: 'http://127.0.0.1:9222' } });
  const savedConfig = service.setConfig({ browser: { mode: 'cdp', cdpEndpoint: '9223' } });
  assert.deepEqual(savedConfig, { browser: { mode: 'cdp', cdpEndpoint: 'http://127.0.0.1:9223' } });
  assert.throws(() => service.setConfig({ browser: { mode: 'bad', cdpEndpoint: '9222' } }));
  assert.throws(() => service.setConfig({ browser: { mode: 'cdp', cdpEndpoint: 'ftp://127.0.0.1:9222' } }));
  const reloaded = localCapabilities.createLocalCapabilityService({ prefsPath, browser: fakeBrowser });
  assert.equal(reloaded.list()[0].enabled, true);
  assert.deepEqual(reloaded.getConfig(), { browser: { mode: 'cdp', cdpEndpoint: 'http://127.0.0.1:9223' } });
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
  assert.equal((await service.invoke({ capability: 'browser', action: 'read' })).result.provider, 'builtin');
  service.setConfig({ browser: { mode: 'cdp', cdpEndpoint: '9333' } });
  assert.equal(cdpEndpoint, 'http://127.0.0.1:9333');
  assert.deepEqual(disposed, ['builtin']);
  const viaCdp = await service.invoke({ capability: 'browser', action: 'read' });
  assert.equal(viaCdp.result.provider, 'cdp');
  assert.equal(viaCdp.result.endpoint, 'http://127.0.0.1:9333');
  service.dispose();
  assert.deepEqual(disposed, ['builtin', 'cdp']);
} finally {
  await rm(switchDir, { recursive: true, force: true });
}
console.log('Desktop local feature checks passed.');
