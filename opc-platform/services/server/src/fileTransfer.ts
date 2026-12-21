import fs from 'node:fs';
import path from 'node:path';
import type { UsageCallView } from '@opc/shared/ipc';

/** 远程 RPC 帧上限 24 MB，base64 后为文件保留 12 MB 安全上限。 */
export const REMOTE_FILE_TRANSFER_MAX_BYTES = 12 * 1024 * 1024;

export type RemoteFileContent =
  | { ok: true; fileName: string; dataBase64: string }
  | { ok: false; error: string };

export type RemoteTextFileContent =
  | { ok: true; fileName: string; mimeType: string; text: string }
  | { ok: false; error: string };

export function readFileForRemoteSave(
  filePath: string,
  fileName: string,
  maxBytes = REMOTE_FILE_TRANSFER_MAX_BYTES,
): RemoteFileContent {
  const stat = fs.statSync(filePath, { throwIfNoEntry: false });
  if (!stat?.isFile()) return { ok: false, error: '文件不存在' };
  if (stat.size > maxBytes) {
    const limitMb = Math.round(maxBytes / (1024 * 1024));
    return { ok: false, error: `文件超过远程传输上限（${limitMb} MB）` };
  }
  return {
    ok: true,
    fileName: fileName.trim() || path.basename(filePath),
    dataBase64: fs.readFileSync(filePath).toString('base64'),
  };
}

const USAGE_CSV_HEADERS = [
  '时间',
  '执行体',
  '任务 ID',
  '会话 ID',
  '能力',
  '调用来源',
  'Provider',
  '模型',
  '结果',
  '输入 Token',
  '输出 Token',
  '缓存读取 Token',
  '缓存写入 Token',
  '总 Token',
  '计量单位',
  '计量数量',
  '服务商费用 USD',
  '估算费用 USD',
  '统计费用 USD',
  '计价来源',
  '耗时 ms',
  '错误',
];

function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? '' : String(value);
  const safeFormula = /^[=+@\-\t\r]/.test(text) ? `'${text}` : text;
  return `"${safeFormula.replace(/"/g, '""')}"`;
}

export function buildUsageCsv(rows: readonly UsageCallView[]): string {
  const header = USAGE_CSV_HEADERS.map(csvCell).join(',');
  const body = rows.map((call) =>
    [
      new Date(call.startedAt).toISOString(),
      call.workerName,
      call.taskId,
      call.conversationId,
      call.capability,
      call.operation,
      call.providerId,
      call.modelId,
      call.status,
      call.inputTokens,
      call.outputTokens,
      call.cacheReadTokens,
      call.cacheWriteTokens,
      call.totalTokens,
      call.billingUnit,
      call.billedQuantity,
      call.providerCostUsd,
      call.configuredCostUsd,
      call.chargedCostUsd,
      call.costSource,
      call.durationMs,
      call.error,
    ]
      .map(csvCell)
      .join(','),
  );
  return [header, ...body].join('\r\n');
}

export function createUsageCsvExport(
  rowsForExport: (filter: unknown) => UsageCallView[],
): { exportCsv: (filter: unknown) => RemoteTextFileContent } {
  return {
    exportCsv: (filter) => {
      if (!filter || typeof filter !== 'object' || Array.isArray(filter)) {
        throw new Error('usage:exportCsv 参数非法');
      }
      return {
        ok: true,
        fileName: 'buddy-usage.csv',
        mimeType: 'text/csv',
        text: buildUsageCsv(rowsForExport(filter)),
      };
    },
  };
}
