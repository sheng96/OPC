import { describe, expect, it } from 'vitest';
import { ChatService } from '../chat/chatService';
import { CoreRpcRouter } from './coreRpcRouter';

describe('消息反馈 RPC', () => {
  const device = {
    deviceId: 'phone',
    deviceName: 'Phone',
    tier: 'standard' as const,
  };
  function setup() {
    const chat = new ChatService({ agents: [], conversations: [] });
    const conversationId = chat.ensureAssistant();
    const router = new CoreRpcRouter({ chat } as never, []);
    return { chat, router, conversationId };
  }

  it('手机和桌面均可保存引用来源与幂等表情，并由服务端指定参与者', async () => {
    const { chat, router, conversationId } = setup();
    await router.dispatch(
      'chat.sendMessage',
      {
        conversationId,
        text: '> 原消息\n\n追问',
        quoteMeta: {
          actor: 'assistant',
          messageId: ' msg-source ',
          sourceLabel: ' Buddy ',
        },
      },
      device,
    );
    const messageId = chat.getSnapshot().conversations[0]!.messages[0]!.id;
    expect(chat.getMessages(conversationId, [messageId])[0]!.quoteMeta).toEqual({
      actor: 'assistant',
      messageId: 'msg-source',
      sourceLabel: 'Buddy',
    });
    for (const tier of ['standard', 'desktop'] as const) {
      const input = {
        conversationId,
        messageId,
        emoji: '👍',
        active: true,
        actor: 'router',
      };
      await expect(
        router.dispatch('chat.setReaction', input, { ...device, tier }),
      ).resolves.toMatchObject({
        ok: true,
        message: {
          reactionVersion: 1,
          reactions: [{ actor: 'user', emoji: '👍' }],
        },
      });
    }
    await expect(
      router.dispatch('chat.getMessages', { conversationId, messageIds: [messageId] }, device),
    ).resolves.toHaveLength(1);
    await expect(
      router.dispatch(
        'chat.getMessages',
        { conversationId: 'other', messageIds: [messageId] },
        device,
      ),
    ).resolves.toEqual([]);
  });

  it('拒绝不完整的写入和无界查询，兼容没有引用来源的旧客户端', async () => {
    const { chat, router, conversationId } = setup();
    for (const input of [
      {},
      { conversationId, messageId: 'm', emoji: '👍' },
      { conversationId, messageId: 'm', emoji: '👍', active: 'true' },
    ]) {
      await expect(router.dispatch('chat.setReaction', input, device)).rejects.toThrow('参数无效');
    }
    await expect(
      router.dispatch(
        'chat.getMessages',
        { conversationId, messageIds: Array(201).fill('m') },
        device,
      ),
    ).rejects.toThrow('参数无效');
    await router.dispatch(
      'chat.sendMessage',
      {
        conversationId,
        text: '旧客户端消息',
        quoteMeta: { actor: 'invalid', sourceLabel: [] },
      },
      device,
    );
    expect(chat.getSnapshot().conversations[0]!.messages[0]!.quoteMeta).toBeUndefined();
  });
});
