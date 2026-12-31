import { create } from 'zustand';
import type { BuddyAvatarAnimationSources } from '@opc/shared/buddyAvatar';

export const BUDDY_AVATARS = ['bear', 'cat', 'rabbit', 'custom'] as const;
export type BuddyAvatarKind = (typeof BUDDY_AVATARS)[number];
export interface BuddyAvatar {
  kind: BuddyAvatarKind;
  image: string | null;
  animations?: BuddyAvatarAnimationSources;
}

const DEFAULT_AVATAR: BuddyAvatar = { kind: 'bear', image: null };

export const useBuddyAvatar = create<BuddyAvatar>(() => DEFAULT_AVATAR);

export function setBuddyAvatarImage(
  image: string | null,
  animations?: BuddyAvatarAnimationSources,
) {
  useBuddyAvatar.setState(
    image ? { kind: 'custom', image, ...(animations ? { animations } : {}) } : DEFAULT_AVATAR,
    true,
  );
}
