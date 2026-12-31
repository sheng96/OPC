import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm, readFile, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createUpdateService } from '../apps/remote-desktop/updater.mjs';
import { createUpdateCache } from '../apps/remote-desktop/updateCache.mjs';

const payload = new TextEncoder().encode('fake-installer-bytes');
const digest = createHash('sha256').update(payload).digest('hex');

function releasePayload() {
  return [
    {
      tag_name: 'v0.1.2',
      draft: false,
      prerelease: false,
      name: 'Buddy 0.1.2',
      body: 'release notes',
      published_at: '2026-12-17T06:35:03Z',
      html_url: 'https://github.com/sheng96/OPC/releases/tag/v0.1.2',
      assets: [
        {
          name: 'Buddy-0.1.2-win-x64.exe',
          size: payload.length,
          browser_download_url: 'https://example.test/Buddy-0.1.2-win-x64.exe',
          digest: 'sha256:' + digest,
        },
        {
          name: 'Buddy-0.1.2-linux-x86_64.AppImage',
          size: payload.length,
          browser_download_url: 'https://example.test/Buddy-0.1.2-linux-x86_64.AppImage',
          digest: `sha256:${digest}`,
        },
      ],
    },
  ];
}

async function createHarness({ root: existingRoot, version = '0.1.1', ...overrides } = {}) {
  const root = existingRoot ?? await mkdtemp(path.join(tmpdir(), 'buddy-updater-'));
  const events = [];
  const opened = [];
  const app = {
    getVersion: () => version,
    getPath: (name) => path.join(root, name === 'downloads' ? 'downloads' : 'userData'),
    isPackaged: true,
    quit: () => undefined,
  };
  let downloads = 0;
  const net = {
    fetch: async (url) => {
      if (url.includes('/releases?')) return new Response(JSON.stringify(releasePayload()), { status: 200 });
      downloads++;
      return new Response(payload, {
        status: 200,
        headers: { 'content-length': String(payload.length) },
      });
    },
  };
  const shell = {
    openExternal: async (url) => void opened.push(url),
    openPath: async (file) => void opened.push(file),
  };
  const service = createUpdateService({
    platform: 'win32',
    app,
    net,
    shell,
    getWindows: () => [{ isDestroyed: () => false, webContents: { send: (channel, body) => events.push([channel, body]) } }],
    ...overrides,
  });
  await service.init();
  return { root, app, service, events, opened, downloads: () => downloads };
}

