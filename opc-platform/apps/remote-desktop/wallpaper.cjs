const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');
const { createReadStream, statSync } = require('node:fs');

const WALLPAPER_SCHEME = 'opc-wallpaper';
const WALLPAPER_ORIGIN = `${WALLPAPER_SCHEME}://asset`;
const MAX_WALLPAPER_IMAGE_BYTES = 40 * 1024 * 1024;
const MAX_WALLPAPER_VIDEO_BYTES = 150 * 1024 * 1024;
const MAX_POSTER_BYTES = 2 * 1024 * 1024;
const MANIFEST_NAME = 'manifest.json';
const SAFE_ASSET_NAME = /^[A-Za-z0-9._-]+$/;
const STREAM_HIGH_WATER_MARK = 256 * 1024;
const VIDEO_EXTS = new Set(['.mp4', '.webm']);
const STATIC_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.avif']);

const WALLPAPER_MIME_TYPES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

const WALLPAPER_CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Range',
  'Access-Control-Expose-Headers': 'Accept-Ranges, Content-Length, Content-Range, Content-Type',
  'Cross-Origin-Resource-Policy': 'cross-origin',
};

const WALLPAPER_CUSTOM_SCHEME = {
  scheme: WALLPAPER_SCHEME,
  privileges: {
    standard: true,
    secure: true,
    supportFetchAPI: true,
    corsEnabled: true,
    stream: true,
  },
};

function parseByteRange(rangeHeader, fileSize) {
  if (!rangeHeader) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
  if (!match) return { invalid: true };
  const rawStart = match[1] ?? '';
  const rawEnd = match[2] ?? '';
  if (!rawStart && !rawEnd) return { invalid: true };
  if (fileSize <= 0) return { invalid: true };
  if (!rawStart) {
    const suffix = Number(rawEnd);
    if (!Number.isFinite(suffix) || suffix <= 0) return { invalid: true };
    return { invalid: false, start: Math.max(0, fileSize - suffix), end: fileSize - 1 };
  }
  const start = Number(rawStart);
  const end = rawEnd ? Math.min(Number(rawEnd), fileSize - 1) : fileSize - 1;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= fileSize || end < start) {
    return { invalid: true };
  }
  return { invalid: false, start, end };
}

function resolveWallpaperAssetPath(wallpapersDir, rawName) {
  let decoded;
  try {
    decoded = decodeURIComponent(rawName).replace(/^\/+/, '');
  } catch {
    return null;
  }
  if (!decoded || decoded === '.' || decoded === '..' || !SAFE_ASSET_NAME.test(decoded)) return null;
  const ext = path.extname(decoded).toLowerCase();
  if (!WALLPAPER_MIME_TYPES[ext]) return null;
  const root = path.resolve(wallpapersDir);
  const target = path.resolve(root, decoded);
  if (!target.startsWith(`${root}${path.sep}`)) return null;
  return target;
}

function registerWallpaperScheme() {
  require('electron').protocol.registerSchemesAsPrivileged([WALLPAPER_CUSTOM_SCHEME]);
}

