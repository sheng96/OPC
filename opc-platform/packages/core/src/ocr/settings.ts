import type { OcrSettings } from '@opc/shared/ocr';
import type { CompanyDatabase } from '../data/companyDatabase';

const KEY = 'ocr';

/** 默认开启：随服务器分发模型，开箱即可读图；模型缺失时由 assetsReady 兜底。 */
export const DEFAULT_OCR_SETTINGS: OcrSettings = { enabled: true, detail: 'text' };

export class OcrSettingsStore {
  constructor(private readonly db: CompanyDatabase) {}

  get = (): OcrSettings => {
    const row = this.db.prepare('SELECT value FROM app_setting WHERE key = ?').get(KEY) as
      | { value: string }
      | undefined;
    if (!row) return { ...DEFAULT_OCR_SETTINGS };
    try {
      const parsed = JSON.parse(row.value) as Partial<OcrSettings>;
      return {
        enabled: parsed.enabled !== false,
        detail: parsed.detail === 'lines' ? 'lines' : 'text',
      };
    } catch {
      return { ...DEFAULT_OCR_SETTINGS };
    }
  };

  set = (next: OcrSettings): OcrSettings => {
    const clean: OcrSettings = {
      enabled: next.enabled !== false,
      detail: next.detail === 'lines' ? 'lines' : 'text',
    };
    this.db
      .prepare(
        `INSERT INTO app_setting (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(KEY, JSON.stringify(clean), Date.now());
    return clean;
  };
}
