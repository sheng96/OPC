import { describe, expect, it, vi } from 'vitest';
import { LOCAL_CAPABILITY_CATALOG } from '@opc/shared/localCapabilities';
import { createLocalCapabilityToolExtension } from './localCapabilityTool';

interface ToolResult {
  isError?: boolean;
  output?: Array<{ type?: string; text?: string; data?: string; mimeType?: string }>;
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
      'local_browser_screenshot',
      'local_browser_click',
      'local_browser_hover',
      'local_browser_fill',
      'local_browser_type',
      'local_browser_select',
      'local_browser_press',
      'local_browser_scroll',
      'local_browser_back',
      'local_browser_forward',
      'local_browser_reload',
      'local_browser_wait',
      'local_browser_batch',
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

  it('截图结果把图像作为 image 内容返回并移除 base64 文本', async () => {
    const invoke = vi.fn(async () => ({
      imageBase64: 'abc123',
      mimeType: 'image/jpeg',
      width: 800,
      height: 600,
      annotated: true,
    }));
    const saveArtifact = vi.fn(async () => ({ relPath: 'browser/browser-screenshot-1.jpg' }));
    const extension = createLocalCapabilityToolExtension({
      invoker: { listDescriptors: () => LOCAL_CAPABILITY_CATALOG, invoke },
      saveArtifact,
    });
    const output = await toolOf(extension, 'local_browser_screenshot').execute(
      { annotate: true, fullPage: false },
      {},
      {},
    );
    expect(invoke).toHaveBeenCalledWith({
      capability: 'browser',
      action: 'screenshot',
      args: { annotate: true, fullPage: false },
    });
    expect(saveArtifact).toHaveBeenCalledWith(expect.objectContaining({
      fileName: expect.stringMatching(/^browser-screenshot-\d+\.jpg$/),
      mimeType: 'image/jpeg',
      dataBase64: 'abc123',
    }));
    expect(output.output?.[0]).toMatchObject({ type: 'image', data: 'abc123', mimeType: 'image/jpeg' });
    expect(output.output?.[1]?.text).toContain('"annotated": true');
    expect(output.output?.[1]?.text).toContain('browser/browser-screenshot-1.jpg');
    expect(output.output?.[1]?.text).not.toContain('abc123');
  });

  it('批量操作按顺序调用动作并返回汇总', async () => {
    const invoke = vi.fn(async (input: { action: string }) => ({ action: input.action, ok: true }));
    const extension = createLocalCapabilityToolExtension({
      invoker: { listDescriptors: () => LOCAL_CAPABILITY_CATALOG, invoke },
    });
    const output = await toolOf(extension, 'local_browser_batch').execute(
      { actions: [{ action: 'open', args: { url: 'https://example.com' } }, { action: 'wait', args: { ms: 10 } }] },
      {},
      {},
    );
    expect(invoke).toHaveBeenNthCalledWith(1, {
      capability: 'browser',
      action: 'open',
      args: { url: 'https://example.com' },
    });
    expect(invoke).toHaveBeenNthCalledWith(2, { capability: 'browser', action: 'wait', args: { ms: 10 } });
    expect(output.output?.[0]?.text).toContain('"action": "open"');
    const bad = await toolOf(extension, 'local_browser_batch').execute({ actions: [{ action: 'close' }] }, {}, {});
    expect(bad.isError).toBe(true);
    expect(bad.output?.[0]?.text).toContain('不支持动作');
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
