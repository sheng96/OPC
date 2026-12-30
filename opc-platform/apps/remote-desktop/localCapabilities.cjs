const fs = require('node:fs');
const path = require('node:path');
const { createBrowserCapability, normalizeBrowserUrl } = require('./browserCapability.cjs');
const { createCdpBrowserCapability, normalizeCdpEndpoint, testCdpEndpoint } = require('./cdpBrowserCapability.cjs');
const { createManagedBrowserCapability } = require('./managedBrowserCapability.cjs');
const { detectInstalledBrowsers, resolvePreferredBrowser } = require('./browserDetect.cjs');

// 与 @opc/shared/localCapabilities.ts 保持一致；客户端主进程为 CommonJS，不能直接导入 TS。
const CATALOG = [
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

const APPROVAL_CATEGORIES = [
  'external-submit',
  'download',
  'upload',
  'authentication',
  'destructive',
  'navigation',
];
const DEFAULT_APPROVALS = ['external-submit', 'download', 'upload', 'authentication', 'destructive'];
const OBSERVATION_ACTIONS = new Set(['open', 'snapshot', 'read', 'screenshot', 'policy', 'close']);
const DEFAULT_BROWSER_CONFIG = {
  mode: 'managed',
  attachMethod: 'auto-connect',
  cdpEndpoint: 'http://127.0.0.1:9222',
  executablePath: '',
  pinTab: true,
  headed: true,
  inputMode: 'human',
  allowedDomains: [],
  blockedDomains: [],
  allowAllDomains: false,
  requireApprovalFor: [...DEFAULT_APPROVALS],
};
const RISKY_ACTION_RE =
  /(?:\b(?:submit|send|buy|purchase|checkout|delete|remove|publish|post|confirm|approve|pay|transfer|sign\s*out)\b|提交|发送|购买|结算|删除|移除|发布|确认|批准|支付|转账|退出|注销)/i;
const DESTRUCTIVE_ACTION_RE = /(?:\b(?:delete|remove|sign\s*out)\b|删除|移除|清空|注销|退出|支付|转账)/i;
const SENSITIVE_INPUT_RE =
  /(?:密码|password|passcode|pin码|验证码|图形码|短信码|captcha|otp|sms\s*code|verification\s*code|security\s*code|cvv|卡号|银行卡|支付密码|secret|token|api[-_\s]?key)/i;

function normalizeStringList(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((item) => typeof item === 'string' && item.trim()).map((item) => item.trim()))];
}

function normalizeBrowserConfig(raw, base = DEFAULT_BROWSER_CONFIG) {
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  let mode = ['managed', 'attach', 'headless', 'builtin'].includes(input.mode)
    ? input.mode
    : base.mode;
  let attachMethod = input.attachMethod === 'cdp' || input.attachMethod === 'auto-connect'
    ? input.attachMethod
    : base.attachMethod;
  if (input.mode === 'cdp') {
    mode = 'attach';
    attachMethod = 'cdp';
  }
  let cdpEndpoint = base.cdpEndpoint;
  const rawEndpoint = typeof input.cdpEndpoint === 'string' && input.cdpEndpoint.trim()
    ? input.cdpEndpoint
    : base.cdpEndpoint;
  try {
    cdpEndpoint = normalizeCdpEndpoint(rawEndpoint);
  } catch {
    cdpEndpoint = normalizeCdpEndpoint(base.cdpEndpoint);
  }
  const inputMode = ['human', 'smooth', 'instant'].includes(input.inputMode)
    ? input.inputMode
    : base.inputMode;
  const approvals = Array.isArray(input.requireApprovalFor)
    ? normalizeStringList(input.requireApprovalFor).filter((item) => APPROVAL_CATEGORIES.includes(item))
    : [...base.requireApprovalFor];
  return {
    mode,
    attachMethod,
    cdpEndpoint,
    executablePath: typeof input.executablePath === 'string' ? input.executablePath.trim() : base.executablePath,
    pinTab: typeof input.pinTab === 'boolean' ? input.pinTab : base.pinTab,
    headed: typeof input.headed === 'boolean' ? input.headed : base.headed,
    inputMode,
    allowedDomains: Array.isArray(input.allowedDomains) ? normalizeStringList(input.allowedDomains) : [...base.allowedDomains],
    blockedDomains: Array.isArray(input.blockedDomains) ? normalizeStringList(input.blockedDomains) : [...base.blockedDomains],
    allowAllDomains: typeof input.allowAllDomains === 'boolean' ? input.allowAllDomains : base.allowAllDomains,
    requireApprovalFor: approvals,
  };
}

