import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import type { Locale } from '@/shared/i18n/types';
import {
  isTranslateTargetLanguage,
  type TranslateTargetLanguage,
} from '@opc/shared/domain';
import {
  DEFAULT_FESTIVAL_THEME,
  DEFAULT_FONT_SCALE,
  sanitizeFestivalThemeSelection,
} from '@/shared/theme/presets';
import {
  DEFAULT_BACKGROUND_PREF,
  type AppearancePrefs,
  type BackgroundPref,
  type FestivalThemeSelection,
} from '@/shared/theme/types';

export const UI_PREFS_STORAGE_KEY = 'opc.ui.v1';

export interface TranslationPrefs {
  targetLanguage: TranslateTargetLanguage;
  showSelectionTrigger: boolean;
}

const DEFAULT_TRANSLATION_PREFS: TranslationPrefs = {
  targetLanguage: 'zh-CN',
  showSelectionTrigger: true,
};

function sanitizeTranslationPrefs(raw: unknown): TranslationPrefs {
  if (typeof raw !== 'object' || raw === null) return DEFAULT_TRANSLATION_PREFS;
  const candidate = raw as Partial<TranslationPrefs>;
  return {
    targetLanguage: isTranslateTargetLanguage(candidate.targetLanguage)
      ? candidate.targetLanguage
      : DEFAULT_TRANSLATION_PREFS.targetLanguage,
    showSelectionTrigger:
      typeof candidate.showSelectionTrigger === 'boolean'
        ? candidate.showSelectionTrigger
        : DEFAULT_TRANSLATION_PREFS.showSelectionTrigger,
  };
}

function sanitizeBackgroundPref(raw: unknown): BackgroundPref {
  if (typeof raw !== 'object' || raw === null) return DEFAULT_BACKGROUND_PREF;
  const candidate = raw as Partial<BackgroundPref> & { surfaceStyle?: unknown };
  const hasAsset =
    candidate.kind === 'custom' &&
    typeof candidate.asset === 'object' &&
    candidate.asset !== null &&
    typeof candidate.asset.filename === 'string' &&
    candidate.asset.filename.length > 0;
  const cardOpacity =
    typeof candidate.cardOpacity === 'number' && Number.isFinite(candidate.cardOpacity)
      ? Math.min(0.95, Math.max(0, candidate.cardOpacity))
      : candidate.surfaceStyle === 'transparent'
        ? 0
        : DEFAULT_BACKGROUND_PREF.cardOpacity;
  return {
    kind: hasAsset ? 'custom' : 'none',
    asset: hasAsset ? candidate.asset! : null,
    scrimOpacity:
      typeof candidate.scrimOpacity === 'number' && Number.isFinite(candidate.scrimOpacity)
        ? Math.min(0.7, Math.max(0, candidate.scrimOpacity))
        : DEFAULT_BACKGROUND_PREF.scrimOpacity,
    blurPx:
      typeof candidate.blurPx === 'number' && Number.isFinite(candidate.blurPx)
        ? Math.min(12, Math.max(0, Math.round(candidate.blurPx)))
        : DEFAULT_BACKGROUND_PREF.blurPx,
    cardOpacity,
    pauseOnBlur:
      typeof candidate.pauseOnBlur === 'boolean'
        ? candidate.pauseOnBlur
        : DEFAULT_BACKGROUND_PREF.pauseOnBlur,
  };
}

export interface UiPrefsState extends AppearancePrefs {
  locale: Locale;
  festivalTheme: FestivalThemeSelection;
  translation: TranslationPrefs;
  setThemeMode: (mode: AppearancePrefs['themeMode']) => void;
  setFontFamily: (id: AppearancePrefs['fontFamilyId']) => void;
  setFontScale: (id: AppearancePrefs['fontScale']) => void;
  setBackground: (background: BackgroundPref) => void;
  updateBackground: (patch: Partial<BackgroundPref>) => void;
  setFestivalTheme: (festivalTheme: FestivalThemeSelection) => void;
  setLocale: (locale: Locale) => void;
  updateTranslation: (patch: Partial<TranslationPrefs>) => void;
  resetAppearance: () => void;
}

