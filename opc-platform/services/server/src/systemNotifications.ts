import type { SystemNotificationAlert } from '@opc/shared/domain';
import type { WatchdogIncident } from '@opc/core/data/watchdogIncidentRepository';

export function buildWatchdogEscalationAlert(input: {
  incident: Pick<WatchdogIncident, 'id' | 'subjectId' | 'summary'>;
  taskTitle: string;
  threadId: string;
  conversationId?: string;
  now?: number;
}): SystemNotificationAlert {
  const dedupeId = input.incident.subjectId || input.incident.id;
  return {
    id: `watchdog:${dedupeId}`,
    source: 'watchdog',
    category: 'error',
    title: input.taskTitle,
    body: input.incident.summary,
    ...(input.conversationId ? { conversationId: input.conversationId } : {}),
    threadId: input.threadId,
    taskId: input.incident.subjectId,
    createdAt: input.now ?? Date.now(),
  };
}

export function buildRealtimeAlertNotification(input: {
  triggerId: string;
  flowId: string;
  title: string;
  body: string;
  urgency: 'normal' | 'high';
  conversationId?: string;
  now?: number;
}): SystemNotificationAlert {
  return {
    id: `realtime:${input.triggerId}`,
    source: 'realtime',
    category: input.urgency === 'high' ? 'needsAction' : 'reply',
    title: input.title,
    body: input.body,
    ...(input.conversationId ? { conversationId: input.conversationId } : {}),
    flowId: input.flowId,
    urgency: input.urgency,
    createdAt: input.now ?? Date.now(),
  };
}
