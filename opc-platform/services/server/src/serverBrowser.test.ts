import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createServerBrowserCapability,
  findBrowserExecutable,
  normalizeBrowserUrl,
  requireBrowserRef,
} from './serverBrowser';

describe('serverBrowser 参数校验', () => {
  it('只允许合法的 http/https 地址', () => {
    expect(normalizeBrowserUrl(' https://example.com/a ')).toBe('https://example.com/a');
    expect(() => normalizeBrowserUrl('ftp://example.com')).toThrow('只允许打开 http:// 或 https:// 网页');
    expect(() => normalizeBrowserUrl('https://user@example.com')).toThrow('网址不能包含账号密码');
    expect(() => normalizeBrowserUrl('not-a-url')).toThrow('网址格式无效');
  });

  it('只接受快照返回的 @eN 编号', () => {
    expect(requireBrowserRef(' e12 ')).toBe('e12');
    expect(() => requireBrowserRef('@e1')).toThrow('元素编号无效');
    expect(() => requireBrowserRef('e1;alert(1)')).toThrow('元素编号无效');
  });

  it('浏览器不存在时给出明确错误', async () => {
    const browser = createServerBrowserCapability({ executablePath: '/definitely-missing-chrome' });
    await expect(
      browser.invoke({ capability: 'browser', action: 'open', args: { url: 'https://example.com' } }),
    ).rejects.toThrow('服务端未安装 Chromium/Chrome');
    browser.dispose();
  });
});

const executable = findBrowserExecutable();
if (process.env.BUDDY_CHROMIUM_PATH?.trim() && !executable) {
  throw new Error('BUDDY_CHROMIUM_PATH 指定的浏览器不存在，无法执行真实浏览器测试');
}
const describeWithBrowser = executable ? describe : describe.skip;

