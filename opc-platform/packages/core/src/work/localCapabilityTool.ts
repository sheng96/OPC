import { defineExtension, defineTool, section, type ToolExecutionResult } from '@earendil-works/pi-durable';
import { Type } from 'typebox';
import {
  LocalCapabilityApprovalRequiredError,
  type LocalCapabilityInvoker,
} from '../ports/localCapabilities';
import type { LocalCapabilityApprovalRequest } from '@opc/shared/localCapabilities';
import { detectLoginGate, isLoginAuthUrl } from '../browser/broker';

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
  'tabs',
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
  approve?: (request: LocalCapabilityApprovalRequest) => Promise<boolean>;
  requestTakeover?: (input: {
    title: string;
    instructions: string;
    kind: 'login' | 'captcha' | 'registration' | 'payment' | 'other';
    url?: string;
    screenshotRelPath?: string;
  }) => Promise<{ completed: boolean; note?: string }>;
  readWorkspaceFile?: (relPath: string) => Promise<{
    fileName: string;
    mimeType: string;
    dataBase64: string;
    size: number;
  }>;
}

function fail(text: string): ToolExecutionResult {
  return { isError: true, output: [{ type: 'text' as const, text }] };
}

function truncate(text: string): string {
  return text.length > MAX_OUTPUT_CHARS ? `${text.slice(0, MAX_OUTPUT_CHARS)}\n…（输出已截断）` : text;
}

