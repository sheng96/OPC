import { spawn } from 'node:child_process';
import { access } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(here, '../..');
const entry = resolve(here, 'dist/main.cjs');
if (process.argv.includes('--build')) await import(pathToFileURL(resolve(here, 'build.mjs')).href);
try { await access(entry); } catch { throw new Error('Buddy Remote 尚未构建。请先执行 pnpm build，或执行 pnpm dev 构建并启动。'); }
const electron = createRequire(import.meta.url)('electron');
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const args = process.argv.slice(2).filter(arg => arg !== '--build');
// The sole desktop entry; never start apps/main or rebuild backend modules for Electron ABI.
const child = spawn(electron, [resolve(here, 'dist'), ...args], { cwd: root, env, stdio: 'inherit', windowsHide: false });
const forward = signal => { if (!child.killed) child.kill(signal); };
const onInterrupt = () => forward('SIGINT'); const onTerminate = () => forward('SIGTERM');
process.on('SIGINT', onInterrupt); process.on('SIGTERM', onTerminate);
try {
  const code = await new Promise((resolveCode, reject) => { child.once('error', reject); child.once('exit', (code, signal) => { if (signal) reject(new Error(`Buddy Remote exited with signal ${signal}`)); else resolveCode(code ?? 1); }); });
  process.exitCode = code;
} finally { process.off('SIGINT', onInterrupt); process.off('SIGTERM', onTerminate); }
