import { create } from 'zustand';

export const BUDDY_AVATARS = ['bear', 'cat', 'rabbit', 'custom'] as const;
export type BuddyAvatarKind = (typeof BUDDY_AVATARS)[number];
export interface BuddyAvatar {
  kind: BuddyAvatarKind;
  image: string | null;
}

const DEFAULT_AVATAR: BuddyAvatar = { kind: 'bear', image: null };

export const useBuddyAvatar = create<BuddyAvatar>(() => DEFAULT_AVATAR);

export function setBuddyAvatarImage(image: string | null) {
  useBuddyAvatar.setState(image ? { kind: 'custom', image } : DEFAULT_AVATAR);
}
