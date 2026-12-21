import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createNodeOcrEngine } from './ocrEngine';

describe('server OCR engine asset gate', () => {
  it('reports unavailable and rejects recognition before decoding when models are missing', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'buddy-ocr-missing-'));
    const engine = createNodeOcrEngine({ assetsDir: dir });
    try {
      expect(engine.assetsReady?.()).toBe(false);
      await expect(engine.recognize(new Uint8Array([1, 2, 3]))).rejects.toThrow(/OCR 资源不完整/);
      await expect(engine.recognize(new Uint8Array())).rejects.toThrow(/图片内容为空/);
    } finally {
      await engine.dispose();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
