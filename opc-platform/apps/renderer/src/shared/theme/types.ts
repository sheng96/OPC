import type { WallpaperAsset } from '@opc/shared/domain';
import type {
  FestivalThemeId,
  FestivalThemeSelection,
  FontFamilyId,
  FontScaleId,
  ResolvedTheme,
  ThemeMode,
} from '@opc/shared/themePresets';

export type {
  FestivalThemeId,
  FestivalThemeSelection,
  FontFamilyId,
  FontScaleId,
  ResolvedTheme,
  ThemeMode,
};

export type BackgroundKind = 'none' | 'custom';

export interface BackgroundPref {
  kind: BackgroundKind;
  asset: WallpaperAsset | null;
  /** Pure light/dark optical scrim opacity (0 – 0.7). */
  scrimOpacity: number;
  /** Optional soft blur in pixels (0 = native crisp fidelity). */
  blurPx: number;
  /** Message bubble & card opacity (0 – 0.95; 0 = transparent text). */
  cardOpacity: number;
  /** Pause video/GIF decoding while the window is unfocused (default true). */
  pauseOnBlur: boolean;
}

export const DEFAULT_BACKGROUND_PREF: BackgroundPref = {
  kind: 'none',
  asset: null,
  scrimOpacity: 0.2,
  blurPx: 0,
  cardOpacity: 0.62,
  pauseOnBlur: true,
};

export const MAX_WALLPAPER_IMAGE_MB = 40;
export const MAX_WALLPAPER_VIDEO_MB = 150;

export interface AppearancePrefs {
  themeMode: ThemeMode;
  fontFamilyId: FontFamilyId;
  fontScale: FontScaleId;
  background: BackgroundPref;
  festivalTheme?: FestivalThemeSelection;
}
