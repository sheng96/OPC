import { BUDDY_AVATAR_ANIMATION_KEYS, type BuddyAvatarImage } from '../../src/buddyAvatar';

export const ANIMATED_AVATAR_WEBP =
  'UklGRpgBAABXRUJQVlA4WAoAAAACAAAABwAABwAAQU5JTQYAAAD/////AABBTk1GagAAAAAAAAAAAAcAAAcAAPoAAAJWUDhMUQAAAC8HwAEAb2CQbaQe2b/6kZ0GgaSNj/7kIxCgqGee88z8B+QGSAhwg9ItXrXxWIJiAECjVwq9g8gggRRSqA1hGDfH7C6GiP6HirkiZ0KGf6lrHwBBTk1GUAAAAAAAAAMAAAcAAAEAAPoAAABWUDhMNwAAAC8HQAAAP0CQbTO033xm0yAQoMgyprOMQICgXLr5D3gXgduLWZIkKGQbAY7dwzDDI7iI/gfveAcAQU5NRkwAAAAAAAADAAAHAAABAAD6AAAAVlA4TDMAAAAvB0AAAD9AkG3zmt98GgIBwrozZwgEKFjG9ZY1/xFpjStQhTMuCAXQGEsUGbSL6H94eAAAQU5NRk4AAAAAAAADAAAHAAABAAD6AAAAVlA4TDYAAAAvB0AAAD9AIEDBMq63rBsEkja3+ZtPIEBYd+bM/Eei9oEiUXbUoJBtBDh2j8IUT+Ai+h/jHS8=';

export function animatedAvatarFixture(): BuddyAvatarImage {
  return {
    base64: 'AQID',
    mimeType: 'image/png',
    animations: Object.fromEntries(
      BUDDY_AVATAR_ANIMATION_KEYS.map((key) => [
        key,
        { mimeType: 'image/webp', base64: ANIMATED_AVATAR_WEBP },
      ]),
    ) as NonNullable<BuddyAvatarImage['animations']>,
  };
}
