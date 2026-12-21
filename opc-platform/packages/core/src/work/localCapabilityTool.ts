import { defineExtension, defineTool, section, type ToolExecutionResult } from '@earendil-works/pi-durable';
import { Type } from 'typebox';
import type { LocalCapabilityInvoker } from '../ports/localCapabilities';

const MAX_OUTPUT_CHARS = 8000;
const BATCH_ACTIONS = new Set([
  'open',
  'snapshot',
  'read',
  'click',
  'hover',
  'fill',
  'type',
  'select',
  'press',
  'scroll',
  'back',
  'forward',
  'reload',
  'wait',
]);

export interface LocalCapabilityToolDeps {
  invoker: LocalCapabilityInvoker;
  saveArtifact?: (input: {
    fileName: string;
    mimeType: string;
    dataBase64: string;
  }) => Promise<{ relPath: string } | undefined> | { relPath: string } | undefined;
}

function fail(text: string): ToolExecutionResult {
  return { isError: true, output: [{ type: 'text' as const, text }] };
}

function truncate(text: string): string {
  return text.length > MAX_OUTPUT_CHARS ? `${text.slice(0, MAX_OUTPUT_CHARS)}\n…（输出已截断）` : text;
}

async function succeed(action: string, result: unknown, deps: LocalCapabilityToolDeps): Promise<ToolExecutionResult> {
  const record = result && typeof result === 'object' && !Array.isArray(result)
    ? (result as Record<string, unknown>)
    : null;
  const imageBase64 = record && typeof record.imageBase64 === 'string' && record.imageBase64
    ? record.imageBase64
    : null;
  if (record && imageBase64) {
    const summary: Record<string, unknown> = { ...record };
    delete summary.imageBase64;
    delete summary.mimeType;
    const mimeType = typeof record.mimeType === 'string' && record.mimeType ? record.mimeType : 'image/jpeg';
    if (deps.saveArtifact) {
      try {
        const extension = mimeType === 'image/png' ? 'png' : 'jpg';
        const saved = await deps.saveArtifact({
          fileName: `browser-screenshot-${Date.now()}.${extension}`,
          mimeType,
          dataBase64: imageBase64,
        });
        if (saved?.relPath) summary.artifact = saved.relPath;
      } catch {
        // 截图已成功生成，产物保存失败不阻断把图像返回给模型。
      }
    }
    const output: NonNullable<ToolExecutionResult['output']> = [
      {
        type: 'image',
        data: imageBase64,
        mimeType,
      },
      {
        type: 'text',
        text: `浏览器 ${action} 完成：\n${truncate(JSON.stringify(summary, null, 2))}`,
      },
    ];
    return { output };
  }
  const raw = typeof result === 'string' ? result : JSON.stringify(result ?? null, null, 2);
  return {
    output: [{ type: 'text' as const, text: `浏览器 ${action} 完成：\n${truncate(raw)}` }],
  };
}

/**
 * 本机能力的 Agent 工具。当前试点是本机浏览器，后续新能力按同一方式接入。
 */
