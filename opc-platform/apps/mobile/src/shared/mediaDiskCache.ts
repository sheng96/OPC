import { LOCAL_MEDIA_STORE, indexedDbAvailable, withLocalStore } from './mobileLocalStore';

/**
 * 媒体字节的落盘缓存：冷启动 / WebView 重建后不再重新走 RPC 下载图片。
 *
 * 只缓存小体积媒体（图片、音频），视频继续走流式 URL；总量超限时按最久未使用淘汰。
 */
export const MEDIA_DISK_MAX_TOTAL_BYTES = 150 * 1024 * 1024;
export const MEDIA_DISK_MAX_ENTRY_BYTES = 8 * 1024 * 1024;

export type DiskMediaPayload = { dataUrl: string } | { blob: Blob };

interface MediaRecord {
  key: string;
  dataUrl?: string;
  blob?: Blob;
  bytes: number;
  savedAt: number;
}

/** 测试与无 IndexedDB 环境的退化实现：语义与磁盘一致，只是活在内存里。 */
const memory = new Map<string, MediaRecord>();

function payloadBytes(payload: DiskMediaPayload): number {
  if ('blob' in payload) return payload.blob.size;
  const dataUrl = payload.dataUrl;
  const comma = dataUrl.indexOf(',');
  const body = comma >= 0 ? dataUrl.length - comma - 1 : dataUrl.length;
  return Math.floor((body * 3) / 4);
}

function toPayload(record: MediaRecord | null | undefined): DiskMediaPayload | null {
  if (!record) return null;
  if (record.blob) return { blob: record.blob };
  if (record.dataUrl) return { dataUrl: record.dataUrl };
  return null;
}

export interface DiskMediaLimits {
  maxTotalBytes?: number;
  maxEntryBytes?: number;
}

function memoryPrune(incomingKey: string, incomingBytes: number, maxTotalBytes: number): void {
  let total = incomingBytes;
  for (const [key, record] of memory) {
    if (key === incomingKey) continue;
    total += record.bytes;
  }
  if (total <= maxTotalBytes) return;
  const oldest = [...memory.values()]
    .filter((record) => record.key !== incomingKey)
    .sort((left, right) => left.savedAt - right.savedAt);
  for (const record of oldest) {
    if (total <= maxTotalBytes) break;
    memory.delete(record.key);
    total -= record.bytes;
  }
}

export async function readDiskMedia(key: string): Promise<DiskMediaPayload | null> {
  if (!indexedDbAvailable()) {
    const record = memory.get(key);
    if (!record) return null;
    record.savedAt = Date.now();
    return toPayload(record);
  }
  try {
    return await withLocalStore<DiskMediaPayload | null>(
      LOCAL_MEDIA_STORE,
      'readwrite',
      (store, done) => {
        const request = store.get(key);
        request.onsuccess = () => {
          const record = request.result as MediaRecord | undefined;
          const persistedAt = record?.savedAt ?? 0;
          const payload = toPayload(record);
          if (record && payload) {
            record.savedAt = Date.now();
            store.put(record);
          }
          const fallback = memory.get(key);
          done(fallback && fallback.savedAt > persistedAt ? toPayload(fallback) : payload);
        };
        request.onerror = () => done(null);
      },
    );
  } catch {
    return toPayload(memory.get(key));
  }
}

export async function writeDiskMedia(
  key: string,
  payload: DiskMediaPayload,
  limits: DiskMediaLimits = {},
): Promise<void> {
  const maxTotalBytes = limits.maxTotalBytes ?? MEDIA_DISK_MAX_TOTAL_BYTES;
  const maxEntryBytes = limits.maxEntryBytes ?? MEDIA_DISK_MAX_ENTRY_BYTES;
  const bytes = payloadBytes(payload);
  if (!key || bytes <= 0 || bytes > maxEntryBytes) {
    await deleteDiskMedia(key).catch(() => undefined);
    return;
  }
  const record: MediaRecord = {
    key,
    ...('blob' in payload ? { blob: payload.blob } : { dataUrl: payload.dataUrl }),
    bytes,
    savedAt: Date.now(),
  };
  if (!indexedDbAvailable()) {
    memory.delete(key);
    memoryPrune(key, bytes, maxTotalBytes);
    memory.set(key, record);
    return;
  }
  try {
    await withLocalStore<void>(LOCAL_MEDIA_STORE, 'readwrite', (store, done) => {
      const listRequest = store.getAll();
      listRequest.onsuccess = () => {
        const existing = (listRequest.result as MediaRecord[] | undefined) ?? [];
        let total = bytes;
        for (const entry of existing) {
          if (entry.key === key) continue;
          total += entry.bytes;
        }
        if (total > maxTotalBytes) {
          const oldest = existing
            .filter((entry) => entry.key !== key)
            .sort((left, right) => left.savedAt - right.savedAt);
          for (const entry of oldest) {
            if (total <= maxTotalBytes) break;
            store.delete(entry.key);
            total -= entry.bytes;
          }
        }
        store.put(record);
        done(undefined);
      };
      listRequest.onerror = () => {
        store.put(record);
        done(undefined);
      };
    });
    memory.delete(key);
  } catch {
    // 写盘失败不能影响消息渲染，退回内存缓存。
    memory.delete(key);
    memoryPrune(key, bytes, maxTotalBytes);
    memory.set(key, record);
  }
}

export async function deleteDiskMedia(key: string): Promise<void> {
  memory.delete(key);
  if (!indexedDbAvailable()) return;
  await withLocalStore<void>(LOCAL_MEDIA_STORE, 'readwrite', (store, done) => {
    store.delete(key);
    done(undefined);
  });
}

export async function clearDiskMedia(): Promise<void> {
  memory.clear();
  if (!indexedDbAvailable()) return;
  await withLocalStore<void>(LOCAL_MEDIA_STORE, 'readwrite', (store, done) => {
    store.clear();
    done(undefined);
  });
}

/** 仅测试使用：检查内存退化实现的状态。 */
export function memoryMediaCacheSize(): number {
  return memory.size;
}
