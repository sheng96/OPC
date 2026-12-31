import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { chmod, copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import policy from './updatePolicy.cjs';
import { createUpdateCache, MAX_DOWNLOAD_BYTES } from './updateCache.mjs';

const STARTUP_DELAY_MS = 8_000;
const PERIODIC_CHECK_MS = 6 * 60 * 60 * 1_000;
const CHECK_TIMEOUT_MS = 15_000;

function formatError(error) {
  const raw = error instanceof Error ? error.message : String(error);
  const firstLine = raw.split(/\r?\n/, 1)[0]?.trim() || raw.trim();
  return firstLine.length > 260 ? `${firstLine.slice(0, 257)}…` : firstLine;
}

export function createUpdateService({ app, net, shell, getWindows, platform = process.platform, arch = process.arch, spawnProcess = spawn }) {
  const installMode = policy.resolveInstallMode({
    platform,
    packaged: app.isPackaged,
    appImagePath: process.env.APPIMAGE,
  });
  const prefsPath = path.join(app.getPath('userData'), 'update-prefs.json');
  const cache = createUpdateCache({ directory: path.join(app.getPath('userData'), 'updates'), currentVersion: app.getVersion() });
  let initialization = null;
  let cleanupTimer = null;
  let cleanupRetry = null;

  let prefs = policy.sanitizeUpdatePrefs(null);
  let availableRelease = null;
  let availableAsset = null;
  let promptDismissedVersion = null;
  let activeCheck = null;
  let activeDownload = null;
  let activeInstall = null;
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
    if (activeInstall) return Promise.resolve(snapshot);
    if (activeDownload) return activeDownload;
    if (activeCheck) return activeCheck;
    activeCheck = (async () => {
      await init();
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
        const downloadedPath = availableAsset && installMode !== 'release-page' ? await cache.find(release, availableAsset) : null;
        const skipped = prefs.skippedVersion === release.version;
        const remindActive = prefs.remindAfter !== null && prefs.remindAfter > now;
        const promptVisible =
          !skipped && (manual || !remindActive) && promptDismissedVersion !== release.version;
        return update({
          state: downloadedPath ? 'ready' : 'available',
          checkedAt: now,
          availableVersion: release.version,
          releaseTitle: release.title,
          releaseNotes: release.notes,
          publishedAt: release.publishedAt,
          htmlUrl: release.htmlUrl,
          assetName: availableAsset?.name,
          assetSize: availableAsset?.size,
          progress: downloadedPath ? 100 : undefined,
          downloadedPath: downloadedPath ?? undefined,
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
    if (activeCheck) return Promise.reject(new Error('正在检查更新，请稍后重试'));
    if (activeInstall) return Promise.resolve(snapshot);
    if (activeDownload) return activeDownload;
    if (installMode === 'release-page') {
      return openReleasePage(snapshot.availableVersion).then(() => snapshot);
    }
    if (!availableAsset || !availableRelease) {
      return Promise.reject(new Error('当前没有可下载的更新'));
    }
    const release = availableRelease;
    const asset = availableAsset;
    activeDownload = (async () => {
      await init();
      await cleanupRetry;
      update({ state: 'downloading', progress: 0, error: undefined, downloadedPath: undefined });
      let tempPath;
      try {
        const cachedPath = await cache.find(release, asset);
        if (cachedPath) return update({ state: 'ready', progress: 100, downloadedPath: cachedPath, error: undefined });
        const targetPath = await cache.prepare(asset.name);
        tempPath = `${targetPath}.download`;
        const response = await net.fetch(asset.downloadUrl, {
          headers: {
            Accept: 'application/octet-stream',
            'User-Agent': `Buddy-Remote/${app.getVersion()}`,
          },
        });
        if (!response.ok || !response.body) throw new Error(`下载更新失败：HTTP ${response.status}`);
        const total = Number(response.headers.get('content-length')) || asset.size || 0;
        if (total > MAX_DOWNLOAD_BYTES) throw new Error('更新包体积异常，已中止下载');
        await rm(tempPath, { force: true });
        const output = createWriteStream(tempPath, { flags: 'wx', mode: 0o600 });
        const hash = createHash('sha256');
        let received = 0;
        let lastEmit = 0;
        const monitor = new Transform({
          transform(chunk, _encoding, callback) {
            const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            received += buffer.length;
            if (received > MAX_DOWNLOAD_BYTES) return callback(new Error('更新包体积异常，已中止下载'));
            hash.update(buffer);
            const now = Date.now();
            if (now - lastEmit >= 200) {
              lastEmit = now;
              const percent = total > 0 ? Math.min(99, Math.round((received / total) * 100)) : 0;
              update({ progress: percent });
            }
            callback(null, buffer);
          },
        });
        await pipeline(Readable.fromWeb(response.body), monitor, output);
        if (received === 0 || (total > 0 && received !== total) || (asset.size > 0 && received !== asset.size)) {
          throw new Error('更新包下载不完整，请重试');
        }
        const sha256 = hash.digest('hex');
        const expected = asset.digest?.startsWith('sha256:')
          ? asset.digest.slice('sha256:'.length).toLowerCase()
          : null;
        if (expected && sha256 !== expected) {
          throw new Error('更新包 SHA-256 校验失败，已丢弃下载文件');
        }
        await rm(targetPath, { force: true });
        await rename(tempPath, targetPath);
        await cache.remember({ name: asset.name, version: release.version, size: received, sha256 });
        return update({
          state: 'ready',
          progress: 100,
          downloadedPath: targetPath,
          error: undefined,
        });
      } catch (error) {
        if (tempPath) await rm(tempPath, { force: true }).catch(() => undefined);
        return update({ state: 'error', progress: undefined, downloadedPath: undefined, error: formatError(error) });
      } finally {
        activeDownload = null;
      }
    })();
    return activeDownload;
  };

  const installReady = async () => {
    if (snapshot.state !== 'ready' || !snapshot.downloadedPath) {
      throw new Error('更新包尚未下载完成');
    }
    const downloadedPath = snapshot.downloadedPath;
    try {
      if (!availableRelease || !availableAsset || (await cache.find(availableRelease, availableAsset)) !== downloadedPath) {
        throw new Error('更新包已失效，请重新下载');
      }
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
            const child = spawnProcess(downloadedPath, ['/S', '--updated', '--force-run'], { detached: true, stdio: 'ignore', windowsHide: true });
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
            const child = spawnProcess(current, [], { detached: true, stdio: 'ignore' });
            child.unref();
          });
          app.quit();
        }, 200);
        return { ok: true };
      }
      throw new Error('当前系统不支持自动安装，请前往发布页下载');
    } catch (error) {
      const message = formatError(error);
      update({ state: 'error', error: message, downloadedPath: undefined });
      return { ok: false, error: message };
    }
  };

  const install = () => {
    if (activeInstall) return activeInstall;
    activeInstall = installReady().finally(() => {
      if (installMode !== 'auto' || snapshot.state !== 'ready') activeInstall = null;
    });
    return activeInstall;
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

  const init = () => {
    if (initialization) return initialization;
    initialization = (async () => {
      await loadPrefs();
      if (app.isPackaged) {
        // Windows 可能在新版启动时仍占用安装包，稍后重试一次。
        await cache.cleanup().catch(() => {
          cleanupTimer = setTimeout(() => {
            if (!activeDownload && !activeInstall) cleanupRetry = cache.cleanup().catch(() => undefined);
          }, 10_000);
          cleanupTimer.unref();
        });
      }
      scheduleAutoCheck();
      return update({});
    })();
    return initialization;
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
    dispose: () => {
      clearTimers();
      if (cleanupTimer) clearTimeout(cleanupTimer);
    },
  };
}
