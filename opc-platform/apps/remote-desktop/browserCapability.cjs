const REF_RE = /^e\d+$/;
const MAX_URL_LENGTH = 2048;
const MAX_TEXT_INPUT = 4000;
const MAX_WAIT_MS = 10000;
const MAX_IMAGE_SIDE = 1600;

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

function requireKey(raw) {
  if (typeof raw !== 'string' || !raw.trim()) throw new Error('请提供要发送的按键');
  const key = raw.trim();
  if (key.length > 32) throw new Error('按键名称过长');
  return key;
}

function normalizeScrollArgs(args = {}) {
  const direction = ['up', 'down', 'top', 'bottom'].includes(args.direction) ? args.direction : 'down';
  const rawAmount = Number(args.amount);
  const amount = Number.isFinite(rawAmount)
    ? Math.max(50, Math.min(3000, Math.floor(rawAmount)))
    : 600;
  return { direction, amount };
}

function normalizeWaitMs(raw) {
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) throw new Error('等待时间必须是非负毫秒数');
  return Math.min(MAX_WAIT_MS, Math.floor(value));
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

const ANNOTATE_SCRIPT = `(() => {
  const existing = document.getElementById('__buddy_annotations__');
  if (existing) existing.remove();
  const root = document.createElement('div');
  root.id = '__buddy_annotations__';
  root.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647';
  let count = 0;
  for (const el of document.querySelectorAll('[data-buddy-ref]')) {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;box-sizing:border-box;border:2px solid #ff3b30;background:rgba(255,59,48,0.12);left:' + rect.left + 'px;top:' + rect.top + 'px;width:' + rect.width + 'px;height:' + rect.height + 'px';
    const label = document.createElement('span');
    label.textContent = '@' + el.getAttribute('data-buddy-ref');
    label.style.cssText = 'position:absolute;left:-1px;top:-18px;background:#ff3b30;color:#fff;font:11px/16px sans-serif;padding:0 4px;border-radius:3px;white-space:nowrap';
    box.appendChild(label);
    root.appendChild(box);
    count++;
  }
  document.documentElement.appendChild(root);
  return count;
})()`;

const CLEAR_ANNOTATE_SCRIPT = `(() => { const root = document.getElementById('__buddy_annotations__'); if (root) root.remove(); return true; })()`;

