import { useCallback, useEffect, useRef, useState } from 'react';
import type { ConnectionPhase } from '../transport/remoteOpcBridge';
import type { RemoteOpcBridge } from '../transport/remoteOpcBridge';
import { readMediaBlob } from '../transport/readMediaBlob';
import {
  deleteCachedMediaUrl,
  getCachedMediaUrl,
  setCachedMediaUrl,
} from './mediaUrlCache';
import { deleteDiskMedia, readDiskMedia, writeDiskMedia } from './mediaDiskCache';
import { createChatMediaQueue } from './chatMediaQueue';
import {
  mediaUrlExpiresAt,
  runMediaRequest,
  type MediaLoadProgress,
} from "@opc/shared/mediaLoading";
import { createMediaRequestQueue } from "@opc/shared/mediaRequestQueue";

export type RemoteMediaKind = 'image' | 'video' | 'audio';

export interface UseRemoteMediaInput {
  enabled?: boolean;
  thumbnail?: boolean;
  chatMedia?: boolean;
  interactive?: boolean;
  persistChatMedia?: boolean;
  cacheKey: string | null;
  kind?: RemoteMediaKind;
  url?: string;
  taskId?: string;
  relPath?: string;
  messageId?: string;
  attachmentId?: string;
  conversationId?: string;
  directFallbackUrl?: string;
  bridge: RemoteOpcBridge;
  connectionPhase: ConnectionPhase;
}

const MAX_BLOB_FETCH_BYTES = 25 * 1024 * 1024;
const MAX_PERSIST_BYTES = 8 * 1024 * 1024;
type ChatMediaResult = { blob: Blob } | { url: string };
const requestChatMedia = createChatMediaQueue<ChatMediaResult>();
const requestThumbnail = createMediaRequestQueue<string>(2);
class MediaTooLargeError extends Error {}

async function fetchMediaBlob(
  url: string,
  signal: AbortSignal,
  onProgress?: (progress: MediaLoadProgress) => void,
): Promise<Blob> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal.aborted) abort();
  const timer = setTimeout(abort, 15_000);
  signal.addEventListener('abort', abort, { once: true });
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok || !response.body) throw new Error('媒体读取失败');
    if (Number(response.headers.get('content-length')) > MAX_BLOB_FETCH_BYTES) {
      abort();
      throw new MediaTooLargeError('媒体超过自动加载大小上限');
    }
    const declaredLength = Number(response.headers.get('content-length'));
    const totalBytes = Number.isSafeInteger(declaredLength) && declaredLength > 0 ? declaredLength : 0;
    const reader = response.body.getReader();
    const chunks: BlobPart[] = [];
    let count = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        count += value.byteLength;
        if (count > MAX_BLOB_FETCH_BYTES) {
          abort();
          throw new MediaTooLargeError('媒体超过自动加载大小上限');
        }
        chunks.push(value.slice());
        onProgress?.({ loadedBytes: count, totalBytes });
      }
    } finally {
      reader.releaseLock();
    }
    if (!count) throw new Error('媒体为空');
    return new Blob(chunks, { type: response.headers.get('content-type') ?? undefined });
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}

/** 把 base64 的 dataUrl 转成 Blob，便于按字节落盘缓存。 */
function dataUrlToBlob(dataUrl: string): Blob | null {
  const match = /^data:([^;,]*)(;base64)?,([\s\S]*)$/.exec(dataUrl);
  if (!match) return null;
  const mime = match[1] || 'application/octet-stream';
  const body = match[3] ?? '';
  try {
    if (!match[2]) return new Blob([decodeURIComponent(body)], { type: mime });
    const binary = atob(body);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return new Blob([bytes], { type: mime });
  } catch {
    return null;
  }
}

/**
 * Resolves chat images, videos, and audio from desktop Buddy with automatic retry,
 * Relay E2EE RPC fallback (`chatMedia.read` / `artifacts.read`), and `fetch -> Blob` fallback
 * for Android WebView `<video>` / `<audio>` elements.
 */
