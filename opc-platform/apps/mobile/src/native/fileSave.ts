import { Capacitor, registerPlugin } from '@capacitor/core';

export interface NativeFileSaveInput {
  url?: string;
  dataBase64?: string;
  mimeType?: string;
  fileName: string;
}

export interface NativeFileSaveResult {
  ok: boolean;
  cancelled?: boolean;
  error?: string;
}

const BuddyFileSave = registerPlugin<{
  saveFile(input: NativeFileSaveInput): Promise<NativeFileSaveResult>;
}>('BuddyFileSave');

export function supportsNativeFileSave(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export async function saveNativeFile(input: NativeFileSaveInput): Promise<NativeFileSaveResult> {
  try {
    return await BuddyFileSave.saveFile(input);
  } catch {
    return { ok: false, error: 'native_save_unavailable' };
  }
}
