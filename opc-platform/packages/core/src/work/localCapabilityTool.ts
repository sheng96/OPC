import { defineExtension, defineTool, section, type ToolExecutionResult } from '@earendil-works/pi-durable';
import { Type } from 'typebox';
import type { LocalCapabilityInvoker } from '../ports/localCapabilities';

const MAX_OUTPUT_CHARS = 8000;

export interface LocalCapabilityToolDeps {
  invoker: LocalCapabilityInvoker;
}

function fail(text: string): ToolExecutionResult {
  return { isError: true, output: [{ type: 'text' as const, text }] };
}

function succeed(action: string, result: unknown): ToolExecutionResult {
  const raw = typeof result === 'string' ? result : JSON.stringify(result ?? null, null, 2);
  const text = raw.length > MAX_OUTPUT_CHARS ? `${raw.slice(0, MAX_OUTPUT_CHARS)}\n…（输出已截断）` : raw;
  return {
    output: [{ type: 'text' as const, text: `本机浏览器 ${action} 完成：\n${text}` }],
  };
}

/**
 * 本机能力的 Agent 工具。当前试点是本机浏览器，后续新能力按同一方式接入。
 */
export function createLocalCapabilityToolExtension(deps: LocalCapabilityToolDeps) {
  const run = async (action: string, args: Record<string, unknown>): Promise<ToolExecutionResult> => {
    try {
      const result = await deps.invoker.invoke({ capability: 'browser', action, args });
      return succeed(action, result);
    } catch (error) {
      return fail(error instanceof Error ? error.message : String(error));
    }
  };

  return defineExtension({
    name: 'opc.local',
    sections: [
      section(
        'local-browser-guidance',
        () =>
          '## 本机浏览器操作规范\n当前能力运行在用户已连接的桌面客户端内置浏览器中，需要用户在客户端设置里开启「本机浏览器」。先 `local_browser_open` 打开 http/https 网页，再用 `local_browser_snapshot` 获取 `@eN` 元素编号，之后点击或填写用对应编号。遇到登录、验证码、支付等敏感流程请停止并让用户自行处理，不要猜测密码。',
      ),
    ],
    tools: [
      defineTool({
        name: 'local_browser_open',
        description: '在用户已连接桌面客户端的内置浏览器中打开一个 http/https 网页。',
        parameters: Type.Object({ url: Type.String({ description: '完整 http/https 网址' }) }),
        execute: async (args) => run('open', { url: args.url }),
      }),
      defineTool({
        name: 'local_browser_snapshot',
        description: '读取当前本机浏览器页面的标题、地址、正文和可交互元素编号（@e1、@e2…）。',
        parameters: Type.Object({}),
        execute: async () => run('snapshot', {}),
      }),
      defineTool({
        name: 'local_browser_read',
        description: '读取当前本机浏览器页面的可见正文。',
        parameters: Type.Object({}),
        execute: async () => run('read', {}),
      }),
      defineTool({
        name: 'local_browser_click',
        description: '按快照返回的编号点击本机浏览器中的页面元素。',
        parameters: Type.Object({ ref: Type.String({ description: '元素编号，例如 @e1 或 e1' }) }),
        execute: async (args) => run('click', { ref: args.ref.replace(/^@/, '') }),
      }),
      defineTool({
        name: 'local_browser_fill',
        description: '清空并填写本机浏览器页面中的输入框或文本域，不要用于密码/支付/验证码。',
        parameters: Type.Object({
          ref: Type.String({ description: '元素编号，例如 @e1 或 e1' }),
          value: Type.String({ description: '要填写的内容' }),
        }),
        execute: async (args) => run('fill', { ref: args.ref.replace(/^@/, ''), value: args.value }),
      }),
      defineTool({
        name: 'local_browser_type',
        description: '在本机浏览器页面输入框中追加文本，不要用于密码/支付/验证码。',
        parameters: Type.Object({
          ref: Type.String({ description: '元素编号，例如 @e1 或 e1' }),
          text: Type.String({ description: '要追加的文本' }),
        }),
        execute: async (args) => run('type', { ref: args.ref.replace(/^@/, ''), text: args.text }),
      }),
      defineTool({
        name: 'local_browser_reload',
        description: '刷新当前本机浏览器页面。',
        parameters: Type.Object({}),
        execute: async () => run('reload', {}),
      }),
      defineTool({
        name: 'local_browser_close',
        description: '关闭用户桌面客户端中的内置浏览器窗口。',
        parameters: Type.Object({}),
        execute: async () => run('close', {}),
      }),
    ],
  });
}
