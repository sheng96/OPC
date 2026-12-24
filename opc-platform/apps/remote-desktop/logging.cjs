const fs = require('node:fs');
const path = require('node:path');
const util = require('node:util');

// 与 @opc/core/logging/logger 保持同样的落盘格式与轮转策略，主进程不打包 TS 模块时用它兜底。
const LEVEL_RANK = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };
const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;
const DEFAULT_MAX_FILES = 3;

let sink = null;
let consolePatched = false;
const rawConsole = globalThis.console;
const nativeWarn = rawConsole.warn.bind(rawConsole);
const nativeError = rawConsole.error.bind(rawConsole);

function parseLevel(raw) {
  const value = String(raw ?? '').trim().toLowerCase();
  if (value === 'silent' || value === 'off') return 'silent';
  if (value === 'debug' || value === 'info' || value === 'warn' || value === 'error') return value;
  return 'info';
}

function redact(text) {
  return text
    .replace(/sk-[A-Za-z0-9_-]{12,}/g, 'sk-***')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/-]{8,}=*/gi, '$1***')
    .replace(/("?(?:apiKey|api_key|token|secret|password|authorization)"?\s*[:=]\s*"?)[^"\s,}]+/gi, '$1***');
}

function serializeFields(fields) {
  const seen = new WeakSet();
  return JSON.stringify(fields, (_key, value) => {
    if (value instanceof Error) return { name: value.name, message: value.message, stack: value.stack };
    if (typeof value === 'bigint') return value.toString();
    if (value && typeof value === 'object') {
      if (seen.has(value)) return '[Circular]';
      seen.add(value);
    }
    return value;
  });
}

function rotate(current) {
  const base = path.join(current.dir, current.fileName);
  const backups = Math.max(0, current.maxFiles - 1);
  if (backups === 0) {
    if (fs.existsSync(base)) fs.unlinkSync(base);
  } else {
    const oldest = `${base}.${backups}`;
    if (fs.existsSync(oldest)) fs.unlinkSync(oldest);
    for (let index = backups - 1; index >= 1; index -= 1) {
      const from = `${base}.${index}`;
      if (fs.existsSync(from)) fs.renameSync(from, `${base}.${index + 1}`);
    }
    if (fs.existsSync(base)) fs.renameSync(base, `${base}.1`);
  }
  current.bytes = 0;
}

function writeLine(level, scope, message, fields) {
  const current = sink;
  if (!current) return;
  if (LEVEL_RANK[level] < LEVEL_RANK[current.level]) return;
  const detail = fields && Object.keys(fields).length > 0 ? ` ${serializeFields(fields)}` : '';
  const line = redact(
    `${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} [${scope}] ${message}${detail}\n`,
  );
  try {
    const file = path.join(current.dir, current.fileName);
    const size = Buffer.byteLength(line, 'utf8');
    if (current.bytes + size > current.maxBytes) rotate(current);
    fs.appendFileSync(file, line, 'utf8');
    current.bytes += size;
  } catch {
    // 日志写失败要静默降级，不能拖垮主进程启动。
  }
}

function patchConsole() {
  if (consolePatched) return;
  consolePatched = true;
  rawConsole.warn = (...args) => {
    writeLine('warn', 'console', util.format(...args));
    nativeWarn(...args);
  };
  rawConsole.error = (...args) => {
    writeLine('error', 'console', util.format(...args));
    nativeError(...args);
  };
}

function init(options) {
  const dir = options.dir;
  const fileName = options.fileName ?? 'desktop.log';
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, fileName);
  let bytes = 0;
  try {
    if (fs.existsSync(filePath)) bytes = fs.statSync(filePath).size;
  } catch {
    bytes = 0;
  }
  sink = {
    dir,
    fileName,
    level: parseLevel(options.level ?? process.env.BUDDY_LOG_LEVEL),
    maxBytes: options.maxBytes ?? DEFAULT_MAX_BYTES,
    maxFiles: options.maxFiles ?? DEFAULT_MAX_FILES,
    bytes,
  };
  patchConsole();
  return { filePath };
}

function createLogger(scope) {
  return {
    debug: (message, fields) => writeLine('debug', scope, message, fields),
    info: (message, fields) => writeLine('info', scope, message, fields),
    warn: (message, fields) => {
      writeLine('warn', scope, message, fields);
      const detail = fields && Object.keys(fields).length > 0 ? ` ${serializeFields(fields)}` : '';
      nativeWarn(`[${scope}] ${message}${detail}`);
    },
    error: (message, fields) => {
      writeLine('error', scope, message, fields);
      const detail = fields && Object.keys(fields).length > 0 ? ` ${serializeFields(fields)}` : '';
      nativeError(`[${scope}] ${message}${detail}`);
    },
  };
}

function close() {
  sink = null;
  if (!consolePatched) return;
  consolePatched = false;
  rawConsole.warn = nativeWarn;
  rawConsole.error = nativeError;
}

module.exports = { init, createLogger, close };
