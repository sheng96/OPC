import { describe, expect, it } from 'vitest';
import type { ActiveThreadProgress } from '@opc/shared/buddyActions';
import type { AssistantActivity } from '@opc/shared/ipc';
import type { WorkTask } from '@opc/shared/domain';
import type { TaskWorkbenchGroups } from './taskWorkbenchModel';
import { AVATAR_FEEDBACK_MS, resolveWorkbenchAvatar } from './workbenchAvatarModel';

const now = 100_000;
const empty: TaskWorkbenchGroups = { waiting: [], running: [], recent: [] };
const activity = (phase: AssistantActivity['phase'], toolName?: string): AssistantActivity => ({
  phase,
  toolName,
  updatedAt: now,
});

describe('workbench avatar state', () => {
  it('keeps historical completed and failed tasks from changing an idle avatar', () => {
    const groups = {
      ...empty,
      recent: [{ status: 'accepted' }, { status: 'failed' }] as WorkTask[],
    };
    expect(resolveWorkbenchAvatar({ groups, now }).clip).toBe('idle');
  });

  it.each([
    ['thinking', undefined, 'thinking'],
    ['working', 'web_search', 'searching'],
    ['working', 'read', 'reading_docs'],
    ['working', 'bash', 'coding'],
    ['working', 'generate_image', 'image_gen'],
    ['working', 'generate_video', 'video_gen'],
    ['waiting_user', undefined, 'waiting_user'],
  ] as const)('maps %s and %s to %s', (phase, tool, clip) => {
    expect(
      resolveWorkbenchAvatar({ activity: activity(phase, tool), groups: empty, now }).clip,
    ).toBe(clip);
  });

  it('uses running tasks after a remount without celebrating an older result', () => {
    const groups = { ...empty, running: [{ status: 'running' }] as WorkTask[] };
    expect(resolveWorkbenchAvatar({ groups, now }).clip).toBe('working');
    expect(resolveWorkbenchAvatar({ groups, activity: activity('completed'), now }).clip).toBe(
      'working',
    );
  });

  it('gives unresolved decisions priority over background work', () => {
    const groups = {
      ...empty,
      waiting: [{ reportId: 'pending' }] as TaskWorkbenchGroups['waiting'],
    };
    expect(
      resolveWorkbenchAvatar({ groups, activity: activity('working', 'generate_video'), now }).clip,
    ).toBe('waiting_user');
  });

  it.each(['completed', 'delivered', 'error'] as const)(
    'expires %s feedback and ignores its leftover tool',
    (phase) => {
      const input = { activity: activity(phase, 'web_search'), groups: empty, now };
      expect(resolveWorkbenchAvatar(input).clip).toBe(phase === 'error' ? 'error' : 'completed');
      expect(resolveWorkbenchAvatar({ ...input, now: now + AVATAR_FEEDBACK_MS }).clip).toBe('idle');
    },
  );

  it('uses live worker actions and voice signals', () => {
    const activeThreads: Record<string, ActiveThreadProgress> = {
      line: { threadId: 'line', title: '调试', actionKind: 'coding', updatedAt: now },
    };
    expect(resolveWorkbenchAvatar({ groups: empty, activeThreads, now }).clip).toBe('coding');
    expect(resolveWorkbenchAvatar({ groups: empty, listening: true, now }).clip).toBe('listening');
    expect(resolveWorkbenchAvatar({ groups: empty, speaking: true, now }).clip).toBe('speaking');
  });

  it('clears cached busy and voice states while disconnected', () => {
    expect(
      resolveWorkbenchAvatar({
        groups: { ...empty, running: [{}] as WorkTask[] },
        activity: activity('working', 'generate_image'),
        listening: true,
        speaking: true,
        connected: false,
        now,
      }).clip,
    ).toBe('idle');
  });
});
