import type { BuddyClipKey } from './buddyActions';

export const AVATAR_IMAGE_LIMIT = 10 * 1024 * 1024;
export const AVATAR_ANIMATION_LIMIT = 1024 * 1024;
export const BUDDY_AVATAR_ANIMATION_KEYS = [
  'idle',
  'thinking',
  'working',
  'waiting_user',
  'completed',
  'error',
] as const;
export type BuddyAvatarAnimationKey = (typeof BUDDY_AVATAR_ANIMATION_KEYS)[number];
export interface BuddyAvatarAnimation {
  base64: string;
  mimeType: 'image/webp';
}
export type BuddyAvatarAnimationSources = Record<BuddyAvatarAnimationKey, string>;
export interface BuddyAvatarSources {
  image: string;
  animations?: BuddyAvatarAnimationSources;
}

export interface BuddyAvatarImage {
  base64: string;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  animations?: Record<BuddyAvatarAnimationKey, BuddyAvatarAnimation>;
}

function decodedSize(base64: unknown, limit: number): number | null {
  if (typeof base64 !== 'string' || !base64.length || base64.length % 4 !== 0) return null;
  if (base64.length > Math.ceil(limit / 3) * 4) return null;
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  const bytes = base64.length * 0.75 - padding;
  if (bytes > limit || /[^A-Za-z0-9+/]/.test(padding ? base64.slice(0, -padding) : base64))
    return null;
  return bytes;
}

/** 单张 WebP 不能冒充动作素材，至少需要动画控制块与两帧。 */
export function isAnimatedBuddyWebP(bytes: Uint8Array): boolean {
  if (bytes.length < 12) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (tag(0) !== 'RIFF' || tag(8) !== 'WEBP' || view.getUint32(4, true) + 8 !== bytes.length)
    return false;
  let animation = false;
  let frames = 0;
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const size = view.getUint32(offset + 4, true);
    const next = offset + 8 + size + (size % 2);
    if (next > bytes.length) return false;
    if (tag(offset) === 'ANIM' && size >= 6) animation = true;
    if (tag(offset) === 'ANMF' && size >= 16) frames++;
    offset = next;
  }
  return offset === bytes.length && animation && frames >= 2;
}

export function parseBuddyAvatarImage(value: unknown): BuddyAvatarImage | null {
  if (!value || typeof value !== 'object') return null;
  const { base64, mimeType, animations } = value as Partial<BuddyAvatarImage>;
  if (mimeType !== 'image/png' && mimeType !== 'image/jpeg' && mimeType !== 'image/webp')
    return null;
  const posterBytes = decodedSize(base64, AVATAR_IMAGE_LIMIT);
  if (posterBytes === null || typeof base64 !== 'string') return null;
  if (animations === undefined) return { base64, mimeType };
  if (!animations || typeof animations !== 'object' || Array.isArray(animations)) return null;
  if (Object.keys(animations).length !== BUDDY_AVATAR_ANIMATION_KEYS.length) return null;
  let total = posterBytes;
  const parsed = {} as NonNullable<BuddyAvatarImage['animations']>;
  for (const key of BUDDY_AVATAR_ANIMATION_KEYS) {
    const clip = animations[key];
    if (!clip || clip.mimeType !== 'image/webp') return null;
    const size = decodedSize(clip.base64, AVATAR_ANIMATION_LIMIT);
    if (size === null || (total += size) > AVATAR_IMAGE_LIMIT) return null;
    try {
      if (!isAnimatedBuddyWebP(Uint8Array.from(atob(clip.base64), (char) => char.charCodeAt(0))))
        return null;
    } catch {
      return null;
    }
    parsed[key] = { mimeType: 'image/webp', base64: clip.base64 };
  }
  return { base64, mimeType, animations: parsed };
}

export function buddyAvatarDataUrl(image: BuddyAvatarImage): string {
  return `data:${image.mimeType};base64,${image.base64}`;
}

export function buddyAvatarAnimationSources(
  image: BuddyAvatarImage,
): BuddyAvatarAnimationSources | undefined {
  if (!image.animations) return undefined;
  return Object.fromEntries(
    BUDDY_AVATAR_ANIMATION_KEYS.map((key) => [
      key,
      `data:image/webp;base64,${image.animations![key].base64}`,
    ]),
  ) as BuddyAvatarAnimationSources;
}

const ANIMATION_FOR_CLIP: Record<BuddyClipKey, BuddyAvatarAnimationKey> = {
  idle: 'idle',
  thinking: 'thinking',
  working: 'working',
  waiting_user: 'waiting_user',
  completed: 'completed',
  error: 'error',
  coding: 'working',
  reading_docs: 'thinking',
  searching: 'thinking',
  image_gen: 'working',
  video_gen: 'working',
  listening: 'thinking',
  speaking: 'idle',
  sleeping: 'idle',
};

export function resolveBuddyAvatarSource(
  avatar: BuddyAvatarSources,
  clip: BuddyClipKey,
  animated: boolean,
): string {
  return (animated && avatar.animations?.[ANIMATION_FOR_CLIP[clip]]) || avatar.image;
}