function loadDocument(prefsPath) {
  try {
    const raw = JSON.parse(fs.readFileSync(prefsPath, 'utf8'));
    const enabled = raw && typeof raw === 'object' && raw.enabled && typeof raw.enabled === 'object' ? raw.enabled : {};
    const hasBrowser = raw && typeof raw === 'object' && raw.browser && typeof raw.browser === 'object';
    return {
      enabled: Object.fromEntries(Object.entries(enabled).map(([key, value]) => [key, value === true])),
      browser: hasBrowser ? normalizeBrowserConfig(raw.browser) : { ...DEFAULT_BROWSER_CONFIG, requireApprovalFor: [...DEFAULT_APPROVALS] },
    };
  } catch {
    return { enabled: {}, browser: { ...DEFAULT_BROWSER_CONFIG, requireApprovalFor: [...DEFAULT_APPROVALS] } };
  }
}

function matchesDomain(hostname, rule) {
  const normalized = String(rule).toLowerCase().replace(/^https?:\/\//, '').split('/')[0] ?? '';
  if (!normalized) return false;
  return normalized.startsWith('*.')
    ? hostname === normalized.slice(2) || hostname.endsWith(`.${normalized.slice(2)}`)
    : hostname === normalized;
}

function browserDomainAllowed(settings, url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const hostname = parsed.hostname.toLowerCase();
    if (settings.blockedDomains.some((rule) => matchesDomain(hostname, rule))) return false;
    if (settings.allowAllDomains) return true;
    return settings.allowedDomains.some((rule) => matchesDomain(hostname, rule));
  } catch {
    return false;
  }
}

function isBlockedUrl(settings, url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    return settings.blockedDomains.some((rule) => matchesDomain(parsed.hostname.toLowerCase(), rule));
  } catch {
    return false;
  }
}

function siteDomainOf(hostname) {
  const parts = hostname.toLowerCase().split('.').filter(Boolean);
  if (parts.length < 2) return hostname;
  return parts.slice(-2).join('.');
}

function parseHostname(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.hostname.toLowerCase();
  } catch {
    return '';
  }
}

