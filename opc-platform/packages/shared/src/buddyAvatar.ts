export const AVATAR_IMAGE_LIMIT = 10 * 1024 * 1024;

export interface BuddyAvatarImage {
  base64: string;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
}

export function parseBuddyAvatarImage(value: unknown): BuddyAvatarImage | null {
  if (!value || typeof value !== 'object') return null;
  const { base64, mimeType } = value as Partial<BuddyAvatarImage>;
  if (mimeType !== 'image/png' && mimeType !== 'image/jpeg' && mimeType !== 'image/webp')
    return null;
  if (typeof base64 !== 'string' || !base64.length || base64.length % 4 !== 0) return null;
  if (base64.length > Math.ceil(AVATAR_IMAGE_LIMIT / 3) * 4) return null;
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  if (base64.length * 0.75 - padding > AVATAR_IMAGE_LIMIT) return null;
  if (/[^A-Za-z0-9+/]/.test(padding ? base64.slice(0, -padding) : base64)) return null;
  return { base64, mimeType };
}

export function buddyAvatarDataUrl(image: BuddyAvatarImage): string {
  return `data:${image.mimeType};base64,${image.base64}`;
}