describeWithBrowser('serverBrowser 真实无头浏览器', () => {
  let server: Server;
  let baseUrl = '';

  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url === '/download') {
        res.setHeader('content-type', 'text/plain; charset=utf-8');
        res.setHeader('content-disposition', 'attachment; filename="sample.txt"');
        res.end('hello-download');
        return;
      }
      res.setHeader('content-type', 'text/html; charset=utf-8');
      if (req.url === '/next') {
        res.end('<!doctype html><title>Next Page</title><body><h1>Next</h1></body>');
        return;
      }
      res.end(`<!doctype html>
        <title>Test Page</title>
        <body>
          <input name="q" placeholder="搜索词" onkeydown="if(event.key==='Enter'){document.querySelector('#out').textContent='enter-'+this.value}" />
          <button onclick="document.querySelector('#out').textContent=document.querySelector('input').value">提交</button>
          <button type="button" onmouseover="this.textContent='hovered'" id="hoverbtn">悬停</button>
          <select name="pick" aria-label="选择"><option value="a">选项A</option><option value="b">选项B</option></select>
          <input type="file" aria-label="上传文件" onchange="document.querySelector('#out').textContent='uploaded-'+this.files[0].name" />
          <p id="out"></p>
          <a href="/next">下一页</a>
          <a href="/download" download="sample.txt">下载</a>
          <div style="height:2000px"></div>
        </body>`);
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('无法获取测试服务地址');
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('支持打开、快照、填写、追加、点击、跳转、刷新与关闭', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'buddy-server-browser-'));
    const browser = createServerBrowserCapability({
      executablePath: executable,
      userDataDir: dir,
      // 共享运行器冷启动可能较慢，仅为测试增加启动时间，线上仍使用默认值。
      launchTimeoutMs: 45_000,
      idleTimeoutMs: 0,
    });
    try {
      await expect(browser.invoke({ capability: 'browser', action: 'snapshot' })).rejects.toThrow('浏览器尚未打开');

      const opened = (await browser.invoke({
        capability: 'browser',
        action: 'open',
        args: { url: `${baseUrl}/` },
      })) as { opened: boolean; title: string };
      expect(opened).toMatchObject({ opened: true, title: 'Test Page' });

      const snapshot = (await browser.invoke({ capability: 'browser', action: 'snapshot' })) as {
        title: string;
        elements: Array<{ ref: string; tag: string; label?: string }>;
      };
      expect(snapshot.title).toBe('Test Page');
      const input = snapshot.elements.find((item) => item.tag === 'input');
      const button = snapshot.elements.find((item) => item.tag === 'button');
      expect(input?.ref).toMatch(/^@e\d+$/);
      expect(button?.ref).toMatch(/^@e\d+$/);
      if (!input || !button) throw new Error('页面缺少预期元素');

      await browser.invoke({
        capability: 'browser',
        action: 'fill',
        args: { ref: input.ref.replace(/^@/, ''), value: 'hello' },
      });
      await browser.invoke({
        capability: 'browser',
        action: 'type',
        args: { ref: input.ref.replace(/^@/, ''), text: ' world' },
      });
      await browser.invoke({
        capability: 'browser',
        action: 'click',
        args: { ref: button.ref.replace(/^@/, '') },
      });
      const read = (await browser.invoke({ capability: 'browser', action: 'read' })) as { text: string };
      expect(read.text).toContain('hello world');

      const nextSnapshot = (await browser.invoke({ capability: 'browser', action: 'snapshot' })) as {
        elements: Array<{ ref: string; tag: string; label?: string }>;
      };
      const hoverButton = nextSnapshot.elements.find((item) => item.tag === 'button' && item.label === '悬停');
      const selectElement = nextSnapshot.elements.find((item) => item.tag === 'select');
      const link = nextSnapshot.elements.find((item) => item.tag === 'a');
      expect(hoverButton?.ref).toMatch(/^@e\d+$/);
      expect(selectElement?.ref).toMatch(/^@e\d+$/);
      expect(link?.ref).toMatch(/^@e\d+$/);
      if (!hoverButton || !selectElement || !link) throw new Error('页面缺少预期元素');

      const hovered = (await browser.invoke({
        capability: 'browser',
        action: 'hover',
        args: { ref: hoverButton.ref.replace(/^@/, '') },
      })) as { hovered: string };
      expect(hovered.hovered).toBe(hoverButton.ref);
      expect(
        ((await browser.invoke({ capability: 'browser', action: 'read' })) as { text: string }).text,
      ).toContain('hovered');

      const selected = (await browser.invoke({
        capability: 'browser',
        action: 'select',
        args: { ref: selectElement.ref.replace(/^@/, ''), value: '选项B' },
      })) as { value: string; label: string };
      expect(selected).toMatchObject({ value: 'b', label: '选项B' });

      const pressed = (await browser.invoke({
        capability: 'browser',
        action: 'press',
        args: { key: 'Enter' },
      })) as { pressed: string };
      expect(pressed.pressed).toBe('Enter');
      expect(
        ((await browser.invoke({ capability: 'browser', action: 'read' })) as { text: string }).text,
      ).toContain('enter-hello world');

      const scrolled = (await browser.invoke({
        capability: 'browser',
        action: 'scroll',
        args: { direction: 'down', amount: 500 },
      })) as { scrolled: string; scrollY: number };
      expect(scrolled.scrolled).toBe('down');
      expect(scrolled.scrollY).toBeGreaterThan(0);
      const scrolledTop = (await browser.invoke({
        capability: 'browser',
        action: 'scroll',
        args: { direction: 'top' },
      })) as { scrollY: number };
      expect(scrolledTop.scrollY).toBe(0);

      const waited = (await browser.invoke({
        capability: 'browser',
        action: 'wait',
        args: { ms: 50 },
      })) as { waited: number };
      expect(waited.waited).toBe(50);

      const screenshot = (await browser.invoke({
        capability: 'browser',
        action: 'screenshot',
        args: { annotate: true },
      })) as { imageBase64: string; mimeType: string; annotated: boolean };
      expect(screenshot.mimeType).toBe('image/jpeg');
      expect(screenshot.annotated).toBe(true);
      expect(Buffer.from(screenshot.imageBase64, 'base64').subarray(0, 2).toString('hex')).toBe('ffd8');

      const fullShot = (await browser.invoke({
        capability: 'browser',
        action: 'screenshot',
        args: { fullPage: true },
      })) as { imageBase64: string; fullPage: boolean; height: number };
      expect(fullShot.fullPage).toBe(true);
      expect(fullShot.height).toBeGreaterThan(900);
      expect(fullShot.imageBase64.length).toBeGreaterThan(100);

      await browser.invoke({
        capability: 'browser',
        action: 'click',
        args: { ref: link.ref.replace(/^@/, '') },
      });
      const navigated = (await browser.invoke({ capability: 'browser', action: 'read' })) as {
        title: string;
        text: string;
      };
      expect(navigated.title).toBe('Next Page');
      expect(navigated.text).toContain('Next');

      const wentBack = (await browser.invoke({ capability: 'browser', action: 'back' })) as {
        wentBack: boolean;
        title: string;
      };
      expect(wentBack).toMatchObject({ wentBack: true, title: 'Test Page' });
      const wentForward = (await browser.invoke({ capability: 'browser', action: 'forward' })) as {
        wentForward: boolean;
        title: string;
      };
      expect(wentForward).toMatchObject({ wentForward: true, title: 'Next Page' });

      const reloaded = (await browser.invoke({ capability: 'browser', action: 'reload' })) as {
        reloaded: boolean;
        title: string;
      };
      expect(reloaded).toMatchObject({ reloaded: true, title: 'Next Page' });

      const tabList = (await browser.invoke({ capability: 'browser', action: 'tabs', args: { action: 'list' } })) as {
        tabs: Array<{ index: number; active: boolean }>;
      };
      expect(tabList.tabs).toHaveLength(1);
      await browser.invoke({
        capability: 'browser',
        action: 'tabs',
        args: { action: 'new', url: `${baseUrl}/` },
      });
      const afterNew = (await browser.invoke({ capability: 'browser', action: 'tabs', args: { action: 'list' } })) as {
        tabs: Array<{ index: number; active: boolean; title: string }>;
      };
      expect(afterNew.tabs).toHaveLength(2);
      expect(afterNew.tabs.find((tab) => tab.active)?.title).toBe('Test Page');
      const switchedTab = (await browser.invoke({
        capability: 'browser',
        action: 'tabs',
        args: { action: 'switch', target: '1' },
      })) as { switched: number; title: string };
      expect(switchedTab).toMatchObject({ switched: 1, title: 'Next Page' });
      const closedTab = (await browser.invoke({
        capability: 'browser',
        action: 'tabs',
        args: { action: 'close', target: '2' },
      })) as { state?: string; closed: number };
      expect(closedTab.closed).toBe(2);

      await browser.invoke({ capability: 'browser', action: 'open', args: { url: `${baseUrl}/` } });
      const pageSnapshot = (await browser.invoke({ capability: 'browser', action: 'snapshot' })) as {
        elements: Array<{ ref: string; tag: string; label?: string; type?: string }>;
      };
      const downloadLink = pageSnapshot.elements.find((item) => item.tag === 'a' && item.label === '下载');
      const uploadInput = pageSnapshot.elements.find((item) => item.tag === 'input' && item.type === 'file');
      expect(downloadLink?.ref).toMatch(/^@e\d+$/);
      expect(uploadInput?.ref).toMatch(/^@e\d+$/);
      if (!downloadLink || !uploadInput) throw new Error('页面缺少下载或上传元素');

      const downloaded = (await browser.invoke({
        capability: 'browser',
        action: 'download',
        args: { ref: downloadLink.ref.replace(/^@/, '') },
      })) as { fileName: string; dataBase64: string; size: number };
      expect(downloaded.fileName).toBe('sample.txt');
      expect(Buffer.from(downloaded.dataBase64, 'base64').toString('utf8')).toBe('hello-download');
      expect(downloaded.size).toBe('hello-download'.length);

      const uploaded = (await browser.invoke({
        capability: 'browser',
        action: 'upload',
        args: {
          ref: uploadInput.ref.replace(/^@/, ''),
          fileName: 'upload.txt',
          dataBase64: Buffer.from('upload-content').toString('base64'),
        },
      })) as { uploaded: string };
      expect(uploaded.uploaded).toBe('upload.txt');
      expect(
        ((await browser.invoke({ capability: 'browser', action: 'read' })) as { text: string }).text,
      ).toContain('uploaded-upload.txt');

      await expect(browser.invoke({ capability: 'browser', action: 'close' })).resolves.toEqual({ closed: true });
      await expect(browser.invoke({ capability: 'browser', action: 'snapshot' })).rejects.toThrow('浏览器尚未打开');
    } finally {
      browser.dispose();
      await new Promise((resolve) => setTimeout(resolve, 200));
      try {
        rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 });
      } catch {
        // Chrome 子进程可能仍在退出，临时目录清理失败不应影响测试结论。
      }
    }
  }, 90_000);
});
