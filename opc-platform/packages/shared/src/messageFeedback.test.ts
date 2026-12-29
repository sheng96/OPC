import { describe, expect, it } from 'vitest';
import type { Message } from './domain';
import { mergeMessageReactionUpdate } from './reactions';
import { normalizeMessageQuoteMeta } from './quotes';

describe('跨端消息反馈一致性', () => {
  const message: Message = {
    id: 'm1',
    kind: 'text',
    senderId: 'user',
    senderName: '我',
    timestamp: '10:00',
    text: '最新正文',
    reactionVersion: 2,
    reactions: [{ emoji: '👍', actor: 'user', createdAt: 1 }],
  };

  it('忽略晚到的表情回执，且不覆盖正文、附件等其他字段', () => {
    expect(mergeMessageReactionUpdate(message, { ...message, reactionVersion: 1 })).toBe(message);
    expect(
      mergeMessageReactionUpdate(message, {
        ...message,
        id: 'other',
        reactionVersion: 3,
      }),
    ).toBe(message);
    expect(
      mergeMessageReactionUpdate(message, {
        ...message,
        text: '旧正文',
        reactionVersion: 3,
        reactions: [],
      }),
    ).toEqual({ ...message, reactionVersion: 3, reactions: undefined });
  });

  it('规范化引用元数据，忽略错误类型并限制展示字段长度', () => {
    expect(
      normalizeMessageQuoteMeta({
        actor: 'user',
        messageId: ' source ',
        sourceLabel: ' Me ',
      }),
    ).toEqual({ actor: 'user', messageId: 'source', sourceLabel: 'Me' });
    expect(
      normalizeMessageQuoteMeta({
        actor: 'assistant',
        sourceLabel: 5,
        messageId: [],
      }),
    ).toEqual({ actor: 'assistant' });
    expect(normalizeMessageQuoteMeta({ actor: 'invalid' })).toBeUndefined();
    expect(normalizeMessageQuoteMeta([])).toBeUndefined();
    expect(
      normalizeMessageQuoteMeta({
        actor: 'agent',
        sourceLabel: 'x'.repeat(100),
        messageId: 'y'.repeat(200),
      }),
    ).toEqual({
      actor: 'agent',
      sourceLabel: 'x'.repeat(80),
      messageId: 'y'.repeat(120),
    });
  });
});
