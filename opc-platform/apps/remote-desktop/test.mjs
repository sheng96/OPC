import { build } from 'vite';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import policy from './updatePolicy.cjs';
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