/**
 * UI-only preferences. Domain data never lives here: it belongs to the
 * transport/daemon so the web shell stays a thin view (see README §architecture).
 */
export const useUiPrefs = create<UiPrefsState>()(
  persist(
    (set) => ({
      themeMode: 'system',
      fontFamilyId: 'inter',
      fontScale: DEFAULT_FONT_SCALE,
      background: DEFAULT_BACKGROUND_PREF,
      festivalTheme: DEFAULT_FESTIVAL_THEME,
      locale: 'zh-CN',
      translation: DEFAULT_TRANSLATION_PREFS,

      setThemeMode: (themeMode) => set({ themeMode }),
      setFontFamily: (fontFamilyId) => set({ fontFamilyId }),
      setFontScale: (fontScale) => set({ fontScale }),
      setBackground: (background) => set({ background: sanitizeBackgroundPref(background) }),
      updateBackground: (patch) =>
        set((state) => ({
          background: sanitizeBackgroundPref({ ...state.background, ...patch }),
        })),
      setFestivalTheme: (festivalTheme) =>
        set({ festivalTheme: sanitizeFestivalThemeSelection(festivalTheme) }),
      setLocale: (locale) => set({ locale }),
      updateTranslation: (patch) =>
        set((state) => ({
          translation: sanitizeTranslationPrefs({ ...state.translation, ...patch }),
        })),
      resetAppearance: () =>
        set({
          themeMode: 'system',
          fontFamilyId: 'inter',
          fontScale: DEFAULT_FONT_SCALE,
          background: DEFAULT_BACKGROUND_PREF,
          festivalTheme: DEFAULT_FESTIVAL_THEME,
        }),
    }),
    {
      name: UI_PREFS_STORAGE_KEY,
      version: 6,
      storage: createJSONStorage(() => localStorage),
      // Functions are re-created on boot; persist data only (zero Base64 blobs).
      partialize: ({
        themeMode,
        fontFamilyId,
        fontScale,
        background,
        festivalTheme,
        locale,
        translation,
      }) => ({
        themeMode,
        fontFamilyId,
        fontScale,
        background: sanitizeBackgroundPref(background),
        festivalTheme: sanitizeFestivalThemeSelection(festivalTheme),
        locale,
        translation: sanitizeTranslationPrefs(translation),
      }),
      migrate: (persisted, version) => {
        const state = { ...((persisted as Partial<UiPrefsState> | undefined) ?? {}) };
        // 升级时丢弃已移除的桌宠偏好，保留其他外观与翻译设置。
        Reflect.deleteProperty(state, 'buddyCompanion');
        const nextFont =
          version < 2 && (!state.fontFamilyId || state.fontFamilyId === 'system')
            ? 'inter'
            : state.fontFamilyId;
        const nextBg =
          version < 3 ? DEFAULT_BACKGROUND_PREF : sanitizeBackgroundPref(state.background);
        const nextFestival =
          version < 5
            ? DEFAULT_FESTIVAL_THEME
            : sanitizeFestivalThemeSelection(state.festivalTheme);
        return {
          ...state,
          ...(nextFont ? { fontFamilyId: nextFont } : {}),
          background: nextBg,
          festivalTheme: nextFestival,
        };
      },
      merge: (persisted, current) => {
        const stored = (persisted as Partial<UiPrefsState> | undefined) ?? {};
        return {
          ...current,
          themeMode: stored.themeMode ?? current.themeMode,
          fontFamilyId: stored.fontFamilyId ?? current.fontFamilyId,
          fontScale: stored.fontScale ?? current.fontScale,
          locale: stored.locale ?? current.locale,
          background: sanitizeBackgroundPref(stored.background),
          festivalTheme: sanitizeFestivalThemeSelection(stored.festivalTheme),
          translation: sanitizeTranslationPrefs(stored.translation),
        };
      },
    },
  ),
);

export const selectAppearance = (state: UiPrefsState): AppearancePrefs => ({
  themeMode: state.themeMode,
  fontFamilyId: state.fontFamilyId,
  fontScale: state.fontScale,
  background: state.background,
  festivalTheme: state.festivalTheme,
});
