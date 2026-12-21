import { describe, expect, it, vi } from 'vitest';
import { LOCAL_CAPABILITY_CATALOG } from '@opc/shared/localCapabilities';
import { createLocalCapabilityToolExtension } from './localCapabilityTool';

interface ToolResult {
  isError?: boolean;
  output?: { text: string }[];
}

function toolOf(extension: ReturnType<typeof createLocalCapabilityToolExtension>, name: string) {
  return (extension.tools ?? []).find((tool) => tool.name === name) as unknown as {
    execute: (args: unknown, api: unknown, context: unknown) => Promise<ToolResult>;
  };
}

describe('localCapabilityTool', () => {
  it('把浏览器动作转发给统一本机能力调用器并格式化输出', async () => {
    const invoke = vi.fn(async () => ({ opened: true, url: 'https://example.com/' }));
    const extension = createLocalCapabilityToolExtension({
      invoker: { listDescriptors: () => LOCAL_CAPABILITY_CATALOG, invoke },
    });
    const names = (extension.tools ?? []).map((tool) => tool.name);
    expect(names).toEqual([
      'local_browser_open',
      'local_browser_snapshot',
      'local_browser_read',
      'local_browser_click',
      'local_browser_fill',
      'local_browser_type',
      'local_browser_reload',
      'local_browser_close',
    ]);
    const output = await toolOf(extension, 'local_browser_open').execute(
      { url: 'https://example.com' },
      {},
      {},
    );
    expect(invoke).toHaveBeenCalledWith({ capability: 'browser', action: 'open', args: { url: 'https://example.com' } });
    expect(output.isError).toBeUndefined();
    expect(output.output?.[0]?.text).toContain('opened');
  });

  it('点击时去掉 @ 前缀并把失败作为错误返回', async () => {
    const invoke = vi.fn(async () => {
      throw new Error('本机能力「本机浏览器」未开启');
    });
    const extension = createLocalCapabilityToolExtension({
      invoker: { listDescriptors: () => LOCAL_CAPABILITY_CATALOG, invoke },
    });
    const output = await toolOf(extension, 'local_browser_click').execute({ ref: '@e12' }, {}, {});
    expect(invoke).toHaveBeenCalledWith({ capability: 'browser', action: 'click', args: { ref: 'e12' } });
    expect(output.isError).toBe(true);
    expect(output.output?.[0]?.text).toContain('未开启');
  });
});
