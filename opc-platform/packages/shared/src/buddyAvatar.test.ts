import { expect, it } from 'vitest';
import {
  AVATAR_IMAGE_LIMIT,
  buddyAvatarAnimationSources,
  buddyAvatarDataUrl,
  isAnimatedBuddyWebP,
  parseBuddyAvatarImage,
  resolveBuddyAvatarSource,
} from './buddyAvatar';
import { ANIMATED_AVATAR_WEBP, animatedAvatarFixture } from '../test/fixtures/buddyAvatar';

it('converts an allowed image to a data URL', () => {
  const image = { base64: 'AQID', mimeType: 'image/jpeg' } as const;
  expect(parseBuddyAvatarImage(image)).toEqual(image);
  expect(buddyAvatarDataUrl(image)).toBe('data:image/jpeg;base64,AQID');
});

it('accepts a complete animation set and selects its real frames for the current state', () => {
  const avatar = animatedAvatarFixture();
  expect(parseBuddyAvatarImage(avatar)).toEqual(avatar);
  const animations = buddyAvatarAnimationSources(avatar)!;
  const sources = { image: buddyAvatarDataUrl(avatar), animations };
  expect(resolveBuddyAvatarSource(sources, 'coding', true)).toBe(animations.working);
  expect(resolveBuddyAvatarSource(sources, 'searching', true)).toBe(animations.thinking);
  expect(resolveBuddyAvatarSource(sources, 'completed', false)).toBe(sources.image);
});

it('rejects incomplete sets and static images presented as character animations', () => {
  const avatar = animatedAvatarFixture();
  const { error: _error, ...incomplete } = avatar.animations!;
  expect(parseBuddyAvatarImage({ ...avatar, animations: incomplete })).toBeNull();
  expect(
    parseBuddyAvatarImage({
      ...avatar,
      animations: { ...avatar.animations, extra: avatar.animations!.idle },
    }),
  ).toBeNull();
  expect(
    parseBuddyAvatarImage({
      ...avatar,
      animations: { ...avatar.animations, idle: { mimeType: 'image/webp', base64: 'AQID' } },
    }),
  ).toBeNull();
  const bytes = Uint8Array.from(atob(ANIMATED_AVATAR_WEBP), (char) => char.charCodeAt(0));
  expect(isAnimatedBuddyWebP(bytes)).toBe(true);
  expect(isAnimatedBuddyWebP(bytes.subarray(0, bytes.length - 1))).toBe(false);
  expect(isAnimatedBuddyWebP(new Uint8Array([1, 2, 3]))).toBe(false);
});

it('rejects unsupported types, malformed contents, and oversized images', () => {
  expect(parseBuddyAvatarImage({ mimeType: 'image/svg+xml', base64: 'AQID' })).toBeNull();
  for (const base64 of ['', 'a', '====', 'a=bc', 'a bc']) {
    expect(parseBuddyAvatarImage({ mimeType: 'image/png', base64 })).toBeNull();
  }
  const base64 = 'A'.repeat(Math.ceil(AVATAR_IMAGE_LIMIT / 3) * 4);
  expect(parseBuddyAvatarImage({ mimeType: 'image/png', base64 })).toBeNull();
});
