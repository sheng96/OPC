import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { UsageCallView } from '@opc/shared/ipc';
import {
  buildUsageCsv,
  createUsageCsvExport,
  readFileForRemoteSave,
  REMOTE_FILE_TRANSFER_MAX_BYTES,
} from './fileTransfer';

const tempDirs: string[] = [];
function tempFile(name: string, content: string | Buffer): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-file-transfer-'));
  tempDirs.push(dir);
  const file = path.join(dir, name);
  fs.writeFileSync(file, content);
  return file;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('fileTransfer', () => {
  it('reads files for remote save and rejects missing or oversized files', () => {
    const file = tempFile('report.pdf', Buffer.from('hello'));
    expect(readFileForRemoteSave(file, '')).toEqual({ ok: true, fileName: 'report.pdf', dataBase64: 'aGVsbG8=' });
    expect(readFileForRemoteSave(file, 'custom.pdf')).toMatchObject({ ok: true, fileName: 'custom.pdf' });
    expect(readFileForRemoteSave(path.join(path.dirname(file), 'missing.pdf'), 'x')).toEqual({ ok: false, error: '文件不存在' });
    const big = tempFile('big.bin', Buffer.alloc(32));
    expect(readFileForRemoteSave(big, 'big.bin', 16)).toEqual({ ok: false, error: '文件超过远程传输上限（0 MB）' });
    expect(REMOTE_FILE_TRANSFER_MAX_BYTES).toBe(12 * 1024 * 1024);
  });

  it('builds CSV with formula escaping and header', () => {
    const row: UsageCallView = {
      id: 'call-1',
      startedAt: Date.UTC(2026, 0, 2, 3, 4, 5),
      finishedAt: null,
      durationMs: 120,
      employeeId: null,
      workerId: 'worker-1',
      workerName: '小助手',
      taskId: 'task-1',
      conversationId: null,
      capability: 'chat',
      operation: 'chat',
      origin: 'chat',
      providerId: 'provider',
      modelId: 'model',
      status: 'ok',
      inputTokens: 10,
      outputTokens: 20,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      reasoningTokens: null,
      totalTokens: 30,
      tokenSource: 'provider',
      billingUnit: 'token',
      billedQuantity: 30,
      providerCostUsd: 0.01,
      configuredCostUsd: null,
      chargedCostUsd: 0.01,
      costSource: 'provider',
      error: '=SUM(A1:A2)',
    };
    const csv = buildUsageCsv([row]);
    expect(csv.split('\r\n')).toHaveLength(2);
    expect(csv).toContain('"时间","执行体"');
    expect(csv).toContain('"2026-01-02T03:04:05.000Z","小助手","task-1"');
    expect(csv).toContain('"\'=SUM(A1:A2)"');
    expect(() => createUsageCsvExport(() => [row]).exportCsv([])).toThrow('usage:exportCsv 参数非法');
  });
});
