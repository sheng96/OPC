import { describe, expect, it } from 'vitest';
import type { ChatContentBlock, Conversation, WorkTask } from '@opc/shared/domain';
import { groupWorkbenchTasks } from './taskWorkbenchModel';

function task(id: string, status: WorkTask['status'], updatedAt: number): WorkTask {
  return { id, status, updatedAt } as WorkTask;
}

function chat(...blocks: ChatContentBlock[]): Conversation {
  return {
    id: 'chat',
    messages: blocks.map((block, index) => ({
      id: 'msg-' + index,
      kind: 'text',
      senderId: 'router',
      content: [block],
    })),
  } as Conversation;
}

const question = {
  type: 'workflow',
  kind: 'question',
  state: 'pending',
  reportId: 'q',
  threadId: 'line',
  taskId: 'paused',
  title: '确认日期',
  body: '哪一天？',
} as const;

describe('task workbench grouping', () => {
  it('keeps review in active work and accepted results in recent tasks', () => {
    const groups = groupWorkbenchTasks([
      task('review', 'review', 4),
      task('accepted', 'accepted', 3),
      task('running', 'running', 2),
    ]);

    expect(groups.waiting).toEqual([]);
    expect(groups.recent.map(({ id }) => id)).toEqual(['accepted']);
    expect(groups.running.map(({ id }) => id)).toEqual(['review', 'running']);
  });

  it('does not turn 19 completed chat turns and a notification into pending work', () => {
    const history = Array.from({ length: 19 }, (_, i) => ({
      ...task(String(i), 'accepted', i),
      threadId: 'line',
      title: '同名历史任务',
      finishedAt: i,
    }));
    const groups = groupWorkbenchTasks(history, [chat({ type: 'markdown', text: '已完成' })]);
    expect(groups.waiting).toEqual([]);
    expect(groups.running).toEqual([]);
    expect(groups.recent.map((item) => item.id)).toEqual(['18', '17', '16', '15', '14']);
  });

  it('counts pending cards once and releases the task when the card disappears', () => {
    const tasks = [task('paused', 'running', 3), task('done', 'accepted', 2)];
    const groups = groupWorkbenchTasks(tasks, [
      chat(
        question,
        question,
        {
          type: 'approval',
          reportId: 'a',
          threadId: 'other',
          taskId: 'outside-list',
          title: '授权',
          body: '请求',
          tool: 'test',
          state: 'pending',
        },
        { ...question, kind: 'report', reportId: 'r', taskId: 'done' },
      ),
    ]);
    expect(groups.waiting.map((item) => item.reportId)).toEqual(['r', 'a', 'q']);
    expect(groups.waiting[2]).toMatchObject({ conversationId: 'chat', messageId: 'msg-1' });
    expect(groups.running).toEqual([]);
    expect(groups.recent).toEqual([]);
    expect(groupWorkbenchTasks(tasks, [chat()]).running).toEqual([tasks[0]]);
  });

  it('ignores resolved cards even if an older pending copy remains', () => {
    const approval = {
      type: 'approval',
      reportId: 'a',
      threadId: 'line',
      taskId: 'done',
      title: '授权',
      body: '请求',
      tool: 'test',
      state: 'pending',
    } as const;
    const groups = groupWorkbenchTasks(
      [task('done', 'accepted', 3)],
      [
        chat(
          approval,
          { ...approval, state: 'allowed' },
          question,
          { ...question, state: 'resolved' },
          { ...approval, reportId: 'allowed', taskId: 'other', state: 'allowed' },
          { ...approval, reportId: 'denied', taskId: 'other', state: 'denied' },
        ),
      ],
    );
    expect(groups.waiting).toEqual([]);
    expect(groups.recent).toHaveLength(1);
  });

  it('shows active work newest-first and limits recent finished tasks to five', () => {
    const tasks = [
      task('running-old', 'running', 1),
      task('running-new', 'open', 8),
      ...Array.from({ length: 7 }, (_, index) => task('done-' + index, 'delivered', index + 2)),
    ];
    const groups = groupWorkbenchTasks(tasks);

    expect(groups.running.map(({ id }) => id)).toEqual(['running-new', 'running-old']);
    expect(groups.recent.map(({ id }) => id)).toEqual([
      'done-6',
      'done-5',
      'done-4',
      'done-3',
      'done-2',
    ]);
  });

  it('keeps failures visible in recent tasks', () => {
    const groups = groupWorkbenchTasks([
      task('failed', 'failed', 1),
      task('cancelled', 'cancelled', 2),
    ]);
    expect(groups.recent.map(({ id }) => id)).toEqual(['cancelled', 'failed']);
  });
});