function elementScript(ref, body) {
  // ref 已经过 requireRef 校验，只允许 e 加数字，可安全内嵌。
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
  const isNavigationRace = (error) =>
    /Execution context was destroyed|Cannot find context|Inspected target navigated|Target closed/i.test(String(error));

  const waitReady = async (timeoutMs = 3000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const ready = await runScript('document.readyState');
        if (ready === 'complete') return;
      } catch {
        // 页面切换时上下文可能短暂不可用。
      }
      await sleep(150);
    }
  };

  const scroll = async (args = {}) => {
    const { direction, amount } = normalizeScrollArgs(args);
    requireWindow();
    const result = await runScript(`(() => {
      const direction = ${JSON.stringify(direction)};
      const amount = ${amount};
      if (direction === 'top') window.scrollTo({ top: 0, behavior: 'instant' });
      else if (direction === 'bottom') window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
      else window.scrollBy({ top: direction === 'up' ? -amount : amount, behavior: 'instant' });
      return { ok: true, scrollX: window.scrollX, scrollY: window.scrollY };
    })()`);
    await sleep(150);
    return { ...(result && typeof result === 'object' ? result : { ok: true }), scrolled: direction, ...pageInfo() };
  };

  const captureScreenshot = async (args = {}) => {
    const target = requireWindow();
    const annotate = args.annotate === true;
    const fullPage = args.fullPage === true;
    if (annotate) {
      await target.webContents.executeJavaScript(SNAPSHOT_SCRIPT, true);
      await target.webContents.executeJavaScript(ANNOTATE_SCRIPT, true);
    }
    try {
      let buffer = null;
      let mimeType = 'image/jpeg';
      let width = 0;
      let height = 0;
      let usedFullPage = false;
      if (fullPage) {
        const debuggerApi = target.webContents.debugger;
        if (debuggerApi && typeof debuggerApi.attach === 'function') {
          try {
            if (!debuggerApi.isAttached?.()) debuggerApi.attach('1.3');
            try {
              const metrics = await debuggerApi.sendCommand('Page.getLayoutMetrics');
              const size = metrics?.cssContentSize || metrics?.contentSize;
              const contentWidth = Math.max(1, Math.ceil(Number(size?.width) || 0));
              const contentHeight = Math.max(1, Math.ceil(Number(size?.height) || 0));
              const scale = Math.min(1, 2400 / Math.max(contentWidth, contentHeight));
              const shot = await debuggerApi.sendCommand('Page.captureScreenshot', {
                format: 'jpeg',
                quality: 78,
                captureBeyondViewport: true,
                clip: { x: 0, y: 0, width: contentWidth, height: contentHeight, scale },
              });
              if (typeof shot?.data === 'string' && shot.data) {
                buffer = Buffer.from(shot.data, 'base64');
                width = Math.round(contentWidth * scale);
                height = Math.round(contentHeight * scale);
                usedFullPage = true;
              }
            } finally {
              if (debuggerApi.isAttached?.()) debuggerApi.detach?.();
            }
          } catch {
            buffer = null;
          }
        }
      }
      if (!buffer) {
        let image = await target.webContents.capturePage();
        if (image && typeof image.getSize === 'function') {
          const size = image.getSize();
          const maxSide = Math.max(size.width, size.height);
          if (maxSide > MAX_IMAGE_SIDE && typeof image.resize === 'function') {
            const scale = MAX_IMAGE_SIDE / maxSide;
            image = image.resize({
              width: Math.max(1, Math.round(size.width * scale)),
              height: Math.max(1, Math.round(size.height * scale)),
            });
          }
          const resized = image.getSize();
          width = resized.width;
          height = resized.height;
        }
        if (typeof image?.toJPEG === 'function') {
          buffer = image.toJPEG(78);
          mimeType = 'image/jpeg';
        } else if (typeof image?.toPNG === 'function') {
          buffer = image.toPNG();
          mimeType = 'image/png';
        }
      }
      if (!buffer || buffer.length === 0) throw new Error('截图失败');
      return {
        imageBase64: buffer.toString('base64'),
        mimeType,
        width,
        height,
        fullPage: usedFullPage,
        annotated: annotate,
        ...pageInfo(),
      };
    } finally {
      if (annotate) {
        try {
          await target.webContents.executeJavaScript(CLEAR_ANNOTATE_SCRIPT, true);
        } catch {
          // 窗口可能已关闭，忽略清理失败。
        }
      }
    }
  };

  const goHistory = async (direction) => {
    const target = requireWindow();
    const navigation = target.webContents.navigationHistory;
    if (direction === 'back') {
      if (navigation?.canGoBack && !navigation.canGoBack()) throw new Error('没有可后退的页面');
      if (typeof navigation?.goBack === 'function') navigation.goBack();
      else if (typeof target.webContents.goBack === 'function') target.webContents.goBack();
      else throw new Error('当前浏览器不支持后退');
    } else {
      if (navigation?.canGoForward && !navigation.canGoForward()) throw new Error('没有可前进的页面');
      if (typeof navigation?.goForward === 'function') navigation.goForward();
      else if (typeof target.webContents.goForward === 'function') target.webContents.goForward();
      else throw new Error('当前浏览器不支持前进');
    }
    await sleep(500);
    await waitReady();
    return direction === 'back' ? { wentBack: true, ...pageInfo() } : { wentForward: true, ...pageInfo() };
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
    screenshot: captureScreenshot,
    async click(args = {}) {
      const ref = requireRef(args.ref);
      let result;
      try {
        result = await runScript(elementScript(ref, `
          el.scrollIntoView({ block: 'center', inline: 'center' });
          el.click();
          return { ok: true };
        `));
      } catch (error) {
        if (!isNavigationRace(error)) throw error;
      }
      if (result && typeof result === 'object' && result.ok === false) {
        throw new Error(String(result.error || '点击失败'));
      }
      await sleep(300);
      await waitReady();
      return { ...(result && typeof result === 'object' ? result : { ok: true }), clicked: `@${ref}`, ...pageInfo() };
    },
    async hover(args = {}) {
      const ref = requireRef(args.ref);
      const result = await runScript(elementScript(ref, `
        el.scrollIntoView({ block: 'center', inline: 'center' });
        for (const name of ['mouseover', 'mouseenter', 'mousemove']) {
          el.dispatchEvent(new MouseEvent(name, { bubbles: name !== 'mouseenter', cancelable: true, view: window }));
        }
        return { ok: true };
      `));
      if (result && typeof result === 'object' && result.ok === false) {
        throw new Error(String(result.error || '悬停失败'));
      }
      await sleep(100);
      return { ...(result && typeof result === 'object' ? result : { ok: true }), hovered: `@${ref}`, ...pageInfo() };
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
      if (result && typeof result === 'object' && result.ok === false) {
        throw new Error(String(result.error || '填写失败'));
      }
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
      if (result && typeof result === 'object' && result.ok === false) {
        throw new Error(String(result.error || '追加输入失败'));
      }
      return { ...(result && typeof result === 'object' ? result : { ok: true }), typed: `@${ref}`, ...pageInfo() };
    },
    async select(args = {}) {
      const ref = requireRef(args.ref);
      const value = requireText(args.value, '选项值');
      const result = await runScript(elementScript(ref, `
        if (el.tagName !== 'SELECT') return { ok: false, error: '目标元素不是下拉选择框' };
        const wanted = ${JSON.stringify(value)};
        const option = Array.from(el.options || []).find((item) => item.value === wanted || String(item.textContent || '').trim() === wanted);
        if (!option) return { ok: false, error: '未找到匹配的下拉选项' };
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
        if (setter) setter.call(el, option.value);
        else el.value = option.value;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return { ok: true, value: option.value, label: String(option.textContent || '').trim().slice(0, 120) };
      `));
      if (result && typeof result === 'object' && result.ok === false) {
        throw new Error(String(result.error || '选择下拉项失败'));
      }
      return { ...(result && typeof result === 'object' ? result : { ok: true }), selected: `@${ref}`, ...pageInfo() };
    },
    async press(args = {}) {
      const key = requireKey(args.key);
      let result;
      try {
        result = await runScript(`(() => {
          const key = ${JSON.stringify(key)};
          const target = document.activeElement || document.body || document.documentElement;
          const init = { key, bubbles: true, cancelable: true };
          const proceed = target.dispatchEvent(new KeyboardEvent('keydown', init));
          if (key === 'Enter') {
            const form = target.form || target.closest?.('form') || null;
            if (form && typeof form.requestSubmit === 'function') {
              form.requestSubmit();
              return { ok: true, submitted: true };
            }
            const button = target.closest?.('form')?.querySelector?.('button[type="submit"],button:not([type])');
            if (button) {
              button.click();
              return { ok: true, clickedSubmit: true };
            }
          }
          if (proceed) target.dispatchEvent(new KeyboardEvent('keypress', init));
          target.dispatchEvent(new KeyboardEvent('keyup', init));
          return { ok: true };
        })()`);
      } catch (error) {
        if (!isNavigationRace(error)) throw error;
      }
      if (result && typeof result === 'object' && result.ok === false) {
        throw new Error(String(result.error || '按键失败'));
      }
      await sleep(250);
      await waitReady();
      return { ...(result && typeof result === 'object' ? result : { ok: true }), pressed: key, ...pageInfo() };
    },
    scroll,
    async back() {
      return goHistory('back');
    },
    async forward() {
      return goHistory('forward');
    },
    async reload() {
      const target = requireWindow();
      target.webContents.reload();
      await sleep(600);
      await waitReady();
      return { reloaded: true, ...pageInfo() };
    },
    async wait(args = {}) {
      const ms = normalizeWaitMs(args.ms);
      await sleep(ms);
      return { waited: ms, ...pageInfo() };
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
  requireText,
  requireKey,
  normalizeScrollArgs,
  normalizeWaitMs,
  SNAPSHOT_SCRIPT,
  ANNOTATE_SCRIPT,
  CLEAR_ANNOTATE_SCRIPT,
  elementScript,
  createBrowserCapability,
};
