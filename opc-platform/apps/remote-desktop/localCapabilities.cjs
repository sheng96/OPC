const fs = require('node:fs');
const path = require('node:path');
const { createBrowserCapability } = require('./browserCapability.cjs');
const { createCdpBrowserCapability, normalizeCdpEndpoint } = require('./cdpBrowserCapability.cjs');

// 与 @opc/shared/localCapabilities.ts 保持一致；客户端主进程为 CommonJS，不能直接导入 TS。
const CATALOG = [
  {
    id: 'browser',
    title: '本机浏览器',
    description: '优先在已连接的桌面客户端中打开并操作浏览器（内置窗口或 CDP 直连日常浏览器）；手机端单独访问或客户端未开启时自动使用服务端无头浏览器。',
    actions: [
      { id: 'open', title: '打开网页', description: '在内置浏览器中打开 http/https 地址', risk: 'medium' },
      { id: 'snapshot', title: '页面快照', description: '读取当前页面标题、地址、文本与可交互元素编号', risk: 'low' },
      { id: 'read', title: '读取正文', description: '读取当前页面可见正文', risk: 'low' },
      { id: 'screenshot', title: '页面截图', description: '截取当前页面图像，支持整页截图和元素编号标注', risk: 'low' },
      { id: 'click', title: '点击元素', description: '按快照返回的 @eN 编号点击页面元素', risk: 'medium' },
      { id: 'hover', title: '悬停元素', description: '按快照编号将鼠标悬停在页面元素上', risk: 'low' },
      { id: 'fill', title: '填写输入框', description: '按快照编号填写非敏感输入框', risk: 'medium' },
      { id: 'type', title: '追加输入', description: '按快照编号在当前值后追加文本', risk: 'medium' },
      { id: 'select', title: '选择下拉项', description: '按快照编号选择下拉框选项', risk: 'medium' },
      { id: 'press', title: '键盘按键', description: '向当前焦点发送 Enter、Tab、Esc 等按键', risk: 'medium' },
      { id: 'scroll', title: '滚动页面', description: '向上或向下滚动当前页面', risk: 'low' },
      { id: 'back', title: '后退', description: '返回上一页历史记录', risk: 'low' },
      { id: 'forward', title: '前进', description: '前进到下一页历史记录', risk: 'low' },
      { id: 'reload', title: '刷新页面', description: '刷新当前页面', risk: 'low' },
      { id: 'wait', title: '等待', description: '等待指定毫秒数后继续操作', risk: 'low' },
      { id: 'close', title: '关闭浏览器', description: '关闭本机内置浏览器窗口', risk: 'low' },
    ],
  },
];

const DEFAULT_BROWSER_CONFIG = { mode: 'builtin', cdpEndpoint: 'http://127.0.0.1:9222' };

function loadDocument(prefsPath) {
  try {
    const raw = JSON.parse(fs.readFileSync(prefsPath, 'utf8'));
    const enabled = raw && typeof raw === 'object' && raw.enabled && typeof raw.enabled === 'object' ? raw.enabled : {};
    const rawBrowser = raw && typeof raw === 'object' && raw.browser && typeof raw.browser === 'object' ? raw.browser : {};
    let cdpEndpoint = DEFAULT_BROWSER_CONFIG.cdpEndpoint;
    if (typeof rawBrowser.cdpEndpoint === 'string' && rawBrowser.cdpEndpoint.trim()) {
      try {
        cdpEndpoint = normalizeCdpEndpoint(rawBrowser.cdpEndpoint);
      } catch {
        cdpEndpoint = DEFAULT_BROWSER_CONFIG.cdpEndpoint;
      }
    }
    return {
      enabled: Object.fromEntries(Object.entries(enabled).map(([key, value]) => [key, value === true])),
      browser: {
        mode: rawBrowser.mode === 'cdp' ? 'cdp' : 'builtin',
        cdpEndpoint,
      },
    };
  } catch {
    return { enabled: {}, browser: { ...DEFAULT_BROWSER_CONFIG } };
  }
}

