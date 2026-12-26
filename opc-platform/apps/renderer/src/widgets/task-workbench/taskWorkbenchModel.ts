import type { Conversation, WorkTask } from '@opc/shared/domain';
import { isActionCardBlock, isVisibleChatMessage } from '@/features/chat/lib/messageList';

export interface WorkbenchAction {
  reportId: string;
  conversationId: string;
  messageId: string;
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
    recent: ordered
      .filter((task) =>
        ['accepted', 'delivered', 'failed', 'rejected', 'cancelled'].includes(task.status),
      )
      .slice(0, 5),
  };
}
