import { appendFileSync, existsSync, mkdirSync, renameSync, statSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { format } from 'node:util';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export type LogFields = Record<string, unknown>;

export interface Logger {
  debug(message: string, fields?: LogFields): void;
  info(message: string, fields?: LogFields): void;
  warn(message: string, fields?: LogFields): void;
  error(message: string, fields?: LogFields): void;
}

export interface LoggingOptions {
  dir: string;
  fileName?: string;
  level?: string;
  maxBytes?: number;
  maxFiles?: number;
}

interface SinkState {
  dir: string;
  fileName: string;
  level: LogLevel | 'silent';
  maxBytes: number;
  maxFiles: number;
  bytes: number;
}

const LEVEL_RANK: Record<LogLevel | 'silent', number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 100,
};

const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;
const DEFAULT_MAX_FILES = 3;

let sink: SinkState | null = null;
let consolePatched = false;

const rawConsole = globalThis.console;
const nativeWarn = rawConsole.warn.bind(rawConsole);
const nativeError = rawConsole.error.bind(rawConsole);

function parseLevel(raw: string | undefined): LogLevel | 'silent' {
  const value = raw?.trim().toLowerCase();
  if (!value) return 'info';
  if (value === 'silent' || value === 'off') return 'silent';
  if (value === 'debug' || value === 'info' || value === 'warn' || value === 'error') return value;
  return 'info';
}

function redact(text: string): string {
  return text
    .replace(/sk-[A-Za-z0-9_-]{12,}/g, 'sk-***')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/-]{8,}=*/gi, '$1***')
    .replace(/("?(?:apiKey|api_key|token|secret|password|authorization)"?\s*[:=]\s*"?)[^"\s,}]+/gi, '$1***');
}

function serializeFields(fields: LogFields): string {
  const seen = new WeakSet<object>();
  return JSON.stringify(fields, (_key, value: unknown) => {
    if (value instanceof Error) {
      return { name: value.name, message: value.message, stack: value.stack };
    }
    if (typeof value === 'bigint') return value.toString();
    if (value && typeof value === 'object') {
      if (seen.has(value)) return '[Circular]';
      seen.add(value);
    }
    return value;
  });
}

function rotate(current: SinkState): void {
  const base = path.join(current.dir, current.fileName);
  const backups = Math.max(0, current.maxFiles - 1);
  if (backups === 0) {
    if (existsSync(base)) unlinkSync(base);
  } else {
    const oldest = `${base}.${backups}`;
    if (existsSync(oldest)) unlinkSync(oldest);
    for (let index = backups - 1; index >= 1; index -= 1) {
      const from = `${base}.${index}`;
      if (existsSync(from)) renameSync(from, `${base}.${index + 1}`);
    }
    if (existsSync(base)) renameSync(base, `${base}.1`);
  }
  current.bytes = 0;
}

function writeLine(level: LogLevel, scope: string, message: string, fields?: LogFields): void {
  const current = sink;
  if (!current) return;
  if (LEVEL_RANK[level] < LEVEL_RANK[current.level]) return;
  const timestamp = new Date().toISOString();
  const detail = fields && Object.keys(fields).length > 0 ? ` ${serializeFields(fields)}` : '';
  const line = redact(`${timestamp} ${level.toUpperCase().padEnd(5)} [${scope}] ${message}${detail}\n`);
  try {
    const file = path.join(current.dir, current.fileName);
    const size = Buffer.byteLength(line, 'utf8');
    if (current.bytes + size > current.maxBytes) rotate(current);
    appendFileSync(file, line, 'utf8');
    current.bytes += size;
  } catch {
    // 日志写不进去不能影响业务流程，保持静默降级为控制台输出。
  }
}

function patchConsole(): void {
  if (consolePatched) return;
  consolePatched = true;
  const target = rawConsole as unknown as Record<'warn' | 'error', (...args: unknown[]) => void>;
  target.warn = (...args: unknown[]) => {
    writeLine('warn', 'console', format(...args));
    nativeWarn(...args);
  };
  target.error = (...args: unknown[]) => {
    writeLine('error', 'console', format(...args));
    nativeError(...args);
  };
}

/** 初始化落盘日志并接管既有 `console.warn/error` 输出；默认级别可用 `BUDDY_LOG_LEVEL` 覆盖。 */
export function initLogging(options: LoggingOptions): { filePath: string } {
  const dir = options.dir;
  const fileName = options.fileName ?? 'app.log';
  mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, fileName);
  let bytes = 0;
  try {
    if (existsSync(filePath)) bytes = statSync(filePath).size;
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

/** 停止写盘并恢复原生控制台，仅测试与进程收尾使用。 */
export function closeLogging(): void {
  sink = null;
  if (!consolePatched) return;
  consolePatched = false;
  const target = rawConsole as unknown as Record<'warn' | 'error', (...args: unknown[]) => void>;
  target.warn = nativeWarn;
  target.error = nativeError;
}

export function createLogger(scope: string): Logger {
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
