import { createHash } from 'node:crypto';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import updater from '../apps/remote-desktop/updater.cjs';

const { createUpdateService } = updater;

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
          name: 'Buddy-0.1.2-linux-x86_64.AppImage',
          size: payload.length,
          browser_download_url: 'https://example.test/Buddy-0.1.2-linux-x86_64.AppImage',
          digest: `sha256:${digest}`,
        },
      ],
    },
  ];
}

async function createHarness(overrides = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'buddy-updater-'));
  const events = [];
  const opened = [];
  const app = {
    getVersion: () => '0.1.1',
    getPath: (name) => path.join(root, name === 'downloads' ? 'downloads' : 'userData'),
    isPackaged: true,
    quit: () => undefined,
  };
  const net = {
    fetch: async (url) => {
      if (url.includes('/releases?')) return new Response(JSON.stringify(releasePayload()), { status: 200 });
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
    app,
    net,
    shell,
    getWindows: () => [{ isDestroyed: () => false, webContents: { send: (channel, body) => events.push([channel, body]) } }],
    ...overrides,
  });
  await service.init();
  return { root, app, service, events, opened };
}

afterEach(() => {
  delete process.env.APPIMAGE;
});

describe('desktop update service', () => {
  it('checks GitHub releases, downloads with sha256 verification, and persists local prefs', async () => {
    process.env.APPIMAGE = '/tmp/Buddy.AppImage';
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
      expect(path.basename(ready.downloadedPath)).toBe('Buddy-0.1.2-linux-x86_64.AppImage');
      expect(events.some(([channel]) => channel === 'remote-local:updates:changed')).toBe(true);

      const skipped = await service.skipVersion('0.1.2');
      expect(skipped.skippedVersion).toBe('0.1.2');
      expect(skipped.promptVisible).toBe(false);
      const recheck = await service.check({ manual: false });
      expect(recheck.promptVisible).toBe(false);

      const autoOff = await service.setAutoCheck(false);
      expect(autoOff.autoCheck).toBe(false);
    } finally {
      service.dispose();
      await rm(root, { recursive: true, force: true });
      delete process.env.APPIMAGE;
    }
  });

  it('reports an error and discards the file when the digest mismatches', async () => {
    process.env.APPIMAGE = '/tmp/Buddy.AppImage';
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
    } finally {
      service.dispose();
      await rm(root, { recursive: true, force: true });
      delete process.env.APPIMAGE;
    }
  });

  it('opens the release page when the install mode is release-page', async () => {
    delete process.env.APPIMAGE;
    const { root, service, opened } = await createHarness();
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
