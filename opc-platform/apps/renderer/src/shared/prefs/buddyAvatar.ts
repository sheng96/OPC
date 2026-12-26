import { create } from 'zustand';

export const BUDDY_AVATARS = ['bear', 'cat', 'rabbit', 'custom'] as const;
export type BuddyAvatarKind = (typeof BUDDY_AVATARS)[number];
export interface BuddyAvatar {
  kind: BuddyAvatarKind;
  image: string | null;
}

// 单独保存缩略图，避免拖动桌宠时反复序列化图片，也不把图片写入通用偏好。
const STORAGE_KEY = 'opc.buddy.avatar.v1';
const DEFAULT_AVATAR: BuddyAvatar = { kind: 'bear', image: null };

export function parseBuddyAvatar(raw: string | null): BuddyAvatar {
  if (!raw) return DEFAULT_AVATAR;
  try {
    const saved = JSON.parse(raw) as Partial<BuddyAvatar>;
    const image =
      typeof saved.image === 'string' &&
      /^data:image\/(webp|png);base64,[A-Za-z0-9+/]+=*$/.test(saved.image)
        ? saved.image
        : null;
    const kind = BUDDY_AVATARS.find((key) => key === saved.kind) ?? 'bear';
    return { kind: kind === 'custom' && !image ? 'bear' : kind, image };
  } catch {
    return DEFAULT_AVATAR;
  }
}

export const useBuddyAvatar = create<BuddyAvatar>(() => {
  try {
    return parseBuddyAvatar(localStorage.getItem(STORAGE_KEY));
  } catch {
    return DEFAULT_AVATAR;
  }
});

export function saveBuddyAvatar(avatar: BuddyAvatar) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(avatar));
  useBuddyAvatar.setState(avatar);
}

export function resetBuddyAvatar() {
  localStorage.removeItem(STORAGE_KEY);
  useBuddyAvatar.setState(DEFAULT_AVATAR);
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key === STORAGE_KEY || event.key === null) {
      useBuddyAvatar.setState(parseBuddyAvatar(event.newValue));
    }
  });
}
