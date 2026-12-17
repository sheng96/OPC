import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_DESKTOP_NOTIFICATION_SETTINGS,
  loadDesktopNotificationSettings,
  sanitizeDesktopNotificationSettings,
  saveDesktopNotificationSettings,
} from './desktopNotificationSettings';

function stubStorage(initial?: string) {
  const store = new Map<string, string>();
  if (initial !== undefined) store.set('desktop-notification-settings.v1', initial);
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
  });
  return store;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('desktopNotificationSettings', () => {
  it('falls back to safe defaults when storage is empty or corrupt', () => {
    stubStorage();
    expect(loadDesktopNotificationSettings()).toEqual(DEFAULT_DESKTOP_NOTIFICATION_SETTINGS);
    stubStorage('{broken');
    expect(loadDesktopNotificationSettings()).toEqual(DEFAULT_DESKTOP_NOTIFICATION_SETTINGS);
  });

  it('sanitizes untrusted fields and merges partial patches locally', () => {
    expect(
      sanitizeDesktopNotificationSettings({
        enabled: 'yes',
        when: 'sometimes',
        events: { replies: false },
      }),
    ).toEqual({
      ...DEFAULT_DESKTOP_NOTIFICATION_SETTINGS,
      events: { ...DEFAULT_DESKTOP_NOTIFICATION_SETTINGS.events, replies: false },
    });

    const store = stubStorage();
    saveDesktopNotificationSettings({ enabled: false });
    saveDesktopNotificationSettings({ events: { errors: false } });
    const stored = loadDesktopNotificationSettings();
    expect(stored.enabled).toBe(false);
    expect(stored.events.errors).toBe(false);
    expect(stored.events.replies).toBe(true);
    expect(store.size).toBe(1);
  });
});
