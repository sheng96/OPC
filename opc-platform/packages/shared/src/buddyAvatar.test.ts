import { expect, it } from 'vitest';
import { AVATAR_IMAGE_LIMIT, buddyAvatarDataUrl, parseBuddyAvatarImage } from './buddyAvatar';

it('converts an allowed image to a data URL', () => {
  const image = { base64: 'AQID', mimeType: 'image/jpeg' } as const;
  expect(parseBuddyAvatarImage(image)).toEqual(image);
  expect(buddyAvatarDataUrl(image)).toBe('data:image/jpeg;base64,AQID');
});

it('rejects unsupported types, malformed contents, and oversized images', () => {
  expect(parseBuddyAvatarImage({ mimeType: 'image/svg+xml', base64: 'AQID' })).toBeNull();
  for (const base64 of ['', 'a', '====', 'a=bc', 'a bc']) {
    expect(parseBuddyAvatarImage({ mimeType: 'image/png', base64 })).toBeNull();
  }
  const base64 = 'A'.repeat(Math.ceil(AVATAR_IMAGE_LIMIT / 3) * 4);
  expect(parseBuddyAvatarImage({ mimeType: 'image/png', base64 })).toBeNull();
});
