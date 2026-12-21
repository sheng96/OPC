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

function createCdpBrowserCapability(options = {}) {
  const endpoint = normalizeCdpEndpoint(options.endpoint);
  const timeoutMs = options.timeoutMs ?? 15_000;
  const launchTimeoutMs = options.connectTimeoutMs ?? 5_000;
  const sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));

  let connection = null;
  let connecting = null;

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

  const connectBrowser = async () => {
    if (connection && !connection.closed && connection.ws.readyState === 1) return connection;
    if (connecting) return connecting;
    connecting = doConnect().finally(() => {
      connecting = null;
    });
    return connecting;
  };

  const doConnect = async () => {
    let version;
    try {
      const response = await fetch(`${endpoint}/json/version`, {
        signal: AbortSignal.timeout(launchTimeoutMs),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      version = await response.json();
    } catch (error) {
      throw new Error(
        `无法连接日常浏览器（${endpoint}）：请确认已用 --remote-debugging-port 启动 Chrome/Edge 并允许远程调试（${error instanceof Error ? error.message : String(error)}）`,
      );
    }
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
      if (message.method === 'Target.detachedFromTarget' && message.params?.sessionId === target.sessionId) {
        target.sessionId = '';
        target.targetId = '';
        target.hasPage = false;
      } else if (message.method === 'Target.targetDestroyed' && message.params?.targetId === target.targetId) {
        target.sessionId = '';
        target.targetId = '';
        target.hasPage = false;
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
    await sleep(200);
    await waitForReady(target);
    await sleep(100);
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
    await sleep(300);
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
    await sleep(100);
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
    await sleep(250);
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
    await sleep(150);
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
    await sleep(250);
    await waitForReady(target);
    return direction === 'back'
      ? { wentBack: true, ...(await pageInfo(target)) }
      : { wentForward: true, ...(await pageInfo(target)) };
  };

  const reload = async () => {
    const target = requireOpenConnection();
    await sendCdp(target, 'Page.reload', { ignoreCache: false });
    await sleep(300);
    await waitForReady(target);
    return { reloaded: true, ...(await pageInfo(target)) };
  };

  const wait = async (args = {}) => {
    const ms = normalizeWaitMs(args.ms);
    const target = requireOpenConnection();
    await sleep(ms);
    return { waited: ms, ...(await pageInfo(target)) };
  };

  const close = async () => {
    const target = connection;
    if (!target) return { closed: true };
    if (!target.closed && target.targetId) {
      try {
        await sendCdp(target, 'Target.closeTarget', { targetId: target.targetId }, false);
      } catch {
        // 标签页可能已经被用户关闭。
      }
    }
    target.closed = true;
    rejectPending(target, new Error('浏览器已关闭'));
    try { target.ws.close(); } catch { /* ignore */ }
    if (connection === target) connection = null;
    return { closed: true };
  };

  return {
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

module.exports = {
  normalizeCdpEndpoint,
  createCdpBrowserCapability,
};
