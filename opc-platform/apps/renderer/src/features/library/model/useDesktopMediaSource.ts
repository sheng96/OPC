import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatMediaBridge } from '@opc/shared/ipc';
import {
  mediaUrlExpiresAt,
  runMediaRequest,
  type MediaLoadProgress,
} from '@opc/shared/mediaLoading';
import { createMediaRequestQueue } from '@opc/shared/mediaRequestQueue';
import { mediaUrlCache } from '@/features/chat/lib/renderCache';

export interface DesktopMediaSourceOptions {
  enabled: boolean;
  thumbnail?: boolean;
  cacheKey: string | null;
  kind?: 'image' | 'video' | 'audio';
  url?: string;
  taskId?: string;
  relPath?: string;
  messageId?: string;
  attachmentId?: string;
  conversationId?: string;
}

type Registration = Awaited<ReturnType<ChatMediaBridge['register']>>;
const requestThumbnail = createMediaRequestQueue<Registration>(2);

export function useDesktopMediaSource(input: DesktopMediaSourceOptions) {
  const {
    enabled,
    thumbnail = false,
    cacheKey: sourceKey,
    kind,
    url,
    taskId,
    relPath,
    messageId,
    attachmentId,
    conversationId,
  } = input;
  const cacheKey = sourceKey && (thumbnail ? 'thumbnail:' + sourceKey : sourceKey);
  const directUrl =
    enabled && !thumbnail && /^(data:|blob:|opc-media:\/\/)/i.test(url?.trim() ?? '')
      ? url!.trim()
      : null;
  const hasSource = Boolean(
    kind && cacheKey && (url || (taskId && relPath) || (messageId && attachmentId)),
  );
  const [resolved, setResolved] = useState(() => ({
    key: cacheKey,
    src: enabled && cacheKey ? (mediaUrlCache.get(cacheKey) ?? null) : null,
    error: '',
  }));
  const [retry, setRetry] = useState({ key: cacheKey, count: 0, version: 0 });
  const [progress, setProgress] = useState<MediaLoadProgress | null>(null);
  const errorAttempt = useRef('');
  const controllerRef = useRef<AbortController | null>(null);
  const count = retry.key === cacheKey ? retry.count : 0;
  const version = retry.key === cacheKey ? retry.version : 0;

  useEffect(() => {
    if (!enabled || directUrl || !hasSource || !cacheKey || !kind) return;
    const bridge = window.opc?.chatMedia;
    if (!bridge) return;
    let alive = true;
    let objectUrl: string | undefined;
    let expiryTimer: ReturnType<typeof setTimeout> | undefined;
    let expiresAt = Number.POSITIVE_INFINITY;
    const controller = new AbortController();
    controllerRef.current = controller;
    const expire = () => {
      if (!alive || Date.now() < expiresAt) return;
      mediaUrlCache.delete(cacheKey);
      setResolved({ key: cacheKey, src: null, error: '' });
      setRetry((previous) => ({ key: cacheKey, count: 0, version: previous.version + 1 }));
    };
    const show = (src: string) => {
      expiresAt = mediaUrlExpiresAt(src);
      if (Number.isFinite(expiresAt))
        expiryTimer = setTimeout(expire, Math.max(0, expiresAt - Date.now()));
      setResolved({ key: cacheKey, src, error: '' });
    };
    window.addEventListener('focus', expire);
    const cached = count === 0 ? mediaUrlCache.get(cacheKey) : undefined;
    let release: (() => void) | undefined;
    if (cached) show(cached);
    else {
      setResolved({ key: cacheKey, src: null, error: '' });
      setProgress(null);
      const payload = url
        ? { kind, url }
        : messageId && attachmentId
          ? { kind, messageId, attachmentId, ...(conversationId ? { conversationId } : {}) }
          : { kind, taskId: taskId!, relPath: relPath! };
      const load = (signal: AbortSignal) =>
        runMediaRequest(
          (signal) =>
            bridge.register(payload, {
              thumbnail,
              preferBlob: !thumbnail && kind !== 'image' && count >= 2,
              signal,
              onProgress: (value) => {
                if (alive) setProgress(value);
              },
            }),
          signal,
          thumbnail ? 40_000 : 125_000,
        );
      const request = thumbnail
        ? requestThumbnail(cacheKey + ':' + count + ':' + version, load)
        : null;
      if (request) release = request.release;
      void (request?.promise ?? load(controller.signal))
        .then((result) => {
          if (!alive) return;
          if (!result.ok || (!result.blob && !result.url))
            throw new Error(result.error || '媒体暂时无法加载，请重试或下载后打开');
          if (result.blob) {
            objectUrl = URL.createObjectURL(result.blob);
            show(objectUrl);
          } else {
            mediaUrlCache.set(cacheKey, result.url!);
            show(result.url!);
          }
          setProgress(null);
        })
        .catch((error) => {
          if (alive)
            setResolved({
              key: cacheKey,
              src: null,
              error: error instanceof Error ? error.message : '媒体加载失败',
            });
        });
    }
    return () => {
      alive = false;
      controller.abort();
      release?.();
      clearTimeout(expiryTimer);
      window.removeEventListener('focus', expire);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [
    attachmentId,
    cacheKey,
    conversationId,
    count,
    directUrl,
    enabled,
    hasSource,
    kind,
    messageId,
    relPath,
    taskId,
    thumbnail,
    url,
    version,
  ]);

  const current = resolved.key === cacheKey ? resolved : { src: null, error: '' };
  const cached = enabled && cacheKey && count === 0 ? mediaUrlCache.get(cacheKey) : undefined;
  const failed = Boolean(
    enabled &&
    (current.error ||
      !hasSource ||
      (!directUrl && typeof window !== 'undefined' && !window.opc?.chatMedia)),
  );
  const src = enabled && !failed ? (directUrl ?? cached ?? current.src) : null;
  const handleMediaError = useCallback(() => {
    if (!cacheKey) return;
    const attempt = cacheKey + ':' + count + ':' + version;
    if (errorAttempt.current === attempt) return;
    errorAttempt.current = attempt;
    mediaUrlCache.delete(cacheKey);
    if (
      !directUrl &&
      count < (thumbnail || kind === 'image' ? 1 : 2) &&
      !current.src?.startsWith('blob:')
    ) {
      setResolved({ key: cacheKey, src: null, error: '' });
      setRetry({ key: cacheKey, count: count + 1, version });
    } else
      setResolved({
        key: cacheKey,
        src: null,
        error: '媒体加载失败或格式不受支持，请重试或下载后打开',
      });
  }, [cacheKey, count, current.src, directUrl, kind, thumbnail, version]);
  const retryLoad = useCallback(() => {
    if (!cacheKey) return;
    mediaUrlCache.delete(cacheKey);
    errorAttempt.current = '';
    setResolved({ key: cacheKey, src: null, error: '' });
    setRetry((previous) => ({ key: cacheKey, count: 0, version: previous.version + 1 }));
  }, [cacheKey]);
  const cancelLoad = useCallback(() => {
    controllerRef.current?.abort(new Error('已取消媒体加载'));
  }, []);
  return {
    src,
    loading: Boolean(enabled && !src && !failed),
    failed,
    mediaError: current.error,
    progress,
    handleMediaError,
    retryLoad,
    cancelLoad,
  };
}
