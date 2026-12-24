import { beforeEach, describe, expect, it } from 'vitest';
import type { ChatSnapshot } from '@opc/shared/ipc';
import {
  clearDiskMedia,
  deleteDiskMedia,
  memoryMediaCacheSize,
  readDiskMedia,
  writeDiskMedia,
} from './mediaDiskCache';
import {
  clearCachedChatSnapshot,
  loadCachedChatSnapshot,
  saveCachedChatSnapshot,
} from './chatSnapshotCache';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function blobOfSize(size: number): Blob {
  return new Blob([new Uint8Array(size)], { type: 'image/png' });
}

describe('mediaDiskCache（无 IndexedDB 时的内存退化实现）', () => {
  beforeEach(async () => {
    await clearDiskMedia();
  });

  it('写入后能按 cacheKey 读回同一份字节，删除后读不到', async () => {
    await writeDiskMedia('att:image:m1:a1', { blob: blobOfSize(32) });

    const hit = await readDiskMedia('att:image:m1:a1');
    expect(hit && 'blob' in hit ? hit.blob.size : -1).toBe(32);

    await deleteDiskMedia('att:image:m1:a1');
    expect(await readDiskMedia('att:image:m1:a1')).toBeNull();
  });

  it('单条超过上限的媒体直接跳过，不占缓存', async () => {
    await writeDiskMedia('big', { blob: blobOfSize(64) }, { maxEntryBytes: 16 });

    expect(await readDiskMedia('big')).toBeNull();
    expect(memoryMediaCacheSize()).toBe(0);
  });

  it('总量超限时按最久未使用淘汰，最近读过的保留', async () => {
    await writeDiskMedia('k1', { blob: blobOfSize(40) }, { maxTotalBytes: 100 });
    await sleep(2);
    await writeDiskMedia('k2', { blob: blobOfSize(40) }, { maxTotalBytes: 100 });
    await sleep(2);
    // 读一次 k1，把它变成最近使用
    await readDiskMedia('k1');
    await sleep(2);
    await writeDiskMedia('k3', { blob: blobOfSize(40) }, { maxTotalBytes: 100 });

    expect(await readDiskMedia('k2')).toBeNull();
    expect(await readDiskMedia('k1')).not.toBeNull();
    expect(await readDiskMedia('k3')).not.toBeNull();
  });
});

describe('chatSnapshotCache', () => {
  const snapshot = {
    agents: [],
    conversations: [],
    hasOlderMessagesByConversation: {},
    typingByConversation: {},
    activityByConversation: {},
  } as unknown as ChatSnapshot;

  beforeEach(async () => {
    await clearCachedChatSnapshot();
  });

  it('同一 hostId 能读回落盘快照与 revision', async () => {
    await saveCachedChatSnapshot({
      hostId: 'h1',
      rev: 7,
      savedAt: 100,
      snapshot,
    });

    const loaded = await loadCachedChatSnapshot('h1');
    expect(loaded?.rev).toBe(7);
    expect(loaded?.snapshot).toEqual(snapshot);
  });

  it('hostId 不匹配时丢弃旧快照，避免显示另一台服务器的会话', async () => {
    await saveCachedChatSnapshot({
      hostId: 'h1',
      rev: 7,
      savedAt: 100,
      snapshot,
    });

    expect(await loadCachedChatSnapshot('h2')).toBeNull();
  });

  it('clear 之后读不到', async () => {
    await saveCachedChatSnapshot({
      hostId: 'h1',
      rev: 7,
      savedAt: 100,
      snapshot,
    });
    await clearCachedChatSnapshot();

    expect(await loadCachedChatSnapshot('h1')).toBeNull();
  });
});
