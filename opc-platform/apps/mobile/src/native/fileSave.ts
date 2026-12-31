import { Capacitor, registerPlugin } from '@capacitor/core';

interface FileMetadata {
  mimeType?: string;
  fileName: string;
}

export type NativeFileSaveInput = FileMetadata & ({ url: string } | { blob: Blob });

export interface NativeFileSaveResult {
  ok: boolean;
  destination?: 'downloads' | 'selected';
  cancelled?: boolean;
  error?: string;
}

const CHUNK_BYTES = 192 * 1024;

const BuddyFileSave = registerPlugin<{
  stageChunk(input: {
    fileId?: string;
    offset: number;
    dataBase64: string;
  }): Promise<{ ok: boolean; fileId?: string }>;
  discardFile(input: { fileId: string }): Promise<void>;
  saveFile(
    input: FileMetadata & ({ url: string } | { fileId: string }),
  ): Promise<NativeFileSaveResult>;
}>('BuddyFileSave');

export function supportsNativeFileSave(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== 'string' || !result.includes(',')) {
        reject(new Error('invalid_file_content'));
        return;
      }
      resolve(result.slice(result.indexOf(',') + 1));
    };
    reader.onerror = () => reject(reader.error ?? new Error('file_read_failed'));
    reader.onabort = () => reject(new Error('file_read_aborted'));
    reader.readAsDataURL(blob);
  });
}

export async function saveNativeFile(input: NativeFileSaveInput): Promise<NativeFileSaveResult> {
  let fileId: string | undefined;
  try {
    if ('url' in input) return await BuddyFileSave.saveFile(input);
    const { blob, ...metadata } = input;
    // 空文件也要创建暂存条目，每次只在桥接层保留一小段数据。
    let offset = 0;
    do {
      const chunk = blob.slice(offset, offset + CHUNK_BYTES);
      const result = await BuddyFileSave.stageChunk({
        fileId,
        offset,
        dataBase64: await blobToBase64(chunk),
      });
      if (!result.ok || !result.fileId) return { ok: false, error: 'stage_failed' };
      fileId = result.fileId;
      offset += chunk.size;
    } while (offset < blob.size);
    return await BuddyFileSave.saveFile({ ...metadata, fileId });
  } catch {
    return { ok: false, error: 'native_save_unavailable' };
  } finally {
    if (fileId) await BuddyFileSave.discardFile({ fileId }).catch(() => undefined);
  }
}
