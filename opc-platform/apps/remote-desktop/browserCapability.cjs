const REF_RE = /^e\d+$/;
const MAX_URL_LENGTH = 2048;
const MAX_TEXT_INPUT = 4000;

function normalizeBrowserUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) throw new Error('请提供要打开的网址');
  const trimmed = raw.trim();
  if (trimmed.length > MAX_URL_LENGTH) throw new Error('网址过长');
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('网址格式无效，需要完整的 http:// 或 https:// 地址');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('只允许打开 http:// 或 https:// 网页');
  }
  if (parsed.username || parsed.password) throw new Error('网址不能包含账号密码');
  if (!parsed.hostname) throw new Error('网址缺少主机名');
  return parsed.href;
}

function requireRef(raw) {
  const ref = typeof raw === 'string' ? raw.trim() : '';
  if (!REF_RE.test(ref)) throw new Error('元素编号无效，请先调用页面快照获取 @eN 编号');
  return ref;
}

function requireText(raw, field) {
  if (typeof raw !== 'string') throw new Error(`${field} 必须是字符串`);
  if (raw.length > MAX_TEXT_INPUT) throw new Error(`${field} 过长（上限 ${MAX_TEXT_INPUT} 字符）`);
  return raw;
}

const SNAPSHOT_SCRIPT = `(() => {
  const isVisible = (el) => {
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
  };
  const elements = Array.from(document.querySelectorAll('a,button,input,textarea,select,[role="button"],[role="link"],[onclick]'))
    .filter(isVisible)
    .slice(0, 80);
  const items = elements.map((el, index) => {
    const ref = 'e' + (index + 1);
    el.setAttribute('data-buddy-ref', ref);
    const tag = el.tagName.toLowerCase();
    const label = (el.getAttribute('aria-label') || el.innerText || el.getAttribute('placeholder') || el.getAttribute('title') || '').trim().slice(0, 120);
    return {
      ref: '@' + ref,
      tag,
      ...(tag === 'input' || tag === 'textarea' || tag === 'select' ? { type: el.getAttribute('type') || tag } : {}),
      ...(label ? { label } : {}),
      ...(el.getAttribute('href') ? { href: el.getAttribute('href') } : {}),
      ...(el.getAttribute('name') ? { name: el.getAttribute('name') } : {}),
    };
  });
  return {
    title: document.title || '',
    url: location.href,
    text: (document.body ? document.body.innerText : '').slice(0, 6000),
    elements: items,
  };
})()`;

function elementScript(ref, body) {
  // ref 已经过 requireRef 校验，只允许 e 加数字，可安全内插。
  return `(() => { const el = document.querySelector('[data-buddy-ref="${ref}"]'); if (!el) return { ok: false, error: '页面元素已失效，请重新获取快照' }; ${body} })()`;
}

function createBrowserCapability(options = {}) {
  const createWindow = options.createWindow ?? (() => {
    const { BrowserWindow } = require('electron');
    return new BrowserWindow({
      title: 'Buddy 浏览器',
      width: 1200,
      height: 820,
      minWidth: 720,
      minHeight: 480,
      autoHideMenuBar: true,
      webPreferences: {
        partition: 'persist:buddy-browser',
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
  });
  const sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));

  let win = null;
  const ensureWindow = () => {
    if (win && !win.isDestroyed()) return win;
    win = createWindow();
    win.on?.('closed', () => { win = null; });
    win.webContents?.setWindowOpenHandler?.(() => ({ action: 'deny' }));
    return win;
  };
  const requireWindow = () => {
    if (!win || win.isDestroyed()) throw new Error('浏览器尚未打开，请先调用打开网页');
    return win;
  };
  const pageInfo = () => ({
    url: win?.webContents?.getURL?.() ?? '',
    title: win?.getTitle?.() ?? '',
  });
  const runScript = async (script) => {
    const target = requireWindow();
    return target.webContents.executeJavaScript(script, true);
  };

  return {
    async open(args = {}) {
      const url = normalizeBrowserUrl(args.url);
      const target = ensureWindow();
      if (typeof target.show === 'function') target.show();
      await target.webContents.loadURL(url);
      if (typeof target.focus === 'function') target.focus();
      return { opened: true, ...pageInfo() };
    },
    async snapshot() {
      requireWindow();
      return runScript(SNAPSHOT_SCRIPT);
    },
    async read() {
      const text = await runScript('(() => (document.body ? document.body.innerText : "").slice(0, 12000))()');
      return { ...pageInfo(), text: typeof text === 'string' ? text : '' };
    },
    async click(args = {}) {
      const ref = requireRef(args.ref);
      const result = await runScript(elementScript(ref, `
        el.scrollIntoView({ block: 'center', inline: 'center' });
        el.click();
        return { ok: true };
      `));
      await sleep(300);
      return { ...(result && typeof result === 'object' ? result : { ok: true }), clicked: `@${ref}`, ...pageInfo() };
    },
    async fill(args = {}) {
      const ref = requireRef(args.ref);
      const value = requireText(args.value, '填写内容');
      const result = await runScript(elementScript(ref, `
        if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
          const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
          if (setter) setter.call(el, ${JSON.stringify(value)});
          else el.value = ${JSON.stringify(value)};
        } else if (el.isContentEditable) {
          el.textContent = ${JSON.stringify(value)};
        } else {
          return { ok: false, error: '目标元素不是可填写输入框' };
        }
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return { ok: true };
      `));
      return { ...(result && typeof result === 'object' ? result : { ok: true }), filled: `@${ref}`, ...pageInfo() };
    },
    async type(args = {}) {
      const ref = requireRef(args.ref);
      const text = requireText(args.text, '输入文本');
      const result = await runScript(elementScript(ref, `
        el.focus?.();
        if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
          const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
          const next = String(el.value || '') + ${JSON.stringify(text)};
          if (setter) setter.call(el, next);
          else el.value = next;
        } else if (el.isContentEditable) {
          el.textContent = String(el.textContent || '') + ${JSON.stringify(text)};
        } else {
          return { ok: false, error: '目标元素不是可输入元素' };
        }
        el.dispatchEvent(new Event('input', { bubbles: true }));
        return { ok: true };
      `));
      return { ...(result && typeof result === 'object' ? result : { ok: true }), typed: `@${ref}`, ...pageInfo() };
    },
    async reload() {
      const target = requireWindow();
      target.webContents.reload();
      await sleep(600);
      return { reloaded: true, ...pageInfo() };
    },
    async close() {
      if (win && !win.isDestroyed()) win.close();
      win = null;
      return { closed: true };
    },
    dispose() {
      if (win && !win.isDestroyed()) win.close();
      win = null;
    },
  };
}

module.exports = {
  REF_RE,
  normalizeBrowserUrl,
  requireRef,
  createBrowserCapability,
};
