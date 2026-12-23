import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChatSnapshot, OpcBridge } from '@opc/shared/ipc';
import type { SystemNotificationAlert } from '@opc/shared/domain';
import type { Message } from '@/entities/message/model/types';
import { installDesktopReplyNotifier, sanitizeNotificationPreview } from './desktopReplyNotifier';
import { saveDesktopNotificationSettings } from '@/shared/notifications/desktopNotificationSettings';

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
  const shown: Array<{
    title: string;
    body: string;
    conversationId?: string;
    silent?: boolean;
    attention?: boolean;
  }> = [];
  let clickListener: ((payload: { conversationId?: string }) => void) | undefined;
  const windowStub = {
    opcRemoteLocal: {
      notifications: {
        show: vi.fn(async (input: (typeof shown)[number]) => {
          shown.push(input);
          return { ok: true };
        }),
        onClick: (listener: (payload: { conversationId?: string }) => void) => {
          clickListener = listener;
          return () => undefined;
        },
      },
    },
    location: { hash: '#/settings' },
  };
  vi.stubGlobal('window', windowStub);
  vi.stubGlobal('document', {
    visibilityState: focused ? 'visible' : 'hidden',
    hasFocus: () => focused,
  });
  let emit: ((value: ChatSnapshot) => void) | undefined;
  let emitAlert: ((alert: SystemNotificationAlert) => void) | undefined;
  const bridge = {
    chat: {
      onSnapshot: (listener: (value: ChatSnapshot) => void) => {
        emit = listener;
        return () => {
          emit = undefined;
        };
      },
    },
    systemNotifications: {
      onAlert: (listener: (alert: SystemNotificationAlert) => void) => {
        emitAlert = listener;
        return () => {
          emitAlert = undefined;
        };
      },
    },
  } as unknown as OpcBridge;
  const stop = installDesktopReplyNotifier(bridge);
  return {
    shown,
    windowStub,
    push: (value: ChatSnapshot) => emit?.(value),
    pushAlert: (alert: SystemNotificationAlert) => emitAlert?.(alert),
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
      { title: 'Buddy', body: '新回复 重点', conversationId: 'conv-1', silent: false, attention: true },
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
    expect(shown).toEqual([
      { title: 'Buddy', body: '完整回复', conversationId: 'conv-1', silent: false, attention: true },
    ]);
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

  it('honors local desktop notification settings', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    });

    saveDesktopNotificationSettings({ showPreview: false, sound: false });
    const hidden = setup(false);
    hidden.push(snapshot([]));
    hidden.push(snapshot([message('m1', '不应该展示正文')]));
    expect(hidden.shown).toHaveLength(1);
    expect(hidden.shown[0]?.body).not.toContain('不应该展示正文');
    expect(hidden.shown[0]?.silent).toBe(true);
    hidden.stop();

    saveDesktopNotificationSettings({ events: { replies: false } });
    const muted = setup(false);
    muted.push(snapshot([]));
    muted.push(snapshot([message('m2', '静音回复')]));
    expect(muted.shown).toHaveLength(0);
    muted.stop();

    saveDesktopNotificationSettings({ events: { replies: true }, when: 'always', showPreview: true });
    const always = setup(true);
    always.push(snapshot([]));
    always.push(snapshot([message('m3', '前台也提醒')]));
    expect(always.shown.map((item) => item.body)).toEqual(['前台也提醒']);
  });

  it('notifies when the assistant starts waiting for confirmation or errors out', () => {
    const { shown, push } = setup(false);
    push(snapshot([]));
    const waiting: ChatSnapshot = {
      ...snapshot([]),
      activityByConversation: {
        'conv-1': { phase: 'waiting_user', updatedAt: 1 },
      },
    };
    push(waiting);
    expect(shown).toHaveLength(1);
    expect(shown[0]?.title).toContain('需要你的确认');

    const errored: ChatSnapshot = {
      ...snapshot([]),
      activityByConversation: {
        'conv-1': { phase: 'error', updatedAt: 2 },
      },
    };
    push(errored);
    expect(shown).toHaveLength(2);
    expect(shown[1]?.title).toContain('任务异常');
  });

  it('notifies for server system alerts, dedupes repeated ids, and opens the conversation on click', () => {
    const { shown, windowStub, pushAlert, click } = setup(false);
    const watchdog: SystemNotificationAlert = {
      id: 'watchdog:task-1',
      source: 'watchdog',
      category: 'error',
      title: '整理资料',
      body: '任务连续失败',
      conversationId: 'conv-1',
      createdAt: 1,
    };
    pushAlert(watchdog);
    expect(shown).toHaveLength(1);
    expect(shown[0]?.title).toContain('任务异常');
    expect(shown[0]?.body).toContain('整理资料');
    expect(shown[0]?.conversationId).toBe('conv-1');

    pushAlert({ ...watchdog, createdAt: 2 });
    expect(shown).toHaveLength(1);

    pushAlert({
      id: 'realtime:flow-1:100',
      source: 'realtime',
      category: 'needsAction',
      title: '价格告警',
      body: '价格低于阈值',
      conversationId: 'conv-1',
      createdAt: 3,
    });
    expect(shown).toHaveLength(2);
    expect(shown[1]?.title).toContain('需要你的确认');
    expect(shown[1]?.body).toBe('价格低于阈值');

    click({ conversationId: shown[1]?.conversationId });
    expect(windowStub.location.hash).toBe('#/chat/conv-1');
  });
});
