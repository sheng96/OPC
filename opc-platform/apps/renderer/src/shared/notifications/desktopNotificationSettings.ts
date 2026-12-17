import type {
  NotificationSettings,
  NotificationSettingsPatch,
} from '@opc/shared/domain';

/**
 * 桌面通知设置只保存在本机客户端（renderer localStorage），不上传服务端：
 * 通知能力取决于当前这台电脑的窗口焦点和系统权限。
 */
const STORAGE_KEY = 'desktop-notification-settings.v1';

export const DEFAULT_DESKTOP_NOTIFICATION_SETTINGS: NotificationSettings = {
  enabled: true,
  when: 'background',
  sound: true,
  showPreview: true,
  attentionCue: true,
  events: {
    needsAction: true,
    replies: true,
    errors: true,
  },
};

function cloneSettings(settings: NotificationSettings): NotificationSettings {
  return { ...settings, events: { ...settings.events } };
}

export function sanitizeDesktopNotificationSettings(
  raw: unknown,
  base: NotificationSettings = DEFAULT_DESKTOP_NOTIFICATION_SETTINGS,
): NotificationSettings {
  if (typeof raw !== 'object' || raw === null) return cloneSettings(base);
  const input = raw as NotificationSettingsPatch;
  const rawEvents =
    typeof input.events === 'object' && input.events !== null ? input.events : undefined;
  return {
    enabled: typeof input.enabled === 'boolean' ? input.enabled : base.enabled,
    when: input.when === 'always' || input.when === 'background' ? input.when : base.when,
    sound: typeof input.sound === 'boolean' ? input.sound : base.sound,
    showPreview: typeof input.showPreview === 'boolean' ? input.showPreview : base.showPreview,
    attentionCue:
      typeof input.attentionCue === 'boolean' ? input.attentionCue : base.attentionCue,
    events: {
      needsAction:
        typeof rawEvents?.needsAction === 'boolean'
          ? rawEvents.needsAction
          : base.events.needsAction,
      replies:
        typeof rawEvents?.replies === 'boolean' ? rawEvents.replies : base.events.replies,
      errors:
        typeof rawEvents?.errors === 'boolean' ? rawEvents.errors : base.events.errors,
    },
  };
}

export function loadDesktopNotificationSettings(): NotificationSettings {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (!raw) return cloneSettings(DEFAULT_DESKTOP_NOTIFICATION_SETTINGS);
    return sanitizeDesktopNotificationSettings(JSON.parse(raw));
  } catch {
    return cloneSettings(DEFAULT_DESKTOP_NOTIFICATION_SETTINGS);
  }
}

export function saveDesktopNotificationSettings(
  patch: NotificationSettingsPatch,
  base: NotificationSettings = loadDesktopNotificationSettings(),
): NotificationSettings {
  const next = sanitizeDesktopNotificationSettings(patch, base);
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // 存储不可用时仍返回合并后的设置，避免影响当前会话内使用。
  }
  return next;
}
