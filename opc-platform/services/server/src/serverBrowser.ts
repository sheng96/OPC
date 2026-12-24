import { spawn, type ChildProcess } from 'node:child_process';
import { createLogger } from '@opc/core/logging/logger';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'undici';
import type { LocalCapabilityInvokeInput } from '@opc/core/ports/localCapabilities';

const REF_RE = /^e\d+$/;
const MAX_URL_LENGTH = 2048;
const MAX_TEXT_INPUT = 4000;
const MAX_TRANSFER_BYTES = 12 * 1024 * 1024;

const log = createLogger('browser');

export function normalizeBrowserUrl(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) throw new Error('请提供要打开的网址');
  const trimmed = raw.trim();
  if (trimmed.length > MAX_URL_LENGTH) throw new Error('网址过长');
  let parsed: URL;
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

export function requireBrowserRef(raw: unknown): string {
  const ref = typeof raw === 'string' ? raw.trim() : '';
  if (!REF_RE.test(ref)) throw new Error('元素编号无效，请先调用页面快照获取 @eN 编号');
  return ref;
}

export function requireBrowserText(raw: unknown, field: string): string {
  if (typeof raw !== 'string') throw new Error(`${field} 必须是字符串`);
  if (raw.length > MAX_TEXT_INPUT) throw new Error(`${field} 过长（上限 ${MAX_TEXT_INPUT} 字符）`);
  return raw;
}

export function requireBrowserKey(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) throw new Error('请提供要发送的按键');
  const key = raw.trim();
  if (key.length > 32) throw new Error('按键名称过长');
  return key;
}

function normalizeScrollArgs(args: Record<string, unknown>): { direction: 'up' | 'down' | 'top' | 'bottom'; amount: number } {
  const direction = ['up', 'down', 'top', 'bottom'].includes(String(args.direction))
    ? (String(args.direction) as 'up' | 'down' | 'top' | 'bottom')
    : 'down';
  const rawAmount = Number(args.amount);
  const amount = Number.isFinite(rawAmount) ? Math.max(50, Math.min(3000, Math.floor(rawAmount))) : 600;
  return { direction, amount };
}

function normalizeWaitMs(raw: unknown): number {
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) throw new Error('等待时间必须是非负毫秒数');
  return Math.min(10_000, Math.floor(value));
}

function sanitizeFileName(raw: unknown, fallback: string): string {
  const base = path.basename(typeof raw === 'string' && raw.trim() ? raw.trim() : fallback);
  const safe = base.replace(/[^\w.\-\u4e00-\u9fff]+/g, '_').replace(/^\.+/, '');
  return safe || fallback;
}

