import { describe, expect, it, vi } from 'vitest';
import {
  AUTO_UPDATE_CHECK_INTERVAL_MS,
  checkMobileUpdate,
  compareMobileSemver,
  extractAndroidVersion,
  resolveMobileUpdateDownloadUrl,
  shouldAutoCheckMobileUpdate,
} from './mobileUpdates';

describe('mobileUpdates', () => {
  it('compares stable and prerelease SemVer cleanly', () => {
    expect(compareMobileSemver('0.2.0', '0.1.0')).toBeGreaterThan(0);
    expect(compareMobileSemver('0.2.0', '0.2.0-rc.1')).toBeGreaterThan(0);
    expect(compareMobileSemver('0.2.0-rc.2', '0.2.0-rc.1')).toBeGreaterThan(0);
    expect(compareMobileSemver('v1.0.0', '1.0.0')).toBe(0);
    expect(compareMobileSemver('0.1.0', '0.2.0')).toBeLessThan(0);
    expect(extractAndroidVersion('android-v0.3.2', 'Buddy-0.3.2-android.apk')).toBe('0.3.2');
    expect(extractAndroidVersion('v0.2.8', 'Buddy-0.2.8-android.apk')).toBe('0.2.8');
    expect(extractAndroidVersion('custom-tag', 'Buddy-0.4.0-android.apk')).toBe('0.4.0');
  });

  it('throttles automatic checks for six hours', () => {
    const now = 1_700_000_000_000;
    expect(shouldAutoCheckMobileUpdate(0, now)).toBe(true);
    expect(shouldAutoCheckMobileUpdate(now - AUTO_UPDATE_CHECK_INTERVAL_MS + 1_000, now)).toBe(false);
    expect(shouldAutoCheckMobileUpdate(now - AUTO_UPDATE_CHECK_INTERVAL_MS, now)).toBe(true);
  });

  it('offers a direct download without relying on a desktop host', async () => {
    const url = 'https://example.com/Buddy-0.3.1-android.apk';
    await expect(resolveMobileUpdateDownloadUrl({
      currentVersion: '0.2.8', available: true, hasUpdate: true, source: 'github', githubDownloadUrl: url,
    })).resolves.toEqual({ url });
  });

  it('discovers standalone android-v* releases using the GitHub API', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify([
          {
            draft: false,
            prerelease: false,
            tag_name: 'relay-v0.9.0',
            html_url: 'https://github.com/sheng96/OPC/releases/tag/relay-v0.9.0',
            assets: [
              {
                name: 'buddy-relay-0.9.0.mjs',
                size: 55_000,
                browser_download_url: 'https://example.com/buddy-relay-0.9.0.mjs',
              },
            ],
          },
          {
            draft: false,
            prerelease: false,
            tag_name: 'android-v0.3.1',
            html_url: 'https://github.com/sheng96/OPC/releases/tag/android-v0.3.1',
            body: 'Android fix',
            assets: [
              {
                name: 'Buddy-0.3.1-android.apk',
                size: 20_000_000,
                digest: 'sha256:' + 'ab'.repeat(32),
                browser_download_url: 'https://example.com/Buddy-0.3.1-android.apk',
              },
            ],
          },
          {
            draft: false,
            prerelease: false,
            tag_name: 'v0.2.8',
            html_url: 'https://github.com/sheng96/OPC/releases/tag/v0.2.8',
            assets: [
              {
                name: 'Buddy-0.2.8-android.apk',
                size: 19_000_000,
                browser_download_url: 'https://example.com/Buddy-0.2.8-android.apk',
              },
            ],
          },
        ]),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    try {
      const checked = await checkMobileUpdate('0.2.8');
      expect(checked.source).toBe('github');
      expect(checked.available).toBe(true);
      expect(checked.hasUpdate).toBe(true);
      expect(checked.latestVersion).toBe('0.3.1');
      expect(checked.sha256).toBe('ab'.repeat(32));
      expect(checked.githubDownloadUrl).toBe('https://example.com/Buddy-0.3.1-android.apk');
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
