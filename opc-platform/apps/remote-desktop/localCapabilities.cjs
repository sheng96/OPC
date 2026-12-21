const fs = require('node:fs');
const path = require('node:path');
const { createBrowserCapability } = require('./browserCapability.cjs');

// 与 @opc/shared/localCapabilities.ts 保持一致；客户端主进程为 CommonJS，不能直接导入 TS。
const CATALOG = [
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

function loadDocument(prefsPath) {
  try {
    const raw = JSON.parse(fs.readFileSync(prefsPath, 'utf8'));
    const enabled = raw && typeof raw === 'object' && raw.enabled && typeof raw.enabled === 'object' ? raw.enabled : {};
    return { enabled: Object.fromEntries(Object.entries(enabled).map(([key, value]) => [key, value === true])) };
  } catch {
    return { enabled: {} };
  }
}

function createLocalCapabilityService(options = {}) {
  const prefsPath = options.prefsPath;
  if (typeof prefsPath !== 'string' || !prefsPath.trim()) throw new Error('local-capabilities prefsPath 不能为空');
  let doc = loadDocument(prefsPath);
  const browser = options.browser ?? createBrowserCapability();
  const handlers = { browser };
  const onChanged = options.onChanged;

  const persist = () => {
    fs.mkdirSync(path.dirname(prefsPath), { recursive: true });
    fs.writeFileSync(prefsPath, JSON.stringify(doc, null, 2));
  };

  const views = () =>
    CATALOG.map((descriptor) => ({
      ...descriptor,
      enabled: doc.enabled[descriptor.id] === true,
      available: Boolean(handlers[descriptor.id]),
      ...(handlers[descriptor.id] ? {} : { reason: '客户端未实现该能力' }),
    }));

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
      const handler = handlers[capabilityId];
      if (!handler || typeof handler[actionId] !== 'function') {
        return { ok: false, error: `客户端未实现本机能力：${capabilityId}.${actionId}` };
      }
      const args = input.args && typeof input.args === 'object' && !Array.isArray(input.args) ? input.args : {};
      try {
        const result = await handler[actionId](args);
        if (result && typeof result === 'object' && result.ok === false) {
          return { ok: false, error: String(result.error || '操作失败'), ...(result ? { result } : {}) };
        }
        return { ok: true, result };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    },
    dispose() {
      for (const handler of Object.values(handlers)) handler?.dispose?.();
    },
  };
}

module.exports = { CATALOG, createLocalCapabilityService };
