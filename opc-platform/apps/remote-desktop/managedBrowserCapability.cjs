const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const { createCdpBrowserCapability } = require('./cdpBrowserCapability.cjs');

function findFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = address && typeof address === 'object' ? address.port : 0;
      server.close(() => {
        if (port > 0) resolve(port);
        else reject(new Error('无法分配浏览器调试端口'));
      });
    });
  });
}

function killChild(child) {
  if (!child) return;
  const signal = (sig) => {
    if (process.platform !== 'win32' && child.pid) {
      try {
        process.kill(-child.pid, sig);
        return;
      } catch {
        // 进程组可能已退出，继续尝试直接结束主进程。
      }
    }
    try {
      child.kill(sig);
    } catch {
      // 进程已退出。
    }
  };
  if (child.exitCode === null) {
    signal('SIGTERM');
    const timer = setTimeout(() => {
      if (child.exitCode === null) signal('SIGKILL');
    }, 1500);
    timer.unref?.();
  }
}

async function waitForVersion(endpoint, child, readStderr, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      const stderr = readStderr().trim();
      throw new Error(`启动本机浏览器失败（退出码 ${child.exitCode}）${stderr ? `：${stderr.slice(-300)}` : ''}`);
    }
    try {
      const response = await fetch(`${endpoint}/json/version`, {
        signal: AbortSignal.timeout(1500),
      });
      if (response.ok) {
        const version = await response.json();
        if (version && typeof version.webSocketDebuggerUrl === 'string') return;
      }
    } catch {
      // 浏览器还在启动，继续轮询。
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`启动本机浏览器超时${readStderr().trim() ? `：${readStderr().trim().slice(-300)}` : ''}`);
}

function createManagedBrowserCapability(options = {}) {
  const executablePath = typeof options.executablePath === 'string' ? options.executablePath.trim() : '';
  if (!executablePath) throw new Error('未找到可用的 Chrome/Edge 可执行文件');
  const profileDir = typeof options.profileDir === 'string' ? options.profileDir : '';
  if (!profileDir) throw new Error('浏览器档案目录不能为空');
  const headless = options.headless === true;
  const inputMode = options.inputMode;
  const sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const launchTimeoutMs = options.launchTimeoutMs ?? 15_000;
  const isRoot = process.platform !== 'win32' && typeof process.getuid === 'function' && process.getuid() === 0;

  let proc = null;
  let cdp = null;
  let launchPromise = null;
  let endpointUrl = '';

  const buildArgs = (port) => [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--disable-sync',
    '--disable-features=Translate',
    '--window-size=1280,900',
    ...(headless ? ['--headless=new', '--disable-gpu', '--disable-dev-shm-usage'] : []),
    ...(isRoot ? ['--no-sandbox'] : []),
    'about:blank',
  ];

  const doLaunch = async () => {
    fs.mkdirSync(profileDir, { recursive: true });
    const port = await findFreePort();
    const endpoint = `http://127.0.0.1:${port}`;
    const child = spawn(executablePath, buildArgs(port), {
      stdio: ['ignore', 'ignore', 'pipe'],
      ...(process.platform !== 'win32' ? { detached: true } : {}),
    });
    let stderr = '';
    child.stderr?.on('data', (chunk) => {
      stderr = (stderr + String(chunk)).slice(-4000);
    });
    try {
      await waitForVersion(endpoint, child, () => stderr, launchTimeoutMs);
    } catch (error) {
      killChild(child);
      throw error;
    }
    const inner = createCdpBrowserCapability({ endpoint, inputMode, sleep });
    proc = child;
    cdp = inner;
    endpointUrl = endpoint;
    child.once('exit', () => {
      if (proc === child) {
        proc = null;
        cdp = null;
        endpointUrl = '';
      }
    });
    return inner;
  };

  const launch = () => {
    if (cdp) return Promise.resolve(cdp);
    if (launchPromise) return launchPromise;
    launchPromise = doLaunch().finally(() => {
      launchPromise = null;
    });
    return launchPromise;
  };

  const quit = async () => {
    const inner = cdp;
    const child = proc;
    cdp = null;
    proc = null;
    endpointUrl = '';
    if (inner) {
      try {
        await inner.quitBrowser?.();
      } catch {
        // 浏览器窗口可能已经由其进程关闭。
      }
    }
    if (child && child.exitCode === null) {
      killChild(child);
      await Promise.race([
        new Promise((resolve) => child.once('exit', () => resolve())),
        sleep(1500),
      ]);
    }
  };

  return {
    classifyClick: async (args) => {
      const inner = await launch();
      return inner.classifyClick(args);
    },
    classifyInput: async (args) => {
      const inner = await launch();
      return inner.classifyInput(args);
    },
    async openWindow() {
      await launch();
      return { ok: true };
    },
    async resetProfile() {
      await quit();
      fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
    },
    async invoke(input) {
      if (input && typeof input === 'object' && input.action === 'close') {
        await quit();
        return { closed: true };
      }
      const inner = await launch();
      return inner.invoke(input);
    },
    stop: quit,
    status() {
      return { running: Boolean(proc), endpoint: endpointUrl, profileDir };
    },
    dispose() {
      void quit();
    },
  };
}

module.exports = { createManagedBrowserCapability, findFreePort };
