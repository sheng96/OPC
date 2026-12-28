export { getArtifactLibraryKeys, isLibraryTaskArtifact, extractMarkdownImages } from '@opc/shared';
export * from '@opc/shared/libraryEntries';

const PIN_STORAGE_KEY = 'buddy.desktop.library_pins.v1';
const HIDDEN_STORAGE_KEY = 'buddy.desktop.library_hidden.v1';
const MAX_HIDDEN_KEYS = 2000;

export function readLibraryPins(): string[] {
  try {
    const raw = globalThis.localStorage?.getItem(PIN_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === 'string')
      : [];
  } catch {
    return [];
  }
}

export function writeLibraryPins(keys: readonly string[]): void {
  try {
    globalThis.localStorage?.setItem(PIN_STORAGE_KEY, JSON.stringify(keys));
  } catch {
    // Ignore storage quota / SSR errors.
  }
}

export function readLibraryHiddenKeys(): string[] {
  try {
    const raw = globalThis.localStorage?.getItem(HIDDEN_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === 'string')
      : [];
  } catch {
    return [];
  }
}

export function writeLibraryHiddenKeys(keys: readonly string[]): void {
  try {
    const deduped = Array.from(
      new Set(keys.filter((v): v is string => typeof v === 'string' && v.length > 0)),
    ).slice(-MAX_HIDDEN_KEYS);
    globalThis.localStorage?.setItem(HIDDEN_STORAGE_KEY, JSON.stringify(deduped));
  } catch {
    // Ignore storage quota / SSR errors.
  }
}