export function useRemoteMediaSource({
  enabled = true,
  thumbnail = false,
  chatMedia = false,
  interactive = false,
  persistChatMedia = false,
  cacheKey: sourceKey,
  kind,
  url,
  taskId,
  relPath,
  messageId,
  attachmentId,
  conversationId,
  directFallbackUrl,
  bridge,
  connectionPhase,
}: UseRemoteMediaInput) {
  const transport = bridge.getState();
  const hostId = transport?.host?.hostId;
  const epoch = transport?.connectionEpoch;
  const httpBase = transport?.activeEndpoint?.httpBaseUrl;
  const cacheKey =
    sourceKey &&
    (thumbnail
      ? JSON.stringify(["thumbnail", hostId, sourceKey])
      : chatMedia
        ? JSON.stringify(["chat", hostId, sourceKey])
        : sourceKey);
  const loadedKeyRef = useRef<string | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [src, setSrc] = useState<string | null>(() =>
    enabled && cacheKey && !chatMedia ? getCachedMediaUrl(cacheKey) : null,
  );
  const [failed, setFailed] = useState(false);
  const [mediaError, setMediaError] = useState<string>();
  const [progress, setProgress] = useState<MediaLoadProgress | null>(null);
  const [sourceStateKey, setSourceStateKey] = useState(cacheKey);
  const errorAttempt = useRef("");
  const [retryState, setRetryState] = useState<{
    key: string | null;
    step: number;
    attempt?: number;
  }>({
    key: null,
    step: 0,
  });

  const retryStep = retryState.key === cacheKey ? retryState.step : 0;
  const retryAttempt = retryState.key === cacheKey ? retryState.attempt : undefined;
  const fromCacheRef = useRef(false);
  const blobUrlRef = useRef<string | null>(null);

  const revokeOwnedBlob = useCallback(() => {
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
  }, []);

  useEffect(() => revokeOwnedBlob, [revokeOwnedBlob]);

  useEffect(() => {
    setSourceStateKey(cacheKey);
    if (!enabled || !cacheKey || !kind) {
      loadedKeyRef.current = null;
      setLoadedKey(null);
      revokeOwnedBlob();
      setSrc(null);
      setFailed(false);
      return undefined;
    }
    if (loadedKeyRef.current !== cacheKey) {
      revokeOwnedBlob();
      setSrc(null);
      setFailed(false);
    }

    const hasSource = Boolean(
      url || (taskId && relPath) || (messageId && attachmentId),
    );
    if (!hasSource) {
      setSrc(null);
      setFailed(true);
      return undefined;
    }

    if (!chatMedia && retryStep === 0) {
      const cached = getCachedMediaUrl(cacheKey);
      if (cached) {
        fromCacheRef.current = true;
        setSrc(cached);
        setFailed(false);
        return undefined;
      }
    }

    if (connectionPhase !== 'connected') {
      if (chatMedia) return undefined;
      if (directFallbackUrl && retryStep > 0) {
        setSrc(directFallbackUrl);
        setFailed(false);
      } else {
        setFailed(false);
      }
      return undefined;
    }

    let active = true;
    setFailed(false);
    setMediaError(undefined);
    setProgress(null);

    const params: Record<string, unknown> = { kind };
    if (url) {
      params.url = url;
    } else if (messageId && attachmentId) {
      params.messageId = messageId;
      params.attachmentId = attachmentId;
      if (conversationId) params.conversationId = conversationId;
    } else if (taskId && relPath) {
      params.taskId = taskId;
      params.relPath = relPath;
    }

    if (thumbnail) {
      const request = requestThumbnail(
        JSON.stringify([cacheKey, epoch, retryStep, retryAttempt]),
        (signal) =>
          runMediaRequest(
            async () => {
              const result = await bridge.call<{
                ok: boolean;
                thumbnailDataUrl?: string;
                error?: string;
              }>(
                "chatMedia.register",
                { ...params, thumbnail: true },
                { timeoutMs: 35_000, connectionEpoch: epoch },
              );
              if (
                !result.ok ||
                !/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(
                  result.thumbnailDataUrl ?? "",
                )
              ) {
                throw new Error(result.error || "服务端暂时无法提供视频封面");
              }
              return result.thumbnailDataUrl!;
            },
            signal,
            40_000,
          ),
      );
      void request.promise
        .then((value) => {
        if (!active) return;
          setCachedMediaUrl(cacheKey, value, 5 * 60_000);
          setSrc(value);
          setFailed(false);
        })
        .catch((error) => {
          if (active) {
            setFailed(true);
            setMediaError(
              error instanceof Error ? error.message : "封面生成失败",
            );
          }
        });
      return () => { active = false; request.release(); };
    }

    if (chatMedia) {
      if (!hostId) return;
      if (loadedKeyRef.current === cacheKey && blobUrlRef.current) return;
      const request = requestChatMedia(JSON.stringify([cacheKey, epoch, retryStep, retryAttempt]), async (signal) => {
        signal.throwIfAborted();
        if (retryStep === 0 && persistChatMedia) {
          const persisted = await readDiskMedia(cacheKey);
          signal.throwIfAborted();
          if (persisted && 'blob' in persisted) return persisted;
        }
        type ReadResult = { ok: boolean; dataUrl?: string; error?: string };
        const persist = (blob: Blob) => {
          if (kind === 'image' && persistChatMedia && blob.size <= MAX_PERSIST_BYTES) {
            void writeDiskMedia(cacheKey, { blob }).catch(() => undefined);
          }
          return { blob };
        };
        const reg = await bridge.call<{ ok: boolean; token?: string; url?: string }>('chatMedia.register', params, { connectionEpoch: epoch })
          .catch(() => null);
        signal.throwIfAborted();
        const httpUrl = reg?.ok && reg.url && httpBase
          ? bridge.resolveAssetUrl(reg.url)
          : undefined;
        if (httpUrl && kind !== 'image' && retryStep < 2) return { url: httpUrl };
        if (httpUrl && interactive && retryStep > 0 && retryStep < 2) return { url: httpUrl };
        if (httpUrl) {
          try {
            return persist(await fetchMediaBlob(httpUrl, signal));
          } catch (err) {
            signal.throwIfAborted();
            if (kind !== 'image' || err instanceof MediaTooLargeError) throw err;
          }
        }
        const read = await bridge.call<ReadResult>('chatMedia.read', reg?.token ? { token: reg.token } : params, { timeoutMs: 35_000, connectionEpoch: epoch })
          .catch(() => null);
        signal.throwIfAborted();
        let blob = read?.ok && read.dataUrl ? dataUrlToBlob(read.dataUrl) : null;
        if (!blob && kind === 'image' && taskId && relPath) {
          const artifact = await bridge.call<ReadResult>('artifacts.read', { taskId, relPath }, { timeoutMs: 25_000, connectionEpoch: epoch }).catch(() => null);
          signal.throwIfAborted();
          blob = artifact?.ok && artifact.dataUrl ? dataUrlToBlob(artifact.dataUrl) : null;
        }
        if (blob) return persist(blob);
        if (directFallbackUrl && retryStep < 2) return { url: directFallbackUrl };
        throw new Error(read?.error || '媒体暂不可预览');
      }, interactive);
      void request.promise.then((result) => {
        if (!active) return;
        revokeOwnedBlob();
        if ('blob' in result) blobUrlRef.current = URL.createObjectURL(result.blob);
        loadedKeyRef.current = cacheKey;
        setLoadedKey(cacheKey);
        setSrc('url' in result ? result.url : blobUrlRef.current);
        setFailed(false);
      }).catch((error: unknown) => {
        if (!active) return;
        setMediaError(error instanceof Error ? error.message : undefined);
        setFailed(true);
      });
      return () => { active = false; request.release(); };
    }

    const controller = new AbortController();
    const showBlob = (blob: Blob) => {
      revokeOwnedBlob();
      blobUrlRef.current = URL.createObjectURL(blob);
      loadedKeyRef.current = cacheKey;
      fromCacheRef.current = false;
      setSrc(blobUrlRef.current);
      setFailed(false);
    };
    const tryRpcFallback = async (
      registeredToken?: string,
      httpFallbackUrl?: string,
    ): Promise<boolean> => {
      if (thumbnail) return false;
      if (kind !== "image" && registeredToken) {
        try {
          const reportProgress = (value: MediaLoadProgress) => {
            if (active) setProgress(value);
          };
          // Android WebView 有时无法用播放器直接读取签名 HTTP 链接。
          const blob = httpFallbackUrl
            ? await fetchMediaBlob(httpFallbackUrl, controller.signal, reportProgress).catch(
                () => {
                  controller.signal.throwIfAborted();
                  return readMediaBlob(
                    bridge,
                    registeredToken,
                    kind,
                    controller.signal,
                    {
                      onProgress: reportProgress,
                    },
                  );
                },
              )
            : await readMediaBlob(
                bridge,
                registeredToken,
                kind,
                controller.signal,
                {
                  onProgress: reportProgress,
                },
              );
          if (active) showBlob(blob);
          return true;
        } catch (error) {
          if (active) setMediaError(error instanceof Error ? error.message : undefined);
          return false;
        }
      }
      // 图片和旧服务端仍可使用单次读取。
      try {
        const readRes = await bridge.call<{ ok: boolean; dataUrl?: string }>(
          'chatMedia.read',
          registeredToken ? { token: registeredToken } : params,
          35_000,
        );
        if (!active) return true;
        if (readRes.ok && readRes.dataUrl) {
          const blob = dataUrlToBlob(readRes.dataUrl);
          if (kind !== 'image') {
            if (!blob?.size) return false;
            showBlob(blob);
            return true;
          }
          fromCacheRef.current = false;
          setCachedMediaUrl(cacheKey, readRes.dataUrl, Number.POSITIVE_INFINITY);
          if (blob && blob.size <= MAX_PERSIST_BYTES) {
            void writeDiskMedia(cacheKey, { blob }).catch(() => undefined);
          }
          setSrc(readRes.dataUrl);
          setFailed(false);
          return true;
        }
      } catch {
          if (!active) return true;
        }

      // 某些工作区图片未登记为任务产物，保留原有读取方式。
      if (kind === 'image' && taskId && relPath) {
        try {
          const imgRes = await bridge.call<{ ok: boolean; dataUrl?: string }>(
            'artifacts.read',
            { taskId, relPath },
            25_000,
          );
          if (!active) return true;
          if (imgRes.ok && imgRes.dataUrl) {
            fromCacheRef.current = false;
            setCachedMediaUrl(cacheKey, imgRes.dataUrl, Number.POSITIVE_INFINITY);
            const blob = dataUrlToBlob(imgRes.dataUrl);
            if (blob && blob.size <= MAX_PERSIST_BYTES) {
              void writeDiskMedia(cacheKey, { blob }).catch(() => undefined);
            }
            setSrc(imgRes.dataUrl);
            setFailed(false);
            return true;
          }
        } catch {
          if (!active) return true;
        }
      }

      if (directFallbackUrl) {
        fromCacheRef.current = false;
        setSrc(directFallbackUrl);
        setFailed(false);
        return true;
      }

      return false;
    };

    const persistHttpMedia = async (httpUrl: string): Promise<void> => {
      try {
        const response = await fetch(httpUrl);
        if (!response.ok) return;
        const declared = Number(response.headers.get('content-length') ?? 0);
        if (Number.isFinite(declared) && declared > MAX_PERSIST_BYTES) return;
        const blob = await response.blob();
        if (blob.size > 0 && blob.size <= MAX_PERSIST_BYTES) {
          await writeDiskMedia(cacheKey, { blob });
        }
      } catch {
        // 落盘只是优化，失败不影响当前渲染。
      }
    };

    const load = async () => {
      // 先查落盘缓存：页面重建后不必再走一次 RPC/HTTP 下载。
      if (retryStep === 0) {
        const persisted = await readDiskMedia(cacheKey);
        if (!active) return;
        if (persisted && 'blob' in persisted) {
          revokeOwnedBlob();
          const objectUrl = URL.createObjectURL(persisted.blob);
          blobUrlRef.current = objectUrl;
          fromCacheRef.current = true;
          setSrc(objectUrl);
          setFailed(false);
          return;
        }
      }
      try {
        const forceRpcOrBlob = retryStep >= 2;
        const reg = await bridge.call<{
          ok: boolean;
          token?: string;
          url?: string;
        }>("chatMedia.register", params);
        if (!active) return;

        const hasHttpBase = Boolean(bridge.getState().activeEndpoint?.httpBaseUrl);
        const fullHttpUrl = reg.ok && reg.url && hasHttpBase ? bridge.resolveAssetUrl(reg.url) : undefined;

        if (!forceRpcOrBlob && fullHttpUrl) {
          fromCacheRef.current = false;
          setCachedMediaUrl(cacheKey, fullHttpUrl);
          setSrc(fullHttpUrl);
          setFailed(false);
          // 顺手把图片字节落盘，下次冷启动直接读本地，不再重复下载。
          if (kind === 'image') void persistHttpMedia(fullHttpUrl);
          return;
        }

        const recovered = await tryRpcFallback(reg.token, fullHttpUrl);
        if (active && !recovered) {
          setFailed(true);
        }
      } catch {
        if (!active) return;
        const recovered = await tryRpcFallback();
        if (active && !recovered) {
          setFailed(true);
        }
      }
    };

    void runMediaRequest(() => load(), controller.signal, 125_000).catch(
      (error) => {
        if (!active) return;
        setFailed(true);
        setMediaError(error instanceof Error ? error.message : "媒体加载失败");
        active = false;
        controller.abort();
      },
    );

    return () => {
      active = false;
      controller.abort();
    };
  }, [
    attachmentId,
    bridge,
    cacheKey,
    chatMedia,
    connectionPhase,
    conversationId,
    directFallbackUrl,
    enabled,
    epoch,
    hostId,
    interactive,
    kind,
    messageId,
    persistChatMedia,
    relPath,
    retryStep,
    retryAttempt,
    revokeOwnedBlob,
    taskId,
    thumbnail,
    httpBase,
    url,
  ]);

  useEffect(() => {
    if (!enabled || chatMedia || !src || !cacheKey) return;
    const expiresAt = mediaUrlExpiresAt(src);
    if (!Number.isFinite(expiresAt)) return;
    const expire = () => {
      if (Date.now() < expiresAt) return;
      deleteCachedMediaUrl(cacheKey);
      loadedKeyRef.current = null;
      setSrc(null);
      setFailed(false);
      setRetryState((previous) => ({
        key: cacheKey,
        step: 0,
        attempt: (previous.attempt ?? 0) + 1,
      }));
    };
    const timer = setTimeout(expire, Math.max(0, expiresAt - Date.now()));
    window.addEventListener("focus", expire);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", expire);
    };
  }, [cacheKey, chatMedia, enabled, src]);

  const handleMediaError = useCallback(() => {
    const attempt = JSON.stringify([cacheKey, retryStep, retryAttempt]);
    if (errorAttempt.current === attempt) return;
    errorAttempt.current = attempt;
    if (thumbnail) {
      if (retryStep === 0 && cacheKey) {
        deleteCachedMediaUrl(cacheKey);
        setSrc(null);
        setRetryState({ key: cacheKey, step: 1 });
      } else setFailed(true);
      return;
    }
    if (!cacheKey) {
      setFailed(true);
      return;
    }
    loadedKeyRef.current = null;
    setLoadedKey(null);
    deleteCachedMediaUrl(cacheKey);
    void deleteDiskMedia(cacheKey).catch(() => undefined);
    revokeOwnedBlob();

    // If URL was from cache, step 1 refreshes signed URL; if already fresh HTTP, jump straight to step 2 (RPC/Blob).
    const nextStep = chatMedia
      ? fromCacheRef.current && retryStep === 0
        ? 1
        : retryStep < 2
          ? 2
          : 3
      : retryStep + 1;
    fromCacheRef.current = false;

    if (nextStep <= 2) {
      setSrc(null);
      setFailed(false);
      setRetryState({ key: cacheKey, step: nextStep });
      return;
    }
    setFailed(true);
    setMediaError("媒体加载失败或格式不受支持，请重试或下载后打开");
  }, [
    cacheKey,
    chatMedia,
    retryAttempt,
    retryStep,
    revokeOwnedBlob,
    thumbnail,
  ]);

  const retryLoad = useCallback(() => {
    if (!cacheKey) return;
    errorAttempt.current = "";
    loadedKeyRef.current = null;
    setLoadedKey(null);
    deleteCachedMediaUrl(cacheKey);
    void deleteDiskMedia(cacheKey).catch(() => undefined);
    revokeOwnedBlob();
    fromCacheRef.current = false;
    setSrc(null);
    setFailed(false);
    setRetryState((prev) => ({
      key: cacheKey,
      step: mediaError && kind === "image" ? 1 : 0,
      attempt: (prev.attempt ?? 0) + 1,
    }));
  }, [cacheKey, kind, mediaError, revokeOwnedBlob]);

  return {
    src:
      enabled &&
      sourceStateKey === cacheKey &&
      (!chatMedia || loadedKey === cacheKey)
        ? src
        : null,
    failed,
    mediaError,
    progress,
    handleMediaError,
    retryLoad,
  };
}
