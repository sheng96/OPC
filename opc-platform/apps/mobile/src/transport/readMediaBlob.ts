import { MAX_AV_BYTES, MEDIA_CHUNK_BYTES } from '@opc/shared/mediaFormats';
import type { RemoteOpcBridge } from './remoteOpcBridge';
import {
  runMediaRequest,
  type MediaLoadProgress,
} from "@opc/shared/mediaLoading";

interface MediaReadResult {
  ok: boolean;
  error?: string;
  dataUrl?: string;
  offset?: number;
  totalBytes?: number;
}

/** 仅在无法直连播放时使用。每次只保留一段 Base64，播放器通过 Blob 支持跳转。 */
export async function readMediaBlob(
  bridge: Pick<RemoteOpcBridge, "call" | "getState">,
  token: string,
  kind: "audio" | "video",
  signal: AbortSignal,
  options: {
    onProgress?: (progress: MediaLoadProgress) => void;
    timeoutMs?: number;
  } = {},
): Promise<Blob> {
  return runMediaRequest(
    (signal) =>
      readMediaBlobParts(bridge, token, kind, signal, options.onProgress),
    signal,
    options.timeoutMs ?? 120_000,
  );
}

async function readMediaBlobParts(
  bridge: Pick<RemoteOpcBridge, "call" | "getState">,
  token: string,
  kind: "audio" | "video",
  signal: AbortSignal,
  onProgress?: (progress: MediaLoadProgress) => void,
): Promise<Blob> {
  const { connectionEpoch } = bridge.getState();
  const chunks: Blob[] = [];
  let offset = 0;
  let total: number | undefined;
  let type: string | undefined;
  do {
    signal.throwIfAborted();
    const result = await bridge.call<MediaReadResult>(
      'chatMedia.read', { token, offset }, { timeoutMs: 35_000, connectionEpoch },
    );
    signal.throwIfAborted();
    if (!result.ok || !result.dataUrl) throw new Error(result.error || '媒体读取失败');
    const header = /^data:((?:audio|video)\/[^;,]+);base64,/.exec(result.dataUrl);
    const mime = header?.[1];
    if (!header || !mime?.startsWith(kind + '/') || (type && type !== mime)) {
      throw new Error('媒体类型不匹配');
    }
    type = mime;
    const binary = atob(result.dataUrl.slice(header[0].length));
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    // 旧服务器只会返回一次完整响应，不再发起下一段请求。
    if (
      offset === 0 &&
      result.offset === undefined &&
      result.totalBytes === undefined
    ) {
      if (!bytes.length || bytes.length > 12 * 1024 * 1024) throw new Error('媒体长度无效');
      onProgress?.({ loadedBytes: bytes.length, totalBytes: bytes.length });
      return new Blob([bytes], { type });
    }
    total ??= result.totalBytes;
    if (!total || !Number.isSafeInteger(total) || total > MAX_AV_BYTES || total <= offset ||
        result.offset !== offset || result.totalBytes !== total ||
        bytes.length !== Math.min(MEDIA_CHUNK_BYTES, total - offset)) {
      throw new Error('媒体分段范围无效');
    }
    chunks.push(new Blob([bytes]));
    offset += bytes.length;
    onProgress?.({ loadedBytes: offset, totalBytes: total });
  } while (offset < total);
  return new Blob(chunks, { type });
}