function handleWallpaperProtocol(targetSession, wallpapersDir) {
  targetSession.protocol.handle(WALLPAPER_SCHEME, async (request) => {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: WALLPAPER_CORS_HEADERS });
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method Not Allowed', { status: 405, headers: WALLPAPER_CORS_HEADERS });
    }
    try {
      const url = new URL(request.url);
      const absPath = resolveWallpaperAssetPath(wallpapersDir, url.pathname);
      if (!absPath) return new Response('Not Found', { status: 404, headers: WALLPAPER_CORS_HEADERS });
      const stat = statSync(absPath, { throwIfNoEntry: false });
      if (!stat || !stat.isFile()) {
        return new Response('Not Found', { status: 404, headers: WALLPAPER_CORS_HEADERS });
      }
      const mimeType = WALLPAPER_MIME_TYPES[path.extname(absPath).toLowerCase()] ?? 'application/octet-stream';
      const parsedRange = parseByteRange(request.headers.get('range'), stat.size);
      if (parsedRange?.invalid) {
        return new Response(null, {
          status: 416,
          headers: { ...WALLPAPER_CORS_HEADERS, 'Content-Range': `bytes */${stat.size}` },
        });
      }
      const headers = new Headers({
        ...WALLPAPER_CORS_HEADERS,
        'Content-Type': mimeType,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'public, max-age=31536000, immutable',
      });
      if (request.method === 'HEAD') {
        headers.set('Content-Length', String(stat.size));
        return new Response(null, { status: 200, headers });
      }
      const start = parsedRange ? parsedRange.start : 0;
      const end = parsedRange ? parsedRange.end : stat.size - 1;
      headers.set('Content-Length', String(Math.max(0, end - start + 1)));
      if (parsedRange) headers.set('Content-Range', `bytes ${start}-${end}/${stat.size}`);
      const stream = Readable.toWeb(
        createReadStream(absPath, { start, end, highWaterMark: STREAM_HIGH_WATER_MARK }),
      );
      return new Response(stream, { status: parsedRange ? 206 : 200, headers });
    } catch {
      return new Response('Wallpaper unavailable', { status: 400 });
    }
  });
}

function detectAnimatedWebp(header) {
  if (header.byteLength < 16) return false;
  if (
    header[0] !== 0x52 || header[1] !== 0x49 || header[2] !== 0x46 || header[3] !== 0x46 ||
    header[8] !== 0x57 || header[9] !== 0x45 || header[10] !== 0x42 || header[11] !== 0x50
  ) {
    return false;
  }
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  let offset = 12;
  while (offset + 8 <= header.byteLength) {
    const tag = String.fromCharCode(header[offset], header[offset + 1], header[offset + 2], header[offset + 3]);
    const chunkSize = view.getUint32(offset + 4, true);
    if (tag === 'ANIM') return true;
    if (tag === 'VP8X' && offset + 9 <= header.byteLength && (header[offset + 8] & 0x02) !== 0) return true;
    const step = 8 + chunkSize + (chunkSize & 1);
    if (step <= 8) break;
    offset += step;
  }
  return false;
}

function hashFilePrefix(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex').slice(0, 16)));
  });
}

function readHeaderBytes(filePath, length = 4096) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buffer = Buffer.alloc(length);
    const bytesRead = fs.readSync(fd, buffer, 0, length, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    fs.closeSync(fd);
  }
}

function resolveMediaKind(ext, filePath) {
  if (VIDEO_EXTS.has(ext)) return 'video';
  if (ext === '.gif') return 'animated-image';
  if (ext === '.webp') {
    try {
      return detectAnimatedWebp(readHeaderBytes(filePath)) ? 'animated-image' : 'image';
    } catch {
      return 'image';
    }
  }
  if (STATIC_IMAGE_EXTS.has(ext)) return 'image';
  return 'image';
}

