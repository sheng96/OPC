import { AVATAR_IMAGE_LIMIT, type AvatarGenerationResult } from '@opc/shared/desktopTransport';
import { saveBuddyAvatar, useBuddyAvatar } from '@/shared/prefs/buddyAvatar';

export async function createAvatarThumbnail(file: Blob): Promise<string> {
  if (
    !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ||
    file.size > AVATAR_IMAGE_LIMIT
  )
    throw new Error('Invalid avatar image');
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 384;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    const side = Math.min(bitmap.width, bitmap.height);
    ctx.drawImage(
      bitmap,
      (bitmap.width - side) / 2,
      (bitmap.height - side) / 2,
      side,
      side,
      0,
      0,
      384,
      384,
    );
    return canvas.toDataURL('image/webp', 0.9);
  } finally {
    bitmap.close();
  }
}

export async function generateAvatar(
  request: () => Promise<AvatarGenerationResult>,
  thumbnail: (image: Blob) => Promise<string>,
  isOpen: () => boolean,
) {
  const previous = useBuddyAvatar.getState();
  let result: AvatarGenerationResult;
  try {
    result = await request();
  } catch {
    return 'failed' as const;
  }
  if (!isOpen()) return 'closed' as const;
  if (!result.ok) return result.error;
  let image: string;
  try {
    if (result.base64.length > Math.ceil(AVATAR_IMAGE_LIMIT / 3) * 4) return 'invalid' as const;
    const binary = atob(result.base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
    image = await thumbnail(new Blob([bytes], { type: result.mimeType }));
  } catch {
    return 'invalid' as const;
  }
  // 生图期间可能已经关掉弹窗，或在另一个窗口换过形象。
  if (!isOpen()) return 'closed' as const;
  if (useBuddyAvatar.getState() !== previous) return 'changed' as const;
  try {
    saveBuddyAvatar({ kind: 'custom', image });
    return { previous, applied: useBuddyAvatar.getState() };
  } catch {
    return 'saveError' as const;
  }
}
