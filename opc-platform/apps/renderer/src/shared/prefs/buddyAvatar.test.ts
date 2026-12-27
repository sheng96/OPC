import { afterEach, expect, it } from 'vitest';
import { setBuddyAvatarImage, useBuddyAvatar } from './buddyAvatar';

afterEach(() => setBuddyAvatarImage(null));

it('displays the server avatar and restores the default when there is no image', () => {
  expect(useBuddyAvatar.getState()).toEqual({ kind: 'bear', image: null });
  const image = 'data:image/webp;base64,QUJD';
  setBuddyAvatarImage(image);
  expect(useBuddyAvatar.getState()).toEqual({ kind: 'custom', image });
  setBuddyAvatarImage(null);
  expect(useBuddyAvatar.getState()).toEqual({ kind: 'bear', image: null });
});
