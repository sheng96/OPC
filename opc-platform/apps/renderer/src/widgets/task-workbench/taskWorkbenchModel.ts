import type { Conversation, WorkTask } from '@opc/shared/domain';
import { offsetDateInput } from '@opc/shared/schedules';
import { isActionCardBlock, isVisibleChatMessage } from '@/features/chat/lib/messageList';

export interface WorkbenchAction {
  reportId: string;
  conversationId: string;
  messageId: string;
  time: string;
  title: string;
  kind: 'approval' | 'question' | 'report';
}

export interface TaskWorkbenchGroups {
  waiting: WorkbenchAction[];
  running: WorkTask[];
  recent: WorkTask[];
}

/** 聊天任务完成后仍可保留 accepted 状态，只有明确待响应的卡片才计入待办。 */
export function groupWorkbenchTasks(
  tasks: readonly WorkTask[],
  conversations: readonly Conversation[] = [],
): TaskWorkbenchGroups {
  const waiting: WorkbenchAction[] = [];
  const seen = new Set<string>();
  const waitingTaskIds = new Set<string>();
  for (const conversation of conversations) {
    if (conversation.archivedAt != null) continue;
    for (let i = conversation.messages.length - 1; i >= 0; i--) {
      const message = conversation.messages[i]!;
      if (!isVisibleChatMessage(message) || message.senderId === 'user') continue;
      for (const block of message.content ?? []) {
        if (!isActionCardBlock(block) || seen.has(block.reportId)) continue;
        seen.add(block.reportId);
        if (block.state !== 'pending') continue;
        waiting.push({
          reportId: block.reportId,
          conversationId: conversation.id,
          messageId: message.id,
          time: message.timestamp,
          title: block.title || block.body,
          kind: block.type === 'approval' ? 'approval' : block.kind,
        });
        if (block.taskId) waitingTaskIds.add(block.taskId);
      }
    }
  }
  const ordered = tasks
    .filter((task) => !waitingTaskIds.has(task.id))
    .sort((a, b) => b.updatedAt - a.updatedAt);
  return {
    waiting,
    running: ordered.filter((task) => ['running', 'open', 'review'].includes(task.status)),
    recent: ordered.filter((task) =>
      ['accepted', 'delivered', 'failed', 'rejected', 'cancelled'].includes(task.status),
    ),
  };
}

export interface ActivityDay {
  key: string;
  label: string;
  entries: { task: WorkTask; earlier: WorkTask[] }[];
}

/** 追加指令会沿用工作线的标题。只合并同日、同状态的同名轮次，保留每轮的详情和文件。 */
export function groupActivityDays(
  tasks: readonly WorkTask[],
  now: number,
  timeZone: string,
  locale: string,
): ActivityDay[] {
  const today = offsetDateInput(timeZone, 0, now);
  const yesterday = offsetDateInput(timeZone, -1, now);
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone });
  const label = new Intl.DateTimeFormat(locale, { timeZone, dateStyle: 'medium' });
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  const days = new Map<string, ActivityDay>();
  const rounds = new Map<string, WorkTask[]>();
  for (const task of tasks) {
    const key = date.format(task.updatedAt);
    let day = days.get(key);
    if (!day) {
      const title =
        key === today
          ? relative.format(0, 'day')
          : key === yesterday
            ? relative.format(-1, 'day')
            : label.format(task.updatedAt);
      day = { key, label: title, entries: [] };
      days.set(key, day);
    }
    const id = JSON.stringify([key, task.threadId, task.title, task.status]);
    const group = task.threadId && rounds.get(id);
    if (group) group.push(task);
    else {
      const earlier: WorkTask[] = [];
      if (task.threadId) rounds.set(id, earlier);
      day.entries.push({ task, earlier });
    }
  }
  return [...days.values()];
}
