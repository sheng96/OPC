'use strict';

const { createHash } = require('node:crypto');
const { createWriteStream } = require('node:fs');
const { chmod, copyFile, mkdir, readFile, rename, rm, writeFile } = require('node:fs/promises');
const { Readable } = require('node:stream');
const { spawn } = require('node:child_process');
const path = require('node:path');
const policy = require('./updatePolicy.cjs');

const STARTUP_DELAY_MS = 8_000;
const PERIODIC_CHECK_MS = 6 * 60 * 60 * 1_000;
const CHECK_TIMEOUT_MS = 15_000;
const MAX_DOWNLOAD_BYTES = 1_200 * 1_000_000;

function formatError(error) {
  const raw = error instanceof Error ? error.message : String(error);
  const firstLine = raw.split(/\r?\n/, 1)[0]?.trim() || raw.trim();
  return firstLine.length > 260 ? `${firstLine.slice(0, 257)}…` : firstLine;
}

function createUpdateService({ app, net, shell, getWindows }) {
  const platform = process.platform;
  const arch = process.arch;
  const installMode = policy.resolveInstallMode({
    platform,
    packaged: app.isPackaged,
    appImagePath: process.env.APPIMAGE,
  });
  const prefsPath = path.join(app.getPath('userData'), 'update-prefs.json');

  let prefs = policy.sanitizeUpdatePrefs(null);
  let availableRelease = null;
  let availableAsset = null;
  let promptDismissedVersion = null;
  let activeCheck = null;
  let activeDownload = null;
  let startupTimer = null;
  let periodicTimer = null;
  let snapshot = {
    state: 'idle',
    currentVersion: app.getVersion(),
    installMode,
    autoCheck: prefs.autoCheck,
    skippedVersion: prefs.skippedVersion,
    remindAfter: prefs.remindAfter,
    promptVisible: false,
  };

  const broadcast = () => {
    for (const win of getWindows()) {
      if (!win.isDestroyed()) win.webContents.send('remote-local:updates:changed', snapshot);
    }
  };

  const update = (patch) => {
    snapshot = { ...snapshot, ...patch, autoCheck: prefs.autoCheck, skippedVersion: prefs.skippedVersion, remindAfter: prefs.remindAfter };
    broadcast();
    return snapshot;
  };

  const loadPrefs = async () => {
    try {
      const raw = await readFile(prefsPath, 'utf8');
      prefs = policy.sanitizeUpdatePrefs(JSON.parse(raw));
    } catch {
      prefs = policy.sanitizeUpdatePrefs(null);
    }
  };

  const savePrefs = async () => {
    try {
      await mkdir(path.dirname(prefsPath), { recursive: true });
      await writeFile(prefsPath, JSON.stringify(prefs), 'utf8');
    } catch {
      // 本地偏好写入失败不影响本次会话内的更新流程。
    }
  };

  const clearTimers = () => {
    if (startupTimer) clearTimeout(startupTimer);
    if (periodicTimer) clearInterval(periodicTimer);
    startupTimer = null;
    periodicTimer = null;
  };

  const scheduleAutoCheck = () => {
    clearTimers();
    if (!prefs.autoCheck || !app.isPackaged) return;
    startupTimer = setTimeout(() => {
      void check({ manual: false });
    }, STARTUP_DELAY_MS);
    periodicTimer = setInterval(() => {
      void check({ manual: false });
    }, PERIODIC_CHECK_MS);
  };

  const check = ({ manual = false } = {}) => {
    if (activeCheck) return activeCheck;
    activeCheck = (async () => {
      update({ state: 'checking', error: undefined });
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS);
      try {
        const response = await net.fetch(policy.RELEASES_API_URL, {
          headers: {
            Accept: 'application/vnd.github+json',
            'User-Agent': `Buddy-Remote/${app.getVersion()}`,
          },
          signal: controller.signal,
        });
        if (!response.ok) throw new Error(`检查更新失败：GitHub HTTP ${response.status}`);
        const payload = await response.json();
        const release = policy.selectNewestRelease(payload, app.getVersion());
        const now = Date.now();
        if (!release) {
          availableRelease = null;
          availableAsset = null;
          return update({
            state: 'up-to-date',
            checkedAt: now,
            availableVersion: undefined,
            releaseTitle: undefined,
            releaseNotes: undefined,
            publishedAt: undefined,
            htmlUrl: undefined,
            assetName: undefined,
            assetSize: undefined,
            progress: undefined,
            downloadedPath: undefined,
            promptVisible: false,
            error: undefined,
          });
        }
        availableRelease = release;
        availableAsset = policy.selectPlatformAsset(release, { platform, arch });
        const skipped = prefs.skippedVersion === release.version;
        const remindActive = prefs.remindAfter !== null && prefs.remindAfter > now;
        const promptVisible =
          !skipped && (manual || !remindActive) && promptDismissedVersion !== release.version;
        return update({
          state: 'available',
          checkedAt: now,
          availableVersion: release.version,
          releaseTitle: release.title,
          releaseNotes: release.notes,
          publishedAt: release.publishedAt,
          htmlUrl: release.htmlUrl,
          assetName: availableAsset?.name,
          assetSize: availableAsset?.size,
          progress: undefined,
          downloadedPath: undefined,
          promptVisible,
          error: undefined,
        });
      } catch (error) {
        return update({
          state: 'error',
          checkedAt: Date.now(),
          promptVisible: false,
          error: formatError(error),
        });
      } finally {
        clearTimeout(timeout);
        activeCheck = null;
      }
    })();
    return activeCheck;
  };

  const openReleasePage = async (version) => {
    let url = `${policy.REPOSITORY_URL}/releases`;
    if (version && availableRelease?.version === version) url = availableRelease.htmlUrl;
    else if (typeof version === 'string' && /^\d+\.\d+\.\d+/.test(version)) {
      url = `${policy.REPOSITORY_URL}/releases/tag/v${version}`;
    }
    await shell.openExternal(url);
    return { ok: true };
  };

  const download = () => {
    if (activeDownload) return activeDownload;
    if (installMode === 'release-page') {
      return openReleasePage(snapshot.availableVersion).then(() => snapshot);
    }
    if (!availableAsset || !availableRelease) {
      return Promise.reject(new Error('当前没有可下载的更新'));
    }
    if (snapshot.state === 'ready' && snapshot.downloadedPath) return Promise.resolve(snapshot);
    activeDownload = (async () => {
      const dir = app.getPath('downloads');
      const targetPath = path.join(dir, availableAsset.name);
      const tempPath = `${targetPath}.download`;
      update({ state: 'downloading', progress: 0, error: undefined, promptVisible: false });
      try {
        await mkdir(dir, { recursive: true });
        const response = await net.fetch(availableAsset.downloadUrl, {
          headers: {
            Accept: 'application/octet-stream',
            'User-Agent': `Buddy-Remote/${app.getVersion()}`,
          },
        });
        if (!response.ok || !response.body) throw new Error(`下载更新失败：HTTP ${response.status}`);
        const total = Number(response.headers.get('content-length')) || availableAsset.size || 0;
        await rm(tempPath, { force: true });
        const output = createWriteStream(tempPath);
        const hash = createHash('sha256');
        let received = 0;
        let lastEmit = 0;
        try {
          for await (const chunk of Readable.fromWeb(response.body)) {
            const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            received += buffer.length;
            if (received > MAX_DOWNLOAD_BYTES) throw new Error('更新包体积异常，已中止下载');
            hash.update(buffer);
            if (!output.write(buffer)) {
              await new Promise((resolve) => output.once('drain', resolve));
            }
            const now = Date.now();
            if (now - lastEmit >= 200) {
              lastEmit = now;
              const percent = total > 0 ? Math.min(99, Math.round((received / total) * 100)) : 0;
              update({ progress: percent });
            }
          }
          await new Promise((resolve, reject) => {
            output.end(resolve);
            output.once('error', reject);
          });
        } catch (error) {
          output.destroy();
          await rm(tempPath, { force: true });
          throw error;
        }
        const expected = availableAsset.digest?.startsWith('sha256:')
          ? availableAsset.digest.slice('sha256:'.length).toLowerCase()
          : null;
        if (expected && hash.digest('hex') !== expected) {
          await rm(tempPath, { force: true });
          throw new Error('更新包 SHA-256 校验失败，已丢弃下载文件');
        }
        await rm(targetPath, { force: true });
        await rename(tempPath, targetPath);
        return update({
          state: 'ready',
          progress: 100,
          downloadedPath: targetPath,
          promptVisible: false,
          error: undefined,
        });
      } catch (error) {
        return update({ state: 'error', progress: undefined, error: formatError(error) });
      } finally {
        activeDownload = null;
      }
    })();
    return activeDownload;
  };

  const install = async () => {
    if (snapshot.state !== 'ready' || !snapshot.downloadedPath) {
      throw new Error('更新包尚未下载完成');
    }
    const downloadedPath = snapshot.downloadedPath;
    try {
      if (installMode === 'release-page') {
        await openReleasePage(snapshot.availableVersion);
        return { ok: true };
      }
      if (installMode === 'manual-dmg') {
        const failure = await shell.openPath(downloadedPath);
        if (failure) throw new Error(failure);
        return { ok: true };
      }
      if (platform === 'win32') {
        setTimeout(() => {
          app.once('quit', () => {
            const child = spawn(downloadedPath, ['/S'], { detached: true, stdio: 'ignore' });
            child.unref();
          });
          app.quit();
        }, 200);
        return { ok: true };
      }
      if (platform === 'linux' && process.env.APPIMAGE) {
        const current = process.env.APPIMAGE;
        const staged = `${current}.update`;
        await copyFile(downloadedPath, staged);
        await chmod(staged, 0o755);
        await rename(staged, current);
        setTimeout(() => {
          app.once('quit', () => {
            const child = spawn(current, [], { detached: true, stdio: 'ignore' });
            child.unref();
          });
          app.quit();
        }, 200);
        return { ok: true };
      }
      throw new Error('当前系统不支持自动安装，请前往发布页下载');
    } catch (error) {
      const message = formatError(error);
      update({ state: 'error', error: message });
      return { ok: false, error: message };
    }
  };

  const setAutoCheck = async (enabled) => {
    prefs.autoCheck = enabled === true;
    await savePrefs();
    if (prefs.autoCheck) scheduleAutoCheck();
    else clearTimers();
    return update({ autoCheck: prefs.autoCheck });
  };

  const skipVersion = async (version) => {
    const target = typeof version === 'string' && version.trim() ? version.trim() : snapshot.availableVersion;
    if (!target) return snapshot;
    prefs.skippedVersion = target;
    prefs.remindAfter = null;
    await savePrefs();
    return update({ promptVisible: false });
  };

  const remindLater = async (hours) => {
    const amount = typeof hours === 'number' && Number.isFinite(hours) && hours > 0 ? hours : 24;
    prefs.remindAfter = Date.now() + amount * 60 * 60 * 1_000;
    await savePrefs();
    return update({ promptVisible: false });
  };

  const dismissPrompt = () => {
    if (snapshot.availableVersion) promptDismissedVersion = snapshot.availableVersion;
    return update({ promptVisible: false });
  };

  const init = async () => {
    await loadPrefs();
    snapshot = {
      ...snapshot,
      autoCheck: prefs.autoCheck,
      skippedVersion: prefs.skippedVersion,
      remindAfter: prefs.remindAfter,
    };
    scheduleAutoCheck();
    broadcast();
    return snapshot;
  };

  return {
    init,
    getSnapshot: () => snapshot,
    check,
    download,
    install,
    setAutoCheck,
    skipVersion,
    remindLater,
    dismissPrompt,
    openReleasePage,
    dispose: clearTimers,
  };
}

module.exports = { createUpdateService };