function createWallpaperService(wallpapersDir) {
  function ensureDir() {
    fs.mkdirSync(wallpapersDir, { recursive: true });
    return wallpapersDir;
  }
  function manifestPath() {
    return path.join(wallpapersDir, MANIFEST_NAME);
  }
  function writeManifest(asset) {
    ensureDir();
    const tmp = path.join(wallpapersDir, `.tmp-${crypto.randomUUID()}.json`);
    fs.writeFileSync(tmp, JSON.stringify(asset, null, 2), 'utf8');
    fs.renameSync(tmp, manifestPath());
  }
  function cleanupOtherFiles(keepNames) {
    if (!fs.existsSync(wallpapersDir)) return;
    for (const entry of fs.readdirSync(wallpapersDir)) {
      if (entry === MANIFEST_NAME || keepNames.has(entry)) continue;
      if (entry.startsWith('wp-') || entry.startsWith('poster-') || entry.startsWith('.tmp-')) {
        try {
          fs.rmSync(path.join(wallpapersDir, entry), { force: true });
        } catch {
          // 残留文件清理失败不影响本次导入
        }
      }
    }
  }
  function getCurrent() {
    const manifest = manifestPath();
    if (!fs.existsSync(manifest)) return null;
    try {
      const parsed = JSON.parse(fs.readFileSync(manifest, 'utf8'));
      if (!parsed || typeof parsed.filename !== 'string') return null;
      const assetPath = path.join(wallpapersDir, path.basename(parsed.filename));
      if (!fs.existsSync(assetPath)) {
        fs.rmSync(manifest, { force: true });
        return null;
      }
      if (parsed.posterFilename) {
        const posterPath = path.join(wallpapersDir, path.basename(parsed.posterFilename));
        if (!fs.existsSync(posterPath)) delete parsed.posterFilename;
      }
      return parsed;
    } catch {
      return null;
    }
  }
  async function importFromPath(sourcePath) {
    const resolved = path.resolve(sourcePath);
    let stat;
    try {
      stat = fs.statSync(resolved);
    } catch {
      return { ok: false, error: '所选文件不存在或无法读取。' };
    }
    if (!stat.isFile() || stat.size <= 0) {
      return { ok: false, error: '请选择有效的非空图片或视频文件。' };
    }
    const ext = path.extname(resolved).toLowerCase();
    const mimeType = WALLPAPER_MIME_TYPES[ext];
    if (!mimeType) {
      return { ok: false, error: '仅支持 PNG、JPG、WebP、AVIF、GIF、MP4、WebM 格式。' };
    }
    const isVideo = VIDEO_EXTS.has(ext);
    const maxBytes = isVideo ? MAX_WALLPAPER_VIDEO_BYTES : MAX_WALLPAPER_IMAGE_BYTES;
    if (stat.size > maxBytes) {
      return { ok: false, error: isVideo ? '视频文件不能超过 150 MB。' : '图片/动图文件不能超过 40 MB。' };
    }
    ensureDir();
    const digest = await hashFilePrefix(resolved);
    const filename = `wp-${digest}${ext}`;
    const destPath = path.join(wallpapersDir, filename);
    const tempPath = path.join(wallpapersDir, `.tmp-${crypto.randomUUID()}${ext}`);
    try {
      await fs.promises.copyFile(resolved, tempPath);
      if (fs.existsSync(destPath)) fs.rmSync(tempPath, { force: true });
      else fs.renameSync(tempPath, destPath);
    } catch (error) {
      fs.rmSync(tempPath, { force: true });
      return { ok: false, error: `壁纸导入失败：${error instanceof Error ? error.message : String(error)}` };
    }
    const asset = {
      filename,
      originalName: path.basename(resolved),
      mediaKind: resolveMediaKind(ext, destPath),
      mimeType,
      bytes: stat.size,
      importedAt: Date.now(),
    };
    writeManifest(asset);
    cleanupOtherFiles(new Set([filename]));
    return { ok: true, asset };
  }
  async function importBytes({ name, bytes }) {
    if (!Buffer.isBuffer(bytes) || bytes.length <= 0) {
      return { ok: false, error: '请选择有效的非空图片或视频文件。' };
    }
    const safeName = String(name || 'wallpaper');
    const ext = path.extname(safeName).toLowerCase();
    if (!WALLPAPER_MIME_TYPES[ext]) {
      return { ok: false, error: '仅支持 PNG、JPG、WebP、AVIF、GIF、MP4、WebM 格式。' };
    }
    const isVideo = VIDEO_EXTS.has(ext);
    const maxBytes = isVideo ? MAX_WALLPAPER_VIDEO_BYTES : MAX_WALLPAPER_IMAGE_BYTES;
    if (bytes.length > maxBytes) {
      return { ok: false, error: isVideo ? '视频文件不能超过 150 MB。' : '图片/动图文件不能超过 40 MB。' };
    }
    ensureDir();
    const digest = crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 16);
    const filename = `wp-${digest}${ext}`;
    const destPath = path.join(wallpapersDir, filename);
    const tempPath = path.join(wallpapersDir, `.tmp-${crypto.randomUUID()}${ext}`);
    try {
      fs.writeFileSync(tempPath, bytes);
      if (fs.existsSync(destPath)) fs.rmSync(tempPath, { force: true });
      else fs.renameSync(tempPath, destPath);
    } catch (error) {
      fs.rmSync(tempPath, { force: true });
      return { ok: false, error: `壁纸导入失败：${error instanceof Error ? error.message : String(error)}` };
    }
    const asset = {
      filename,
      originalName: path.basename(safeName),
      mediaKind: resolveMediaKind(ext, destPath),
      mimeType: WALLPAPER_MIME_TYPES[ext],
      bytes: bytes.length,
      importedAt: Date.now(),
    };
    writeManifest(asset);
    cleanupOtherFiles(new Set([filename]));
    return { ok: true, asset };
  }
  async function choose(parentWindow) {
    const options = {
      title: '选择背景媒体（图片 / GIF / 视频）',
      properties: ['openFile'],
      filters: [{ name: '背景媒体', extensions: ['png', 'jpg', 'jpeg', 'webp', 'avif', 'gif', 'mp4', 'webm'] }],
    };
    const { dialog } = require('electron');
    const result = parentWindow
      ? await dialog.showOpenDialog(parentWindow, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled || result.filePaths.length === 0) return { ok: false, canceled: true };
    return importFromPath(result.filePaths[0]);
  }
  function savePoster(input) {
    const current = getCurrent();
    if (!current || current.filename !== input.filename) return current;
    let nextPoster = current.posterFilename;
    const match = /^data:(image\/webp|image\/jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(input.dataUrl);
    if (match) {
      const ext = match[1] === 'image/jpeg' ? '.jpg' : '.webp';
      const bytes = Buffer.from(match[2], 'base64');
      if (bytes.byteLength > 0 && bytes.byteLength <= MAX_POSTER_BYTES) {
        const stem = current.filename.replace(/\.[^.]+$/, '');
        const posterFilename = `poster-${stem.replace(/^wp-/, '')}${ext}`;
        const tmp = path.join(wallpapersDir, `.tmp-${crypto.randomUUID()}${ext}`);
        fs.writeFileSync(tmp, bytes);
        fs.renameSync(tmp, path.join(wallpapersDir, posterFilename));
        nextPoster = posterFilename;
      }
    }
    const updated = {
      ...current,
      ...(nextPoster ? { posterFilename: nextPoster } : {}),
      ...(typeof input.width === 'number' && input.width > 0 ? { width: Math.round(input.width) } : {}),
      ...(typeof input.height === 'number' && input.height > 0 ? { height: Math.round(input.height) } : {}),
      ...(typeof input.durationSec === 'number' && input.durationSec > 0
        ? { durationSec: Number(input.durationSec.toFixed(1)) }
        : {}),
    };
    writeManifest(updated);
    const keep = new Set([updated.filename]);
    if (updated.posterFilename) keep.add(updated.posterFilename);
    cleanupOtherFiles(keep);
    return updated;
  }
  function clear() {
    if (!fs.existsSync(wallpapersDir)) return { ok: true };
    try {
      fs.rmSync(manifestPath(), { force: true });
      cleanupOtherFiles(new Set());
      return { ok: true };
    } catch {
      return { ok: false };
    }
  }
  return { getCurrent, importFromPath, importBytes, choose, savePoster, clear };
}

module.exports = {
  WALLPAPER_SCHEME,
  WALLPAPER_ORIGIN,
  WALLPAPER_MIME_TYPES,
  registerWallpaperScheme,
  handleWallpaperProtocol,
  resolveWallpaperAssetPath,
  parseByteRange,
  detectAnimatedWebp,
  createWallpaperService,
};