function guessMimeType(fileName: string): string {
  const ext = path.extname(fileName).toLowerCase();
  const map: Record<string, string> = {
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
  return map[ext] ?? 'application/octet-stream';
}

export function findBrowserExecutable(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const override = env.BUDDY_CHROMIUM_PATH?.trim();
  if (override) return isExecutableFile(override) ? override : undefined;
  const candidates =
    process.platform === 'win32'
      ? [
          path.join(env.PROGRAMFILES ?? 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
          path.join(env['PROGRAMFILES(X86)'] ?? 'C:\\Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe'),
          path.join(env.LOCALAPPDATA ?? '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
          path.join(env.PROGRAMFILES ?? 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
          path.join(env['PROGRAMFILES(X86)'] ?? 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        ]
      : process.platform === 'darwin'
        ? [
            '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
            '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
            '/Applications/Chromium.app/Contents/MacOS/Chromium',
          ]
        : [
            '/usr/bin/chromium',
            '/usr/bin/chromium-browser',
            '/usr/bin/google-chrome',
            '/usr/bin/google-chrome-stable',
          ];
  return candidates.find(isExecutableFile);
}

function isExecutableFile(target: string): boolean {
  try {
    return fs.statSync(target).isFile();
  } catch {
    return false;
  }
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

function elementScript(ref: string, body: string): string {
  // ref 已经过校验，只允许 e 加数字，可安全内插。
  return `(() => { const el = document.querySelector('[data-buddy-ref="${ref}"]'); if (!el) return { ok: false, error: '页面元素已失效，请重新获取快照' }; ${body} })()`;
}

interface PendingCdpCall {
  resolve: (value: Record<string, unknown>) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface CdpMessage {
  id?: unknown;
  result?: Record<string, unknown>;
  error?: { message?: unknown };
}

interface BrowserTab {
  targetId: string;
  sessionId: string;
  hasPage: boolean;
}

interface BrowserSession {
  proc: ChildProcess;
  ws: WebSocket;
  sessionId: string;
  targetId: string;
  nextId: number;
  pending: Map<number, PendingCdpCall>;
  disposed: boolean;
  hasPage: boolean;
  idleTimer: ReturnType<typeof setTimeout> | null;
  tabs: BrowserTab[];
  activeTab: number;
}

export interface ServerBrowserCapabilityOptions {
  env?: NodeJS.ProcessEnv;
  downloadDir?: string;
  executablePath?: string;
  userDataDir?: string;
  launchTimeoutMs?: number;
  commandTimeoutMs?: number;
  idleTimeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export interface ServerBrowserCapability {
  invoke(input: LocalCapabilityInvokeInput): Promise<unknown>;
  dispose(): void;
}

export function createServerBrowserCapability(options: ServerBrowserCapabilityOptions = {}): ServerBrowserCapability {
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const launchTimeoutMs = options.launchTimeoutMs ?? 15_000;
  const commandTimeoutMs = options.commandTimeoutMs ?? 15_000;
  const idleTimeoutMs = options.idleTimeoutMs ?? 5 * 60_000;
  const userDataDir = options.userDataDir ?? path.join(os.tmpdir(), 'buddy-server-browser');
  const downloadDir = options.downloadDir ?? path.join(os.tmpdir(), 'buddy-server-browser-downloads');

  let session: BrowserSession | null = null;
  let launching: Promise<BrowserSession> | null = null;
  let disposed = false;

  const resolveExecutable = (): string => {
    const explicit = options.executablePath?.trim();
    const executable = explicit || findBrowserExecutable(options.env ?? process.env);
    if (!executable || (explicit && !isExecutableFile(explicit))) {
      throw new Error('服务端未安装 Chromium/Chrome 浏览器，手机端暂时无法使用服务端浏览器兜底');
    }
    return executable;
  };

  const scheduleIdle = (target: BrowserSession): void => {
    if (target.idleTimer) clearTimeout(target.idleTimer);
    if (idleTimeoutMs <= 0) return;
    target.idleTimer = setTimeout(() => {
      target.idleTimer = null;
      if (session === target) {
        session = null;
        void terminateSession(target);
      }
    }, idleTimeoutMs);
    target.idleTimer.unref?.();
  };

  const rejectPending = (target: BrowserSession, error: Error): void => {
    for (const [id, pending] of target.pending) {
      clearTimeout(pending.timer);
      target.pending.delete(id);
      pending.reject(error);
    }
  };

  const rememberActive = (target: BrowserSession): void => {
    if (target.activeTab < 0) return;
    const tab = target.tabs[target.activeTab];
    if (!tab) return;
    tab.targetId = target.targetId;
    tab.sessionId = target.sessionId;
    tab.hasPage = target.hasPage;
  };

  const activateTab = (target: BrowserSession, index: number): void => {
    rememberActive(target);
    const tab = target.tabs[index];
    if (!tab) throw new Error('标签页不存在');
    target.activeTab = index;
    target.targetId = tab.targetId;
    target.sessionId = tab.sessionId;
    target.hasPage = tab.hasPage;
  };

  const dropTab = (target: BrowserSession, predicate: (tab: BrowserTab) => boolean): void => {
    const index = target.tabs.findIndex(predicate);
    if (index < 0) return;
    target.tabs.splice(index, 1);
    if (target.activeTab === index) {
      target.activeTab = target.tabs.length > 0 ? Math.min(index, target.tabs.length - 1) : -1;
      if (target.activeTab >= 0) {
        const tab = target.tabs[target.activeTab]!;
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

  const ensureTarget = async (sessionTarget: BrowserSession): Promise<BrowserSession> => {
    if (sessionTarget.sessionId && sessionTarget.targetId) return sessionTarget;
    const created = await sendCdp(sessionTarget, 'Target.createTarget', { url: 'about:blank' }, false);
    if (typeof created.targetId !== 'string' || !created.targetId) {
      throw new Error('服务端浏览器创建页面失败');
    }
    sessionTarget.targetId = created.targetId;
    const attached = await sendCdp(
      sessionTarget,
      'Target.attachToTarget',
      { targetId: sessionTarget.targetId, flatten: true },
      false,
    );
    if (typeof attached.sessionId !== 'string' || !attached.sessionId) {
      throw new Error('服务端浏览器附加页面失败');
    }
    sessionTarget.sessionId = attached.sessionId;
    sessionTarget.hasPage = false;
    sessionTarget.tabs.push({
      targetId: sessionTarget.targetId,
      sessionId: sessionTarget.sessionId,
      hasPage: false,
    });
    sessionTarget.activeTab = sessionTarget.tabs.length - 1;
    await sendCdp(sessionTarget, 'Page.enable');
    await sendCdp(sessionTarget, 'Runtime.enable').catch(() => undefined);
    return sessionTarget;
  };


  const markClosed = (target: BrowserSession, error: Error): void => {
    if (target.disposed) return;
    target.disposed = true;
    if (target.idleTimer) {
      clearTimeout(target.idleTimer);
      target.idleTimer = null;
    }
    rejectPending(target, error);
    if (session === target) session = null;
  };

  const terminateSession = async (target: BrowserSession): Promise<void> => {
    if (target.disposed) return;
    if (target.idleTimer) {
      clearTimeout(target.idleTimer);
      target.idleTimer = null;
    }
    target.disposed = true;
    if (session === target) session = null;
    rejectPending(target, new Error('服务端浏览器已关闭'));
    try {
      target.ws.close();
    } catch {
      // WebSocket 可能已经断开，关闭失败无需继续处理。
    }
    const proc = target.proc;
    const signalProcess = (signal: NodeJS.Signals): void => {
      if (process.platform !== 'win32' && proc.pid) {
        try {
          process.kill(-proc.pid, signal);
          return;
        } catch {
          // 进程组可能已退出，继续尝试直接结束主进程。
        }
      }
      try {
        proc.kill(signal);
      } catch {
        // 进程已退出。
      }
    };
    if (proc.exitCode === null && !proc.killed) {
      signalProcess('SIGTERM');
      await Promise.race([
        new Promise<void>((resolve) => proc.once('exit', () => resolve())),
        sleep(1_500),
      ]);
      if (proc.exitCode === null) signalProcess('SIGKILL');
    }
  };

  const sendCdp = (
    target: BrowserSession,
    method: string,
    params: Record<string, unknown> = {},
    withSession = true,
  ): Promise<Record<string, unknown>> =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      if (target.disposed) {
        reject(new Error('服务端浏览器已关闭'));
        return;
      }
      const id = target.nextId++;
      const timer = setTimeout(() => {
        target.pending.delete(id);
        reject(new Error(`服务端浏览器操作超时：${method}`));
      }, commandTimeoutMs);
      target.pending.set(id, { resolve, reject, timer });
      const message: Record<string, unknown> = { id, method, params };
      if (withSession && target.sessionId) message.sessionId = target.sessionId;
      try {
        target.ws.send(JSON.stringify(message));
      } catch (error) {
        clearTimeout(timer);
        target.pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });

  const launch = async (): Promise<BrowserSession> => {
    if (disposed) throw new Error('服务端浏览器已关闭');
    if (session && !session.disposed) return session;
    if (launching) return launching;
    launching = doLaunch().finally(() => {
      launching = null;
    });
    return launching;
  };

  const doLaunch = async (): Promise<BrowserSession> => {
    const executable = resolveExecutable();
    log.info('启动服务端无头浏览器', { executable, userDataDir });
    fs.mkdirSync(userDataDir, { recursive: true });
    const args = [
      '--headless=new',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--disable-sync',
      '--metrics-recording-only',
      '--mute-audio',
      '--remote-debugging-port=0',
      `--user-data-dir=${userDataDir}`,
      '--window-size=1366,900',
      '--no-sandbox',
      'about:blank',
    ];
    const proc = spawn(executable, args, {
      stdio: ['ignore', 'ignore', 'pipe'],
      env: { ...process.env, ...options.env },
      detached: process.platform !== 'win32',
    });

    const wsUrl = await new Promise<string>((resolve, reject) => {
      let stderr = '';
      let settled = false;
      const finish = (error?: Error, url?: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        proc.stderr?.off('data', onStderr);
        proc.off('error', onError);
        proc.off('exit', onExit);
        if (error) reject(error);
        else resolve(url ?? '');
      };
      const onStderr = (chunk: Buffer | string) => {
        stderr = (stderr + String(chunk)).slice(-20_000);
        const match = /DevTools listening on (ws:\/\/\S+)/.exec(stderr);
        if (match?.[1]) finish(undefined, match[1]);
      };
      const onError = (error: Error) => finish(new Error(`启动服务端浏览器失败：${error.message}`));
      const onExit = (code: number | null, signal: NodeJS.Signals | null) =>
        finish(
          new Error(
            `服务端浏览器启动失败（${code ?? signal ?? '未知'}）${stderr.trim() ? `：${stderr.trim().slice(-300)}` : ''}`,
          ),
        );
      const timer = setTimeout(() => {
        finish(new Error('启动服务端浏览器超时'));
      }, launchTimeoutMs);
      timer.unref?.();
      proc.stderr?.on('data', onStderr);
      proc.once('error', onError);
      proc.once('exit', onExit);
    });

    if (disposed) {
      proc.kill('SIGKILL');
      throw new Error('服务端浏览器已关闭');
    }

    const ws = new WebSocket(wsUrl);
    try {
      await new Promise<void>((resolve, reject) => {
        let settled = false;
        const finish = (error?: Error) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          ws.removeEventListener('open', onOpen);
          ws.removeEventListener('error', onError);
          if (error) reject(error);
          else resolve();
        };
        const onOpen = () => finish();
        const onError = () => finish(new Error('连接服务端浏览器调试端口失败'));
        const timer = setTimeout(() => finish(new Error('连接服务端浏览器调试端口超时')), launchTimeoutMs);
        timer.unref?.();
        ws.addEventListener('open', onOpen);
        ws.addEventListener('error', onError);
      });
    } catch (error) {
      proc.kill('SIGKILL');
      throw error;
    }

    const target: BrowserSession = {
      proc,
      ws,
      sessionId: '',
      targetId: '',
      nextId: 1,
      pending: new Map(),
      disposed: false,
      hasPage: false,
      idleTimer: null,
      tabs: [],
      activeTab: -1,
    };

    ws.addEventListener('message', (event) => {
      let message: CdpMessage;
      try {
        message = JSON.parse(String(event.data)) as CdpMessage;
      } catch {
        return;
      }
      if (typeof message.id !== 'number') {
        const event = message as unknown as { method?: unknown; params?: Record<string, unknown> };
        if (event.method === 'Target.detachedFromTarget' && typeof event.params?.sessionId === 'string') {
          const sessionId = event.params.sessionId;
          dropTab(target, (tab) => tab.sessionId === sessionId);
        } else if (event.method === 'Target.targetDestroyed' && typeof event.params?.targetId === 'string') {
          const targetId = event.params.targetId;
          dropTab(target, (tab) => tab.targetId === targetId);
        }
        return;
      }
      const pending = target.pending.get(message.id);
      if (!pending) return;
      target.pending.delete(message.id);
      clearTimeout(pending.timer);
      if (message.error) {
        pending.reject(new Error(String(message.error.message ?? '服务端浏览器命令执行失败')));
        return;
      }
      pending.resolve(message.result ?? {});
    });
    ws.addEventListener('close', () => markClosed(target, new Error('服务端浏览器连接已断开')));
    proc.once('exit', () => markClosed(target, new Error('服务端浏览器进程已退出')));

    try {
      await ensureTarget(target);
    } catch (error) {
      await terminateSession(target);
      throw error;
    }

    if (disposed) {
      await terminateSession(target);
      throw new Error('服务端浏览器已关闭');
    }
    session = target;
    return target;
  };

  const requireOpenSession = (): BrowserSession => {
    if (!session || session.disposed || !session.hasPage) {
      throw new Error('浏览器尚未打开，请先调用打开网页');
    }
    scheduleIdle(session);
    return session;
  };

  const evaluate = async (target: BrowserSession, expression: string): Promise<unknown> => {
    const response = await sendCdp(target, 'Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
      userGesture: true,
    });
    const exception = response.exceptionDetails as { text?: unknown; exception?: { description?: unknown } } | undefined;
    if (exception) {
      const description = exception.exception?.description ?? exception.text;
      throw new Error(typeof description === 'string' && description ? description : '页面脚本执行失败');
    }
    const result = response.result as { value?: unknown } | undefined;
    return result?.value;
  };

  const waitForReady = async (target: BrowserSession, timeoutMs = 8_000): Promise<void> => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (target.disposed) throw new Error('服务端浏览器已关闭');
      try {
        const ready = await evaluate(target, 'document.readyState');
        if (ready === 'complete') return;
      } catch {
        // 页面跳转时执行上下文可能短暂销毁，继续等待新页面加载。
      }
      await sleep(150);
    }
  };

  const pageInfo = async (target: BrowserSession): Promise<{ url: string; title: string }> => {
    try {
      const info = await evaluate(target, '({ url: location.href, title: document.title || "" })');
      if (info && typeof info === 'object') {
        const record = info as { url?: unknown; title?: unknown };
        return {
          url: typeof record.url === 'string' ? record.url : '',
          title: typeof record.title === 'string' ? record.title : '',
        };
      }
    } catch {
      // 页面正在切换时取不到标题地址，返回空值由调用方继续等待下一次操作。
    }
    return { url: '', title: '' };
  };

  const open = async (args: Record<string, unknown>) => {
    const url = normalizeBrowserUrl(args.url);
    const target = await launch();
    await ensureTarget(target);
    scheduleIdle(target);
    const navigated = await sendCdp(target, 'Page.navigate', { url });
    const errorText = navigated.errorText;
    if (typeof errorText === 'string' && errorText) {
      throw new Error(`无法打开网页：${errorText}`);
    }
    target.hasPage = true;
    await sleep(200);
    await waitForReady(target);
    await sleep(100);
    scheduleIdle(target);
    return { opened: true, ...(await pageInfo(target)) };
  };

  const snapshot = async () => {
    const target = requireOpenSession();
    const result = await evaluate(target, SNAPSHOT_SCRIPT);
    scheduleIdle(target);
    return result;
  };

  const read = async () => {
    const target = requireOpenSession();
    const text = await evaluate(target, '(() => (document.body ? document.body.innerText : "").slice(0, 12000))()');
    scheduleIdle(target);
    return { ...(await pageInfo(target)), text: typeof text === 'string' ? text : '' };
  };

  const click = async (args: Record<string, unknown>) => {
    const ref = requireBrowserRef(args.ref);
    const target = requireOpenSession();
    let result: unknown;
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
    if (result && typeof result === 'object' && (result as { ok?: unknown }).ok === false) {
      throw new Error(String((result as { error?: unknown }).error ?? '点击失败'));
    }
    await sleep(300);
    await waitForReady(target, 3_000);
    scheduleIdle(target);
    return {
      ...(result && typeof result === 'object' ? result : { ok: true }),
      clicked: `@${ref}`,
      ...(await pageInfo(target)),
    };
  };

  const fill = async (args: Record<string, unknown>) => {
    const ref = requireBrowserRef(args.ref);
    const value = requireBrowserText(args.value, '填写内容');
    const target = requireOpenSession();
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
    if (result && typeof result === 'object' && (result as { ok?: unknown }).ok === false) {
      throw new Error(String((result as { error?: unknown }).error ?? '填写失败'));
    }
    scheduleIdle(target);
    return {
      ...(result && typeof result === 'object' ? result : { ok: true }),
      filled: `@${ref}`,
      ...(await pageInfo(target)),
    };
  };

  const type = async (args: Record<string, unknown>) => {
    const ref = requireBrowserRef(args.ref);
    const text = requireBrowserText(args.text, '输入文本');
    const target = requireOpenSession();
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
    if (result && typeof result === 'object' && (result as { ok?: unknown }).ok === false) {
      throw new Error(String((result as { error?: unknown }).error ?? '追加输入失败'));
    }
    scheduleIdle(target);
    return {
      ...(result && typeof result === 'object' ? result : { ok: true }),
      typed: `@${ref}`,
      ...(await pageInfo(target)),
    };
  };

  const reload = async () => {
    const target = requireOpenSession();
    await sendCdp(target, 'Page.reload', { ignoreCache: false });
    await sleep(300);
    await waitForReady(target);
    scheduleIdle(target);
    return { reloaded: true, ...(await pageInfo(target)) };
  };

  const close = async () => {
    const current = session;
    if (current) await terminateSession(current);
    return { closed: true };
  };

  const tabs = async (args: Record<string, unknown>) => {
    const action = ['list', 'new', 'switch', 'close'].includes(String(args.action)) ? String(args.action) : 'list';
    const target = await launch();
    if (action === 'list') {
      rememberActive(target);
      let infos: Array<{ targetId?: string; title?: string; url?: string }>;
      try {
        const result = await sendCdp(target, 'Target.getTargets', {}, false);
        infos = Array.isArray(result.targetInfos)
          ? (result.targetInfos as Array<{ targetId?: string; title?: string; url?: string }>)
          : [];
      } catch {
        infos = [];
      }
      const byId = new Map(infos.map((info) => [info.targetId, info]));
      scheduleIdle(target);
      return {
        tabs: target.tabs.map((tab, index) => {
          const info = byId.get(tab.targetId) ?? {};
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
      target.tabs.push({ targetId: created.targetId, sessionId: attached.sessionId, hasPage: false });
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
        await sleep(200);
        await waitForReady(target);
        await sleep(100);
      }
      scheduleIdle(target);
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
        let infos: Array<{ targetId?: string; title?: string; url?: string }>;
        try {
          const result = await sendCdp(target, 'Target.getTargets', {}, false);
          infos = Array.isArray(result.targetInfos)
            ? (result.targetInfos as Array<{ targetId?: string; title?: string; url?: string }>)
            : [];
        } catch {
          infos = [];
        }
        const byId = new Map(infos.map((info) => [info.targetId, info]));
        index = target.tabs.findIndex((tab) => {
          const info = byId.get(tab.targetId) ?? {};
          return (
            (typeof info.url === 'string' && info.url.includes(text)) ||
            (typeof info.title === 'string' && info.title.includes(text))
          );
        });
        if (index < 0) throw new Error(`未找到标签页：${text}`);
      }
    }
    if (action === 'switch') {
      activateTab(target, index);
      scheduleIdle(target);
      return { switched: index + 1, ...(await pageInfo(target)) };
    }
    const tab = target.tabs[index]!;
    try {
      await sendCdp(target, 'Target.closeTarget', { targetId: tab.targetId }, false);
    } catch {
      // 标签页可能已经被用户关闭。
    }
    if (target.tabs.length <= 1) {
      target.tabs = [];
      target.activeTab = -1;
      target.targetId = '';
      target.sessionId = '';
      target.hasPage = false;
      scheduleIdle(target);
      return { action: 'close', closed: index + 1, closedAll: true };
    }
    target.tabs.splice(index, 1);
    const nextIndex = Math.min(index, target.tabs.length - 1);
    const nextTab = target.tabs[nextIndex]!;
    target.activeTab = nextIndex;
    target.targetId = nextTab.targetId;
    target.sessionId = nextTab.sessionId;
    target.hasPage = nextTab.hasPage;
    scheduleIdle(target);
    return { action: 'close', closed: index + 1, ...(await pageInfo(target)) };
  };

  const download = async (args: Record<string, unknown>) => {
    const ref = requireBrowserRef(args.ref);
    const target = requireOpenSession();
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
      let found: { path: string; fileName: string } | null = null;
      while (Date.now() < deadline) {
        let files: string[] = [];
        try {
          files = fs.readdirSync(dir).filter((name) => !name.endsWith('.crdownload') && !name.endsWith('.tmp'));
        } catch {
          files = [];
        }
        const [first] = files;
        if (first) {
          const candidate = path.join(dir, first);
          const stat = fs.statSync(candidate);
          if (stat.size > 0 && Date.now() - stat.mtimeMs > 150) {
            found = { path: candidate, fileName: first };
            break;
          }
        }
        await sleep(200);
      }
      if (!found) throw new Error('下载超时（30 秒）');
      const stat = fs.statSync(found.path);
      if (stat.size > MAX_TRANSFER_BYTES) throw new Error('下载文件超过 12MB 上限');
      scheduleIdle(target);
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

  const upload = async (args: Record<string, unknown>) => {
    const ref = requireBrowserRef(args.ref);
    const fileName = sanitizeFileName(args.fileName, 'upload.bin');
    if (typeof args.dataBase64 !== 'string' || !args.dataBase64) throw new Error('上传文件内容不能为空');
    const buffer = Buffer.from(args.dataBase64, 'base64');
    if (buffer.length > MAX_TRANSFER_BYTES) throw new Error('上传文件超过 12MB 上限');
    const target = requireOpenSession();
    const dir = path.join(os.tmpdir(), `buddy-upload-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`);
    fs.mkdirSync(dir, { recursive: true });
    const tempPath = path.join(dir, fileName);
    fs.writeFileSync(tempPath, buffer);
    try {
      await sendCdp(target, 'DOM.enable').catch(() => undefined);
      const doc = await sendCdp(target, 'DOM.getDocument', {});
      const root = doc.root as { nodeId?: unknown } | undefined;
      const found = await sendCdp(target, 'DOM.querySelector', {
        nodeId: root?.nodeId,
        selector: `[data-buddy-ref="${ref}"]`,
      });
      if (!found || !found.nodeId) throw new Error('页面元素已失效，请重新获取快照');
      await sendCdp(target, 'DOM.setFileInputFiles', {
        files: [tempPath],
        nodeId: found.nodeId,
      });
      await sleep(100);
      scheduleIdle(target);
      return { uploaded: fileName, ...(await pageInfo(target)) };
    } finally {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  };

  const screenshot = async (args: Record<string, unknown>) => {
    const target = requireOpenSession();
    const annotate = args.annotate === true;
    const fullPage = args.fullPage === true;
    if (annotate) {
      await evaluate(target, SNAPSHOT_SCRIPT);
      await evaluate(target, ANNOTATE_SCRIPT);
    }
    try {
      const params: Record<string, unknown> = {
        format: 'jpeg',
        quality: 78,
        captureBeyondViewport: fullPage,
      };
      let width = 0;
      let height = 0;
      if (fullPage) {
        const metrics = await sendCdp(target, 'Page.getLayoutMetrics');
        const rawSize = (metrics.cssContentSize ?? metrics.contentSize) as
          | { width?: unknown; height?: unknown }
          | undefined;
        const contentWidth = Math.max(1, Math.ceil(Number(rawSize?.width) || 0));
        const contentHeight = Math.max(1, Math.ceil(Number(rawSize?.height) || 0));
        const scale = Math.min(1, 2400 / Math.max(contentWidth, contentHeight));
        width = Math.round(contentWidth * scale);
        height = Math.round(contentHeight * scale);
        params.clip = { x: 0, y: 0, width: contentWidth, height: contentHeight, scale };
      } else {
        const viewport = await evaluate(target, '({ width: window.innerWidth, height: window.innerHeight })');
        if (viewport && typeof viewport === 'object') {
          const size = viewport as { width?: unknown; height?: unknown };
          width = Math.max(0, Math.floor(Number(size.width) || 0));
          height = Math.max(0, Math.floor(Number(size.height) || 0));
        }
      }
      const shot = await sendCdp(target, 'Page.captureScreenshot', params);
      const data = shot.data;
      if (typeof data !== 'string' || !data) throw new Error('截图失败');
      scheduleIdle(target);
      return {
        imageBase64: data,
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

  const hover = async (args: Record<string, unknown>) => {
    const ref = requireBrowserRef(args.ref);
    const target = requireOpenSession();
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
    if (result && typeof result === 'object' && (result as { ok?: unknown }).ok === false) {
      throw new Error(String((result as { error?: unknown }).error ?? '悬停失败'));
    }
    await sleep(100);
    scheduleIdle(target);
    return {
      ...(result && typeof result === 'object' ? result : { ok: true }),
      hovered: `@${ref}`,
      ...(await pageInfo(target)),
    };
  };

  const select = async (args: Record<string, unknown>) => {
    const ref = requireBrowserRef(args.ref);
    const value = requireBrowserText(args.value, '选项值');
    const target = requireOpenSession();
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
    if (result && typeof result === 'object' && (result as { ok?: unknown }).ok === false) {
      throw new Error(String((result as { error?: unknown }).error ?? '选择下拉项失败'));
    }
    scheduleIdle(target);
    return {
      ...(result && typeof result === 'object' ? result : { ok: true }),
      selected: `@${ref}`,
      ...(await pageInfo(target)),
    };
  };

  const press = async (args: Record<string, unknown>) => {
    const key = requireBrowserKey(args.key);
    const target = requireOpenSession();
    const special: Record<string, { code: string; vk: number; text?: string }> = {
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
      const code = /[A-Z]/.test(upper)
        ? `Key${upper}`
        : /[0-9]/.test(key)
          ? `Digit${key}`
          : '';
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
    await waitForReady(target, 3_000);
    scheduleIdle(target);
    return { pressed: key, ...(await pageInfo(target)) };
  };

  const scroll = async (args: Record<string, unknown>) => {
    const { direction, amount } = normalizeScrollArgs(args);
    const target = requireOpenSession();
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
    scheduleIdle(target);
    return {
      ...(result && typeof result === 'object' ? result : { ok: true }),
      scrolled: direction,
      ...(await pageInfo(target)),
    };
  };

  const goHistory = async (direction: 'back' | 'forward') => {
    const target = requireOpenSession();
    const history = await sendCdp(target, 'Page.getNavigationHistory');
    const entries = Array.isArray(history.entries) ? (history.entries as Array<{ id?: unknown }>) : [];
    const currentIndex = typeof history.currentIndex === 'number' ? history.currentIndex : -1;
    const nextIndex = direction === 'back' ? currentIndex - 1 : currentIndex + 1;
    const entry = entries[nextIndex];
    if (!entry || typeof entry.id !== 'number') {
      throw new Error(direction === 'back' ? '没有可后退的页面' : '没有可前进的页面');
    }
    await sendCdp(target, 'Page.navigateToHistoryEntry', { entryId: entry.id });
    await sleep(250);
    await waitForReady(target);
    scheduleIdle(target);
    return direction === 'back'
      ? { wentBack: true, ...(await pageInfo(target)) }
      : { wentForward: true, ...(await pageInfo(target)) };
  };

  const wait = async (args: Record<string, unknown>) => {
    const ms = normalizeWaitMs(args.ms);
    const target = requireOpenSession();
    await sleep(ms);
    scheduleIdle(target);
    return { waited: ms, ...(await pageInfo(target)) };
  };

  return {
    async invoke(input: LocalCapabilityInvokeInput): Promise<unknown> {
      if (!input || typeof input !== 'object') throw new Error('本机能力调用参数非法');
      const capability = typeof input.capability === 'string' ? input.capability.trim() : '';
      const action = typeof input.action === 'string' ? input.action.trim() : '';
      if (capability !== 'browser') throw new Error(`服务端未实现本机能力：${capability || '（空）'}`);
      const args =
        input.args && typeof input.args === 'object' && !Array.isArray(input.args)
          ? (input.args as Record<string, unknown>)
          : {};
      switch (action) {
        case 'open':
          return open(args);
        case 'snapshot':
          return snapshot();
        case 'read':
          return read();
        case 'screenshot':
          return screenshot(args);
        case 'download':
          return download(args);
        case 'upload':
          return upload(args);
        case 'tabs':
          return tabs(args);
        case 'click':
          return click(args);
        case 'hover':
          return hover(args);
        case 'fill':
          return fill(args);
        case 'type':
          return type(args);
        case 'select':
          return select(args);
        case 'press':
          return press(args);
        case 'scroll':
          return scroll(args);
        case 'back':
          return goHistory('back');
        case 'forward':
          return goHistory('forward');
        case 'reload':
          return reload();
        case 'wait':
          return wait(args);
        case 'close':
          return close();
        default:
          throw new Error(`本机能力 browser 不支持动作：${action || '（空）'}`);
      }
    },
    dispose(): void {
      disposed = true;
      const current = session;
      session = null;
      if (current) void terminateSession(current);
    },
  };
}
