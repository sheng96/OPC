export type LocalCapabilityRisk = 'low' | 'medium' | 'high';

export type LocalCapabilityBrowserMode = 'managed' | 'attach' | 'headless' | 'builtin';

export type LocalCapabilityBrowserInputMode = 'human' | 'smooth' | 'instant';

export type LocalCapabilityBrowserAttachMethod = 'auto-connect' | 'cdp';

export type LocalCapabilityBrowserApprovalCategory =
  | 'external-submit'
  | 'download'
  | 'upload'
  | 'authentication'
  | 'destructive'
  | 'navigation';

export interface LocalCapabilityBrowserConfig {
  mode: LocalCapabilityBrowserMode;
  attachMethod: LocalCapabilityBrowserAttachMethod;
  cdpEndpoint: string;
  executablePath: string;
  pinTab: boolean;
  headed: boolean;
  inputMode: LocalCapabilityBrowserInputMode;
  allowedDomains: string[];
  blockedDomains: string[];
  allowAllDomains: boolean;
  requireApprovalFor: LocalCapabilityBrowserApprovalCategory[];
}

export interface LocalCapabilityDetectedBrowser {
  id: 'chrome' | 'edge' | 'brave' | 'chromium' | 'custom';
  name: string;
  executablePath: string;
}

export interface LocalCapabilityBrowserStatus {
  mode: LocalCapabilityBrowserMode;
  enabled: boolean;
  provider: 'managed' | 'attach' | 'headless' | 'builtin' | 'electron-fallback';
  healthy: boolean;
  activeBrowserName?: string;
  detectedBrowsers: LocalCapabilityDetectedBrowser[];
  profilePath?: string;
  message?: string;
}

export interface LocalCapabilityApprovalRequest {
  category: LocalCapabilityBrowserApprovalCategory;
  title: string;
  preview?: string;
  url?: string;
}

export interface LocalCapabilitiesConfig {
  browser: LocalCapabilityBrowserConfig;
}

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
  approved?: boolean;
  session?: LocalCapabilityTaskSession;
}

export interface LocalCapabilityTaskSession {
  taskId: string;
  sessionId: string;
  expiresAt: number;
}

export interface BrowserCapabilityState {
  enabled: boolean;
  available: boolean;
}

export interface LocalCapabilityInvokeResult {
  ok: boolean;
  result?: unknown;
  error?: string;
  code?: string;
  approval?: LocalCapabilityApprovalRequest;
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
    description: '任务首次使用时固定浏览器执行位置，优先选择唯一开启本机浏览器的在线电脑；无电脑或全部明确关闭时使用服务端无头浏览器。多台开启会拒绝选机，任务中途不会切换。',
    actions: [
      { id: 'open', title: '打开网页', description: '在内置浏览器中打开 http/https 地址', risk: 'medium' },
      { id: 'snapshot', title: '页面快照', description: '读取当前页面标题、地址、文本与可交互元素编号', risk: 'low' },
      { id: 'read', title: '读取正文', description: '读取当前页面可见正文', risk: 'low' },
      { id: 'screenshot', title: '页面截图', description: '截取当前页面图像，支持整页截图和元素编号标注', risk: 'low' },
      { id: 'download', title: '下载文件', description: '点击链接或按钮下载网页文件到任务产物（上限 12MB）', risk: 'medium' },
      { id: 'upload', title: '上传文件', description: '把任务工作区文件上传到网页文件输入框（上限 12MB）', risk: 'medium' },
      { id: 'click', title: '点击元素', description: '按快照返回的 @eN 编号点击页面元素', risk: 'medium' },
      { id: 'hover', title: '悬停元素', description: '按快照编号将鼠标悬停在页面元素上', risk: 'low' },
      { id: 'fill', title: '填写输入框', description: '按快照编号填写非敏感输入框', risk: 'medium' },
      { id: 'type', title: '追加输入', description: '按快照编号在当前值后追加文本', risk: 'medium' },
      { id: 'select', title: '选择下拉项', description: '按快照编号选择下拉框选项', risk: 'medium' },
      { id: 'press', title: '键盘按键', description: '向当前焦点发送 Enter、Tab、Esc 等按键', risk: 'medium' },
      { id: 'scroll', title: '滚动页面', description: '向上或向下滚动当前页面', risk: 'low' },
      { id: 'tabs', title: '标签页管理', description: '列出、新建、切换或关闭浏览器标签页', risk: 'medium' },
      { id: 'back', title: '后退', description: '返回上一页历史记录', risk: 'low' },
      { id: 'forward', title: '前进', description: '前进到下一页历史记录', risk: 'low' },
      { id: 'reload', title: '刷新页面', description: '刷新当前页面', risk: 'low' },
      { id: 'wait', title: '等待', description: '等待指定毫秒数后继续操作', risk: 'low' },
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
