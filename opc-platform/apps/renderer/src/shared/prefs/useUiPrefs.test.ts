import { afterEach, describe, expect, it, vi } from 'vitest';
import { createJSONStorage } from 'zustand/middleware';
import { DEFAULT_BACKGROUND_PREF } from '@/shared/theme/types';
import { UI_PREFS_STORAGE_KEY, useUiPrefs } from './useUiPrefs';

vi.hoisted(() => {
  vi.stubGlobal('localStorage', {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  });
});

const initialState = useUiPrefs.getState();
const initialOptions = useUiPrefs.persist.getOptions();

afterEach(() => {
  useUiPrefs.persist.setOptions(initialOptions);
  useUiPrefs.setState(initialState, true);
  vi.unstubAllGlobals();
});

describe('UI preferences after removing the desktop companion', () => {
  it.each([3, 4, 5, 6])(
    'discards legacy pet preferences from version %i and preserves user choices',
    async (version) => {
      const values = new Map<string, string>();
      const background = { ...DEFAULT_BACKGROUND_PREF, blurPx: 5, cardOpacity: 0.8 };
      const translation = { targetLanguage: 'en', showSelectionTrigger: false };
      values.set(
        UI_PREFS_STORAGE_KEY,
        JSON.stringify({
          version,
          state: {
            themeMode: 'dark',
            fontFamilyId: 'inter',
            fontScale: 'lg',
            locale: 'en-US',
            festivalTheme: 'none',
            background,
            translation,
            buddyCompanion: {
              enabled: true,
              desktopFloat: true,
              screenPosition: { x: 100, y: 200 },
            },
          },
        }),
      );
      const storage = {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => {
          values.set(key, value);
        },
        removeItem: (key: string) => {
          values.delete(key);
        },
      };
      vi.stubGlobal('localStorage', storage);
      useUiPrefs.persist.setOptions({ storage: createJSONStorage(() => storage) });
      await useUiPrefs.persist.rehydrate();

      expect(useUiPrefs.getState()).toMatchObject({
        themeMode: 'dark',
        fontFamilyId: 'inter',
        fontScale: 'lg',
        locale: 'en-US',
        background,
        translation,
      });
      expect(useUiPrefs.getState()).not.toHaveProperty('buddyCompanion');
      expect(useUiPrefs.getState()).not.toHaveProperty('updateBuddyCompanion');
      expect(useUiPrefs.getState()).not.toHaveProperty('resetBuddyPosition');
      useUiPrefs.getState().setThemeMode('light');
      const saved = JSON.parse(values.get(UI_PREFS_STORAGE_KEY)!);
      expect(saved.version).toBe(6);
      expect(saved.state).not.toHaveProperty('buddyCompanion');
      expect(saved.state).toMatchObject({ background, translation, fontScale: 'lg' });
    },
  );

  it('restores appearance defaults without reintroducing pet preferences or resetting translation', () => {
    useUiPrefs.getState().setThemeMode('dark');
    useUiPrefs.getState().updateTranslation({ showSelectionTrigger: false });
    useUiPrefs.getState().resetAppearance();
    expect(useUiPrefs.getState()).toMatchObject({
      themeMode: 'system',
      background: DEFAULT_BACKGROUND_PREF,
    });
    expect(useUiPrefs.getState().translation.showSelectionTrigger).toBe(false);
    expect(useUiPrefs.getState()).not.toHaveProperty('buddyCompanion');
  });
});
