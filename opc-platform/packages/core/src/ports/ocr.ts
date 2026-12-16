import type { OcrResult, OcrSettings } from '@opc/shared/ocr';
export interface OcrEngine {
  recognize(bytes: Uint8Array): Promise<OcrResult>;
  dispose(): Promise<void>;
  /**
   * Asset preflight, cheap enough to run per session: `false` means
   * `ocr_image` would fail on its first call, so the tool is not installed.
   * Absent on fakes, which are always usable.
   */
  assetsReady?(): boolean;
  /** 设置 → 运行时: on/off plus the default output shape. */
  settings?(): OcrSettings;
}
