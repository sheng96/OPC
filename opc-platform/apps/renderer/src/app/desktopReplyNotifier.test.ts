import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChatSnapshot, OpcBridge } from '@opc/shared/ipc';
import type { Message } from '@/entities/message/model/types';
import { installDesktopReplyNotifier, sanitizeNotificationPreview } from './desktopReplyNotifier';

function message(id: string, text: string, extra: Partial<Message> = {}): Message {
  return {
    id,
    kind: 'text',
    senderId: 'assistant',
    senderName: '助手',
    timestamp: '10:00',
    text,
    ...extra,
  };
}

function snapshot(messages: Message[]): ChatSnapshot {
  return {
    agents: [],
    conversations: [
      {
        id: 'conv-1',
        title: '对话',
        kind: 'dm',
        lastMessage: '',
        timestamp: '10:00',
        memberIds: ['assistant'],
        messages,
      },
    ],
    hasOlderMessagesByConversation: {},
    typingByConversation: {},
    activityByConversation: {},
  };
}

function setup(focused: boolean) {
  const shown: Array<{ title: string; body: string; conversationId?: string }> = [];
  let clickListener: ((payload: { conversationId?: string }) => void) | undefined;
  const windowStub = {
    opcRemoteLocal: {
      notifications: {
        show: vi.fn(async (input: { title: string; body: string; conversationId?: string }) => {
          shown.push(input);
          return { ok: true };
        }),
        onClick: (listener: (payload: { conversationId?: string }) => void) => {
          clickListener = listener;
          return () => undefined;
        },
      },
    },
    location: { hash: '' },
  };
  vi.stubGlobal('window', windowStub);
  vi.stubGlobal('document', {
    visibilityState: focused ? 'visible' : 'hidden',
    hasFocus: () => focused,
  });
  let emit: ((value: ChatSnapshot) => void) | undefined;
  const bridge = {
    chat: {
      onSnapshot: (listener: (value: ChatSnapshot) => void) => {
        emit = listener;
        return () => {
          emit = undefined;
        };
      },
    },
  } as unknown as OpcBridge;
  const stop = installDesktopReplyNotifier(bridge);
  return {
    shown,
    windowStub,
    push: (value: ChatSnapshot) => emit?.(value),
    click: (payload: { conversationId?: string }) => clickListener?.(payload),
    stop,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('desktopReplyNotifier', () => {
  it('sanitizes markdown into a short single-line preview', () => {
    const long = `# 标题\n\n这是 **重点** 和 [链接](https://example.com)\n${'内容'.repeat(100)}`;
    const preview = sanitizeNotificationPreview(long);
    expect(preview.startsWith('标题 这是 重点 和 链接')).toBe(true);
    expect(preview).not.toContain('**');
    expect(Array.from(preview).length).toBeLessThanOrEqual(120);
  });

  it('notifies on a finalized reply while unfocused and opens the conversation on click', () => {
    const { shown, windowStub, push, click } = setup(false);
    push(snapshot([message('m1', '旧消息')]));
    expect(shown).toHaveLength(0);

    push(snapshot([message('m1', '旧消息'), message('m2', '新回复 **重点**')]));
    expect(shown).toEqual([
      { title: 'Buddy', body: '新回复 重点', conversationId: 'conv-1' },
    ]);

    click({ conversationId: 'conv-1' });
    expect(windowStub.location.hash).toBe('#/chat/conv-1');
  });

  it('notifies once when a streaming reply finishes', () => {
    const { shown, push } = setup(false);
    push(snapshot([]));
    push(snapshot([message('m1', '半截', { streaming: true })]));
    expect(shown).toHaveLength(0);
    push(snapshot([message('m1', '完整回复', { streaming: false })]));
    expect(shown).toEqual([{ title: 'Buddy', body: '完整回复', conversationId: 'conv-1' }]);
    push(snapshot([message('m1', '完整回复', { streaming: false })]));
    expect(shown).toHaveLength(1);
  });

  it('stays silent while the window is focused and throttles bursts', () => {
    const focused = setup(true);
    focused.push(snapshot([]));
    focused.push(snapshot([message('m1', '回复')]));
    expect(focused.shown).toHaveLength(0);
    focused.stop();

    const background = setup(false);
    background.push(snapshot([]));
    background.push(snapshot([message('m1', '第一条回复')]));
    background.push(snapshot([message('m1', '第一条回复'), message('m2', '第二条回复')]));
    expect(background.shown.map((item) => item.body)).toEqual(['第一条回复']);
  });
});
