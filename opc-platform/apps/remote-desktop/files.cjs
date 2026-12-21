const fs = require('node:fs');
const path = require('node:path');

const MAX_SAVE_BYTES = 24 * 1024 * 1024;

const BLOCKED_EXECUTABLE_EXTENSIONS = new Set([
  '.exe', '.msi', '.msix', '.appx', '.bat', '.cmd', '.com', '.ps1', '.psm1', '.psd1',
  '.vbs', '.vbe', '.js', '.jse', '.wsf', '.wsh', '.scr', '.pif', '.cpl', '.hta', '.lnk',
  '.reg', '.sh', '.bash', '.zsh', '.command', '.app', '.pkg', '.dmg', '.run', '.appimage',
  '.dll', '.so', '.dylib',
]);

function sanitizeSuggestedName(raw, fallback = 'download.bin') {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return fallback;
  const cleaned = text
    .split(/[\\/]/)
    .pop()
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, '_')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 120);
  return cleaned || fallback;
}

function normalizeRoots(roots) {
  return (Array.isArray(roots) ? roots : [])
    .filter((root) => typeof root === 'string' && root.trim())
    .map((root) => path.resolve(root));
}

function isWithinRoot(target, roots) {
  const resolved = path.resolve(target);
  const compare = process.platform === 'win32' ? (value) => value.toLowerCase() : (value) => value;
  const targetKey = compare(resolved);
  return roots.some((root) => {
    const relative = path.relative(compare(path.resolve(root)), targetKey);
    return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
  });
}

function isBlockedExecutable(filePath) {
  return BLOCKED_EXECUTABLE_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

function createFileService(options = {}) {
  const allowedRoots = normalizeRoots(options.allowedRoots);
  const savedPaths = new Set();
  const showSaveDialog = options.showSaveDialog ?? (async (...args) => {
    const { dialog } = require('electron');
    return dialog.showSaveDialog(...args);
  });
  const openPath = options.openPath ?? (async (target) => {
    const { shell } = require('electron');
    return shell.openPath(target);
  });
  const showItemInFolder = options.showItemInFolder ?? ((target) => {
    const { shell } = require('electron');
    shell.showItemInFolder(target);
  });
  const writeFile = options.writeFile ?? ((target, content) => fs.writeFileSync(target, content));
  const statFile = options.statFile ?? ((target) => fs.statSync(target, { throwIfNoEntry: false }));
  const realPath = options.realPath ?? ((target) => fs.realpathSync(target));

  const resolveAllowedExisting = (raw) => {
    if (typeof raw !== 'string' || !raw.trim() || raw.includes('\u0000')) {
      return { ok: false, error: '路径参数非法' };
    }
    const resolved = path.resolve(raw.trim());
    const stat = statFile(resolved);
    if (!stat) return { ok: false, error: '文件不存在' };
    let real;
    try {
      real = realPath(resolved);
    } catch {
      return { ok: false, error: '文件不存在' };
    }
    if (!savedPaths.has(real) && !isWithinRoot(real, allowedRoots)) {
      return { ok: false, error: '仅允许打开已另存到本机，或位于下载、文档、桌面目录中的文件' };
    }
    return { ok: true, path: real, stat };
  };

  const decodePayload = (input, fallbackName) => {
    const hasText = typeof input.text === 'string';
    const hasBase64 = typeof input.dataBase64 === 'string';
    if (hasText === hasBase64) return { ok: false, error: '保存内容格式非法' };
    let bytes;
    if (hasBase64) {
      const raw = input.dataBase64;
      if (raw.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(raw)) {
        return { ok: false, error: '保存内容不是有效的 base64' };
      }
      bytes = Buffer.from(raw, 'base64');
    } else {
      const text = input.bom === true ? `\uFEFF${input.text}` : input.text;
      bytes = Buffer.from(text, 'utf8');
    }
    if (bytes.byteLength > MAX_SAVE_BYTES) {
      return { ok: false, error: `文件超过本机保存上限（${Math.round(MAX_SAVE_BYTES / (1024 * 1024))} MB）` };
    }
    return { ok: true, bytes, defaultName: sanitizeSuggestedName(input.defaultName, fallbackName) };
  };

  return {
    async saveAs(win, payload) {
      const input = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};
      const decoded = decodePayload(input, typeof input.text === 'string' ? 'download.txt' : 'download.bin');
      if (!decoded.ok) return decoded;
      const result = await showSaveDialog(win ?? undefined, { defaultPath: decoded.defaultName });
      if (!result || result.canceled || typeof result.filePath !== 'string' || !result.filePath.trim()) {
        return { ok: false, error: '已取消' };
      }
      const target = path.resolve(result.filePath);
      writeFile(target, decoded.bytes);
      savedPaths.add(fs.existsSync(target) ? realPath(target) : target);
      return { ok: true, path: target };
    },
    async openTemp(payload) {
      const input = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};
      const decoded = decodePayload(input, 'document.bin');
      if (!decoded.ok) return decoded;
      if (isBlockedExecutable(decoded.defaultName)) {
        return { ok: false, error: '出于安全考虑不能直接打开可执行文件' };
      }
      const tempRoot = options.tempDir || require('node:os').tmpdir();
      const dir = path.join(tempRoot, 'buddy-open');
      fs.mkdirSync(dir, { recursive: true });
      const target = path.join(dir, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${decoded.defaultName}`);
      writeFile(target, decoded.bytes);
      const error = await openPath(target);
      return error ? { ok: false, error: String(error) } : { ok: true };
    },
    async openLocalPath(raw) {
      const resolved = resolveAllowedExisting(raw);
      if (!resolved.ok) return resolved;
      if (isBlockedExecutable(resolved.path)) {
        return {
          ok: false,
          blockedExecutable: true,
          error: '出于安全考虑不能直接执行该类型文件，请定位所在文件夹后手动打开',
        };
      }
      const error = await openPath(resolved.path);
      return error ? { ok: false, error: String(error) } : { ok: true };
    },
    revealLocalPath(raw) {
      const resolved = resolveAllowedExisting(raw);
      if (!resolved.ok) return resolved;
      showItemInFolder(resolved.path);
      return { ok: true };
    },
  };
}

module.exports = {
  MAX_SAVE_BYTES,
  BLOCKED_EXECUTABLE_EXTENSIONS,
  sanitizeSuggestedName,
  isWithinRoot,
  isBlockedExecutable,
  createFileService,
};
