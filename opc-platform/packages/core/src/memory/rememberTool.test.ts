import { createRegistry } from '@earendil-works/pi-durable';
import { expect, it, vi } from 'vitest';
import { createRememberToolExtension } from './rememberTool';

it('执行体只保存有具体解决方法的避坑，项目事实可单独写入专题', async () => {
  const remember = vi.fn(async () => 'memory:PLAYBOOK.md#构建');
  const registry = createRegistry();
  registry.install(createRememberToolExtension({ ownerId: 'worker', taskId: () => 'task', remember }));
  const tool = registry
    .snapshot()
    .tools()
    .find((item) => item.tool.name === 'remember')!.tool;
  const run = tool.execute as unknown as (args: {
    content: string;
    scope?: string;
  }) => Promise<{ isError?: boolean }>;
  expect((await run({ content: '今天完成了打包任务' })).isError).toBe(true);
  expect(remember).not.toHaveBeenCalled();
  await run({ content: '避免：依赖缺失导致构建失败 → 正确做法：在工作区根目录安装依赖' });
  await run({ content: '项目使用 pnpm 管理依赖', scope: 'topic' });
  expect(remember).toHaveBeenCalledTimes(2);
  expect(remember).toHaveBeenLastCalledWith({ content: '项目使用 pnpm 管理依赖', scope: 'topic' });
});