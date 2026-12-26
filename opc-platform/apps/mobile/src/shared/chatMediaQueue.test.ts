import { expect, it, vi } from 'vitest';
import { createChatMediaQueue } from './chatMediaQueue';

it('限制并发、合并相同请求，并优先运行主动点击的媒体', async () => {
  const queue = createChatMediaQueue<string>();
  const started: string[] = [];
  const finish = new Map<string, () => void>();
  const load = (id: string) => () => new Promise<string>((resolve) => {
    started.push(id);
    finish.set(id, () => resolve(id));
  });
  const first = queue('first', load('first'));
  const duplicate = queue('first', load('duplicate'));
  const second = queue('second', load('second'));
  const auto = queue('auto', load('auto'));
  const manual = queue('manual', load('manual'), true);
  expect(duplicate.promise).toBe(first.promise);
  first.release();
  await Promise.resolve();
  expect(started).toEqual(['first', 'second']);
  finish.get('first')?.();
  await expect(duplicate.promise).resolves.toBe('first');
  expect(started).toEqual(['first', 'second', 'manual']);
  finish.get('manual')?.();
  await expect(manual.promise).resolves.toBe('manual');
  expect(started).toEqual(['first', 'second', 'manual', 'auto']);
  finish.get('auto')?.();
  finish.get('second')?.();
  await Promise.all([auto.promise, second.promise]);
});

it('取消不再可见的排队请求并释放失败任务的并发名额', async () => {
  const queue = createChatMediaQueue<string>(1);
  const first = queue('first', async () => { throw new Error('读取失败'); });
  const unused = vi.fn(async () => 'unused');
  const queued = queue('unused', unused);
  const next = queue('next', async () => 'ready');
  const discarded = expect(queued.promise).rejects.toMatchObject({ name: 'AbortError' });
  queued.release();
  await discarded;
  await expect(first.promise).rejects.toThrow('读取失败');
  await expect(next.promise).resolves.toBe('ready');
  expect(unused).not.toHaveBeenCalled();
});
