const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const REF_RE = /^e\d+$/;
const MAX_URL_LENGTH = 2048;
const MAX_TEXT_INPUT = 4000;
const MAX_WAIT_MS = 10000;
const MAX_IMAGE_SIDE = 1600;
const MAX_TRANSFER_BYTES = 12 * 1024 * 1024;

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

function sanitizeFileName(raw, fallback) {
  const base = path.basename(typeof raw === 'string' && raw.trim() ? raw.trim() : fallback || 'download');
  const safe = base.replace(/[^\w.\-\u4e00-\u9fff]+/g, '_').replace(/^\.+/, '');
  return safe || fallback || 'download';
}

function guessMimeType(fileName) {
  const ext = path.extname(fileName).toLowerCase();
  const map = {
    '.txt': 'text/plain',
    '.csv': 'text/csv',
    '.json': 'application/json',
    '.pdf': 'application/pdf',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.zip': 'application/zip',
    '.html': 'text/html',
    '.htm': 'text/html',
    '.xml': 'application/xml',
    '.md': 'text/markdown',
  };
  return map[ext] || 'application/octet-stream';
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
  const headless = options.headless === true;
  const inputMode =
    options.inputMode === 'smooth' || options.inputMode === 'instant' ? options.inputMode : 'human';
  const pace = inputMode === 'instant' ? 0.05 : inputMode === 'smooth' ? 0.5 : 1;
  const createWindow = options.createWindow ?? (() => {
    const { BrowserWindow } = require('electron');
    return new BrowserWindow({
      title: 'Buddy 浏览器',
      width: 1200,
      height: 820,
      minWidth: 720,
      minHeight: 480,
      show: !headless,
      autoHideMenuBar: true,
      webPreferences: {
        partition: 'persist:buddy-browser',
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    });
  });
  const sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const pause = (ms) => sleep(Math.round(ms * pace));
  const downloadDir = options.downloadDir ?? path.join(os.tmpdir(), 'buddy-browser-downloads');

  let win = null;
  let windows = [];
  let activeIndex = -1;

  const bindWindow = (created) => {
    const entry = { win: created };
    windows.push(entry);
    activeIndex = windows.length - 1;
    win = created;
    created.on?.('closed', () => {
      const index = windows.indexOf(entry);
      if (index >= 0) windows.splice(index, 1);
      if (win === created) {
        win = null;
        activeIndex = windows.length > 0 ? Math.min(index, windows.length - 1) : -1;
        if (activeIndex >= 0) win = windows[activeIndex].win;
      }
    });
    created.webContents?.setWindowOpenHandler?.(() => ({ action: 'deny' }));
    return entry;
  };

  const ensureWindow = () => {
    if (win && !win.isDestroyed()) return win;
    if (windows.length === 0) {
      bindWindow(createWindow());
      return win;
    }
    const fallback = windows[Math.max(0, Math.min(windows.length - 1, activeIndex))] ?? windows[0];
    activeIndex = windows.indexOf(fallback);
    win = fallback.win;
    return win;
  };

  const closeEntry = (entry) => {
    const index = windows.indexOf(entry);
    if (index >= 0) windows.splice(index, 1);
    const target = entry.win;
    if (target && !target.isDestroyed()) target.close();
    if (win === target) {
      activeIndex = windows.length > 0 ? Math.min(index, windows.length - 1) : -1;
      win = activeIndex >= 0 ? windows[activeIndex].win : null;
    }
  };

  const tabSummaries = () => {
    return windows.map((entry, index) => ({
      index: index + 1,
      active: index === activeIndex,
      title: entry.win?.getTitle?.() ?? '',
      url: entry.win?.webContents?.getURL?.() ?? '',
    }));
  };

  const resolveTabIndex = (raw) => {
    if (windowValueIsEmpty(raw)) return activeIndex;
    const text = String(raw).trim();
    if (/^\d+$/.test(text)) {
      const index = Number(text) - 1;
      if (index >= 0 && index < windows.length) return index;
      throw new Error(`标签页编号不存在：${text}`);
    }
    const match = windows.findIndex((entry) => {
      const url = entry.win?.webContents?.getURL?.() ?? '';
      const title = entry.win?.getTitle?.() ?? '';
      return url.includes(text) || title.includes(text);
    });
    if (match < 0) throw new Error(`未找到标签页：${text}`);
    return match;
  };

  const windowValueIsEmpty = (value) => value === undefined || value === null || value === '';

  const tabs = async (args = {}) => {
    const activeTabAction = ['list', 'new', 'switch', 'close'].includes(args.action) ? args.action : 'list';
    if (activeTabAction === 'list') {
      return { tabs: tabSummaries() };
    }
    if (activeTabAction === 'new') {
      const url = typeof args.url === 'string' && args.url.trim() ? normalizeBrowserUrl(args.url) : '';
      bindWindow(createWindow());
      if (!headless && typeof win.show === 'function') win.show();
      if (url) {
        await win.webContents.loadURL(url);
        if (!headless && typeof win.focus === 'function') win.focus();
      }
      return { action: 'new', active: activeIndex + 1, tabs: tabSummaries(), ...pageInfo() };
    }
    if (windows.length === 0) throw new Error('浏览器尚未打开任何标签页');
    const targetIndex = resolveTabIndex(args.target);
    if (activeTabAction === 'switch') {
      activeIndex = targetIndex;
      win = windows[activeIndex].win;
      if (!headless && typeof win.show === 'function') win.show();
      if (!headless && typeof win.focus === 'function') win.focus();
      return { switched: activeIndex + 1, tabs: tabSummaries(), ...pageInfo() };
    }
    const entry = windows[targetIndex];
    if (headless) {
      closeEntry(entry);
    } else {
      closeEntry(entry);
    }
    return { action: 'close', closed: targetIndex + 1, tabs: tabSummaries(), ...pageInfo() };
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
    await pause(150);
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
    await pause(500);
    await waitReady();
    return direction === 'back' ? { wentBack: true, ...pageInfo() } : { wentForward: true, ...pageInfo() };
  };

  const debuggerWithPage = async (target, action) => {
    const debuggerApi = target.webContents.debugger;
    if (!debuggerApi || typeof debuggerApi.attach !== 'function') {
      throw new Error('当前浏览器不支持文件上传所需的调试接口');
    }
    const alreadyAttached = Boolean(debuggerApi.isAttached?.());
    try {
      if (!alreadyAttached) debuggerApi.attach('1.3');
      await debuggerApi.sendCommand('DOM.enable');
      return await action(debuggerApi);
    } finally {
      if (!alreadyAttached && debuggerApi.isAttached?.()) debuggerApi.detach?.();
    }
  };

  const download = async (args = {}) => {
    const ref = requireRef(args.ref);
    const target = requireWindow();
    const session = target.webContents.session;
    const dir = path.join(downloadDir, `dl-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`);
    fs.mkdirSync(dir, { recursive: true });
    let listener = null;
    let timer = null;
    try {
      const started = new Promise((resolve, reject) => {
        listener = (event, item) => {
          const fileName = sanitizeFileName(item.getFilename?.(), `download-${Date.now()}`);
          const savePath = path.join(dir, fileName);
          item.setSavePath?.(savePath);
          item.once('done', (_event, state) => {
            if (state === 'completed') resolve({ savePath, fileName });
            else reject(new Error(`下载未完成：${state || 'unknown'}`));
          });
        };
        session?.once?.('will-download', listener);
        timer = setTimeout(() => reject(new Error('下载超时（30 秒）')), 30_000);
      });
      try {
        await runScript(elementScript(ref, 'el.click(); return { ok: true };'));
      } catch (error) {
        if (!isNavigationRace(error)) throw error;
      }
      const downloaded = await started;
      const stat = fs.statSync(downloaded.savePath);
      if (stat.size > MAX_TRANSFER_BYTES) throw new Error('下载文件超过 12MB 上限');
      return {
        fileName: downloaded.fileName,
        mimeType: guessMimeType(downloaded.fileName),
        size: stat.size,
        dataBase64: fs.readFileSync(downloaded.savePath).toString('base64'),
        ...pageInfo(),
      };
    } finally {
      if (timer) clearTimeout(timer);
      if (listener) session?.removeListener?.('will-download', listener);
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  };

  const upload = async (args = {}) => {
    const ref = requireRef(args.ref);
    const fileName = sanitizeFileName(args.fileName, 'upload.bin');
    if (typeof args.dataBase64 !== 'string' || !args.dataBase64) throw new Error('上传文件内容不能为空');
    const buffer = Buffer.from(args.dataBase64, 'base64');
    if (buffer.length > MAX_TRANSFER_BYTES) throw new Error('上传文件超过 12MB 上限');
    const target = requireWindow();
    const dir = path.join(os.tmpdir(), `buddy-upload-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`);
    fs.mkdirSync(dir, { recursive: true });
    const tempPath = path.join(dir, fileName);
    fs.writeFileSync(tempPath, buffer);
    try {
      await debuggerWithPage(target, async (debuggerApi) => {
        const doc = await debuggerApi.sendCommand('DOM.getDocument');
        const rootNodeId = doc?.root?.nodeId;
        const found = await debuggerApi.sendCommand('DOM.querySelector', {
          nodeId: rootNodeId,
          selector: `[data-buddy-ref="${ref}"]`,
        });
        if (!found || !found.nodeId) throw new Error('页面元素已失效，请重新获取快照');
        await debuggerApi.sendCommand('DOM.setFileInputFiles', {
          files: [tempPath],
          nodeId: found.nodeId,
        });
      });
      await pause(100);
      return { uploaded: fileName, ...pageInfo() };
    } finally {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  };

  const classifyClick = async (args = {}) => {
    const ref = requireRef(args.ref);
    const result = await runScript(elementScript(ref, `
      const label = [el.innerText, el.getAttribute('aria-label'), el.getAttribute('title'), el.getAttribute('value'), el.getAttribute('href')]
        .filter(Boolean).join(' ').trim().slice(0, 400);
      return { ok: true, preview: label };
    `));
    return {
      preview: result && typeof result === 'object' && typeof result.preview === 'string' ? result.preview : '',
    };
  };

  const classifyInput = async (args = {}) => {
    const ref = requireRef(args.ref);
    const result = await runScript(elementScript(ref, `
      const label = [
        el.getAttribute('type'),
        el.getAttribute('name'),
        el.getAttribute('aria-label'),
        el.getAttribute('placeholder'),
        el.getAttribute('autocomplete'),
        el.getAttribute('title'),
      ].filter(Boolean).join(' ').trim().slice(0, 400);
      return { ok: true, preview: label };
    `));
    return {
      preview: result && typeof result === 'object' && typeof result.preview === 'string' ? result.preview : '',
    };
  };

  return {
    classifyClick,
    classifyInput,
    download,
    upload,
    async openWindow() {
      const target = ensureWindow();
      if (!headless) {
        if (typeof target.show === 'function') target.show();
        if (typeof target.focus === 'function') target.focus();
      }
      return { ok: true };
    },
    async open(args = {}) {
      const url = normalizeBrowserUrl(args.url);
      const target = ensureWindow();
      if (!headless && typeof target.show === 'function') target.show();
      await target.webContents.loadURL(url);
      if (!headless && typeof target.focus === 'function') target.focus();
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
      await pause(300);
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
      await pause(100);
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
      await pause(250);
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
      await pause(600);
      await waitReady();
      return { reloaded: true, ...pageInfo() };
    },
    async wait(args = {}) {
      const ms = normalizeWaitMs(args.ms);
      await sleep(ms);
      return { waited: ms, ...pageInfo() };
    },
    tabs,
    async close() {
      if (win && !win.isDestroyed()) {
        const entry = windows.find((item) => item.win === win);
        if (entry) closeEntry(entry);
        else win.close();
      }
      win = null;
      return { closed: true };
    },
    dispose() {
      for (const entry of [...windows]) closeEntry(entry);
      windows = [];
      activeIndex = -1;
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
