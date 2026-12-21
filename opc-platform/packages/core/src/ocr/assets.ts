import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { BundledRuntime } from '@opc/shared/domain';

export const OCR_MODEL_FILES = {
  detection: 'PP-OCRv5_mobile_det_infer.onnx',
  recognition: 'PP-OCRv5_mobile_rec_infer.onnx',
  dictionary: 'ppocrv5_dict.txt',
} as const;

interface OcrManifest {
  version?: string;
  models?: Record<string, { file?: string; bytes?: number; sha256?: string }>;
}

interface Expectation {
  file: string;
  expectedBytes?: number;
  sha256?: string;
}

export interface OcrAssetReport {
  state: 'ok' | 'incomplete';
  missing: string[];
  wrongSize: string[];
}

export function assertOcrAssets(root: string): void {
  const report = inspectOcrAssets(root);
  const parts: string[] = [];
  if (report.missing.length > 0) parts.push(`缺失 ${report.missing.join('、')}`);
  if (report.wrongSize.length > 0) parts.push(`大小不符 ${report.wrongSize.join('、')}`);
  if (parts.length === 0) return;
  throw new Error(
    `OCR 资源不完整：${parts.join('；')}。运行 \`node scripts/fetch-ocr-assets.mjs\` 后重试；服务器部署请确认镜像已包含 resources/ocr。`,
  );
}

export function inspectOcrAssets(root: string): OcrAssetReport {
  const missing: string[] = [];
  const wrongSize: string[] = [];
  for (const expectation of expectationsOf(root)) {
    const problem = checkAsset(root, expectation);
    if (problem === 'missing') missing.push(expectation.file);
    if (problem === 'size') wrongSize.push(expectation.file);
  }
  return { state: missing.length + wrongSize.length > 0 ? 'incomplete' : 'ok', missing, wrongSize };
}

export async function inspectOcrRuntime(root: string): Promise<BundledRuntime> {
  const manifest = readManifest(root);
  let broken = 0;
  let missing = false;
  for (const expectation of expectationsOf(root)) {
    if (checkAsset(root, expectation)) {
      broken += 1;
      missing = true;
      continue;
    }
    if (expectation.sha256) {
      const digest = await sha256Of(path.join(root, expectation.file));
      if (digest !== expectation.sha256) broken += 1;
    }
  }
  return {
    id: 'ppocrv5',
    name: 'PP-OCRv5',
    engine: 'onnxruntime-node · CPU',
    version: manifest?.version ?? 'ppocrv5-mobile',
    state: broken === 0 ? 'ok' : missing ? 'incomplete' : 'corrupt',
    broken,
  };
}

function expectationsOf(root: string): Expectation[] {
  const manifest = readManifest(root);
  const list: Expectation[] = [];
  for (const [id, fallback] of Object.entries(OCR_MODEL_FILES)) {
    const entry = manifest?.models?.[id];
    list.push({
      file: path.posix.join('models', entry?.file ?? fallback),
      ...(entry?.bytes !== undefined ? { expectedBytes: entry.bytes } : {}),
      ...(entry?.sha256 ? { sha256: entry.sha256 } : {}),
    });
  }
  return list;
}

function checkAsset(root: string, expectation: Expectation): 'missing' | 'size' | null {
  const target = path.join(root, expectation.file);
  if (!existsSync(target)) return 'missing';
  const bytes = statSync(target).size;
  if (expectation.expectedBytes !== undefined && bytes !== expectation.expectedBytes) return 'size';
  return null;
}

async function sha256Of(file: string): Promise<string> {
  try {
    return createHash('sha256').update(await readFile(file)).digest('hex');
  } catch {
    return '';
  }
}

function readManifest(root: string): OcrManifest | null {
  const file = path.join(root, 'manifest.json');
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as OcrManifest;
  } catch {
    return null;
  }
}
