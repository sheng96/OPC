import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildMacUpdateManifestYaml } from './generate-mac-update-manifest.mjs';
import { verifyUnpackedDirectory } from './verify-packaged-assets.mjs';
import { createPackage } from '@electron/asar';

const tempDirs = [];

it('发布流程上传 Linux 构建所生成的全部安装包格式', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/release-desktop.yml', import.meta.url), 'utf8');
  for (const extension of ['AppImage', 'deb', 'rpm']) {
    expect(workflow).toContain('opc-platform/release/remote-desktop/*.' + extension);
  }
});

function makeTempDir(prefix) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeFixtureFile(baseDir, relPath, content = 'fixture') {
  const fullPath = path.join(baseDir, relPath);
  mkdirSync(path.dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, content);
  return fullPath;
}

async function populateCompleteResources(resourcesDir, options = {}) {
  const source = makeTempDir('buddy-remote-source-');
  writeFixtureFile(source, 'package.json', JSON.stringify({ name:'buddy-remote', main:'main.cjs' }));
  writeFixtureFile(source, 'main.cjs', '// local window host');
  if (!options.missingPreload) writeFixtureFile(source, 'preload.cjs', '// local window bridge');
  writeFixtureFile(source, 'ui/index.html', '<script type="module" src="./assets/client.js"></script>');
  writeFixtureFile(source, 'ui/assets/client.js', '// compiled view');
  if (options.backend) writeFixtureFile(source, 'node_modules/better-sqlite3/index.js', '// forbidden backend dependency');
  mkdirSync(resourcesDir, { recursive:true });
  await createPackage(source, path.join(resourcesDir, 'app.asar'));
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('verifyUnpackedDirectory', () => {
  it('passes complete macOS, Windows, and Linux unpacked layouts', async () => {
    const macRoot = makeTempDir('buddy-mac-');
    const macResources = path.join(macRoot, 'Buddy.app', 'Contents', 'Resources');
    await populateCompleteResources(macResources);
    writeFixtureFile(macResources, 'brand/trayTemplate.png', 'png');
    writeFixtureFile(macResources, 'brand/trayTemplate@2x.png', 'png');
    const macResult = verifyUnpackedDirectory(macRoot);
    expect(macResult.found.platform).toBe('darwin');
    expect(macResult.failed).toHaveLength(0);

    const winRoot = makeTempDir('buddy-win-');
    writeFixtureFile(winRoot, 'Buddy.exe', 'mz');
    await populateCompleteResources(path.join(winRoot, 'resources'));
    const winResult = verifyUnpackedDirectory(winRoot);
    expect(winResult.found.platform).toBe('win32');
    expect(winResult.failed).toHaveLength(0);

    const linuxRoot = makeTempDir('buddy-linux-');
    writeFixtureFile(linuxRoot, 'buddy', 'elf');
    await populateCompleteResources(path.join(linuxRoot, 'resources'));
    const linuxResult = verifyUnpackedDirectory(linuxRoot);
    expect(linuxResult.found.platform).toBe('linux');
    expect(linuxResult.failed).toHaveLength(0);
  });

  it('rejects missing client bridge and a bundled backend dependency', async () => {
    const root = makeTempDir('buddy-bad-');
    writeFixtureFile(root, 'buddy-remote', 'elf');
    await populateCompleteResources(path.join(root,'resources'), { missingPreload:true, backend:true });
    const result = verifyUnpackedDirectory(root);
    expect(result.failed.map(([name])=>name)).toEqual(['client entrypoints','no backend/native addons']);
  });
});

describe('buildMacUpdateManifestYaml', () => {
  it('merges arm64 and x64 dmg/zip checksums into a valid latest-mac.yml', async () => {
    const dir = makeTempDir('buddy-mac-manifest-');
    const fixtures = [
      ['Buddy-0.2.0-mac-arm64.dmg', 'arm64-dmg-bytes'],
      ['Buddy-0.2.0-mac-arm64.zip', 'arm64-zip-bytes'],
      ['Buddy-0.2.0-mac-x64.dmg', 'x64-dmg-bytes'],
      ['Buddy-0.2.0-mac-x64.zip', 'x64-zip-bytes'],
    ];
    for (const [name, content] of fixtures) {
      writeFixtureFile(dir, name, content);
    }

    const yaml = await buildMacUpdateManifestYaml({ releaseDir: dir, version: 'v0.2.0' });
    const expectedPrimaryHash = createHash('sha512').update('x64-zip-bytes').digest('base64');

    expect(yaml).toContain('version: 0.2.0');
    expect(yaml).toContain('  - url: Buddy-0.2.0-mac-arm64.zip');
    expect(yaml).toContain('  - url: Buddy-0.2.0-mac-x64.zip');
    expect(yaml).toContain('  - url: Buddy-0.2.0-mac-arm64.dmg');
    expect(yaml).toContain('  - url: Buddy-0.2.0-mac-x64.dmg');
    expect(yaml).toContain('path: Buddy-0.2.0-mac-x64.zip');
    expect(yaml).toContain(`sha512: ${expectedPrimaryHash}`);
  });

  it('throws when any required arch/format installer is missing', async () => {
    const dir = makeTempDir('buddy-mac-incomplete-');
    writeFixtureFile(dir, 'Buddy-0.2.0-mac-arm64.dmg', 'a');
    writeFixtureFile(dir, 'Buddy-0.2.0-mac-arm64.zip', 'b');

    await expect(
      buildMacUpdateManifestYaml({ releaseDir: dir, version: '0.2.0' }),
    ).rejects.toThrow(/x64\.zip/);
  });
});
