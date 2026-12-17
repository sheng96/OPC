'use strict';

const REPOSITORY = 'sheng96/OPC';
const REPOSITORY_URL = `https://github.com/${REPOSITORY}`;
const RELEASES_API_URL = `https://api.github.com/repos/${REPOSITORY}/releases?per_page=30`;
const REMIND_LATER_MS = 24 * 60 * 60 * 1000;

function parseVersion(raw) {
  const cleaned = String(raw ?? '').trim().replace(/^v/i, '');
  const [core = '0', prereleasePart = ''] = cleaned.split('-', 2);
  const parts = core.split('.').map((segment) => {
    const num = Number.parseInt(segment, 10);
    return Number.isFinite(num) && num >= 0 ? num : 0;
  });
  return {
    major: parts[0] ?? 0,
    minor: parts[1] ?? 0,
    patch: parts[2] ?? 0,
    prerelease: prereleasePart ? prereleasePart.split('.').filter(Boolean) : [],
  };
}

function compareVersions(left, right) {
  const a = parseVersion(left);
  const b = parseVersion(right);
  for (const diff of [a.major - b.major, a.minor - b.minor, a.patch - b.patch]) {
    if (diff !== 0) return diff < 0 ? -1 : 1;
  }
  if (a.prerelease.length === 0 && b.prerelease.length === 0) return 0;
  if (a.prerelease.length === 0) return 1;
  if (b.prerelease.length === 0) return -1;
  const maxLen = Math.max(a.prerelease.length, b.prerelease.length);
  for (let i = 0; i < maxLen; i += 1) {
    const leftId = a.prerelease[i];
    const rightId = b.prerelease[i];
    if (leftId === undefined) return -1;
    if (rightId === undefined) return 1;
    const leftNum = /^\d+$/.test(leftId) ? Number(leftId) : null;
    const rightNum = /^\d+$/.test(rightId) ? Number(rightId) : null;
    if (leftNum !== null && rightNum !== null) {
      if (leftNum !== rightNum) return leftNum < rightNum ? -1 : 1;
    } else if (leftNum !== null) {
      return -1;
    } else if (rightNum !== null) {
      return 1;
    } else if (leftId !== rightId) {
      return leftId < rightId ? -1 : 1;
    }
  }
  return 0;
}

/** 只接受桌面端标签 vX.Y.Z，排除 android-v* / relay-v* / relay-latest。 */
function isDesktopReleaseTag(tagName) {
  return /^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(String(tagName ?? '').trim());
}

function normalizeRelease(raw) {
  if (!raw || typeof raw !== 'object' || raw.draft === true) return null;
  const tagName = typeof raw.tag_name === 'string' ? raw.tag_name.trim() : '';
  if (!isDesktopReleaseTag(tagName)) return null;
  const version = tagName.replace(/^v/i, '');
  const assets = Array.isArray(raw.assets)
    ? raw.assets.flatMap((asset) => {
        if (!asset || typeof asset !== 'object' || typeof asset.name !== 'string') return [];
        if (typeof asset.browser_download_url !== 'string') return [];
        return [
          {
            name: asset.name,
            size: typeof asset.size === 'number' ? asset.size : 0,
            downloadUrl: asset.browser_download_url,
            digest: typeof asset.digest === 'string' ? asset.digest : undefined,
          },
        ];
      })
    : [];
  return {
    version,
    tagName,
    title: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : `Buddy ${version}`,
    notes: typeof raw.body === 'string' ? raw.body : '',
    publishedAt: typeof raw.published_at === 'string' ? raw.published_at : '',
    htmlUrl: typeof raw.html_url === 'string' ? raw.html_url : `${REPOSITORY_URL}/releases/tag/${tagName}`,
    prerelease: raw.prerelease === true,
    assets,
  };
}

/** 选择比当前版本更新的最新正式桌面版本。 */
function selectNewestRelease(rawReleases, currentVersion) {
  if (!Array.isArray(rawReleases)) return null;
  const candidates = rawReleases
    .map(normalizeRelease)
    .filter((release) => release && !release.prerelease)
    .filter((release) => compareVersions(release.version, currentVersion) > 0);
  candidates.sort((left, right) => compareVersions(right.version, left.version));
  return candidates[0] ?? null;
}

/** 按平台/架构选择可直接安装的安装包。 */
function selectPlatformAsset(release, { platform, arch }) {
  if (!release || !Array.isArray(release.assets)) return null;
  const normalizeArch = (value) => (String(value).toLowerCase() === 'arm64' ? 'arm64' : 'x64');
  let suffix;
  if (platform === 'win32') suffix = '-win-x64.exe';
  else if (platform === 'darwin') suffix = `-mac-${normalizeArch(arch)}.dmg`;
  else if (platform === 'linux') suffix = '-linux-x86_64.AppImage';
  else return null;
  return release.assets.find((asset) => asset.name.endsWith(suffix)) ?? null;
}

/**
 * auto：Windows NSIS 静默安装 / Linux AppImage 原地替换；
 * manual-dmg：macOS 下载后手动拖入应用程序；
 * release-page：dev 或 Linux 包管理器安装走发布页。
 */
function resolveInstallMode({ platform, packaged, appImagePath }) {
  if (!packaged) return 'release-page';
  if (platform === 'win32') return 'auto';
  if (platform === 'darwin') return 'manual-dmg';
  if (platform === 'linux' && appImagePath) return 'auto';
  return 'release-page';
}

function sanitizeUpdatePrefs(raw) {
  const defaults = { autoCheck: true, skippedVersion: null, remindAfter: null };
  if (!raw || typeof raw !== 'object') return defaults;
  return {
    autoCheck: typeof raw.autoCheck === 'boolean' ? raw.autoCheck : defaults.autoCheck,
    skippedVersion:
      typeof raw.skippedVersion === 'string' && raw.skippedVersion.trim()
        ? raw.skippedVersion.trim()
        : null,
    remindAfter:
      typeof raw.remindAfter === 'number' && Number.isFinite(raw.remindAfter)
        ? raw.remindAfter
        : null,
  };
}

module.exports = {
  REPOSITORY,
  REPOSITORY_URL,
  RELEASES_API_URL,
  REMIND_LATER_MS,
  compareVersions,
  isDesktopReleaseTag,
  normalizeRelease,
  parseVersion,
  resolveInstallMode,
  sanitizeUpdatePrefs,
  selectNewestRelease,
  selectPlatformAsset,
};