describe('desktop update service', () => {
  it('checks GitHub releases, downloads with sha256 verification, and persists local prefs', async () => {
    const { root, service, events } = await createHarness();
    try {
      const checked = await service.check({ manual: true });
      expect(checked.state).toBe('available');
      expect(checked.availableVersion).toBe('0.1.2');
      expect(checked.installMode).toBe('auto');
      expect(checked.promptVisible).toBe(true);

      const ready = await service.download();
      expect(ready.state).toBe('ready');
      expect(ready.progress).toBe(100);
      expect(await readFile(ready.downloadedPath)).toEqual(Buffer.from(payload));
      expect(ready.downloadedPath).toBe(path.join(root, 'userData', 'updates', 'Buddy-0.1.2-win-x64.exe'));
      await expect(readdir(path.join(root, 'downloads'))).rejects.toMatchObject({ code: 'ENOENT' });
      expect(events.some(([channel]) => channel === 'remote-local:updates:changed')).toBe(true);

      const skipped = await service.skipVersion('0.1.2');
      expect(skipped.skippedVersion).toBe('0.1.2');
      expect(skipped.promptVisible).toBe(false);
      const recheck = await service.check({ manual: false });
      expect(recheck.promptVisible).toBe(false);
      expect(recheck.state).toBe('ready');

      const autoOff = await service.setAutoCheck(false);
      expect(autoOff.autoCheck).toBe(false);
    } finally {
      service.dispose();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('reports an error and discards the file when the digest mismatches', async () => {
    const { root, service } = await createHarness({
      net: {
        fetch: async (url) => {
          if (url.includes('/releases?')) {
            const list = releasePayload();
            list[0].assets[0].digest = 'sha256:' + '0'.repeat(64);
            return new Response(JSON.stringify(list), { status: 200 });
          }
          return new Response(payload, {
            status: 200,
            headers: { 'content-length': String(payload.length) },
          });
        },
      },
    });
    try {
      await service.check({ manual: true });
      const result = await service.download();
      expect(result.state).toBe('error');
      expect(result.error).toContain('SHA-256 校验失败');
      expect(await readdir(path.join(root, 'userData', 'updates'))).toEqual([]);
    } finally {
      service.dispose();
      await rm(root, { recursive: true, force: true });
      delete process.env.APPIMAGE;
    }
  });

  it('reuses verified packages across restarts, then cleans only private files after upgrade', async () => {
    const first = await createHarness();
    const { root } = first;
    const services = [first.service];
    try {
      await first.service.check();
      const ready = await first.service.download();
      const directory = path.dirname(ready.downloadedPath);
      const manual = path.join(root, 'downloads', path.basename(ready.downloadedPath));
      await mkdir(path.dirname(manual));
      await writeFile(manual, 'manual');
      await writeFile(ready.downloadedPath + '.download', 'interrupted');
      first.service.dispose();
      const retry = await createHarness({ root });
      services.push(retry.service);
      expect((await retry.service.check()).state).toBe('ready');
      expect((await retry.service.download()).downloadedPath).toBe(ready.downloadedPath);
      expect(retry.downloads()).toBe(0);
      expect(await readdir(directory)).not.toContain(path.basename(ready.downloadedPath) + '.download');
      retry.service.dispose();
      const upgraded = await createHarness({ root, version: '0.1.2' });
      services.push(upgraded.service);
      expect(await readdir(directory)).toEqual([]);
      expect(await readFile(manual, 'utf8')).toBe('manual');
    } finally {
      for (const service of services) service.dispose();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('rejects modified installers at launch and downloads a fresh copy on retry', async () => {
    const harness = await createHarness();
    const { root, service } = harness;
    try {
      await service.check();
      const ready = await service.download();
      await writeFile(ready.downloadedPath, Buffer.alloc(payload.length));
      expect((await service.install()).ok).toBe(false);
      expect((await service.download()).state).toBe('ready');
      expect(harness.downloads()).toBe(2);
      expect(await readFile(ready.downloadedPath)).toEqual(Buffer.from(payload));
    } finally {
      service.dispose();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('runs the Windows silent upgrade once and requests relaunch', async () => {
    const spawnProcess = vi.fn(() => ({ unref: vi.fn() }));
    const { root, app, service } = await createHarness({ spawnProcess });
    try {
      await service.check();
      const ready = await service.download();
      let onQuit;
      app.once = (event, cb) => { if (event === 'quit') onQuit = cb; };
      app.quit = () => onQuit();
      vi.useFakeTimers({ toFake: ['setTimeout'] });
      await Promise.all([service.install(), service.install()]);
      vi.advanceTimersByTime(250);
      expect(spawnProcess).toHaveBeenCalledTimes(1);
      expect(spawnProcess).toHaveBeenCalledWith(ready.downloadedPath, ['/S', '--updated', '--force-run'], expect.any(Object));
    } finally {
      vi.useRealTimers();
      service.dispose();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('cleans expired installers and drops partial transfers', async () => {
    const { root, service } = await createHarness();
    let retry;
    try {
      await service.check();
      const ready = await service.download();
      const directory = path.dirname(ready.downloadedPath);
      const manifest = path.join(directory, 'pending.json');
      const record = JSON.parse(await readFile(manifest, 'utf8'));
      await writeFile(manifest, JSON.stringify({ ...record, createdAt: Date.now() - 8 * 86400000 }));
      service.dispose();
      retry = await createHarness({ root, net: { fetch: async (url) => url.includes('/releases?')
        ? Response.json(releasePayload()) : new Response(payload.slice(0, 3)) } });
      expect(await readdir(directory)).toEqual([]);
      await retry.service.check();
      expect((await retry.service.download()).state).toBe('error');
      expect(await readdir(directory)).toEqual([]);
    } finally {
      service.dispose();
      retry?.service.dispose();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('keeps unrelated files and refuses redirected cache directories', async () => {
    const { root, service } = await createHarness();
    try {
      const directory = path.join(root, 'userData', 'updates');
      const note = path.join(directory, 'notes.txt');
      await writeFile(note, 'keep');
      await service.check();
      const ready = await service.download();
      expect(await readFile(note, 'utf8')).toBe('keep');
      expect((await service.check()).state).toBe('ready');
      const other = path.join(root, 'downloads');
      await mkdir(other);
      const manual = path.join(other, path.basename(ready.downloadedPath));
      await writeFile(manual, 'manual');
      const linked = path.join(root, 'linked');
      await symlink(other, linked, 'junction');
      const unsafeCache = createUpdateCache({ directory: linked, currentVersion: '0.1.2' });
      await expect(unsafeCache.cleanup()).rejects.toThrow('更新缓存目录无效');
      expect(await readFile(manual, 'utf8')).toBe('manual');
      await rm(linked);
    } finally {
      service.dispose();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('opens the release page when the install mode is release-page', async () => {
    const { root, service, opened } = await createHarness({ platform: 'freebsd' });
    try {
      const checked = await service.check({ manual: true });
      expect(checked.installMode).toBe('release-page');
      await service.download();
      expect(opened[0]).toBe('https://github.com/sheng96/OPC/releases/tag/v0.1.2');
    } finally {
      service.dispose();
      await rm(root, { recursive: true, force: true });
    }
  });
});
