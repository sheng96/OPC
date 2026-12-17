import type { ChatSnapshot, OpcBridge } from '@opc/shared/ipc';
import type { Message } from '@/entities/message/model/types';
import { assistantName } from '@/entities/company/model/options';
import { useCompany } from '@/entities/company/model/useCompany';
import i18n from '@/shared/i18n';

const PREVIEW_MAX_CHARS = 120;
const REPLY_COOLDOWN_MS = 8_000;

export function sanitizeNotificationPreview(raw: string): string {
  const text = raw
    .replace(/```[\s\S]*?```/g, ' [code] ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(?:#{1,6}|>+|\*|-|\d+\.)\s+/gm, '')
    .replace(/[*_~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > PREVIEW_MAX_CHARS
    ? `${text.slice(0, PREVIEW_MAX_CHARS - 1).trimEnd()}…`
    : text;
}

function replyText(message: Message): string {
  if (message.text?.trim()) return message.text;
  return (message.content ?? [])
    .filter((block): block is Extract<typeof block, { type: 'markdown' }> => block.type === 'markdown')
    .map((block) => block.text)
    .join('\n');
}

function lastAssistantReply(snapshot: ChatSnapshot, conversationId: string): Message | undefined {
  const conversation = snapshot.conversations.find((item) => item.id === conversationId);
  if (!conversation) return undefined;
  for (let index = conversation.messages.length - 1; index >= 0; index -= 1) {
    const message = conversation.messages[index]!;
    if (message.kind !== 'text') continue;
    if (message.senderId === 'user' || message.senderId === 'system') continue;
    return message;
  }
  return undefined;
}

function windowActivelyFocused(): boolean {
  return document.visibilityState === 'visible' && document.hasFocus();
}

/** AI 回复完成后在应用处于后台时发系统通知，点击可唤起窗口并打开对应会话。 */
export function installDesktopReplyNotifier(bridge: OpcBridge): () => void {
  const local = window.opcRemoteLocal?.notifications;
  if (!local) return () => {};

  const seenByConversation = new Map<string, { messageId: string; streaming: boolean }>();
  const notifiedMessageIds = new Set<string>();
  let hydrated = false;
  let lastNotifiedAt = 0;

  const onSnapshot = (snapshot: ChatSnapshot) => {
    const firstSnapshot = !hydrated;
    for (const conversation of snapshot.conversations) {
      const reply = lastAssistantReply(snapshot, conversation.id);
      if (!reply) continue;
      const previous = seenByConversation.get(conversation.id);
      seenByConversation.set(conversation.id, {
        messageId: reply.id,
        streaming: Boolean(reply.streaming),
      });
      if (firstSnapshot) continue;
      if (reply.streaming) continue;
      const finalizedNow =
        !previous || previous.messageId !== reply.id || previous.streaming;
      if (!finalizedNow || notifiedMessageIds.has(reply.id)) continue;
      notifiedMessageIds.add(reply.id);
      if (windowActivelyFocused()) continue;
      const now = Date.now();
      if (now - lastNotifiedAt < REPLY_COOLDOWN_MS) continue;
      lastNotifiedAt = now;
      const profile = useCompany.getState().profile;
      const preview = sanitizeNotificationPreview(replyText(reply));
      void local.show({
        title: assistantName(profile, 'Buddy'),
        body: preview || i18n.t('settings.notifications.replyFallback'),
        conversationId: conversation.id,
      });
    }
    hydrated = true;
  };

  const unsubscribe = bridge.chat.onSnapshot(onSnapshot);
  const stopClick = local.onClick(({ conversationId }) => {
    if (!conversationId) return;
    window.location.hash = `#/chat/${encodeURIComponent(conversationId)}`;
  });
  return () => {
    unsubscribe();
    stopClick();
  };
}