export function createLocalCapabilityToolExtension(deps: LocalCapabilityToolDeps) {
  const run = async (action: string, args: Record<string, unknown>): Promise<ToolExecutionResult> => {
    try {
      const result = await deps.invoker.invoke({ capability: 'browser', action, args });
      return await succeed(action, result, deps);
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
          '## 浏览器操作规范\n优先使用用户已连接的桌面客户端内置浏览器，需要客户端开启「本机浏览器」；手机端单独访问或客户端未开启时，会自动改用服务端无头浏览器。先 `local_browser_open` 打开 http/https 网页，再用 `local_browser_snapshot` 获取 `@eN` 元素编号，之后点击、悬停、填写、选择下拉项或发送按键用对应编号；需要视觉确认时用 `local_browser_screenshot`。遇到登录、验证码、支付等敏感流程请停止并让用户自行处理，不要猜测密码。',
      ),
    ],
    tools: [
      defineTool({
        name: 'local_browser_open',
        description: '打开一个 http/https 网页：优先使用已连接的桌面客户端内置浏览器，手机端或客户端未开启时使用服务端无头浏览器。',
        parameters: Type.Object({ url: Type.String({ description: '完整 http/https 网址' }) }),
        execute: async (args) => run('open', { url: args.url }),
      }),
      defineTool({
        name: 'local_browser_snapshot',
        description: '读取当前浏览器页面的标题、地址、正文和可交互元素编号（@e1、@e2…）。',
        parameters: Type.Object({}),
        execute: async () => run('snapshot', {}),
      }),
      defineTool({
        name: 'local_browser_read',
        description: '读取当前浏览器页面的可见正文。',
        parameters: Type.Object({}),
        execute: async () => run('read', {}),
      }),
      defineTool({
        name: 'local_browser_screenshot',
        description: '截取当前浏览器页面并返回图像，可用 annotate 标注 @eN 元素框，或 fullPage 截取整页。',
        parameters: Type.Object({
          annotate: Type.Optional(Type.Boolean({ description: '是否标注可交互元素编号' })),
          fullPage: Type.Optional(Type.Boolean({ description: '是否截取整页高度' })),
        }),
        execute: async (args) =>
          run('screenshot', {
            ...(args.annotate !== undefined ? { annotate: args.annotate } : {}),
            ...(args.fullPage !== undefined ? { fullPage: args.fullPage } : {}),
          }),
      }),
      defineTool({
        name: 'local_browser_click',
        description: '按快照返回的编号点击当前浏览器页面中的元素。',
        parameters: Type.Object({ ref: Type.String({ description: '元素编号，例如 @e1 或 e1' }) }),
        execute: async (args) => run('click', { ref: args.ref.replace(/^@/, '') }),
      }),
      defineTool({
        name: 'local_browser_hover',
        description: '按快照返回的编号将鼠标悬停在当前浏览器页面元素上。',
        parameters: Type.Object({ ref: Type.String({ description: '元素编号，例如 @e1 或 e1' }) }),
        execute: async (args) => run('hover', { ref: args.ref.replace(/^@/, '') }),
      }),
      defineTool({
        name: 'local_browser_fill',
        description: '清空并填写当前浏览器页面中的输入框或文本域，不要用于密码/支付/验证码。',
        parameters: Type.Object({
          ref: Type.String({ description: '元素编号，例如 @e1 或 e1' }),
          value: Type.String({ description: '要填写的内容' }),
        }),
        execute: async (args) => run('fill', { ref: args.ref.replace(/^@/, ''), value: args.value }),
      }),
      defineTool({
        name: 'local_browser_type',
        description: '在当前浏览器页面输入框中追加文本，不要用于密码/支付/验证码。',
        parameters: Type.Object({
          ref: Type.String({ description: '元素编号，例如 @e1 或 e1' }),
          text: Type.String({ description: '要追加的文本' }),
        }),
        execute: async (args) => run('type', { ref: args.ref.replace(/^@/, ''), text: args.text }),
      }),
      defineTool({
        name: 'local_browser_select',
        description: '按快照返回的编号选择下拉框选项，可用选项 value 或显示文本。',
        parameters: Type.Object({
          ref: Type.String({ description: '元素编号，例如 @e1 或 e1' }),
          value: Type.String({ description: '选项 value 或显示文本' }),
        }),
        execute: async (args) => run('select', { ref: args.ref.replace(/^@/, ''), value: args.value }),
      }),
      defineTool({
        name: 'local_browser_press',
        description: '向当前浏览器焦点发送键盘按键，例如 Enter、Tab、Escape、ArrowDown。',
        parameters: Type.Object({ key: Type.String({ description: '按键名称，例如 Enter、Tab、Escape' }) }),
        execute: async (args) => run('press', { key: args.key }),
      }),
      defineTool({
        name: 'local_browser_scroll',
        description: '滚动当前浏览器页面，支持 up、down、top、bottom。',
        parameters: Type.Object({
          direction: Type.Optional(Type.String({ description: 'up、down、top 或 bottom，默认 down' })),
          amount: Type.Optional(Type.Number({ description: '滚动像素，50-3000，默认 600' })),
        }),
        execute: async (args) =>
          run('scroll', {
            ...(args.direction !== undefined ? { direction: args.direction } : {}),
            ...(args.amount !== undefined ? { amount: args.amount } : {}),
          }),
      }),
      defineTool({
        name: 'local_browser_back',
        description: '返回浏览器上一页历史记录。',
        parameters: Type.Object({}),
        execute: async () => run('back', {}),
      }),
      defineTool({
        name: 'local_browser_forward',
        description: '前进到浏览器下一页历史记录。',
        parameters: Type.Object({}),
        execute: async () => run('forward', {}),
      }),
      defineTool({
        name: 'local_browser_reload',
        description: '刷新当前浏览器页面。',
        parameters: Type.Object({}),
        execute: async () => run('reload', {}),
      }),
      defineTool({
        name: 'local_browser_wait',
        description: '等待指定毫秒数后继续操作当前浏览器页面，最长 10000 毫秒。',
        parameters: Type.Object({ ms: Type.Number({ description: '等待毫秒数，0-10000' }) }),
        execute: async (args) => run('wait', { ms: args.ms }),
      }),
      defineTool({
        name: 'local_browser_batch',
        description: '按顺序批量执行多个浏览器动作（如 open、snapshot、click、fill、press、scroll、wait），任一步失败即停止。',
        parameters: Type.Object({
          actions: Type.Array(
            Type.Object({
              action: Type.String({ description: '动作名称' }),
              args: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
            }),
            { minItems: 1, maxItems: 20 },
          ),
        }),
        execute: async (args) => {
          const results: Array<{ action: string; result: unknown }> = [];
          try {
            for (const item of args.actions) {
              const action = item.action.trim();
              if (!BATCH_ACTIONS.has(action)) return fail(`批量操作不支持动作：${action || '（空）'}`);
              results.push({
                action,
                result: await deps.invoker.invoke({ capability: 'browser', action, args: item.args ?? {} }),
              });
            }
            return await succeed('batch', results, deps);
          } catch (error) {
            return fail(error instanceof Error ? error.message : String(error));
          }
        },
      }),
      defineTool({
        name: 'local_browser_close',
        description: '关闭当前浏览器（桌面内置窗口或服务端无头浏览器）。',
        parameters: Type.Object({}),
        execute: async () => run('close', {}),
      }),
    ],
  });
}
