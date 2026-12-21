export type LocalCapabilityRisk = 'low' | 'medium' | 'high';

export interface LocalCapabilityActionSpec {
  id: string;
  title: string;
  description: string;
  risk: LocalCapabilityRisk;
}

export interface LocalCapabilityDescriptor {
  id: string;
  title: string;
  description: string;
  actions: readonly LocalCapabilityActionSpec[];
}

export interface LocalCapabilityView extends LocalCapabilityDescriptor {
  enabled: boolean;
  available: boolean;
  reason?: string;
}

export interface LocalCapabilityInvokeRequest {
  requestId?: string;
  capability: string;
  action: string;
  args?: Record<string, unknown>;
}

export interface LocalCapabilityInvokeResult {
  ok: boolean;
  result?: unknown;
  error?: string;
}

export interface LocalCapabilityResponsePayload extends LocalCapabilityInvokeResult {
  requestId?: string;
}

export interface LocalCapabilityBrowserArgs {
  url?: string;
  ref?: string;
  value?: string;
  text?: string;
}

/**
 * 本机能力静态目录：客户端与服务器共享同一套能力与动作标识。
 * 新增本机能力时先在这里声明，再由客户端 Broker 实现对应动作。
 */
export const LOCAL_CAPABILITY_CATALOG: readonly LocalCapabilityDescriptor[] = [
  {
    id: 'browser',
    title: '本机浏览器',
    description: '在已连接的桌面客户端中打开并操作内置浏览器，可读取页面、点击和填写表单。',
    actions: [
      { id: 'open', title: '打开网页', description: '在内置浏览器中打开 http/https 地址', risk: 'medium' },
      { id: 'snapshot', title: '页面快照', description: '读取当前页面标题、地址、文本与可交互元素编号', risk: 'low' },
      { id: 'read', title: '读取正文', description: '读取当前页面可见正文', risk: 'low' },
      { id: 'click', title: '点击元素', description: '按快照返回的 @eN 编号点击页面元素', risk: 'medium' },
      { id: 'fill', title: '填写输入框', description: '按快照编号填写非敏感输入框', risk: 'medium' },
      { id: 'type', title: '追加输入', description: '按快照编号在当前值后追加文本', risk: 'medium' },
      { id: 'reload', title: '刷新页面', description: '刷新当前页面', risk: 'low' },
      { id: 'close', title: '关闭浏览器', description: '关闭本机内置浏览器窗口', risk: 'low' },
    ],
  },
];

export function findLocalCapability(id: string): LocalCapabilityDescriptor | undefined {
  return LOCAL_CAPABILITY_CATALOG.find((item) => item.id === id);
}

export function findLocalCapabilityAction(capabilityId: string, actionId: string): LocalCapabilityActionSpec | undefined {
  return findLocalCapability(capabilityId)?.actions.find((action) => action.id === actionId);
}

export function isLocalCapabilityEnabled(
  id: string,
  enabled: Readonly<Record<string, boolean>> | undefined,
): boolean {
  return enabled?.[id] === true;
}