function createLocalCapabilityService(options = {}) {
  const prefsPath = options.prefsPath;
  if (typeof prefsPath !== 'string' || !prefsPath.trim()) throw new Error('local-capabilities prefsPath 不能为空');
  let doc = loadDocument(prefsPath);
  const onChanged = options.onChanged;
  const userDataDir = options.userDataDir ?? path.dirname(prefsPath);
  const profileDir = path.join(userDataDir, 'browser', 'profiles', 'managed');
  const approvedHosts = new Set();
  let taskGeneration = 0;
  let taskQueue = Promise.resolve();
  let activeTaskSession;
  const disconnectTasks = () => {
    taskGeneration += 1;
    activeTaskSession = undefined;
    approvedHosts.clear();
  };

  const detectBrowsers = () => (options.detectBrowsers ?? detectInstalledBrowsers)();

  const createProvider = () => {
    if (options.browser) return { kind: 'builtin', instance: options.browser };
    const config = doc.browser;
    if (config.mode === 'attach') {
      const factory = options.createCdpBrowser ?? createCdpBrowserCapability;
      return {
        kind: 'attach',
        instance: factory({
          endpoint: config.cdpEndpoint,
          attachMethod: config.attachMethod,
          pinTab: config.pinTab,
          inputMode: config.inputMode,
        }),
      };
    }
    if (config.mode === 'builtin') {
      const factory = options.createBuiltinBrowser ?? createBrowserCapability;
      return { kind: 'builtin', instance: factory({ inputMode: config.inputMode }) };
    }
    const detected = detectBrowsers();
    const resolved = resolvePreferredBrowser(detected, config.executablePath);
    const headless = config.mode === 'headless' || !config.headed;
    if (resolved) {
      const factory = options.createManagedBrowser ?? createManagedBrowserCapability;
      return {
        kind: config.mode === 'headless' ? 'headless' : 'managed',
        instance: factory({
          executablePath: resolved.executablePath,
          profileDir,
          headless,
          inputMode: config.inputMode,
        }),
      };
    }
    const factory = options.createBuiltinBrowser ?? createBrowserCapability;
    return {
      kind: 'electron-fallback',
      instance: factory({ headless, inputMode: config.inputMode }),
    };
  };

  let provider = createProvider();

  const persist = () => {
    fs.mkdirSync(path.dirname(prefsPath), { recursive: true });
    fs.writeFileSync(prefsPath, JSON.stringify(doc, null, 2));
  };

  const views = () =>
    CATALOG.map((descriptor) => ({
      ...descriptor,
      enabled: doc.enabled[descriptor.id] === true,
      available: Boolean(provider.instance),
      ...(provider.instance ? {} : { reason: '客户端未实现该能力' }),
    }));

  const getConfig = () => ({
    browser: {
      ...doc.browser,
      allowedDomains: [...doc.browser.allowedDomains],
      blockedDomains: [...doc.browser.blockedDomains],
      requireApprovalFor: [...doc.browser.requireApprovalFor],
    },
  });

  const getStatus = () => {
    const config = doc.browser;
    const detected = detectBrowsers();
    const resolved = resolvePreferredBrowser(detected, config.executablePath);
    const activeBrowserName =
      config.mode === 'attach'
        ? config.attachMethod === 'auto-connect'
          ? '日常 Chrome (Auto-Connect)'
          : '日常 Chrome (CDP)'
        : config.mode === 'builtin'
          ? 'Buddy 内置窗口'
          : provider.kind === 'electron-fallback'
            ? 'Buddy 内置窗口（Chrome/Edge 未找到，自动回退）'
            : resolved?.name ?? 'Chrome/Edge';
    return {
      mode: config.mode,
      enabled: doc.enabled.browser === true,
      provider: provider.kind,
      healthy: Boolean(provider.instance),
      activeBrowserName,
      detectedBrowsers: detected,
      profilePath: config.mode === 'attach' ? '' : profileDir,
      ...(provider.kind === 'electron-fallback'
        ? { message: '未检测到本机 Chrome/Edge，已自动回退为 Electron 内置浏览器' }
        : {}),
    };
  };

  const callProvider = async (capability, action, args) => {
    const instance = provider.instance;
    if (!instance) throw new Error('客户端未实现该浏览器能力');
    if (typeof instance.invoke === 'function') {
      return instance.invoke({ capability, action, args });
    }
    if (typeof instance[action] === 'function') {
      return instance[action](args);
    }
    throw new Error(`客户端未实现浏览器动作：${action}`);
  };

  const classifyClick = async (args) => {
    const instance = provider.instance;
    if (!instance || typeof instance.classifyClick !== 'function') return { preview: '' };
    try {
      return await instance.classifyClick(args);
    } catch {
      return { preview: '' };
    }
  };

  const classifyInput = async (args) => {
    const instance = provider.instance;
    if (!instance || typeof instance.classifyInput !== 'function') return { preview: '' };
    try {
      return await instance.classifyInput(args);
    } catch {
      return { preview: '' };
    }
  };

  const approvalResponse = (approval) => ({
    ok: false,
    code: 'approval_required',
    error: `操作需要用户审批：${approval.title}`,
    approval,
  });

  const checkOpenPolicy = async (args, approved) => {
    const rawUrl = args && typeof args.url === 'string' ? args.url : '';
    let normalized;
    try {
      normalized = normalizeBrowserUrl(rawUrl);
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
    const hostname = parseHostname(normalized);
    const config = doc.browser;
    if (config.blockedDomains.some((rule) => matchesDomain(hostname, rule))) {
      return { error: `域名已被浏览器策略阻止：${hostname}` };
    }
    const allowedByConfig = browserDomainAllowed(config, normalized);
    const knownHost = approvedHosts.has(hostname);
    const needsApproval =
      config.requireApprovalFor.includes('navigation') ||
      (!allowedByConfig && !knownHost);
    if (needsApproval && approved !== true) {
      return {
        approval: {
          category: 'navigation',
          title: `打开网页 ${normalized}`,
          url: normalized,
          preview: normalized,
        },
      };
    }
    if (!allowedByConfig) {
      approvedHosts.add(hostname);
      const site = siteDomainOf(hostname);
      if (site.includes('.')) approvedHosts.add(`*.${site}`);
    }
    return { url: normalized };
  };

  const invokeBrowser = async (actionId, args, approved, acceptedGeneration, expiresAt) => {
    const assertCurrent = () => {
      if (acceptedGeneration !== undefined && acceptedGeneration !== taskGeneration) throw new Error('浏览器连接已重置，旧操作已取消');
      if (expiresAt !== undefined && expiresAt <= Date.now()) throw new Error('浏览器请求已经过期，操作已取消');
    };
    const config = doc.browser;
    if (actionId === 'fill' || actionId === 'type') {
      if (args && args.sensitive === true) {
        return { ok: false, error: '密码、支付信息、验证码和密钥字段必须由用户接管填写，请调用 local_browser_request_takeover。' };
      }
      const risk = await classifyInput(args);
      if (risk.preview && SENSITIVE_INPUT_RE.test(risk.preview)) {
        return { ok: false, error: '检测到敏感凭据/验证码输入框，必须由用户接管填写，请调用 local_browser_request_takeover。' };
      }
    }
    if (actionId === 'open') {
      const check = await checkOpenPolicy(args, approved);
      if (check.error) return { ok: false, error: check.error };
      if (check.approval) return approvalResponse(check.approval);
    }
    if (actionId === 'tabs' && args && args.action === 'new' && typeof args.url === 'string' && args.url.trim()) {
      const check = await checkOpenPolicy({ url: args.url }, approved);
      if (check.error) return { ok: false, error: check.error };
      if (check.approval) return approvalResponse(check.approval);
      args = { ...args, url: check.url };
    }
    if ((actionId === 'download' || actionId === 'upload') && approved !== true) {
      if (config.requireApprovalFor.includes(actionId)) {
        return approvalResponse({
          category: actionId,
          title: actionId === 'download' ? '下载网页文件' : '上传文件到网页',
          preview: actionId === 'download' ? String(args?.ref ?? '') : String(args?.fileName ?? args?.ref ?? ''),
        });
      }
    }
    if (actionId === 'click' && approved !== true) {
      const wantsRisky =
        config.requireApprovalFor.includes('external-submit') ||
        config.requireApprovalFor.includes('destructive');
      if (wantsRisky) {
        const risk = await classifyClick(args);
        if (risk.preview && RISKY_ACTION_RE.test(risk.preview)) {
          const category = DESTRUCTIVE_ACTION_RE.test(risk.preview) ? 'destructive' : 'external-submit';
          if (config.requireApprovalFor.includes(category)) {
            return approvalResponse({
              category,
              title: category === 'destructive' ? '点击可能产生破坏性影响的元素' : '点击可能提交或发送数据的元素',
              preview: risk.preview,
            });
          }
        }
      }
    }
    assertCurrent();
    const result = await callProvider('browser', actionId, args);
    assertCurrent();
    if (result && typeof result === 'object' && result.url) {
      const navigationActions = new Set(['open', 'click', 'press', 'back', 'forward', 'reload', 'tabs']);
      if (navigationActions.has(actionId)) {
        const hostname = parseHostname(result.url);
        if (hostname) {
          if (isBlockedUrl(config, result.url)) {
            try { await callProvider('browser', 'close', {}); } catch { /* 关闭失败不覆盖拦截错误 */ }
            return { ok: false, error: `浏览器阻止了被禁止的页面：${result.url}` };
          }
          if (!browserDomainAllowed(config, result.url) && !approvedHosts.has(hostname)) {
            if (approved === true && actionId === 'open') {
              approvedHosts.add(hostname);
              const site = siteDomainOf(hostname);
              if (site.includes('.')) approvedHosts.add(`*.${site}`);
            } else {
              return { ok: false, error: `浏览器阻止了未允许的页面跳转：${result.url}` };
            }
          }
        }
      }
    }
    return result;
  };

  const service = {
    list: () => views(),
    disconnectTasks,
    invokeTask(input) {
      if (input?.capability !== 'browser') return Promise.resolve({ ok: false, error: '不支持的浏览器能力' });
      if (input?.capability === 'browser' && input.action === 'state') {
        return Promise.resolve({ ok: true, result: { enabled: doc.enabled.browser === true, available: Boolean(provider.instance) } });
      }
      const session = input?.session;
      if (!session || typeof session.taskId !== 'string' || !session.taskId.trim() || session.taskId.length > 200 ||
          typeof session.sessionId !== 'string' || !session.sessionId.trim() || session.sessionId.length > 200 ||
          typeof session.expiresAt !== 'number' || !Number.isFinite(session.expiresAt) || session.expiresAt <= Date.now()) {
        return Promise.resolve({ ok: false, error: '浏览器请求缺少有效任务会话或已经过期' });
      }
      if (input.action === 'releaseTask') {
        if (activeTaskSession?.sessionId === session.sessionId && activeTaskSession.taskId === session.taskId) disconnectTasks();
        return Promise.resolve({ ok: true });
      }
      const acceptedGeneration = taskGeneration;
      const pending = taskQueue.then(async () => {
        if (acceptedGeneration !== taskGeneration || session.expiresAt <= Date.now()) return { ok: false, error: '浏览器连接已重置，旧操作已取消或过期' };
        if (!CATALOG.find(item => item.id === input.capability)?.actions.some(action => action.id === input.action) && input.action !== 'policy') return { ok: false, error: '不支持的浏览器动作' };
        if (activeTaskSession && (activeTaskSession.taskId !== session.taskId || activeTaskSession.sessionId !== session.sessionId)) return { ok: false, error: '本机浏览器正在被另一个任务会话使用' };
        if (doc.enabled.browser !== true) return { ok: false, error: '本机浏览器未开启，请先在客户端设置中开启' };
        activeTaskSession ??= { taskId: session.taskId, sessionId: session.sessionId, needsObservation: true };
        if (activeTaskSession.needsObservation && !OBSERVATION_ACTIONS.has(input.action)) return { ok: false, error: '请先重新获取浏览器页面快照，再执行输入或点击' };
        const result = await service.invoke(input, acceptedGeneration, session.expiresAt);
        if (acceptedGeneration !== taskGeneration) return { ok: false, error: '浏览器连接已重置，旧结果已丢弃' };
        if (input.action === 'snapshot' && result.ok === true) activeTaskSession.needsObservation = false;
        if (input.action === 'close') activeTaskSession.needsObservation = true;
        return result;
      });
      taskQueue = pending.then(() => undefined, () => undefined);
      return pending;
    },
    setEnabled(capabilityId, enabled) {
      if (typeof capabilityId !== 'string' || !CATALOG.some((item) => item.id === capabilityId)) {
        throw new Error(`未知本机能力：${String(capabilityId)}`);
      }
      if (typeof enabled !== 'boolean') throw new Error('本机能力开关必须是布尔值');
      if (!enabled) disconnectTasks();
      doc = { ...doc, enabled: { ...doc.enabled, [capabilityId]: enabled } };
      persist();
      const next = views();
      onChanged?.(next);
      return next;
    },
    async invoke(input, acceptedGeneration, expiresAt) {
      if (!input || typeof input !== 'object' || Array.isArray(input)) {
        return { ok: false, error: '本机能力调用参数非法' };
      }
      const capabilityId = typeof input.capability === 'string' ? input.capability.trim() : '';
      const actionId = typeof input.action === 'string' ? input.action.trim() : '';
      const descriptor = CATALOG.find((item) => item.id === capabilityId);
      if (!descriptor) return { ok: false, error: `未知本机能力：${capabilityId || '（空）'}` };
      if (capabilityId === 'browser' && actionId === 'policy') {
        return { ok: true, result: getConfig().browser };
      }
      if (!descriptor.actions.some((action) => action.id === actionId)) {
        return { ok: false, error: `本机能力 ${capabilityId} 不支持动作：${actionId || '（空）'}` };
      }
      if (doc.enabled[capabilityId] !== true) {
        return { ok: false, error: `本机能力「${descriptor.title}」未开启，请先在客户端设置中开启` };
      }
      const args = input.args && typeof input.args === 'object' && !Array.isArray(input.args) ? input.args : {};
      try {
        if (capabilityId !== 'browser') return { ok: false, error: `客户端未实现本机能力：${capabilityId}.${actionId}` };
        const result = await invokeBrowser(actionId, args, input.approved === true, acceptedGeneration, expiresAt);
        if (result && typeof result === 'object' && result.code === 'approval_required') {
          return {
            ok: false,
            code: 'approval_required',
            error: String(result.error || '操作需要用户审批'),
            ...(result.approval ? { approval: result.approval } : {}),
          };
        }
        if (result && typeof result === 'object' && result.ok === false && result.error) {
          return { ok: false, error: String(result.error), ...(result.result ? { result: result.result } : {}) };
        }
        return { ok: true, result };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    },
    getConfig,
    getStatus,
    detectBrowsers,
    async openWindow() {
      if (doc.enabled.browser !== true) throw new Error('请先开启本机浏览器');
      const instance = provider.instance;
      if (!instance || typeof instance.openWindow !== 'function') {
        throw new Error('当前浏览器模式不支持直接打开内置窗口');
      }
      return instance.openWindow();
    },
    async testConnection() {
      if (doc.browser.mode === 'attach') {
        const tester = options.testCdpEndpoint ?? testCdpEndpoint;
        const endpoints = doc.browser.attachMethod === 'auto-connect'
          ? [...new Set([doc.browser.cdpEndpoint, 'http://127.0.0.1:9222', 'http://127.0.0.1:9223', 'http://127.0.0.1:9224', 'http://127.0.0.1:9333'])]
          : [doc.browser.cdpEndpoint];
        let last = { ok: false, message: '未找到可连接的日常浏览器调试端口' };
        for (const endpoint of endpoints) {
          const result = await tester(endpoint);
          if (result && result.ok) return result;
          last = result || last;
        }
        return last;
      }
      if (doc.browser.mode === 'builtin' || provider.kind === 'electron-fallback') {
        return { ok: true, message: 'Buddy 内置浏览器已准备就绪' };
      }
      const detected = detectBrowsers();
      const resolved = resolvePreferredBrowser(detected, doc.browser.executablePath);
      return resolved
        ? { ok: true, message: `已找到 ${resolved.name}` }
        : { ok: false, message: '未找到本机 Chrome/Edge，将回退到 Buddy 内置窗口' };
    },
    async resetProfile() {
      disconnectTasks();
      const instance = provider.instance;
      if (instance && typeof instance.resetProfile === 'function') {
        try { await instance.resetProfile(); } catch { /* 忽略档案清理失败 */ }
      } else {
        try { instance?.dispose?.(); } catch { /* 忽略旧浏览器释放失败 */ }
        if (doc.browser.mode !== 'attach') {
          try { fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 }); } catch { /* 忽略档案清理失败 */ }
        }
      }
      approvedHosts.clear();
      if (doc.browser.mode !== 'attach' && doc.browser.mode !== 'managed' && doc.browser.mode !== 'headless' && options.resetBuiltinProfile) {
        try { await options.resetBuiltinProfile(); } catch { /* 忽略内置分区清理失败 */ }
      } else if (provider.kind === 'electron-fallback' && options.resetBuiltinProfile) {
        try { await options.resetBuiltinProfile(); } catch { /* 忽略内置分区清理失败 */ }
      }
      provider = createProvider();
      onChanged?.(views());
      return getStatus();
    },
    async stop() {
      disconnectTasks();
      const instance = provider.instance;
      try {
        if (instance && typeof instance.stop === 'function') await instance.stop();
        else instance?.dispose?.();
      } catch { /* 忽略停止失败 */ }
      approvedHosts.clear();
      provider = createProvider();
      onChanged?.(views());
      return getStatus();
    },
    setConfig(input) {
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('本机能力配置参数非法');
      const incoming = input.browser;
      if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
        throw new Error('本机能力配置缺少 browser 字段');
      }
      if (incoming.mode !== undefined && !['managed', 'attach', 'headless', 'builtin', 'cdp'].includes(incoming.mode)) {
        throw new Error('浏览器运行方式无效');
      }
      if (incoming.inputMode !== undefined && !['human', 'smooth', 'instant'].includes(incoming.inputMode)) {
        throw new Error('输入节奏无效');
      }
      if (incoming.attachMethod !== undefined && !['auto-connect', 'cdp'].includes(incoming.attachMethod)) {
        throw new Error('连接方式无效');
      }
      if (incoming.cdpEndpoint !== undefined && (typeof incoming.cdpEndpoint !== 'string' || !incoming.cdpEndpoint.trim())) {
        throw new Error('CDP 调试地址不能为空');
      }
      if (incoming.cdpEndpoint !== undefined) normalizeCdpEndpoint(incoming.cdpEndpoint);
      const providerKey = (cfg) =>
        JSON.stringify([cfg.mode, cfg.attachMethod, cfg.cdpEndpoint, cfg.executablePath, cfg.headed, cfg.inputMode, cfg.pinTab]);
      const previousKey = providerKey(doc.browser);
      const merged = { ...doc.browser, ...incoming };
      const next = normalizeBrowserConfig(merged, doc.browser);
      disconnectTasks();
      const recreateProvider = providerKey(next) !== previousKey;
      doc = { ...doc, browser: next };
      persist();
      if (recreateProvider && !options.browser) {
        const previous = provider;
        const nextProvider = createProvider();
        provider = nextProvider;
        try { previous.instance?.dispose?.(); } catch { /* 忽略旧浏览器释放失败 */ }
      }
      onChanged?.(views());
      return getConfig();
    },
    dispose() {
      disconnectTasks();
      try {
        provider.instance?.dispose?.();
      } catch {
        // 释放失败不应阻断退出流程。
      }
    },
  };
  return service;
}

module.exports = { CATALOG, DEFAULT_BROWSER_CONFIG, createLocalCapabilityService };
