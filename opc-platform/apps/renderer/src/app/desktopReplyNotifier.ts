import type { ChatSnapshot, OpcBridge } from '@opc/shared/ipc';
import type { SystemNotificationAlert } from '@opc/shared/domain';
import type { Message } from '@/entities/message/model/types';
import { assistantName } from '@/entities/company/model/options';
import { useCompany } from '@/entities/company/model/useCompany';
import { loadDesktopNotificationSettings } from '@/shared/notifications/desktopNotificationSettings';
import i18n from '@/shared/i18n';

const PREVIEW_MAX_CHARS = 120;
const REPLY_COOLDOWN_MS = 8_000;
const ERROR_COOLDOWN_MS = 10_000;
const ERROR_SUPPRESSES_REPLY_MS = 10_000;
const SYSTEM_ALERT_DEDUPE_MS = 10 * 60_000;

type DesktopNotificationCategory = 'reply' | 'needsAction' | 'error';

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

function onChatRoute(): boolean {
  return window.location.hash.startsWith('#/chat');
}

/** AI 回复/请示/异常发生时按本地设置发系统通知，点击可唤起窗口并打开对应会话。 */
export function installDesktopReplyNotifier(bridge: OpcBridge): () => void {
  const local = window.opcRemoteLocal?.notifications;
  if (!local) return () => {};

  const seenReplyByConversation = new Map<string, { messageId: string; streaming: boolean }>();
  const seenPhaseByConversation = new Map<string, string>();
  const notifiedMessageIds = new Set<string>();
  const lastSentByCategory = new Map<DesktopNotificationCategory, number>();
  const notifiedAlertIds = new Map<string, number>();
  let hydrated = false;

  const deliver = (
    category: DesktopNotificationCategory,
    conversationId: string | undefined,
    title: string,
    body: string,
  ): boolean => {
    const settings = loadDesktopNotificationSettings();
    if (!settings.enabled) return false;
    if (category === 'reply' && !settings.events.replies) return false;
    if (category === 'needsAction' && !settings.events.needsAction) return false;
    if (category === 'error' && !settings.events.errors) return false;
    const focused = windowActivelyFocused();
    if (settings.when === 'background') {
      if (category === 'reply') {
        if (focused) return false;
      } else if (focused && onChatRoute()) {
        return false;
      }
    }
    const now = Date.now();
    const lastSent = lastSentByCategory.get(category);
    if (category === 'reply') {
      if (lastSent !== undefined && now - lastSent < REPLY_COOLDOWN_MS) return false;
      const lastError = lastSentByCategory.get('error');
      if (lastError !== undefined && now - lastError < ERROR_SUPPRESSES_REPLY_MS) return false;
    }
    if (category === 'error' && lastSent !== undefined && now - lastSent < ERROR_COOLDOWN_MS) {
      return false;
    }
    lastSentByCategory.set(category, now);
    void local.show({
      title,
      body,
      ...(conversationId ? { conversationId } : {}),
      silent: !settings.sound,
      attention: settings.attentionCue,
    });
    return true;
  };

  const onSnapshot = (snapshot: ChatSnapshot) => {
    const firstSnapshot = !hydrated;
    const title = assistantName(useCompany.getState().profile, 'Buddy');
    const settings = loadDesktopNotificationSettings();

    for (const conversation of snapshot.conversations) {
      const reply = lastAssistantReply(snapshot, conversation.id);
      const previousReply = seenReplyByConversation.get(conversation.id);
      if (reply) {
        seenReplyByConversation.set(conversation.id, {
          messageId: reply.id,
          streaming: Boolean(reply.streaming),
        });
      }
      const activity = snapshot.activityByConversation[conversation.id];
      const previousPhase = seenPhaseByConversation.get(conversation.id) ?? 'idle';
      if (activity) seenPhaseByConversation.set(conversation.id, activity.phase);
      if (firstSnapshot) continue;

      const preview = reply ? sanitizeNotificationPreview(replyText(reply)) : '';
      const bodyOrFallback = (fallbackKey: string) =>
        settings.showPreview && preview ? preview : i18n.t(fallbackKey);

      if (reply && !reply.streaming) {
        const finalizedNow =
          !previousReply || previousReply.messageId !== reply.id || previousReply.streaming;
        if (finalizedNow && !notifiedMessageIds.has(reply.id)) {
          notifiedMessageIds.add(reply.id);
          deliver(
            'reply',
            conversation.id,
            title,
            settings.showPreview
              ? preview || i18n.t('settings.notifications.replyFallback')
              : i18n.t('settings.notifications.replyHiddenBody'),
          );
        }
      }

      if (activity?.phase === 'waiting_user' && previousPhase !== 'waiting_user') {
        deliver(
          'needsAction',
          conversation.id,
          i18n.t('settings.notifications.needsActionTitle', { name: title }),
          bodyOrFallback('settings.notifications.needsActionBody'),
        );
      }

      if (activity?.phase === 'error' && previousPhase !== 'error') {
        deliver(
          'error',
          conversation.id,
          i18n.t('settings.notifications.errorTitle', { name: title }),
          bodyOrFallback('settings.notifications.errorBody'),
        );
      }
    }
    hydrated = true;
  };

  const onSystemAlert = (alert: SystemNotificationAlert) => {
    const now = Date.now();
    const previousAt = notifiedAlertIds.get(alert.id);
    if (previousAt !== undefined && now - previousAt < SYSTEM_ALERT_DEDUPE_MS) return;
    const settings = loadDesktopNotificationSettings();
    const name = assistantName(useCompany.getState().profile, 'Buddy');
    const preview = sanitizeNotificationPreview(alert.body || alert.title);
    if (alert.category === 'error') {
      const combined = sanitizeNotificationPreview(
        alert.title && alert.body && alert.title !== alert.body
          ? `${alert.title}: ${alert.body}`
          : alert.body || alert.title,
      );
      const delivered = deliver(
        'error',
        alert.conversationId,
        i18n.t('settings.notifications.errorTitle', { name }),
        settings.showPreview
          ? combined || i18n.t('settings.notifications.errorBody')
          : i18n.t('settings.notifications.errorBody'),
      );
      if (delivered) notifiedAlertIds.set(alert.id, now);
      return;
    }
    if (alert.category === 'needsAction') {
      const delivered = deliver(
        'needsAction',
        alert.conversationId,
        i18n.t('settings.notifications.needsActionTitle', { name }),
        settings.showPreview
          ? preview || i18n.t('settings.notifications.needsActionBody')
          : i18n.t('settings.notifications.needsActionBody'),
      );
      if (delivered) notifiedAlertIds.set(alert.id, now);
      return;
    }
    const delivered = deliver(
      'reply',
      alert.conversationId,
      name,
      settings.showPreview
        ? preview || i18n.t('settings.notifications.replyFallback')
        : i18n.t('settings.notifications.replyHiddenBody'),
    );
    if (delivered) notifiedAlertIds.set(alert.id, now);
  };

  const unsubscribe = bridge.chat.onSnapshot(onSnapshot);
  const unsubscribeAlerts = bridge.systemNotifications?.onAlert(onSystemAlert);
  const stopClick = local.onClick(({ conversationId }) => {
    if (!conversationId) return;
    window.location.hash = `#/chat/${encodeURIComponent(conversationId)}`;
  });
  return () => {
    unsubscribe();
    unsubscribeAlerts?.();
    stopClick();
  };
}
