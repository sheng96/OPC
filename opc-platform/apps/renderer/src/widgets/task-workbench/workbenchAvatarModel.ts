import { resolveBuddyVisualState, type ActiveThreadProgress } from '@opc/shared/buddyActions';
import type { AssistantActivity } from '@opc/shared/ipc';
import type { TaskWorkbenchGroups } from './taskWorkbenchModel';

export const AVATAR_FEEDBACK_MS = 4_500;

export function resolveWorkbenchAvatar({
  activity,
  groups,
  activeThreads = {},
  listening = false,
  speaking = false,
  connected = true,
  now,
}: {
  activity?: AssistantActivity;
  groups: TaskWorkbenchGroups;
  activeThreads?: Readonly<Record<string, ActiveThreadProgress>>;
  listening?: boolean;
  speaking?: boolean;
  connected?: boolean;
  now: number;
}) {
  if (!connected) return resolveBuddyVisualState({});

  let phase = activity?.phase ?? 'idle';
  const terminal = phase === 'completed' || phase === 'delivered' || phase === 'error';
  // 历史结果不能让头像持续庆祝或报错，只有刚发生的结果短暂反馈。
  if (terminal && now - activity!.updatedAt >= AVATAR_FEEDBACK_MS) phase = 'idle';
  if (phase !== 'error' && groups.waiting.length > 0) phase = 'waiting_user';
  if (['idle', 'completed', 'delivered'].includes(phase) && groups.running.length > 0) {
    phase = 'working';
  }

  const busy = ['thinking', 'delegating', 'working', 'organizing', 'typing'].includes(phase);
  return resolveBuddyVisualState({
    phase,
    activityToolName: busy && !terminal ? activity?.toolName : undefined,
    activityDetail: busy && !terminal ? activity?.detail : undefined,
    activeThreads,
    listening,
    speaking,
  });
}
