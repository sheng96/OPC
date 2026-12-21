#!/usr/bin/env node
/**
 * 下载服务端 OCR 所需的 PP-OCRv5 mobile 模型到 resources/ocr/models。
 * 仅模型文件进入服务器资源，Node 端使用 onnxruntime-node，不再复制 Web 版 ORT。
 *
 *   node scripts/fetch-ocr-assets.mjs          # 下载缺失或校验不符的模型
 *   node scripts/fetch-ocr-assets.mjs --check  # 只校验，不下载
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REEXEC_MARKER, decideRoute, proxyEnvironment } from './ocr-proxy.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ocrRoot = join(root, 'resources', 'ocr');
const modelsDir = join(ocrRoot, 'models');
const manifestPath = join(ocrRoot, 'manifest.json');
const MODEL_VERSION = 'ppocrv5-mobile';
const MODELS = [
  {
    id: 'detection',
    file: 'PP-OCRv5_mobile_det_infer.onnx',
    bytes: 4748769,
    sha256: 'd7fe3ea74652890722c0f4d02458b7261d9f5ae6c92904d05707c9eb155c7924',
    path: 'detection/PP-OCRv5_mobile_det_infer.onnx',
  },
  {
    id: 'recognition',
    file: 'PP-OCRv5_mobile_rec_infer.onnx',
    bytes: 16559278,
    sha256: 'd253c3cbee6e507828a5271a30ab0ec8ae7c2a99d0cc8e6f844fe380809d22b3',
    path: 'recognition/PP-OCRv5_mobile_rec_infer.onnx',
  },
  {
    id: 'dictionary',
    file: 'ppocrv5_dict.txt',
    bytes: 74014,
    sha256: '9dfc80c50b6cb07399a47a7cf25d11db475fb4ad0e1fc96b2eff6467c8166ff3',
    path: 'recognition/ppocrv5_dict.txt',
  },
];
const OFFICIAL_BASES = [
  'https://huggingface.co/snowfluke/ppu-paddle-ocr-models/resolve/main',
  'https://github.com/PT-Perkasa-Pilar-Utama/ppu-paddle-ocr-models/raw/main',
];
const MIRROR_BASES = ['https://hf-mirror.com/snowfluke/ppu-paddle-ocr-models/resolve/main'];
const MODEL_BASES = process.env.OCR_MODEL_MIRROR === '0' ? OFFICIAL_BASES : [...MIRROR_BASES, ...OFFICIAL_BASES];
const checkOnly = process.argv.includes('--check');
const REDIRECT_CODES = new Set([301, 302, 303, 307, 308]);
const MAX_HOPS = 5;
const ATTEMPTS_PER_BASE = 3;

function useProxyIfNeeded() {
  if (checkOnly || process.env[REEXEC_MARKER]) return;
  const { route } = decideRoute({ system: null });
  if (!route) return;
  if (!process.allowedNodeEnvironmentFlags.has('--use-env-proxy')) {
    process.stderr.write('[ocr] 当前 Node 不支持 --use-env-proxy，模型下载将直连。\n');
    return;
  }
  if (/^socks/i.test(route.url)) {
    process.stderr.write('[ocr] Node 内置 fetch 不支持 SOCKS 代理，请改用 HTTP 代理的 HTTPS_PROXY。\n');
    return;
  }
  const child = spawnSync(
    process.execPath,
    ['--use-env-proxy', fileURLToPath(import.meta.url), ...process.argv.slice(2)],
    { stdio: 'inherit', env: { ...process.env, ...proxyEnvironment(route), [REEXEC_MARKER]: '1' } },
  );
  process.exit(child.status ?? 1);
}

useProxyIfNeeded();

function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function matches(file, expected) {
  return existsSync(file) && statSync(file).size === expected.bytes && sha256(file) === expected.sha256;
}

async function download(url, target) {
  let current = url;
  for (let hop = 0; hop <= MAX_HOPS; hop += 1) {
    let response;
    try {
      response = await fetch(current, { redirect: 'manual' });
    } catch (error) {
      const cause = error instanceof Error ? (error.cause?.message ?? error.message) : String(error);
      throw new Error(`${new URL(current).host}：${cause}`, { cause: error });
    }
    if (REDIRECT_CODES.has(response.status)) {
      const location = response.headers.get('location');
      if (!location) throw new Error(`${response.status} 但没有 Location`);
      await response.body?.cancel().catch(() => undefined);
      current = new URL(location, current).toString();
      continue;
    }
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
    const buffer = Buffer.from(await response.arrayBuffer());
    const temp = `${target}.part`;
    writeFileSync(temp, buffer);
    renameSync(temp, target);
    return;
  }
  throw new Error(`跳转超过 ${MAX_HOPS} 次：${new URL(url).host}`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function ensureModel(model) {
  const target = join(modelsDir, model.file);
  if (matches(target, model)) return 'cached';
  for (const base of MODEL_BASES) {
    for (let attempt = 1; attempt <= ATTEMPTS_PER_BASE; attempt += 1) {
      try {
        const url = `${base}/${model.path}`;
        process.stdout.write(`[ocr] 下载 ${model.file}（${new URL(url).host}，第 ${attempt} 次）\n`);
        await download(url, target);
        if (!matches(target, model)) throw new Error(`校验失败（期望 ${model.sha256}）`);
        return 'downloaded';
      } catch (error) {
        process.stderr.write(`[ocr] ${model.file}: ${error instanceof Error ? error.message : error}\n`);
        if (attempt < ATTEMPTS_PER_BASE) await sleep(attempt * 1000);
      }
    }
  }
  throw new Error(`无法获取 ${model.file}`);
}

function writeManifest() {
  const manifest = {
    version: MODEL_VERSION,
    engine: 'onnxruntime-node',
    models: Object.fromEntries(MODELS.map((model) => [model.id, { file: model.file, bytes: model.bytes, sha256: model.sha256 }])),
  };
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
}

function missingModels() {
  return MODELS.filter((model) => !matches(join(modelsDir, model.file), model)).map((model) => model.file);
}

async function main() {
  mkdirSync(modelsDir, { recursive: true });
  const problems = missingModels();
  if (checkOnly) {
    if (problems.length > 0) throw new Error(`OCR 资源不完整：${problems.join('、')}\n运行 \`node scripts/fetch-ocr-assets.mjs\` 补齐。`);
    process.stdout.write('[ocr] assets ok\n');
    return;
  }
  if (problems.length === 0) {
    writeManifest();
    process.stdout.write('[ocr] assets cached\n');
    return;
  }
  const outcome = {};
  for (const model of MODELS) {
    if (!problems.includes(model.file)) { outcome[model.id] = 'cached'; continue; }
    try {
      outcome[model.id] = await ensureModel(model);
    } catch (error) {
      process.stderr.write(`[ocr] 跳过 ${model.file}：${error instanceof Error ? error.message : error}\n`);
    }
  }
  if (missingModels().length === 0) writeManifest();
  process.stdout.write(`[ocr] ${JSON.stringify(outcome)}\n`);
  if (missingModels().length > 0) process.exitCode = 1;
}

main().catch((error) => {
  process.stderr.write(`[ocr] ${error instanceof Error ? error.message : error}\n`);
  process.exitCode = 1;
});