function createLocalCapabilityService(options = {}) {
  const prefsPath = options.prefsPath;
  if (typeof prefsPath !== 'string' || !prefsPath.trim()) throw new Error('local-capabilities prefsPath 不能为空');
  let doc = loadDocument(prefsPath);
  const onChanged = options.onChanged;
  const createProvider = () => {
    if (options.browser) return options.browser;
    if (doc.browser.mode === 'cdp') {
      const factory = options.createCdpBrowser ?? createCdpBrowserCapability;
      return factory({ endpoint: doc.browser.cdpEndpoint });
    }
    const factory = options.createBuiltinBrowser ?? createBrowserCapability;
    return factory();
  };
  let browser = createProvider();

  const persist = () => {
    fs.mkdirSync(path.dirname(prefsPath), { recursive: true });
    fs.writeFileSync(prefsPath, JSON.stringify(doc, null, 2));
  };

  const views = () =>
    CATALOG.map((descriptor) => ({
      ...descriptor,
      enabled: doc.enabled[descriptor.id] === true,
      available: Boolean(browser),
      ...(browser ? {} : { reason: '客户端未实现该能力' }),
    }));

  const getConfig = () => ({ browser: { ...doc.browser } });

  return {
    list: () => views(),
    setEnabled(capabilityId, enabled) {
      if (typeof capabilityId !== 'string' || !CATALOG.some((item) => item.id === capabilityId)) {
        throw new Error(`未知本机能力：${String(capabilityId)}`);
      }
      if (typeof enabled !== 'boolean') throw new Error('本机能力开关必须是布尔值');
      doc = { ...doc, enabled: { ...doc.enabled, [capabilityId]: enabled } };
      persist();
      const next = views();
      onChanged?.(next);
      return next;
    },
    async invoke(input) {
      if (!input || typeof input !== 'object' || Array.isArray(input)) {
        return { ok: false, error: '本机能力调用参数非法' };
      }
      const capabilityId = typeof input.capability === 'string' ? input.capability.trim() : '';
      const actionId = typeof input.action === 'string' ? input.action.trim() : '';
      const descriptor = CATALOG.find((item) => item.id === capabilityId);
      if (!descriptor) return { ok: false, error: `未知本机能力：${capabilityId || '（空）'}` };
      if (!descriptor.actions.some((action) => action.id === actionId)) {
        return { ok: false, error: `本机能力 ${capabilityId} 不支持动作：${actionId || '（空）'}` };
      }
      if (doc.enabled[capabilityId] !== true) {
        return { ok: false, error: `本机能力「${descriptor.title}」未开启，请先在客户端设置中开启` };
      }
      const handler = capabilityId === 'browser' ? browser : null;
      const canInvoke =
        handler &&
        (typeof handler[actionId] === 'function' || typeof handler.invoke === 'function');
      if (!canInvoke) {
        return { ok: false, error: `客户端未实现本机能力：${capabilityId}.${actionId}` };
      }
      const args = input.args && typeof input.args === 'object' && !Array.isArray(input.args) ? input.args : {};
      try {
        const result =
          typeof handler[actionId] === 'function'
            ? await handler[actionId](args)
            : await handler.invoke({ capability: capabilityId, action: actionId, args });
        if (result && typeof result === 'object' && result.ok === false) {
          return { ok: false, error: String(result.error || '操作失败'), ...(result ? { result } : {}) };
        }
        return { ok: true, result };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    },
    getConfig,
    setConfig(input) {
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('本机能力配置参数非法');
      const incoming = input.browser;
      if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
        throw new Error('本机能力配置缺少 browser 字段');
      }
      const mode = incoming.mode === 'cdp' ? 'cdp' : incoming.mode === 'builtin' ? 'builtin' : '';
      if (!mode) throw new Error('浏览器运行方式只支持 builtin 或 cdp');
      const endpoint = normalizeCdpEndpoint(
        typeof incoming.cdpEndpoint === 'string' && incoming.cdpEndpoint.trim()
          ? incoming.cdpEndpoint
          : doc.browser.cdpEndpoint,
      );
      const next = { mode, cdpEndpoint: endpoint };
      const changed = next.mode !== doc.browser.mode || next.cdpEndpoint !== doc.browser.cdpEndpoint;
      doc = { ...doc, browser: next };
      persist();
      if (changed && !options.browser) {
        const previous = browser;
        const nextBrowser = createProvider();
        browser = nextBrowser;
        try {
          previous?.dispose?.();
        } catch {
          // 旧浏览器实现释放失败不影响新配置保存。
        }
      }
      onChanged?.(views());
      return getConfig();
    },
    dispose() {
      try {
        browser?.dispose?.();
      } catch {
        // 释放失败不应阻断退出流程。
      }
    },
  };
}

module.exports = { CATALOG, createLocalCapabilityService };
