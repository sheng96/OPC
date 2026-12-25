import { describe, expect, it } from 'vitest';
import type { WorkTask } from '@opc/shared/domain';
import { groupWorkbenchTasks } from './taskWorkbenchModel';

function task(id: string, status: WorkTask['status'], updatedAt: number): WorkTask {
  return { id, status, updatedAt } as WorkTask;
}

describe('task workbench grouping', () => {
  it('keeps review in active work and exposes accepted tasks for user decisions', () => {
    const groups = groupWorkbenchTasks([
      task('review', 'review', 4),
      task('accepted', 'accepted', 3),
      task('running', 'running', 2),
    ]);

    expect(groups.waiting.map(({ id }) => id)).toEqual(['accepted']);
    expect(groups.running.map(({ id }) => id)).toEqual(['review', 'running']);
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
