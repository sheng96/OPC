import path from 'node:path';
import { PaddleOcrService } from 'ppu-paddle-ocr';
import { loadImage } from 'ppu-ocv';
import type { OcrLine, OcrResult } from '@opc/shared/ocr';
import type { OcrEngine } from '@opc/core/ports/ocr';
import { assertOcrAssets } from '@opc/core/ocr/assets';
import type { OcrSettingsStore } from '@opc/core/ocr/settings';
import { DEFAULT_OCR_SETTINGS } from '@opc/core/ocr/settings';

const MAX_BYTES = 15 * 1024 * 1024;
const MAX_PIXELS = 40_000_000;
const MAX_SIDE = 12_000;
const IDLE_MS = 5 * 60_000;

export interface NodeOcrEngineOptions {
  assetsDir: string;
  settings?: OcrSettingsStore;
  logger?: (message: string) => void;
  idleMs?: number;
}

/** 服务器端 OCR：模型随服务端分发，经 onnxruntime-node 在本机 CPU 推理，图片不出服务器。 */
export function createNodeOcrEngine(options: NodeOcrEngineOptions): OcrEngine {
  const log = options.logger ?? ((message: string) => console.warn(`[ocr] ${message}`));
  let service: PaddleOcrService | null = null;
  let serviceReady: Promise<PaddleOcrService> | null = null;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let queue: Promise<unknown> = Promise.resolve();
  let disposed = false;

  const clearIdle = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = null;
  };
  const touchIdle = () => {
    clearIdle();
    const idle = options.idleMs ?? IDLE_MS;
    if (idle <= 0) return;
    idleTimer = setTimeout(() => {
      idleTimer = null;
      void release();
    }, idle);
    idleTimer.unref?.();
  };
  const release = async () => {
    clearIdle();
    const current = service;
    service = null;
    serviceReady = null;
    if (current) {
      try {
        await current.destroy();
      } catch (error) {
        log(`释放失败：${error instanceof Error ? error.message : String(error)}`);
      }
    }
  };
  const ensureService = (): Promise<PaddleOcrService> => {
    if (service && serviceReady) return serviceReady;
    assertOcrAssets(options.assetsDir);
    const models = path.join(options.assetsDir, 'models');
    const instance = new PaddleOcrService({
      model: {
        detection: path.join(models, 'PP-OCRv5_mobile_det_infer.onnx'),
        recognition: path.join(models, 'PP-OCRv5_mobile_rec_infer.onnx'),
        charactersDictionary: path.join(models, 'ppocrv5_dict.txt'),
      },
      recognition: { minimumConfidence: 0.5, recBatchSize: 1, strategy: 'per-box' },
      debugging: { verbose: false },
    } as unknown as ConstructorParameters<typeof PaddleOcrService>[0]);
    service = instance;
    serviceReady = instance.initialize().then(
      () => {
        touchIdle();
        return instance;
      },
      (error: unknown) => {
        service = null;
        serviceReady = null;
        throw error instanceof Error ? error : new Error(String(error));
      },
    );
    return serviceReady;
  };

  async function run(bytes: Uint8Array): Promise<OcrResult> {
    if (disposed) throw new Error('OCR 服务已关闭');
    if (bytes.byteLength === 0) throw new Error('图片内容为空');
    if (bytes.byteLength > MAX_BYTES) throw new Error(`图片过大（${formatBytes(bytes.byteLength)}），单张上限 ${formatBytes(MAX_BYTES)}`);
    assertOcrAssets(options.assetsDir);

    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    let width: number;
    let height: number;
    try {
      const image = await loadImage(Buffer.from(buffer));
      width = image.width;
      height = image.height;
    } catch {
      throw new Error('图片无法解码，请确认是 png、jpg、webp、bmp、tiff 或 gif 文件');
    }
    if (width <= 0 || height <= 0) throw new Error('图片尺寸无效');
    if (width > MAX_SIDE || height > MAX_SIDE || width * height > MAX_PIXELS) {
      throw new Error(`图片尺寸过大（${width}×${height}），单边上限 ${MAX_SIDE}px、总像素上限 4000 万`);
    }

    const started = Date.now();
    const instance = await ensureService();
    touchIdle();
    const result = await instance.recognize(buffer, { flatten: false });
    touchIdle();
    const lines: OcrLine[] = result.lines
      .flat()
      .filter((line) => line.text.trim().length > 0)
      .map((line) => ({
        text: line.text,
        box: { x: line.box.x, y: line.box.y, width: line.box.width, height: line.box.height },
        confidence: line.confidence,
      }));
    return {
      text: result.text,
      lines,
      confidence: result.confidence,
      width,
      height,
      engine: 'onnxruntime-node · CPU',
      elapsedMs: Date.now() - started,
    };
  }

  return {
    recognize: (bytes) => {
      const next = queue.then(() => run(bytes), () => run(bytes));
      queue = next.then(() => undefined, () => undefined);
      return next;
    },
    dispose: async () => {
      disposed = true;
      await release();
    },
    assetsReady: () => {
      try {
        assertOcrAssets(options.assetsDir);
        return true;
      } catch {
        return false;
      }
    },
    settings: () => options.settings?.get() ?? DEFAULT_OCR_SETTINGS,
  };
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
  return `${Math.max(1, Math.round(bytes / 1024))}KB`;
}
