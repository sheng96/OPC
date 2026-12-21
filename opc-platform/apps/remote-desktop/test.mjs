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
console.log('Desktop local feature checks passed.');
