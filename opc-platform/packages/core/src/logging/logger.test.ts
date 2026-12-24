import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { closeLogging, createLogger, initLogging } from './logger';

function tempDir(): string {
  return mkdtempSync(path.join(tmpdir(), 'buddy-log-'));
}

afterEach(() => {
  closeLogging();
  delete process.env.BUDDY_LOG_LEVEL;
});

describe('日志落盘', () => {
  it('按作用域与级别写入文件，info 不打扰控制台', () => {
    const dir = tempDir();
    initLogging({ dir, fileName: 'app.log', level: 'debug' });
    const log = createLogger('capability');
    log.debug('调试信息', { action: 'browser_open' });
    log.info('走桌面客户端', { device: 'PC' });

    const content = readFileSync(path.join(dir, 'app.log'), 'utf8');
    expect(content).toContain('DEBUG [capability] 调试信息 {"action":"browser_open"}');
    expect(content).toContain('INFO  [capability] 走桌面客户端 {"device":"PC"}');
  });

  it('级别过滤生效，silent 时不写任何文件内容', () => {
    const dir = tempDir();
    initLogging({ dir, fileName: 'app.log', level: 'error' });
    const log = createLogger('server');
    log.info('忽略我');
    log.warn('也忽略');
    log.error('保留', { code: 500 });

    const content = readFileSync(path.join(dir, 'app.log'), 'utf8');
    expect(content).not.toContain('忽略');
    expect(content).not.toContain('也忽略');
    expect(content).toContain('ERROR [server] 保留 {"code":500}');

    closeLogging();
    initLogging({ dir, fileName: 'second.log', level: 'silent' });
    createLogger('server').error('静默');
    expect(readdirSync(dir)).not.toContain('second.log');
  });

  it('超过上限按份数轮转并保留最新日志', () => {
    const dir = tempDir();
    initLogging({ dir, fileName: 'app.log', level: 'info', maxBytes: 200, maxFiles: 3 });
    const log = createLogger('rotate');
    for (let index = 0; index < 12; index += 1) {
      log.info(`第 ${index} 条日志内容填充`, { index });
    }
    const files = readdirSync(dir).sort();
    expect(files).toEqual(['app.log', 'app.log.1', 'app.log.2']);
    expect(readFileSync(path.join(dir, 'app.log'), 'utf8')).toContain('第 11 条');
    expect(readFileSync(path.join(dir, 'app.log.2'), 'utf8')).not.toContain('第 11 条');
  });

  it('对密钥与令牌做脱敏，错误对象保留堆栈', () => {
    const dir = tempDir();
    initLogging({ dir, fileName: 'app.log', level: 'info' });
    const log = createLogger('security');
    log.info('请求失败', {
      apiKey: 'raw-key-value',
      header: 'Bearer abcdef123456',
      url: 'https://example.com?key=sk-1234567890abcdef',
    });
    log.error('异常', { error: new Error('boom') });

    const content = readFileSync(path.join(dir, 'app.log'), 'utf8');
    expect(content).not.toContain('raw-key-value');
    expect(content).not.toContain('abcdef123456');
    expect(content).not.toContain('sk-1234567890abcdef');
    expect(content).toContain('Error: boom');
  });

  it('接管既有 console.warn/error 落盘并在关闭后恢复', () => {
    const dir = tempDir();
    const nativeWarn = console.warn;
    initLogging({ dir, fileName: 'app.log', level: 'warn' });
    console.warn('旧代码告警', { detail: 'x' });
    createLogger('dup').warn('新日志告警');

    const content = readFileSync(path.join(dir, 'app.log'), 'utf8');
    expect(content.match(/旧代码告警/g)).toHaveLength(1);
    expect(content.match(/新日志告警/g)).toHaveLength(1);

    closeLogging();
    expect(console.warn).toBe(nativeWarn);
  });

  it('已存在文件时从当前大小继续计数，避免重启后不轮转', () => {
    const dir = tempDir();
    writeFileSync(path.join(dir, 'app.log'), 'x'.repeat(500), 'utf8');
    initLogging({ dir, fileName: 'app.log', level: 'info', maxBytes: 520, maxFiles: 2 });
    createLogger('boot').info('启动');
    expect(readdirSync(dir).sort()).toEqual(['app.log', 'app.log.1']);
  });
});
