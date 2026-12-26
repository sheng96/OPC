import type { ChatSnapshot } from '@opc/shared/ipc';
import {
  LOCAL_KV_STORE,
  deleteLocalValue,
  indexedDbAvailable,
  readLocalValue,
  writeLocalValue,
} from './mobileLocalStore';

/**
 * 聊天快照落盘：页面重建后先渲染上次内容，再用 `chat.getSnapshot({ knownRev })`
 * 做增量对齐，避免每次冷启动都拉一份全量快照。
 */
const SNAPSHOT_KEY = 'chat-snapshot-v1';

export interface CachedChatSnapshot {
  hostId: string;
  rev: number;
  revisionEpoch?: string;
  savedAt: number;
  snapshot: ChatSnapshot;
}

let memoryFallback: CachedChatSnapshot | null = null;

export async function saveCachedChatSnapshot(entry: CachedChatSnapshot): Promise<void> {
  if (!indexedDbAvailable()) {
    memoryFallback = entry;
    return;
  }
  try {
    await writeLocalValue(LOCAL_KV_STORE, SNAPSHOT_KEY, entry);
  } catch {
    memoryFallback = entry;
  }
}

export async function loadCachedChatSnapshot(hostId: string): Promise<CachedChatSnapshot | null> {
  let entry: CachedChatSnapshot | null;
  if (!indexedDbAvailable()) {
    entry = memoryFallback;
  } else {
    try {
      entry = await readLocalValue<CachedChatSnapshot>(LOCAL_KV_STORE, SNAPSHOT_KEY);
    } catch {
      entry = memoryFallback;
    }
  }
  if (!entry || !entry.snapshot || typeof entry.rev !== 'number') return null;
  // 换了服务器后旧快照必须丢弃，否则会把别的机器的会话显示出来。
  if (entry.hostId !== hostId) return null;
  return entry;
}

export async function clearCachedChatSnapshot(): Promise<void> {
  memoryFallback = null;
  if (!indexedDbAvailable()) return;
  try {
    await deleteLocalValue(LOCAL_KV_STORE, SNAPSHOT_KEY);
  } catch {
    // 清不掉旧快照不影响主流程；下次 hostId 不匹配时同样会被忽略。
  }
}