function normalizeBatchArgs(action: string, args: Record<string, unknown>): Record<string, unknown> {
  if (!['click', 'hover', 'fill', 'type', 'select'].includes(action)) return args;
  if (typeof args.ref !== 'string') return args;
  return { ...args, ref: args.ref.replace(/^@/, '') };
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
  const invokeWithApproval = async (
    input: { capability: string; action: string; args?: Record<string, unknown> },
  ): Promise<unknown> => {
    try {
      return await deps.invoker.invoke(input);
    } catch (error) {
      if (error instanceof LocalCapabilityApprovalRequiredError && deps.approve) {
        const granted = await deps.approve(error.approval);
        if (!granted) throw new Error(`操作需要用户审批：${error.approval.title}`, { cause: error });
        return deps.invoker.invoke({ ...input, approved: true });
      }
      throw error;
    }
  };

  const runTakeover = async (args: {
    reason: string;
    instructions: string;
    kind?: 'login' | 'captcha' | 'registration' | 'payment' | 'other';
    captureScreenshot?: boolean;
  }): Promise<ToolExecutionResult> => {
    if (!deps.requestTakeover) return fail('当前环境不支持人工接管浏览器');
    let screenshotRelPath: string | undefined;
    let currentUrl: string | undefined;
    if (args.captureScreenshot !== false) {
      try {
        const shot = await deps.invoker.invoke({ capability: 'browser', action: 'screenshot', args: {} });
        if (shot && typeof shot === 'object') {
          const record = shot as { imageBase64?: unknown; mimeType?: unknown; url?: unknown };
          if (typeof record.url === 'string' && record.url) currentUrl = record.url;
          if (typeof record.imageBase64 === 'string' && record.imageBase64 && deps.saveArtifact) {
            const mimeType = typeof record.mimeType === 'string' ? record.mimeType : 'image/jpeg';
            const saved = await deps.saveArtifact({
              fileName: `browser-takeover-${Date.now()}.${mimeType === 'image/png' ? 'png' : 'jpg'}`,
              mimeType,
              dataBase64: record.imageBase64,
            });
            if (saved?.relPath) screenshotRelPath = saved.relPath;
          }
        }
      } catch {
        // 接管卡片不强制要求截图，截图失败仍允许用户手动处理。
      }
    }
    try {
      const outcome = await deps.requestTakeover({
        title: args.reason,
        instructions: args.instructions,
        kind: args.kind ?? 'other',
        ...(currentUrl ? { url: currentUrl } : {}),
        ...(screenshotRelPath ? { screenshotRelPath } : {}),
      });
      if (!outcome.completed) return fail(outcome.note ?? '用户未完成浏览器接管');
      try {
        const snapshot = await deps.invoker.invoke({ capability: 'browser', action: 'snapshot', args: {} });
        return await succeed('takeover', { completed: true, note: outcome.note, snapshot }, deps);
      } catch {
        return await succeed('takeover', { completed: true, note: outcome.note }, deps);
      }
    } catch (error) {
      return fail(error instanceof Error ? error.message : String(error));
    }
  };

  const declinedAutoTakeoverHosts = new Set<string>();
  const hostOf = (url?: string): string => {
    if (!url) return '';
    try {
      return new URL(url).hostname.toLowerCase();
    } catch {
      return '';
    }
  };
  const authEnforcementEnabled = async (): Promise<boolean> => {
    try {
      const policy = await deps.invoker.invoke({ capability: 'browser', action: 'policy' });
      if (policy && typeof policy === 'object' && !Array.isArray(policy)) {
        const list = (policy as { requireApprovalFor?: unknown }).requireApprovalFor;
        if (Array.isArray(list)) return list.includes('authentication');
      }
    } catch {
      // 服务端兜底执行时没有桌面策略，不自动触发接管。
    }
    return false;
  };

  const run = async (action: string, args: Record<string, unknown>): Promise<ToolExecutionResult> => {
    try {
      const result = await invokeWithApproval({ capability: 'browser', action, args });
      if (deps.requestTakeover && (action === 'open' || action === 'snapshot' || action === 'read')) {
        const record = result && typeof result === 'object' && !Array.isArray(result)
          ? (result as { url?: unknown; text?: unknown })
          : null;
        const url = typeof record?.url === 'string' ? record.url : undefined;
        const text = typeof record?.text === 'string' ? record.text : '';
        const gate = action === 'open'
          ? url && isLoginAuthUrl(url)
            ? { detected: true, kind: 'login' as const, reason: '页面已跳转至登录/认证页' }
            : { detected: false, kind: 'login' as const, reason: '' }
          : detectLoginGate({ ...(url ? { url } : {}), ...(text ? { snapshotText: text } : {}) });
        if (gate.detected && (await authEnforcementEnabled())) {
          const host = hostOf(url);
          if (!host || !declinedAutoTakeoverHosts.has(host)) {
            const takeover = await runTakeover({
              reason: gate.kind === 'captcha' ? '需要完成人机验证' : '需要登录账号',
              instructions: '请在浏览器窗口中完成登录、扫码或验证码验证，完成后点击卡片上的继续按钮。',
              kind: gate.kind === 'captcha' ? 'captcha' : 'login',
              captureScreenshot: action !== 'open',
            });
            if (takeover.isError && host) declinedAutoTakeoverHosts.add(host);
            return takeover;
          }
        }
      }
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
          '## 浏览器操作规范\n任务首次使用时固定浏览器执行位置，优先使用唯一开启「本机浏览器」的在线电脑；已有桌面绑定时只使用同一台电脑。无在线电脑或全部明确关闭时才选择服务端无头浏览器。多台开启、状态未知或目标掉线时停止操作，不能自行换电脑或中途切换到服务器。每个浏览器同时只接受一个任务。先 `local_browser_open` 打开 http/https 网页，再用 `local_browser_snapshot` 获取 `@eN` 元素编号，之后点击、悬停、填写、选择下拉项或发送按键用对应编号；断线重连后必须重新获取快照。需要视觉确认时用 `local_browser_screenshot`。遇到登录、扫码、验证码、支付等敏感流程请调用 `local_browser_request_takeover` 让用户接管，不要猜测密码。',
      ),
    ],
    tools: [
      defineTool({
        name: 'local_browser_open',
        description: '在任务固定的浏览器中打开 http/https 网页。首次选择唯一开启浏览器的在线电脑，无电脑或全部明确关闭时选择服务器，任务中途不切换执行位置。',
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
        name: 'local_browser_download',
        description: '点击页面链接或按钮触发下载，并把文件保存为当前任务的产物（上限 12MB，按审批策略可能需用户确认）。',
        parameters: Type.Object({ ref: Type.String({ description: '触发下载的元素编号，例如 @e1 或 e1' }) }),
        execute: async (args) => {
          try {
            const result = await invokeWithApproval({
              capability: 'browser',
              action: 'download',
              args: { ref: args.ref.replace(/^@/, '') },
            });
            const record = result && typeof result === 'object' && !Array.isArray(result)
              ? { ...(result as Record<string, unknown>) }
              : null;
            if (!record || typeof record.dataBase64 !== 'string' || !record.dataBase64) {
              return fail('下载结果缺少文件内容');
            }
            const fileName = typeof record.fileName === 'string' && record.fileName ? record.fileName : `download-${Date.now()}`;
            const mimeType = typeof record.mimeType === 'string' && record.mimeType ? record.mimeType : 'application/octet-stream';
            const saved = await deps.saveArtifact?.({ fileName, mimeType, dataBase64: record.dataBase64 });
            delete record.dataBase64;
            if (saved?.relPath) record.artifact = saved.relPath;
            return {
              output: [{
                type: 'text' as const,
                text: `浏览器 download 完成：\n${truncate(JSON.stringify(record, null, 2))}`,
              }],
            };
          } catch (error) {
            return fail(error instanceof Error ? error.message : String(error));
          }
        },
      }),
      defineTool({
        name: 'local_browser_upload',
        description: '把当前任务工作区内的文件上传到页面文件输入框（上限 12MB，按审批策略可能需用户确认）。',
        parameters: Type.Object({
          ref: Type.String({ description: '文件输入框编号，例如 @e1 或 e1' }),
          path: Type.String({ description: '任务工作区内的文件相对路径' }),
        }),
        execute: async (args) => {
          if (!deps.readWorkspaceFile) return fail('当前任务没有可用工作区，无法上传文件');
          try {
            const file = await deps.readWorkspaceFile(args.path);
            const result = await invokeWithApproval({
              capability: 'browser',
              action: 'upload',
              args: {
                ref: args.ref.replace(/^@/, ''),
                fileName: file.fileName,
                dataBase64: file.dataBase64,
              },
            });
            return await succeed('upload', result, deps);
          } catch (error) {
            return fail(error instanceof Error ? error.message : String(error));
          }
        },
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
        name: 'local_browser_tabs',
        description: '列出、新建、切换或关闭浏览器标签页；新建带 URL 的标签页会遵循域名与审批策略。',
        parameters: Type.Object({
          action: Type.Optional(
            Type.Union([Type.Literal('list'), Type.Literal('new'), Type.Literal('switch'), Type.Literal('close')]),
          ),
          target: Type.Optional(Type.String({ description: '标签页编号（1 开始）或标题/URL 片段' })),
          url: Type.Optional(Type.String({ description: '新建标签页时打开的 http/https 地址' })),
        }),
        execute: async (args) =>
          run('tabs', {
            ...(args.action !== undefined ? { action: args.action } : {}),
            ...(args.target !== undefined ? { target: args.target } : {}),
            ...(args.url !== undefined ? { url: args.url } : {}),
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
        name: 'local_browser_request_takeover',
        description: '遇到登录、扫码、短信/邮箱验证码、人机验证、注册确认或支付等需要用户本人处理的环节时调用；会暂停并弹出接管卡片，用户完成后返回最新页面快照。',
        parameters: Type.Object({
          reason: Type.String({ description: '简短标题，例如「需要登录小红书账号」' }),
          instructions: Type.String({ description: '给用户的明确操作指引（1-3 句话）' }),
          kind: Type.Optional(
            Type.Union([
              Type.Literal('login'),
              Type.Literal('captcha'),
              Type.Literal('registration'),
              Type.Literal('payment'),
              Type.Literal('other'),
            ]),
          ),
          captureScreenshot: Type.Optional(Type.Boolean({ description: '是否附带当前页面截图（默认 true）' })),
        }),
        execute: async (args) => runTakeover(args),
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
                result: await invokeWithApproval({
                  capability: 'browser',
                  action,
                  args: normalizeBatchArgs(action, item.args ?? {}),
                }),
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
