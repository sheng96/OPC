export type MediaKind = 'image' | 'video' | 'audio';

export const MAX_AV_BYTES = 200 * 1024 * 1024;
// 中继会对媒体和加密后的消息分别做 Base64 编码，给两层编码留出空间。
export const MEDIA_CHUNK_BYTES = 512 * 1024;

const MEDIA_TYPES: Record<MediaKind, Readonly<Record<string, string>>> = {
  image: {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
    webp: 'image/webp', avif: 'image/avif', svg: 'image/svg+xml', bmp: 'image/bmp',
  },
  video: {
    mp4: 'video/mp4', webm: 'video/webm', ogv: 'video/ogg', mov: 'video/quicktime', m4v: 'video/mp4',
  },
  audio: {
    mp3: 'audio/mpeg', wav: 'audio/wav', wave: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg',
    opus: 'audio/ogg', m4a: 'audio/mp4', m4b: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac',
    webm: 'audio/webm', weba: 'audio/webm',
  },
};

export function getMediaFileMimeType(fileName: string, kind: MediaKind): string | undefined {
  const extension = /[.]([a-z0-9]+)$/i.exec(fileName)?.[1]?.toLowerCase();
  return extension && Object.hasOwn(MEDIA_TYPES[kind], extension) ? MEDIA_TYPES[kind][extension] : undefined;
}

export function classifyMediaFileName(fileName?: string, mimeType?: string): MediaKind | null {
  const mime = mimeType?.trim().toLowerCase() ?? '';
  const kinds = ['image', 'video', 'audio'] as const;
  return kinds.find((kind) => mime.startsWith(kind + '/'))
    ?? kinds.find((kind) => fileName && getMediaFileMimeType(fileName.trim(), kind))
    ?? null;
}
