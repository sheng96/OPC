import type { WorkTask } from '@opc/shared/domain';

export interface TaskWorkbenchGroups {
  waiting: WorkTask[];
  running: WorkTask[];
  recent: WorkTask[];
}

/** User decisions are available after manager acceptance, not while a review task is running. */
export function groupWorkbenchTasks(tasks: readonly WorkTask[]): TaskWorkbenchGroups {
  const ordered = [...tasks].sort((a, b) => b.updatedAt - a.updatedAt);
  return {
    waiting: ordered.filter((task) => task.status === 'accepted'),
    running: ordered.filter((task) => ['running', 'open', 'review'].includes(task.status)),
    recent: ordered
      .filter((task) => ['delivered', 'failed', 'rejected', 'cancelled'].includes(task.status))
      .slice(0, 5),
  };
}
