import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadPersistedOutbox, persistOutbox, type PendingOutboxItem } from './RemoteContext';

describe('手机发件箱引用持久化', () => {
  let entries: Map<string, string>;
  const item: PendingOutboxItem = {
    clientMessageId: 'client-1',
    hostId: 'host-1',
    conversationId: 'chat-1',
    text: '> 上次的决定\n\n补充一下',
    createdAt: Date.now(),
    status: 'sending',
    quoteMeta: { actor: 'user', messageId: 'source-1', sourceLabel: '自己' },
  };

  beforeEach(() => {
    entries = new Map();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => entries.get(key) ?? null,
      setItem: (key: string, value: string) => entries.set(key, value),
      removeItem: (key: string) => entries.delete(key),
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it('重启后恢复排队状态和引用来源，旧消息仍兼容', () => {
    persistOutbox([item, { ...item, clientMessageId: 'legacy', quoteMeta: undefined }]);
    const restored = loadPersistedOutbox();
    expect(restored[0]).toMatchObject({ ...item, status: 'queued' });
    expect(restored[1]?.quoteMeta).toBeUndefined();
  });

  it('忽略损坏的引用元数据且继续保留正文', () => {
    persistOutbox([{ ...item, quoteMeta: { actor: 'invalid' } as never }]);
    expect(loadPersistedOutbox()[0]).toMatchObject({ text: item.text });
    expect(loadPersistedOutbox()[0]?.quoteMeta).toBeUndefined();
  });
});
