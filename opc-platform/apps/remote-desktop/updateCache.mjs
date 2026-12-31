import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import policy from './updatePolicy.cjs';

const MAX_CACHE_AGE_MS = 7 * 24 * 60 * 60 * 1_000;
export const MAX_DOWNLOAD_BYTES = 1_200 * 1_000_000;
const MANIFEST_NAME = 'pending.json';
const safeName = (value) => typeof value === 'string' && /^Buddy-[A-Za-z0-9._-]+\.(exe|dmg|AppImage)$/i.test(value);

export function createUpdateCache({ directory, currentVersion, now = Date.now }) {
  const manifestPath = path.join(directory, MANIFEST_NAME);

  const ensureDirectory = async () => {
    await mkdir(directory, { recursive: true });
    const info = await lstat(directory);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('更新缓存目录无效');
  };

  const readManifest = async () => {
    try {
      const info = await lstat(manifestPath);
      if (!info.isFile() || info.isSymbolicLink() || info.size > 16_384) return null;
      const record = JSON.parse(await readFile(manifestPath, 'utf8'));
      if (!safeName(record.name) || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(record.version) ||
          !/^[a-f0-9]{64}$/.test(record.sha256) || !Number.isSafeInteger(record.size) ||
          record.size <= 0 || record.size > MAX_DOWNLOAD_BYTES || !Number.isFinite(record.createdAt)) return null;
      if (policy.compareVersions(record.version, currentVersion) <= 0 || now() - record.createdAt >= MAX_CACHE_AGE_MS || record.createdAt > now()) return null;
      return record;
    } catch {
      return null;
    }
  };

  const cleanup = async ({ discard = false } = {}) => {
    await ensureDirectory();
    const record = discard ? null : await readManifest();
    // 只清理应用专属目录中的普通文件，下载文件夹和符号链接均不参与清理。
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (!entry.isFile() || entry.name === record?.name || (record && entry.name === MANIFEST_NAME)) continue;
      if (entry.name !== MANIFEST_NAME && entry.name !== MANIFEST_NAME + '.tmp' && !safeName(entry.name.replace(/\.download$/, ''))) continue;
      await rm(path.join(directory, entry.name), { force: true });
    }
  };

  const find = async (release, asset) => {
    await ensureDirectory();
    const record = await readManifest();
    if (!record || record.version !== release.version || record.name !== asset.name) return null;
    const expected = asset.digest?.startsWith('sha256:') ? asset.digest.slice(7).toLowerCase() : null;
    if ((expected && record.sha256 !== expected) || (asset.size > 0 && record.size !== asset.size)) return null;
    try {
      const filePath = path.join(directory, record.name);
      const info = await lstat(filePath);
      if (!info.isFile() || info.isSymbolicLink() || info.size !== record.size) return null;
      const hash = createHash('sha256');
      for await (const chunk of createReadStream(filePath)) hash.update(chunk);
      return hash.digest('hex') === record.sha256 ? filePath : null;
    } catch {
      return null;
    }
  };

  const prepare = async (name) => {
    if (!safeName(name)) throw new Error('更新包文件名无效');
    await cleanup({ discard: true });
    return path.join(directory, name);
  };

  const remember = async ({ name, version, size, sha256 }) => {
    const tempPath = `${manifestPath}.tmp`;
    try {
      await writeFile(tempPath, JSON.stringify({ name, version, size, sha256, createdAt: now() }), { flag: 'wx', mode: 0o600 });
      await rename(tempPath, manifestPath);
    } catch (error) {
      await rm(path.join(directory, name), { force: true }).catch(() => undefined);
      await rm(tempPath, { force: true }).catch(() => undefined);
      throw error;
    }
  };

  return { cleanup, find, prepare, remember };
}
