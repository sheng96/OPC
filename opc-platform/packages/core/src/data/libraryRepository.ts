import { partitionTaskArtifacts, type Message, type TaskOutputSpec } from '@opc/shared/domain';
import {
  collectLibraryContent,
  normalizeArtifactRelPath,
  type LibraryArtifact,
  type LibraryCursor,
  type LibraryHistoryPage,
  type LibraryMessage,
} from '@opc/shared';
import type { CompanyDatabase } from './companyDatabase';

const PAGE_SIZE = 100;

function readCursor(cursor: unknown): LibraryCursor {
  if (cursor === undefined) return { source: 'artifact' };
  if (typeof cursor !== 'object' || cursor === null || Array.isArray(cursor)) {
    throw new Error('产出库分页参数无效');
  }
  const { source, beforeRowId } = cursor as Partial<LibraryCursor>;
  if (
    (source !== 'artifact' && source !== 'message') ||
    (beforeRowId !== undefined && (!Number.isSafeInteger(beforeRowId) || beforeRowId <= 0))
  ) {
    throw new Error('产出库分页参数无效');
  }
  return { source, beforeRowId };
}

export class LibraryRepository {
  constructor(private readonly db: CompanyDatabase) {}

  listPage = (input?: unknown): LibraryHistoryPage => {
    const { source, beforeRowId } = readCursor(input);
    const params = beforeRowId === undefined ? [PAGE_SIZE + 1] : [beforeRowId, PAGE_SIZE + 1];
    // 同一任务可能跨页；只按整项任务分类，分页游标仍按未过滤的原始行推进。
    const pathsByTask = new Map<string, Set<string>>();
    const listPaths = this.db.prepare(
      'SELECT rel_path AS relPath, bytes, matched_output AS matchedOutput FROM artifact WHERE task_id = ?',
    );
    const readOutputs = this.db.prepare(
      `SELECT CASE WHEN json_type(CASE WHEN json_valid(contract_json) THEN contract_json END, '$.outputs') = 'array'
                   THEN json_extract(contract_json, '$.outputs') END AS outputs
         FROM task WHERE id = ?`,
    );
    const isDeliverable = (taskId: string, relPath: string) => {
      let paths = pathsByTask.get(taskId);
      if (!paths) {
        const files = listPaths.all(taskId) as Array<{
          relPath: string;
          bytes: number;
          matchedOutput?: string;
        }>;
        const row = readOutputs.get(taskId) as { outputs: string | null } | undefined;
        const outputs: TaskOutputSpec[] = row?.outputs ? JSON.parse(row.outputs) : [];
        const { deliverables } = partitionTaskArtifacts(files, outputs);
        paths = new Set(deliverables.map((file) => normalizeArtifactRelPath(file.relPath)));
        pathsByTask.set(taskId, paths);
      }
      return paths.has(normalizeArtifactRelPath(relPath));
    };
    if (source === 'artifact') {
      const rows = this.db
        .prepare(
          `SELECT artifact.rowid AS rowId, task.id AS taskId, task.title AS taskTitle,
                task.updated_at AS taskUpdatedAt, artifact.rel_path AS relPath, artifact.bytes
           FROM artifact JOIN task ON task.id = artifact.task_id
           ${beforeRowId === undefined ? '' : 'WHERE artifact.rowid < ?'}
          ORDER BY artifact.rowid DESC LIMIT ?`,
        )
        .all(...params) as Array<LibraryArtifact & { rowId: number }>;
      const page = rows.slice(0, PAGE_SIZE);
      return {
        artifacts: page
          .filter(({ taskId, relPath }) => isDeliverable(taskId, relPath))
          .map(({ rowId: _rowId, ...artifact }) => ({ ...artifact, isDeliverable: true })),
        messages: [],
        nextCursor:
          rows.length > PAGE_SIZE
            ? { source, beforeRowId: page[PAGE_SIZE - 1]!.rowId }
            : { source: 'message' },
      };
    }

    // 只读取可能含产出的消息，避免把普通聊天正文送到客户端。
    const rows = this.db
      .prepare(
        `SELECT rowid AS rowId, id, conversation_id AS conversationId, payload
         FROM message
        WHERE ${beforeRowId === undefined ? '' : 'rowid < ? AND '}
          (instr(payload, '"attachments"') > 0 OR instr(payload, '"content"') > 0)
          AND json_valid(payload)
          AND COALESCE(json_extract(payload, '$.kind'), 'text') NOT IN ('task', 'deliverable')
          AND (json_array_length(payload, '$.attachments') > 0 OR EXISTS (
            SELECT 1 FROM json_each(message.payload, '$.content') AS block
             WHERE block.type = 'object' AND (
               block.value ->> '$.type' IN ('file', 'image', 'video', 'audio')
               OR (block.value ->> '$.type' = 'markdown' AND instr(block.value ->> '$.text', '![') > 0)
             )
          ))
        ORDER BY rowid DESC LIMIT ?`,
      )
      .all(...params) as Array<{
      rowId: number;
      id: string;
      conversationId: string;
      payload: string;
    }>;
    const page = rows.slice(0, PAGE_SIZE);
    const messages: LibraryMessage[] = [];
    for (const row of page) {
      const message = JSON.parse(row.payload) as Message;
      const attachments = (Array.isArray(message.attachments) ? message.attachments : [])
        .filter(
          (item) =>
            typeof item?.id === 'string' &&
            typeof item.name === 'string' &&
            item.availability !== 'missing',
        )
        .map(({ id, name, size, mimeType }) => ({ id, name, size, mimeType }));
      const content = collectLibraryContent(message.content ?? []).filter((block) => {
        if (block.type === 'markdownImage' || block.source.type !== 'artifact') return true;
        return isDeliverable(block.source.taskId, block.source.relPath);
      });
      if (attachments.length || content.length) {
        messages.push({ id: row.id, conversationId: row.conversationId, attachments, content });
      }
    }
    return {
      artifacts: [],
      messages,
      nextCursor:
        rows.length > PAGE_SIZE ? { source, beforeRowId: page[PAGE_SIZE - 1]!.rowId } : null,
    };
  };
}
