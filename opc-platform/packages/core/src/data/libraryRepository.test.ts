import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { collectLibraryEntries, loadLibraryHistory, type LibraryCursor } from '@opc/shared';
import { ChatService } from '../chat/chatService';
import { openCompanyDatabase, type CompanyDatabase } from './companyDatabase';
import { LibraryRepository } from './libraryRepository';
import { TaskRepository } from './taskRepository';

const labels = {
  taskDeliverable: '任务文件',
  taskMedia: '任务媒体',
  chatFile: '对话文件',
  chatMedia: '对话媒体',
  chatAttachment: '附件',
  image: '图片',
  video: '视频',
  audio: '音频',
};

describe('产出库历史', () => {
  let db: CompanyDatabase;
  let repository: LibraryRepository;

  beforeEach(() => {
    db = openCompanyDatabase(':memory:');
    repository = new LibraryRepository(db);
    for (const id of ['first', 'second']) {
      const payload = JSON.stringify({
        id,
        title: id,
        kind: 'dm',
        memberIds: [],
        lastMessage: '',
        timestamp: '',
      });
      db.prepare(
        'INSERT INTO conversation (id, payload, created_at, updated_at) VALUES (?, ?, 1, 1)',
      ).run(id, payload);
    }
  });

  afterEach(() => db.close());

  function addTask(index: number) {
    const taskId = 'task-' + index;
    db.prepare(
      "INSERT INTO task (id, title, owner_id, workspace_rel_path, created_at, updated_at) VALUES (?, ?, 'owner', ?, ?, ?)",
    ).run(taskId, '报告 ' + index, taskId, index, index);
    db.prepare(
      'INSERT INTO artifact (id, task_id, rel_path, bytes, created_at) VALUES (?, ?, ?, 128, ?)',
    ).run('artifact-' + index, taskId, 'report-' + index + '.pdf', index);
  }

  function addMessage(id: string, fields: object, conversation = 'second') {
    const payload = JSON.stringify({ id, kind: 'text', text: '不应返回的聊天正文', ...fields });
    db.prepare(
      'INSERT INTO message (id, conversation_id, payload, created_at) VALUES (?, ?, ?, 1)',
    ).run(id, conversation, payload);
  }

  it('任务和消息各自跨页，重开聊天后仍能列出并定位旧会话的附件', async () => {
    for (let i = 0; i < 105; i++) {
      addTask(i);
      addMessage('msg-' + i, {
        attachments: [{ id: 'att-' + i, name: i + '.xlsx', size: 42, path: '/private/' + i }],
      });
    }
    addMessage('other', { attachments: [{ id: 'image', name: 'photo.png', size: 100 }] }, 'first');
    const tasks = new TaskRepository(db).listTasks(30);
    const chat = new ChatService({ conversations: [], db });
    const { conversations } = chat.getSnapshot();
    const recent = collectLibraryEntries({ tasks, conversations, labels });
    expect(recent.fileEntries.map((entry) => entry.name)).not.toContain('report-0.pdf');
    expect(recent.fileEntries.map((entry) => entry.name)).not.toContain('0.xlsx');

    const cursors: Array<LibraryCursor | undefined> = [];
    const history = await loadLibraryHistory(async (cursor) => {
      cursors.push(cursor);
      return repository.listPage(cursor);
    }, new AbortController().signal);
    expect(cursors.map((cursor) => cursor?.source)).toEqual([
      undefined,
      'artifact',
      'message',
      'message',
    ]);
    expect(history.artifacts).toHaveLength(105);
    expect(history.messages).toHaveLength(106);
    expect(JSON.stringify(history)).not.toContain('不应返回的聊天正文');
    expect(JSON.stringify(history)).not.toContain('/private/');
    const { fileEntries, mediaEntries } = collectLibraryEntries({
      history,
      tasks,
      conversations,
      labels,
    });
    expect(fileEntries).toHaveLength(210);
    expect(fileEntries[104]).toMatchObject({
      name: 'report-0.pdf',
      subtitle: '报告 0',
      sizeBytes: 128,
    });
    expect(fileEntries.at(-1)?.previewSource).toEqual({
      kind: 'attachment',
      conversationId: 'second',
      messageId: 'msg-0',
      attachmentId: 'att-0',
    });
    expect(chat.findAttachment('msg-0', 'att-0', 'second')?.name).toBe('0.xlsx');
    expect(mediaEntries[0]).toMatchObject({ title: 'photo.png', conversationId: 'first' });
  });

  it('去重任务引用，删除后不从聊天记录重新添加，保留链接媒体和有效图片', async () => {
    addTask(1);
    addMessage('reference', {
      attachments: [{ id: 'missing', name: 'missing.docx', availability: 'missing' }],
      content: [
        { type: 'file', source: { type: 'artifact', taskId: 'task-1', relPath: './report-1.pdf' } },
        { type: 'video', source: { type: 'url', url: 'https://example.com/clip.mp4' } },
        { type: 'markdown', text: '正文 ![图](https://example.com/a.png)' },
      ],
    });
    const load = () =>
      loadLibraryHistory(
        async (cursor) => repository.listPage(cursor),
        new AbortController().signal,
      );
    const before = await load();
    expect(collectLibraryEntries({ history: before, labels }).fileEntries).toHaveLength(1);
    expect(new TaskRepository(db).deleteArtifact('task-1', 'report-1.pdf')).toBe(true);
    const history = await load();
    expect(JSON.stringify(history)).not.toMatch(/正文|report-1.pdf|missing.docx/);
    const { fileEntries, mediaEntries } = collectLibraryEntries({ history, labels });
    expect(fileEntries).toEqual([]);
    expect(mediaEntries.map((entry) => entry.url)).toEqual([
      'https://example.com/clip.mp4',
      'https://example.com/a.png',
    ]);
  });

  it('跳过损坏的旧消息或内容块，不影响同页的有效附件', () => {
    db.prepare(
      'INSERT INTO message (id, conversation_id, payload, created_at) VALUES (?, ?, ?, 1)',
    ).run('broken', 'first', '{"content":');
    addMessage('old', { content: ['legacy', null, { type: 'file' }, { type: 'markdown' }] });
    addMessage('good', {
      content: [
        {
          type: 'image',
          source: { type: 'url', url: 'https://example.com/chart.png', path: '/private' },
        },
      ],
      attachments: [null, { id: 'att', name: 'report.xlsx', path: '/private', size: 123 }],
    });
    const page = repository.listPage({ source: 'message' });
    expect(page.messages.map((message) => message.id)).toEqual(['good']);
    expect(page.messages[0]?.attachments[0]?.name).toBe('report.xlsx');
    expect(JSON.stringify(page)).not.toContain('/private');
  });

  it('跨页按完整任务分类，过滤整页过程文件和聊天引用，保留任务原始记录与上传附件', async () => {
    addTask(1);
    const insert = db.prepare(
      "INSERT INTO artifact (id, task_id, rel_path, bytes, created_at) VALUES (?, 'task-1', ?, 42, 1)",
    );
    insert.run('final', 'output/报告.pdf');
    insert.run('shot', 'browser/shot.png');
    insert.run('script', 'generate.py');
    for (let i = 0; i < 98; i++) insert.run('extra-' + i, 'draft-' + i + '.csv');
    addMessage('references', {
      attachments: [{ id: 'upload', name: 'upload.py', size: 12 }],
      content: [
        { type: 'file', source: { type: 'artifact', taskId: 'task-1', relPath: 'generate.py' } },
        {
          type: 'image',
          source: { type: 'artifact', taskId: 'task-1', relPath: './browser/shot.png' },
        },
      ],
    });
    expect(repository.listPage().artifacts).toEqual([]);
    const history = await loadLibraryHistory(
      async (cursor) => repository.listPage(cursor),
      new AbortController().signal,
    );
    expect(history.artifacts.map((file) => file.relPath)).toEqual(['output/报告.pdf']);
    expect(history.messages[0]?.content).toEqual([]);
    const tasks = new TaskRepository(db).listTasks(1);
    expect(tasks[0]?.artifacts).toHaveLength(102);
    const entries = collectLibraryEntries({ history, labels });
    expect(entries.fileEntries.map((file) => file.name)).toEqual(['报告.pdf', 'upload.py']);
    expect(entries.mediaEntries).toEqual([]);
    expect(collectLibraryEntries({ tasks, labels }).fileEntries).toEqual(
      entries.fileEntries.slice(0, 1),
    );
  });

  it('保留明确交付的脚本和实际验收路径，不向历史接口泄露任务契约', async () => {
    addTask(2);
    const tasks = new TaskRepository(db);
    tasks.updateContract('task-2', {
      outputs: [
        { kind: 'file', path: 'output/task.py', description: '用户要求的脚本' },
        { kind: 'file', path: 'output/final.pdf', description: '用户要求的报告' },
      ],
    });
    const source = fileURLToPath(import.meta.url);
    await tasks.addArtifactAsync('task-2', 'output/task.py', source);
    await tasks.addArtifactAsync('task-2', 'reports/实际名称.pdf', source, 'output/final.pdf');
    const page = repository.listPage();
    expect(JSON.stringify(page)).not.toMatch(/用户要求|final.pdf/);
    const task = tasks.getTask('task-2')!;
    const entries = collectLibraryEntries({ history: page, labels });
    expect(entries.fileEntries.map((file) => file.name)).toEqual(['task.py', '实际名称.pdf']);
    expect(collectLibraryEntries({ tasks: [task], labels })).toEqual(entries);
  });

  it('损坏的旧任务声明不阻断正常历史', () => {
    addTask(3);
    for (const contract of ['{', '{"outputs":"["}', '{"outputs":[null]}']) {
      db.prepare('UPDATE task SET contract_json = ?').run(contract);
      expect(repository.listPage().artifacts[0]?.relPath).toBe('report-3.pdf');
    }
  });

  it('拒绝非法分页参数', () => {
    for (const cursor of [
      null,
      {},
      { source: 'other' },
      { source: 'message', beforeRowId: -1 },
      { source: 'artifact', beforeRowId: 1.5 },
    ]) {
      expect(() => repository.listPage(cursor)).toThrow('产出库分页参数无效');
    }
  });
});
