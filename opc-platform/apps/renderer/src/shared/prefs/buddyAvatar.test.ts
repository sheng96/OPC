import { afterEach, expect, it } from 'vitest';
import { setBuddyAvatarImage, useBuddyAvatar } from './buddyAvatar';
import {
  BUDDY_AVATAR_ANIMATION_KEYS,
  type BuddyAvatarAnimationSources,
} from '@opc/shared/buddyAvatar';

afterEach(() => setBuddyAvatarImage(null));

it('displays the server avatar and restores the default when there is no image', () => {
  expect(useBuddyAvatar.getState()).toEqual({ kind: 'bear', image: null });
  const image = 'data:image/webp;base64,QUJD';
  setBuddyAvatarImage(image);
  expect(useBuddyAvatar.getState()).toEqual({ kind: 'custom', image });
  setBuddyAvatarImage(null);
  expect(useBuddyAvatar.getState()).toEqual({ kind: 'bear', image: null });
});

it('replaces character animations together with the image and clears them for a static avatar', () => {
  const animations = Object.fromEntries(
    BUDDY_AVATAR_ANIMATION_KEYS.map((key) => [key, key]),
  ) as BuddyAvatarAnimationSources;
  setBuddyAvatarImage('poster', animations);
  expect(useBuddyAvatar.getState().animations).toEqual(animations);
  setBuddyAvatarImage('static');
  expect(useBuddyAvatar.getState()).toEqual({ kind: 'custom', image: 'static' });
  setBuddyAvatarImage('poster', animations);
  setBuddyAvatarImage(null);
  expect(useBuddyAvatar.getState()).toEqual({ kind: 'bear', image: null });
});
