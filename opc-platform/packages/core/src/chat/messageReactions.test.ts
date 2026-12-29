import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { ChatService } from './chatService';
import { openCompanyDatabase } from '../data/companyDatabase';

describe('消息表情和引用持久化', () => {
  it('添加和取消可重复请求，且不唤醒 Router', () => {
    const chat = new ChatService({ agents: [], conversations: [] });
    const conversationId = chat.ensureAssistant();
    const wake = vi.fn();
    const notify = vi.fn();
    chat.onUserMessage = wake;
    const unsubscribe = chat.subscribeMessageUpdates(notify);
    chat.sendMessage({ conversationId, text: '收到' });
    const messageId = chat.getSnapshot().conversations[0]!.messages[0]!.id;
    const input = { conversationId, messageId, emoji: '👍', active: true };
    const first = chat.setReaction(input);
    expect(first.ok).toBe(true);
    expect(chat.setReaction(input)).toEqual(first);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(wake).toHaveBeenCalledTimes(1);
    expect(chat.setReaction({ ...input, active: false })).toMatchObject({
      ok: true,
      message: { reactionVersion: 2 },
    });
    expect(chat.getMessages(conversationId, [messageId])[0]!.reactions).toBeUndefined();
    chat.setReaction({ ...input, active: false });
    expect(notify).toHaveBeenCalledTimes(2);
    unsubscribe();
    chat.setReaction(input);
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it('拒绝错误参数、普通文字、缺失消息和超过上限的表情', () => {
    const chat = new ChatService({ agents: [], conversations: [] });
    const conversationId = chat.ensureAssistant();
    chat.sendMessage({ conversationId, text: '测试' });
    const messageId = chat.getSnapshot().conversations[0]!.messages[0]!.id;
    const input = { conversationId, messageId, emoji: '文字', active: true };
    expect(chat.setReaction(input).ok).toBe(false);
    expect(chat.setReaction({ ...input, messageId: 'missing' }).ok).toBe(false);
    expect(chat.setReaction({ ...input, active: 'true' } as never).ok).toBe(false);
    for (const emoji of ['👍', '👌', '❤️', '😂', '🎉', '🔥', '👀', '🙏', '✅', '🚀', '💡', '🤝']) {
      expect(chat.setReaction({ ...input, emoji }).ok).toBe(true);
    }
    expect(chat.setReaction({ ...input, emoji: '💪' }).ok).toBe(false);
    expect(() => chat.getMessages(conversationId, Array(201).fill(messageId))).toThrow('参数无效');
    expect(chat.getMessages('other-conversation', [messageId])).toEqual([]);
  });

  it('窗口外的旧消息通知其他客户端，重载后保留表情和引用来源', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'opc-message-feedback-'));
    const db = openCompanyDatabase(path.join(dir, 'company.db'));
    try {
      const chat = new ChatService({ agents: [], conversations: [], db });
      const conversationId = chat.ensureAssistant();
      chat.sendMessage({
        conversationId,
        text: '> 原消息\n\n追问',
        quoteMeta: {
          actor: 'assistant',
          messageId: 'source-1',
          sourceLabel: ' Buddy ',
        },
      });
      const messageId = chat.getSnapshot().conversations[0]!.messages[0]!.id;
      for (let i = 0; i < 105; i += 1) chat.sendMessage({ conversationId, text: String(i) });
      const before = chat.getSnapshot();
      expect(before.conversations[0]!.messages.some((message) => message.id === messageId)).toBe(
        false,
      );
      const notify = vi.fn();
      chat.subscribeMessageUpdates(notify);
      expect(
        chat.setReaction({
          conversationId,
          messageId,
          emoji: '❤️',
          active: true,
        }).ok,
      ).toBe(true);
      expect(chat.getSnapshot()).toBe(before);
      expect(notify).toHaveBeenCalledWith(
        expect.objectContaining({
          conversationId,
          message: expect.objectContaining({
            id: messageId,
            reactions: [{ emoji: '❤️', actor: 'user', createdAt: expect.any(Number) }],
          }),
        }),
      );
      const reloaded = new ChatService({ agents: [], conversations: [], db });
      expect(reloaded.getMessages(conversationId, [messageId])[0]).toMatchObject({
        reactionVersion: 1,
        reactions: [{ emoji: '❤️', actor: 'user' }],
        quoteMeta: {
          actor: 'assistant',
          messageId: 'source-1',
          sourceLabel: 'Buddy',
        },
      });
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
