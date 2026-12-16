#!/usr/bin/env node
/** Verify the remote-only desktop package: UI and local shell, never server business modules. */
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractFile, listPackage } from '@electron/asar';

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
function locateUnpackedResources(targetDir, label) {
  if (!existsSync(targetDir)) return undefined;
  const entries = readdirSync(targetDir, { withFileTypes: true });
  const mac = entries.find(entry => entry.isDirectory() && entry.name.endsWith('.app'));
  if (mac) return { resources: join(targetDir, mac.name, 'Contents/Resources'), label, platform: 'darwin' };
  if (entries.some(entry => entry.isFile() && /\.exe$/i.test(entry.name) && !/^uninstall/i.test(entry.name))) return { resources: join(targetDir, 'resources'), label, platform: 'win32' };
  if (['buddy-remote', 'buddy'].some(name => existsSync(join(targetDir, name)))) return { resources: join(targetDir, 'resources'), label, platform: 'linux' };
}

export function verifyUnpackedDirectory(targetDir, label = targetDir) {
  const found = locateUnpackedResources(targetDir, label);
  if (!found) throw new Error(`No unpacked Buddy Remote application found under ${label}`);
  const archive = join(found.resources, 'app.asar');
  const checks = [];
  let files = [];
  try { files = listPackage(archive).map(file => file.split(String.fromCharCode(92)).join('/')).map(file => file.startsWith('/') ? file.slice(1) : file); checks.push(['app.asar', { ok: true, detail: `${files.length} archive entries` }]); }
  catch (error) { checks.push(['app.asar', { ok: false, detail: String(error) }]); }
  const present = new Set(files);
  const required = ['package.json', 'main.cjs', 'preload.cjs', 'ui/index.html'];
  const missing = required.filter(file => !present.has(file));
  checks.push(['client entrypoints', { ok: missing.length === 0, detail: missing.length ? `missing: ${missing.join(', ')}` : required.join(', ') }]);
  let missingAssets = [];
  if (present.has('ui/index.html')) {
    const html = extractFile(archive, join('ui', 'index.html')).toString();
    missingAssets = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(match=>match[1]).filter(url=>url.startsWith('./assets/')).map(url=>posix.join('ui',url)).filter(file=>!present.has(file));
  }
  checks.push(['renderer assets', { ok: missingAssets.length === 0 && files.some(file=>file.startsWith('ui/assets/')), detail: missingAssets.length ? missingAssets.join(', ') : 'compiled renderer assets' }]);
  const backendFiles = files.filter(file => file.startsWith("node_modules/") || file.startsWith("out/main/") || file.includes("packages/core/") || file.endsWith(".node"));
  function nativeFiles(dir) { if (!existsSync(dir)) return []; return readdirSync(dir, { withFileTypes:true }).flatMap(entry => entry.isDirectory() ? nativeFiles(join(dir, entry.name)) : entry.name.endsWith(".node") ? [join(dir,entry.name)] : []); }
  backendFiles.push(...nativeFiles(join(found.resources,"app.asar.unpacked")));
  checks.push(['no backend/native addons', { ok: backendFiles.length === 0, detail: backendFiles.length ? backendFiles.join(', ') : 'remote-only desktop package' }]);
  return { found, checks, failed: checks.filter(([,result])=>!result.ok) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const requested = process.argv.slice(2);
  const release = join(appRoot, 'release/remote-desktop');
  const roots = requested.length ? requested.map(dir=>resolve(appRoot,dir)) : existsSync(release) ? readdirSync(release, { withFileTypes:true }).filter(entry=>entry.isDirectory()).map(entry=>join(release,entry.name)).filter(dir=>locateUnpackedResources(dir,dir)) : [];
  if (!roots.length) throw new Error("Build an unpacked remote client before verification");
  for (const dir of roots) {
    const result=verifyUnpackedDirectory(dir);
    for (const [name,check] of result.checks) process.stdout.write(`${check.ok ? "ok" : "FAIL"} ${name}: ${check.detail}\n`);
    if (result.failed.length) throw new Error("Remote client package verification failed");
  }
}
