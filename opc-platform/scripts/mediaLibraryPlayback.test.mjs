import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { it } from 'vitest';
import { findBrowserExecutable } from '../services/server/src/serverBrowser';

let hasFfmpeg = false;
try {
  execFileSync(process.env.BUDDY_FFMPEG_PATH?.trim() || 'ffmpeg', ['-version'], { windowsHide: true, stdio: 'ignore' });
  hasFfmpeg = true;
} catch { /* 缺少可选工具时保留纯逻辑测试。 */ }

it.skipIf(!findBrowserExecutable() || !hasFfmpeg)('真实浏览器验证独立封面、并发限制、直连停滞回退、中继播放及地址过期恢复', async () => {
  // 独立进程隔离浏览器连接与测试运行器的模块环境。
  await promisify(execFile)(process.execPath, ['scripts/fixtures/mediaLibraryPlaybackRunner.mjs'], {
    cwd: process.cwd(), windowsHide: true, timeout: 180000,
  });
}, 190000);
