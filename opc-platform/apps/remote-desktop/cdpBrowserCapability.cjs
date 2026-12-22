const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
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
} = require('./browserCapability.cjs');

function normalizeCdpEndpoint(raw) {
  const value = typeof raw === 'string' ? raw.trim() : '';
  const fallback = 'http://127.0.0.1:9222';
  const candidate = !value
    ? fallback
    : /^\d+$/.test(value)
      ? `http://127.0.0.1:${value}`
      : /^[a-z][a-z0-9+.-]*:\/\//i.test(value)
        ? value
        : `http://${value}`;
  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error('CDP 调试地址格式无效，例如 http://127.0.0.1:9222');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('CDP 调试地址只支持 http:// 或 https://');
  }
  if (parsed.username || parsed.password) throw new Error('CDP 调试地址不能包含账号密码');
  if (!parsed.hostname) throw new Error('CDP 调试地址缺少主机名');
  return parsed.href.replace(/\/+$/, '');
}

const MAX_TRANSFER_BYTES = 12 * 1024 * 1024;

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

function createCdpBrowserCapability(options = {}) {
  const configuredEndpoint = normalizeCdpEndpoint(options.endpoint ?? options.cdpEndpoint ?? '9222');
  const attachMethod = options.attachMethod === 'auto-connect' ? 'auto-connect' : 'cdp';
  const pinTab = options.pinTab !== false;
  const inputMode =
    options.inputMode === 'smooth' || options.inputMode === 'instant' ? options.inputMode : 'human';
  const pace = inputMode === 'instant' ? 0.05 : inputMode === 'smooth' ? 0.5 : 1;
  const timeoutMs = options.timeoutMs ?? 15_000;
  const launchTimeoutMs = options.connectTimeoutMs ?? 5_000;
  const sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const pause = (ms) => sleep(Math.round(ms * pace));
  const downloadDir = options.downloadDir ?? path.join(os.tmpdir(), 'buddy-browser-downloads');

  let connection = null;
  let connecting = null;
  let activeEndpoint = configuredEndpoint;

  const rejectPending = (target, error) => {
    for (const [id, pending] of target.pending) {
      clearTimeout(pending.timer);
      target.pending.delete(id);
      pending.reject(error);
    }
  };

  const sendCdp = (target, method, params = {}, withSession = true) =>
    new Promise((resolve, reject) => {
      if (target.closed) {
        reject(new Error('与日常浏览器的调试连接已关闭'));
        return;
      }
      const id = target.nextId++;
      const timer = setTimeout(() => {
        target.pending.delete(id);
        reject(new Error(`浏览器操作超时：${method}`));
      }, timeoutMs);
      target.pending.set(id, { resolve, reject, timer });
      const message = { id, method, params };
      if (withSession && target.sessionId) message.sessionId = target.sessionId;
      try {
        target.ws.send(JSON.stringify(message));
      } catch (error) {
        clearTimeout(timer);
        target.pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });

  const rememberActive = (target) => {
    if (!target || target.activeTab < 0) return;
    const tab = target.tabs[target.activeTab];
    if (!tab) return;
    tab.targetId = target.targetId;
    tab.sessionId = target.sessionId;
    tab.hasPage = target.hasPage;
  };

  const activateTab = (target, index) => {
    rememberActive(target);
    const tab = target.tabs[index];
    if (!tab) throw new Error('标签页不存在');
    target.activeTab = index;
    target.targetId = tab.targetId;
    target.sessionId = tab.sessionId;
    target.hasPage = tab.hasPage;
  };

  const dropTab = (target, predicate) => {
    const index = target.tabs.findIndex(predicate);
    if (index < 0) return;
    target.tabs.splice(index, 1);
    if (target.activeTab === index) {
      target.activeTab = target.tabs.length > 0 ? Math.min(index, target.tabs.length - 1) : -1;
      if (target.activeTab >= 0) {
        const tab = target.tabs[target.activeTab];
        target.targetId = tab.targetId;
        target.sessionId = tab.sessionId;
        target.hasPage = tab.hasPage;
      } else {
        target.targetId = '';
        target.sessionId = '';
        target.hasPage = false;
      }
    } else if (target.activeTab > index) {
      target.activeTab -= 1;
    }
  };

  const connectBrowser = async () => {
    if (connection && !connection.closed && connection.ws.readyState === 1) return connection;
    if (connecting) return connecting;
    connecting = doConnect().finally(() => {
      connecting = null;
    });
    return connecting;
  };

  const candidateEndpoints = () => {
    const list = [configuredEndpoint];
    if (attachMethod === 'auto-connect') {
      list.push(
        'http://127.0.0.1:9222',
        'http://127.0.0.1:9223',
        'http://127.0.0.1:9224',
        'http://127.0.0.1:9333',
      );
    }
    return [...new Set(list)];
  };

  const doConnect = async () => {
    let version;
    let lastError;
    let endpoint = configuredEndpoint;
    for (const candidate of candidateEndpoints()) {
      try {
        const response = await fetch(`${candidate}/json/version`, {
          signal: AbortSignal.timeout(launchTimeoutMs),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        version = await response.json();
        endpoint = candidate;
        break;
      } catch (error) {
        lastError = error;
      }
    }
    if (!version) {
      throw new Error(
        `无法连接日常浏览器（${configuredEndpoint}）：请确认已用 --remote-debugging-port 启动 Chrome/Edge 并允许远程调试（${lastError instanceof Error ? lastError.message : String(lastError)}）`,
      );
    }
    activeEndpoint = endpoint;
    const wsUrl = version && typeof version.webSocketDebuggerUrl === 'string' ? version.webSocketDebuggerUrl : '';
    if (!wsUrl) throw new Error('浏览器调试端口未返回 WebSocket 地址');
    const WebSocketCtor = globalThis.WebSocket;
    if (!WebSocketCtor) throw new Error('当前运行环境不支持 WebSocket');
    const ws = new WebSocketCtor(wsUrl);
    try {
      await new Promise((resolve, reject) => {
        let settled = false;
        const finish = (error) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          ws.removeEventListener('open', onOpen);
          ws.removeEventListener('error', onError);
          if (error) reject(error);
          else resolve();
        };
        const onOpen = () => finish();
        const onError = () => finish(new Error('连接日常浏览器调试端口失败'));
        const timer = setTimeout(() => finish(new Error('连接日常浏览器调试端口超时')), launchTimeoutMs);
        timer.unref?.();
        ws.addEventListener('open', onOpen);
        ws.addEventListener('error', onError);
      });
    } catch (error) {
      try { ws.close(); } catch { /* ignore */ }
      throw error;
    }

    const target = {
      ws,
      nextId: 1,
      pending: new Map(),
      sessionId: '',
      targetId: '',
      hasPage: false,
      closed: false,
      tabs: [],
      activeTab: -1,
    };
    ws.addEventListener('message', (event) => {
      let message;
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (typeof message.id === 'number') {
        const pending = target.pending.get(message.id);
        if (!pending) return;
        target.pending.delete(message.id);
        clearTimeout(pending.timer);
        if (message.error) {
          pending.reject(new Error(String(message.error.message || '浏览器命令执行失败')));
          return;
        }
        pending.resolve(message.result || {});
        return;
      }
      if (message.method === 'Target.detachedFromTarget') {
        const sessionId = message.params?.sessionId;
        if (typeof sessionId === 'string') dropTab(target, (tab) => tab.sessionId === sessionId);
      } else if (message.method === 'Target.targetDestroyed') {
        const targetId = message.params?.targetId;
        if (typeof targetId === 'string') dropTab(target, (tab) => tab.targetId === targetId);
      }
    });
    ws.addEventListener('close', () => {
      if (target.closed) return;
      target.closed = true;
      rejectPending(target, new Error('与日常浏览器的调试连接已断开'));
      if (connection === target) connection = null;
    });
    if (connection === target) connection = target;
    connection = target;
    return target;
  };

  const ensureTarget = async (target) => {
    if (target.sessionId && target.targetId) return target;
    if (!pinTab) {
      try {
        const listed = await sendCdp(target, 'Target.getTargets', {}, false);
        const infos = Array.isArray(listed.targetInfos) ? listed.targetInfos : [];
        const existing = infos.find((info) => info && info.type === 'page' && typeof info.targetId === 'string');
        if (existing && typeof existing.targetId === 'string') {
          const attached = await sendCdp(
            target,
            'Target.attachToTarget',
            { targetId: existing.targetId, flatten: true },
            false,
          );
          if (typeof attached.sessionId === 'string' && attached.sessionId) {
            target.targetId = existing.targetId;
            target.sessionId = attached.sessionId;
            target.hasPage = typeof existing.url === 'string' && /^https?:/i.test(existing.url);
            target.tabs.push({
              targetId: target.targetId,
              sessionId: target.sessionId,
              hasPage: target.hasPage,
              owned: false,
            });
            target.activeTab = target.tabs.length - 1;
            await sendCdp(target, 'Page.enable').catch(() => undefined);
            await sendCdp(target, 'Runtime.enable').catch(() => undefined);
            return target;
          }
        }
      } catch {
        // 未找到可复用的现有页面时回退为新建标签页。
      }
    }
    const created = await sendCdp(target, 'Target.createTarget', { url: 'about:blank' }, false);
    if (typeof created.targetId !== 'string' || !created.targetId) throw new Error('无法在浏览器中创建专属标签页');
    target.targetId = created.targetId;
    const attached = await sendCdp(
      target,
      'Target.attachToTarget',
      { targetId: target.targetId, flatten: true },
      false,
    );
    if (typeof attached.sessionId !== 'string' || !attached.sessionId) throw new Error('无法附加到浏览器标签页');
    target.sessionId = attached.sessionId;
    target.hasPage = false;
    target.tabs.push({ targetId: target.targetId, sessionId: target.sessionId, hasPage: false, owned: true });
    target.activeTab = target.tabs.length - 1;
    await sendCdp(target, 'Page.enable');
    await sendCdp(target, 'Runtime.enable').catch(() => undefined);
    return target;
  };

  const requireOpenConnection = () => {
    if (!connection || connection.closed || !connection.sessionId || !connection.hasPage) {
      throw new Error('浏览器尚未打开，请先调用打开网页');
    }
    return connection;
  };

  const evaluate = async (target, expression) => {
    const response = await sendCdp(target, 'Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
      userGesture: true,
    });
    if (response.exceptionDetails) {
      const description =
        response.exceptionDetails.exception?.description ?? response.exceptionDetails.text;
      throw new Error(typeof description === 'string' && description ? description : '页面脚本执行失败');
    }
    return response.result?.value;
  };

  const waitForReady = async (target, timeout = 8_000) => {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      if (target.closed) throw new Error('与日常浏览器的调试连接已断开');
      try {
        const ready = await evaluate(target, 'document.readyState');
        if (ready === 'complete') return;
      } catch {
        // 页面跳转时上下文短暂销毁，继续等待新页面加载。
      }
      await sleep(150);
    }
  };

  const waitReadyAfterNavigation = async (target, timeout = 3_000) => {
    try {
      await waitForReady(target, timeout);
    } catch (error) {
      if (target.closed) throw error;
    }
  };

  const pageInfo = async (target) => {
    try {
      const info = await evaluate(target, '({ url: location.href, title: document.title || "" })');
      if (info && typeof info === 'object') {
        return {
          url: typeof info.url === 'string' ? info.url : '',
          title: typeof info.title === 'string' ? info.title : '',
        };
      }
    } catch {
      // 页面正在切换时取不到标题地址，返回空值由调用方继续等待下一次操作。
    }
    return { url: '', title: '' };
  };

  const open = async (args = {}) => {
    const url = normalizeBrowserUrl(args.url);
    const target = await connectBrowser();
    await ensureTarget(target);
    const navigated = await sendCdp(target, 'Page.navigate', { url });
    if (typeof navigated.errorText === 'string' && navigated.errorText) {
      throw new Error(`无法打开网页：${navigated.errorText}`);
    }
    target.hasPage = true;
    await pause(200);
    await waitForReady(target);
    await pause(100);
    return { opened: true, ...(await pageInfo(target)) };
  };

  const snapshot = async () => {
    const target = requireOpenConnection();
    return evaluate(target, SNAPSHOT_SCRIPT);
  };

  const read = async () => {
    const target = requireOpenConnection();
    const text = await evaluate(target, '(() => (document.body ? document.body.innerText : "").slice(0, 12000))()');
    return { ...(await pageInfo(target)), text: typeof text === 'string' ? text : '' };
  };

  const screenshot = async (args = {}) => {
    const target = requireOpenConnection();
    const annotate = args.annotate === true;
    const fullPage = args.fullPage === true;
    if (annotate) {
      await evaluate(target, SNAPSHOT_SCRIPT);
      await evaluate(target, ANNOTATE_SCRIPT);
    }
    try {
      const params = { format: 'jpeg', quality: 78, captureBeyondViewport: fullPage };
      let width = 0;
      let height = 0;
      if (fullPage) {
        const metrics = await sendCdp(target, 'Page.getLayoutMetrics');
        const size = metrics.cssContentSize || metrics.contentSize || {};
        const contentWidth = Math.max(1, Math.ceil(Number(size.width) || 0));
        const contentHeight = Math.max(1, Math.ceil(Number(size.height) || 0));
        const scale = Math.min(1, 2400 / Math.max(contentWidth, contentHeight));
        width = Math.round(contentWidth * scale);
        height = Math.round(contentHeight * scale);
        params.clip = { x: 0, y: 0, width: contentWidth, height: contentHeight, scale };
      } else {
        const viewport = await evaluate(target, '({ width: window.innerWidth, height: window.innerHeight })');
        if (viewport && typeof viewport === 'object') {
          width = Math.max(0, Math.floor(Number(viewport.width) || 0));
          height = Math.max(0, Math.floor(Number(viewport.height) || 0));
        }
      }
      const shot = await sendCdp(target, 'Page.captureScreenshot', params);
      if (typeof shot.data !== 'string' || !shot.data) throw new Error('截图失败');
      return {
        imageBase64: shot.data,
        mimeType: 'image/jpeg',
        width,
        height,
        fullPage,
        annotated: annotate,
        ...(await pageInfo(target)),
      };
    } finally {
      if (annotate) {
        try {
          await evaluate(target, CLEAR_ANNOTATE_SCRIPT);
        } catch {
          // 页面可能已跳转，忽略标注清理失败。
        }
      }
    }
  };

  const click = async (args = {}) => {
    const ref = requireRef(args.ref);
    const target = requireOpenConnection();
    let result;
    try {
      result = await evaluate(
        target,
        elementScript(
          ref,
          `
        el.scrollIntoView({ block: 'center', inline: 'center' });
        el.click();
        return { ok: true };
      `,
        ),
      );
    } catch (error) {
      if (!/Execution context was destroyed|Cannot find context|Inspected target navigated|Target closed/i.test(String(error))) {
        throw error;
      }
    }
    if (result && typeof result === 'object' && result.ok === false) {
      throw new Error(String(result.error || '点击失败'));
    }
    await pause(300);
    await waitReadyAfterNavigation(target);
    return { ...(result && typeof result === 'object' ? result : { ok: true }), clicked: `@${ref}`, ...(await pageInfo(target)) };
  };

  const hover = async (args = {}) => {
    const ref = requireRef(args.ref);
    const target = requireOpenConnection();
    const result = await evaluate(
      target,
      elementScript(
        ref,
        `
        el.scrollIntoView({ block: 'center', inline: 'center' });
        for (const name of ['mouseover', 'mouseenter', 'mousemove']) {
          el.dispatchEvent(new MouseEvent(name, { bubbles: name !== 'mouseenter', cancelable: true, view: window }));
        }
        return { ok: true };
      `,
      ),
    );
    if (result && typeof result === 'object' && result.ok === false) {
      throw new Error(String(result.error || '悬停失败'));
    }
    await pause(100);
    return { ...(result && typeof result === 'object' ? result : { ok: true }), hovered: `@${ref}`, ...(await pageInfo(target)) };
  };

  const fill = async (args = {}) => {
    const ref = requireRef(args.ref);
    const value = requireText(args.value, '填写内容');
    const target = requireOpenConnection();
    const result = await evaluate(
      target,
      elementScript(
        ref,
        `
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
      `,
      ),
    );
    if (result && typeof result === 'object' && result.ok === false) {
      throw new Error(String(result.error || '填写失败'));
    }
    return { ...(result && typeof result === 'object' ? result : { ok: true }), filled: `@${ref}`, ...(await pageInfo(target)) };
  };

  const type = async (args = {}) => {
    const ref = requireRef(args.ref);
    const text = requireText(args.text, '输入文本');
    const target = requireOpenConnection();
    const result = await evaluate(
      target,
      elementScript(
        ref,
        `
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
      `,
      ),
    );
    if (result && typeof result === 'object' && result.ok === false) {
      throw new Error(String(result.error || '追加输入失败'));
    }
    return { ...(result && typeof result === 'object' ? result : { ok: true }), typed: `@${ref}`, ...(await pageInfo(target)) };
  };

  const select = async (args = {}) => {
    const ref = requireRef(args.ref);
    const value = requireText(args.value, '选项值');
    const target = requireOpenConnection();
    const result = await evaluate(
      target,
      elementScript(
        ref,
        `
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
      `,
      ),
    );
    if (result && typeof result === 'object' && result.ok === false) {
      throw new Error(String(result.error || '选择下拉项失败'));
    }
    return { ...(result && typeof result === 'object' ? result : { ok: true }), selected: `@${ref}`, ...(await pageInfo(target)) };
  };

  const press = async (args = {}) => {
    const key = requireKey(args.key);
    const target = requireOpenConnection();
    const special = {
      Enter: { code: 'Enter', vk: 13, text: '\r' },
      Escape: { code: 'Escape', vk: 27 },
      Tab: { code: 'Tab', vk: 9 },
      Backspace: { code: 'Backspace', vk: 8 },
      Delete: { code: 'Delete', vk: 46 },
      ArrowUp: { code: 'ArrowUp', vk: 38 },
      ArrowDown: { code: 'ArrowDown', vk: 40 },
      ArrowLeft: { code: 'ArrowLeft', vk: 37 },
      ArrowRight: { code: 'ArrowRight', vk: 39 },
      Home: { code: 'Home', vk: 36 },
      End: { code: 'End', vk: 35 },
      PageUp: { code: 'PageUp', vk: 33 },
      PageDown: { code: 'PageDown', vk: 34 },
      ' ': { code: 'Space', vk: 32, text: ' ' },
      Space: { code: 'Space', vk: 32, text: ' ' },
    };
    const def = special[key];
    if (def) {
      const base = {
        key: key === 'Space' ? ' ' : key,
        code: def.code,
        windowsVirtualKeyCode: def.vk,
        nativeVirtualKeyCode: def.vk,
      };
      await sendCdp(target, 'Input.dispatchKeyEvent', {
        type: def.text ? 'keyDown' : 'rawKeyDown',
        ...base,
        ...(def.text ? { text: def.text, unmodifiedText: def.text } : {}),
      });
      await sendCdp(target, 'Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    } else if (key.length === 1) {
      const upper = key.toUpperCase();
      const code = /[A-Z]/.test(upper) ? `Key${upper}` : /[0-9]/.test(key) ? `Digit${key}` : '';
      await sendCdp(target, 'Input.dispatchKeyEvent', {
        type: 'keyDown',
        key,
        code,
        text: key,
        unmodifiedText: key,
        windowsVirtualKeyCode: upper.charCodeAt(0),
        nativeVirtualKeyCode: upper.charCodeAt(0),
      });
      await sendCdp(target, 'Input.dispatchKeyEvent', {
        type: 'keyUp',
        key,
        code,
        windowsVirtualKeyCode: upper.charCodeAt(0),
        nativeVirtualKeyCode: upper.charCodeAt(0),
      });
    } else {
      throw new Error(`不支持的按键：${key}`);
    }
    await pause(250);
    await waitReadyAfterNavigation(target);
    return { pressed: key, ...(await pageInfo(target)) };
  };

  const scroll = async (args = {}) => {
    const { direction, amount } = normalizeScrollArgs(args);
    const target = requireOpenConnection();
    const result = await evaluate(
      target,
      `(() => {
        const direction = ${JSON.stringify(direction)};
        const amount = ${amount};
        if (direction === 'top') window.scrollTo({ top: 0, behavior: 'instant' });
        else if (direction === 'bottom') window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
        else window.scrollBy({ top: direction === 'up' ? -amount : amount, behavior: 'instant' });
        return { ok: true, scrollX: window.scrollX, scrollY: window.scrollY };
      })()`,
    );
    await pause(150);
    return { ...(result && typeof result === 'object' ? result : { ok: true }), scrolled: direction, ...(await pageInfo(target)) };
  };

  const goHistory = async (direction) => {
    const target = requireOpenConnection();
    const history = await sendCdp(target, 'Page.getNavigationHistory');
    const entries = Array.isArray(history.entries) ? history.entries : [];
    const currentIndex = typeof history.currentIndex === 'number' ? history.currentIndex : -1;
    const next = entries[direction === 'back' ? currentIndex - 1 : currentIndex + 1];
    if (!next || typeof next.id !== 'number') {
      throw new Error(direction === 'back' ? '没有可后退的页面' : '没有可前进的页面');
    }
    await sendCdp(target, 'Page.navigateToHistoryEntry', { entryId: next.id });
    await pause(250);
    await waitForReady(target);
    return direction === 'back'
      ? { wentBack: true, ...(await pageInfo(target)) }
      : { wentForward: true, ...(await pageInfo(target)) };
  };

  const reload = async () => {
    const target = requireOpenConnection();
    await sendCdp(target, 'Page.reload', { ignoreCache: false });
    await pause(300);
    await waitForReady(target);
    return { reloaded: true, ...(await pageInfo(target)) };
  };

  const wait = async (args = {}) => {
    const ms = normalizeWaitMs(args.ms);
    const target = requireOpenConnection();
    await sleep(ms);
    return { waited: ms, ...(await pageInfo(target)) };
  };

  const tabs = async (args = {}) => {
    const action = ['list', 'new', 'switch', 'close'].includes(args.action) ? args.action : 'list';
    const target = await connectBrowser();
    if (action === 'list') {
      rememberActive(target);
      let infos = [];
      try {
        const result = await sendCdp(target, 'Target.getTargets', {}, false);
        infos = Array.isArray(result.targetInfos) ? result.targetInfos : [];
      } catch {
        infos = [];
      }
      const byId = new Map(infos.map((info) => [info.targetId, info]));
      return {
        tabs: target.tabs.map((tab, index) => {
          const info = byId.get(tab.targetId) || {};
          return {
            index: index + 1,
            active: index === target.activeTab,
            title: typeof info.title === 'string' ? info.title : '',
            url: typeof info.url === 'string' ? info.url : '',
          };
        }),
      };
    }
    if (action === 'new') {
      const url = typeof args.url === 'string' && args.url.trim() ? normalizeBrowserUrl(args.url) : '';
      rememberActive(target);
      const created = await sendCdp(target, 'Target.createTarget', { url: 'about:blank' }, false);
      if (typeof created.targetId !== 'string' || !created.targetId) throw new Error('无法创建新标签页');
      const attached = await sendCdp(
        target,
        'Target.attachToTarget',
        { targetId: created.targetId, flatten: true },
        false,
      );
      if (typeof attached.sessionId !== 'string' || !attached.sessionId) throw new Error('无法附加到新标签页');
      target.tabs.push({ targetId: created.targetId, sessionId: attached.sessionId, hasPage: false, owned: true });
      target.activeTab = target.tabs.length - 1;
      target.targetId = created.targetId;
      target.sessionId = attached.sessionId;
      target.hasPage = false;
      await sendCdp(target, 'Page.enable');
      await sendCdp(target, 'Runtime.enable').catch(() => undefined);
      if (url) {
        const navigated = await sendCdp(target, 'Page.navigate', { url });
        if (typeof navigated.errorText === 'string' && navigated.errorText) {
          throw new Error(`无法打开网页：${navigated.errorText}`);
        }
        target.hasPage = true;
        await pause(200);
        await waitForReady(target);
        await pause(100);
      }
      return { action: 'new', active: target.activeTab + 1, ...(await pageInfo(target)) };
    }
    if (target.tabs.length === 0) throw new Error('浏览器尚未打开任何标签页');
    let index = target.activeTab;
    const rawTarget = args.target;
    if (rawTarget !== undefined && rawTarget !== null && String(rawTarget).trim()) {
      const text = String(rawTarget).trim();
      if (/^\d+$/.test(text)) {
        index = Number(text) - 1;
        if (index < 0 || index >= target.tabs.length) throw new Error(`标签页编号不存在：${text}`);
      } else {
        let infos = [];
        try {
          const result = await sendCdp(target, 'Target.getTargets', {}, false);
          infos = Array.isArray(result.targetInfos) ? result.targetInfos : [];
        } catch {
          infos = [];
        }
        const byId = new Map(infos.map((info) => [info.targetId, info]));
        index = target.tabs.findIndex((tab) => {
          const info = byId.get(tab.targetId) || {};
          return (typeof info.url === 'string' && info.url.includes(text)) ||
            (typeof info.title === 'string' && info.title.includes(text));
        });
        if (index < 0) throw new Error(`未找到标签页：${text}`);
      }
    }
    if (action === 'switch') {
      activateTab(target, index);
      return { switched: index + 1, ...(await pageInfo(target)) };
    }
    const tab = target.tabs[index];
    if (tab.owned !== false) {
      try {
        await sendCdp(target, 'Target.closeTarget', { targetId: tab.targetId }, false);
      } catch {
        // 标签页可能已经被用户关闭。
      }
    }
    if (target.tabs.length <= 1) {
      target.tabs = [];
      target.activeTab = -1;
      target.targetId = '';
      target.sessionId = '';
      target.hasPage = false;
      return { action: 'close', closed: index + 1, closedAll: true };
    }
    target.tabs.splice(index, 1);
    const nextIndex = Math.min(index, target.tabs.length - 1);
    const nextTab = target.tabs[nextIndex];
    target.activeTab = nextIndex;
    target.targetId = nextTab.targetId;
    target.sessionId = nextTab.sessionId;
    target.hasPage = nextTab.hasPage;
    return { action: 'close', closed: index + 1, ...(await pageInfo(target)) };
  };

  const close = async () => {
    const target = connection;
    if (!target) return { closed: true };
    if (!target.closed) {
      rememberActive(target);
      rememberActive(target);
      const ids = target.tabs.length > 0
        ? target.tabs.filter((tab) => tab.owned !== false).map((tab) => tab.targetId).filter(Boolean)
        : target.targetId ? [target.targetId] : [];
      for (const targetId of ids) {
        try {
          await sendCdp(target, 'Target.closeTarget', { targetId }, false);
        } catch {
          // 标签页可能已经被用户关闭。
        }
      }
    }
    target.closed = true;
    rejectPending(target, new Error('浏览器已关闭'));
    try { target.ws.close(); } catch { /* ignore */ }
    if (connection === target) connection = null;
    return { closed: true };
  };

  const download = async (args = {}) => {
    const ref = requireRef(args.ref);
    const target = requireOpenConnection();
    const dir = path.join(downloadDir, `dl-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`);
    fs.mkdirSync(dir, { recursive: true });
    try {
      try {
        await sendCdp(target, 'Browser.setDownloadBehavior', {
          behavior: 'allow',
          downloadPath: dir,
          eventsEnabled: false,
        }, false);
      } catch {
        await sendCdp(target, 'Page.setDownloadBehavior', { behavior: 'allow', downloadPath: dir });
      }
      try {
        await evaluate(target, elementScript(ref, 'el.click(); return { ok: true };'));
      } catch (error) {
        if (!/Execution context was destroyed|Cannot find context|Inspected target navigated|Target closed/i.test(String(error))) {
          throw error;
        }
      }
      const deadline = Date.now() + 30_000;
      let found = null;
      while (Date.now() < deadline) {
        let files = [];
        try {
          files = fs.readdirSync(dir).filter((name) => !name.endsWith('.crdownload') && !name.endsWith('.tmp'));
        } catch {
          files = [];
        }
        if (files.length > 0) {
          const candidate = path.join(dir, files[0]);
          const stat = fs.statSync(candidate);
          if (stat.size > 0 && Date.now() - stat.mtimeMs > 150) {
            found = { path: candidate, fileName: files[0] };
            break;
          }
        }
        await pause(200);
      }
      if (!found) throw new Error('下载超时（30 秒）');
      const stat = fs.statSync(found.path);
      if (stat.size > MAX_TRANSFER_BYTES) throw new Error('下载文件超过 12MB 上限');
      return {
        fileName: found.fileName,
        mimeType: guessMimeType(found.fileName),
        size: stat.size,
        dataBase64: fs.readFileSync(found.path).toString('base64'),
        ...(await pageInfo(target)),
      };
    } finally {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  };

  const upload = async (args = {}) => {
    const ref = requireRef(args.ref);
    const fileName = sanitizeFileName(args.fileName, 'upload.bin');
    if (typeof args.dataBase64 !== 'string' || !args.dataBase64) throw new Error('上传文件内容不能为空');
    const buffer = Buffer.from(args.dataBase64, 'base64');
    if (buffer.length > MAX_TRANSFER_BYTES) throw new Error('上传文件超过 12MB 上限');
    const target = requireOpenConnection();
    const dir = path.join(os.tmpdir(), `buddy-upload-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`);
    fs.mkdirSync(dir, { recursive: true });
    const tempPath = path.join(dir, fileName);
    fs.writeFileSync(tempPath, buffer);
    try {
      await sendCdp(target, 'DOM.enable').catch(() => undefined);
      const doc = await sendCdp(target, 'DOM.getDocument', {});
      const root = doc.root;
      const rootNodeId = root && typeof root === 'object' ? root.nodeId : undefined;
      const found = await sendCdp(target, 'DOM.querySelector', {
        nodeId: rootNodeId,
        selector: `[data-buddy-ref="${ref}"]`,
      });
      if (!found || !found.nodeId) throw new Error('页面元素已失效，请重新获取快照');
      await sendCdp(target, 'DOM.setFileInputFiles', {
        files: [tempPath],
        nodeId: found.nodeId,
      });
      await pause(100);
      return { uploaded: fileName, ...(await pageInfo(target)) };
    } finally {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  };

  const classifyClick = async (args = {}) => {
    const ref = requireRef(args.ref);
    const target = requireOpenConnection();
    const result = await evaluate(
      target,
      elementScript(
        ref,
        `
        const label = [el.innerText, el.getAttribute('aria-label'), el.getAttribute('title'), el.getAttribute('value'), el.getAttribute('href')]
          .filter(Boolean).join(' ').trim().slice(0, 400);
        return { ok: true, preview: label };
      `,
      ),
    );
    return {
      preview: result && typeof result === 'object' && typeof result.preview === 'string' ? result.preview : '',
    };
  };

  const classifyInput = async (args = {}) => {
    const ref = requireRef(args.ref);
    const target = requireOpenConnection();
    const result = await evaluate(
      target,
      elementScript(
        ref,
        `
        const label = [
          el.getAttribute('type'),
          el.getAttribute('name'),
          el.getAttribute('aria-label'),
          el.getAttribute('placeholder'),
          el.getAttribute('autocomplete'),
          el.getAttribute('title'),
        ].filter(Boolean).join(' ').trim().slice(0, 400);
        return { ok: true, preview: label };
      `,
      ),
    );
    return {
      preview: result && typeof result === 'object' && typeof result.preview === 'string' ? result.preview : '',
    };
  };

  const quitBrowser = async () => {
    const target = connection;
    if (!target) return;
    if (!target.closed) {
      try {
        await Promise.race([
          sendCdp(target, 'Browser.close', {}, false),
          sleep(800),
        ]);
      } catch {
        // 浏览器可能已经退出。
      }
    }
    target.closed = true;
    rejectPending(target, new Error('浏览器已关闭'));
    try { target.ws.close(); } catch { /* ignore */ }
    if (connection === target) connection = null;
  };

  return {
    classifyClick,
    classifyInput,
    quitBrowser,
    async invoke(input) {
      if (!input || typeof input !== 'object') throw new Error('本机能力调用参数非法');
      const capability = typeof input.capability === 'string' ? input.capability.trim() : '';
      const action = typeof input.action === 'string' ? input.action.trim() : '';
      if (capability !== 'browser') throw new Error(`本机能力不支持：${capability || '（空）'}`);
      const args = input.args && typeof input.args === 'object' && !Array.isArray(input.args) ? input.args : {};
      switch (action) {
        case 'open': return open(args);
        case 'snapshot': return snapshot();
        case 'read': return read();
        case 'screenshot': return screenshot(args);
        case 'download': return download(args);
        case 'tabs': return tabs(args);
        case 'upload': return upload(args);
        case 'click': return click(args);
        case 'hover': return hover(args);
        case 'fill': return fill(args);
        case 'type': return type(args);
        case 'select': return select(args);
        case 'press': return press(args);
        case 'scroll': return scroll(args);
        case 'back': return goHistory('back');
        case 'forward': return goHistory('forward');
        case 'reload': return reload();
        case 'wait': return wait(args);
        case 'close': return close();
        default: throw new Error(`本机能力 browser 不支持动作：${action || '（空）'}`);
      }
    },
    dispose() {
      const target = connection;
      connection = null;
      if (!target) return;
      try {
        if (!target.closed && target.targetId) {
          target.ws.send(JSON.stringify({
            id: target.nextId++,
            method: 'Target.closeTarget',
            params: { targetId: target.targetId },
          }));
        }
      } catch {
        // 标签页可能已经关闭或连接已断开。
      }
      target.closed = true;
      rejectPending(target, new Error('浏览器已关闭'));
      try { target.ws.close(); } catch { /* ignore */ }
    },
  };
}

async function testCdpEndpoint(rawEndpoint) {
  let endpoint;
  try {
    endpoint = normalizeCdpEndpoint(rawEndpoint);
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
  try {
    const response = await fetch(`${endpoint}/json/version`, {
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const version = await response.json();
    const browser = version && typeof version.Browser === 'string' && version.Browser.trim()
      ? version.Browser.trim()
      : 'Chrome/Edge';
    return { ok: true, message: `已连接 ${browser}` };
  } catch (error) {
    return {
      ok: false,
      message: `无法连接日常浏览器（${endpoint}）：${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

module.exports = {
  normalizeCdpEndpoint,
  testCdpEndpoint,
  createCdpBrowserCapability,
};
