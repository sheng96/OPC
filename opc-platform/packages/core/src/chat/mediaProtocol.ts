import {
  getMediaFileMimeType,
  MAX_AV_BYTES,
  MEDIA_CHUNK_BYTES,
} from "@opc/shared/mediaFormats";
import { parseByteRange } from "../preview/docTypes";
import type {
  CustomScheme,
  ProtocolSession as Session,
} from "../ports/protocol";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { createReadStream, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { invalidateVideoThumbnail, readVideoThumbnail } from "./mediaThumbnail";
import { runMediaRequest } from "@opc/shared/mediaLoading";

export const CHAT_MEDIA_SCHEME = "opc-media";
export const CHAT_MEDIA_ORIGIN = `${CHAT_MEDIA_SCHEME}://asset`;
const MAX_IMAGE = 25 * 1024 * 1024;

function streamRemoteMedia(
  body: ReadableStream<Uint8Array>,
  abort: AbortController,
  detach: () => void,
  max: number,
) {
  const reader = body.getReader();
  let bytes = 0;
  let idle: ReturnType<typeof setTimeout> | undefined;
  let total: ReturnType<typeof setTimeout> | undefined;
  let onAbort: () => void;
  const cleanup = () => {
    clearTimeout(idle);
    clearTimeout(total);
    detach();
    abort.signal.removeEventListener("abort", onAbort);
  };
  return new ReadableStream<Uint8Array>({
    start(controller) {
      onAbort = () => {
        cleanup();
        void reader.cancel().catch(() => undefined);
        controller.error(abort.signal.reason ?? new Error("媒体读取已中止"));
      };
      abort.signal.addEventListener("abort", onAbort, { once: true });
      total = setTimeout(
        () => abort.abort(new Error("媒体读取超时")),
        10 * 60_000,
      );
      if (abort.signal.aborted) onAbort();
    },
    async pull(controller) {
      idle = setTimeout(
        () => abort.abort(new Error("媒体数据接收超时")),
        15_000,
      );
      try {
        const { done, value } = await reader.read();
        clearTimeout(idle);
        if (abort.signal.aborted) return;
        if (done) {
          cleanup();
          controller.close();
          return;
        }
        bytes += value.byteLength;
        if (bytes > max) {
          abort.abort(new Error("media exceeds size limit"));
          return;
        }
        controller.enqueue(value);
      } catch (error) {
        cleanup();
        controller.error(error);
      }
    },
    cancel() {
      cleanup();
      abort.abort();
      return reader.cancel();
    },
  });
}

export const CHAT_MEDIA_CUSTOM_SCHEME: CustomScheme = {
  scheme: CHAT_MEDIA_SCHEME,
  privileges: {
    standard: true,
    secure: true,
    supportFetchAPI: true,
    corsEnabled: true,
    stream: true,
  },
};

export async function handleChatMediaRequest(
  id: string,
  request: { method?: string; rangeHeader: string | null; signal: AbortSignal },
): Promise<Response> {
  try {
    const item = registrations.get(id);
    if (!item || item.expiresAt <= Date.now()) {
      registrations.delete(id);
      return new Response("not found", { status: 404 });
    }
    let response: Response;
    if (item.url) {
      let remote = new URL(item.url);
      const rangeHeader = item.kind !== "image" ? request.rangeHeader : null;
      for (let i = 0; i < 6; i++) {
        if (
          remote.protocol !== "https:" ||
          (await isPrivateHost(remote.hostname))
        )
          return new Response("forbidden", { status: 403 });
        const headerController = new AbortController();
        const headerTimer = setTimeout(() => headerController.abort(), 15_000);
        const onClientAbort = () => headerController.abort();
        request.signal.addEventListener("abort", onClientAbort, { once: true });
        if (request.signal.aborted) onClientAbort();
        const upstreamHeaders: Record<string, string> = {
          accept: `${item.kind}/*,*/*;q=0.8`,
          "user-agent":
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        };
        if (rangeHeader && /^bytes=\d*-\d*$/.test(rangeHeader)) {
          upstreamHeaders.range = rangeHeader;
        }
        try {
          response = await fetch(remote, {
            redirect: "manual",
            signal: headerController.signal,
            headers: upstreamHeaders,
            method: request.method === "HEAD" ? "HEAD" : "GET",
          });
        } catch (error) {
          request.signal.removeEventListener("abort", onClientAbort);
          throw error;
        } finally {
          clearTimeout(headerTimer);
        }
        if ([301, 302, 303, 307, 308].includes(response.status)) {
          request.signal.removeEventListener("abort", onClientAbort);
          void response.body?.cancel().catch(() => undefined);
          const location = response.headers.get("location");
          if (!location) return new Response("bad redirect", { status: 502 });
          remote = new URL(location, remote);
          continue;
        }
        if (!response.ok) {
          request.signal.removeEventListener("abort", onClientAbort);
          void response.body?.cancel().catch(() => undefined);
          return new Response("upstream failed", {
            status: response.status === 416 ? 416 : 502,
          });
        }
        const mime =
          response.headers
            .get("content-type")
            ?.split(";")[0]
            ?.trim()
            .toLowerCase() ?? "";
        if (!mime.startsWith(`${item.kind}/`) || mime === "image/svg+xml") {
          request.signal.removeEventListener("abort", onClientAbort);
          void response.body?.cancel().catch(() => undefined);
          return new Response("unsupported media type", { status: 415 });
        }
        const max = item.kind === "image" ? MAX_IMAGE : MAX_AV_BYTES;
        const lengthHeader = response.headers.get("content-length");
        const length = Number(lengthHeader ?? 0);
        if (length > max) {
          request.signal.removeEventListener("abort", onClientAbort);
          void response.body?.cancel().catch(() => undefined);
          return new Response("too large", { status: 413 });
        }
        if (!response.body && request.method !== "HEAD") {
          request.signal.removeEventListener("abort", onClientAbort);
          return new Response("empty response", { status: 502 });
        }
        const detach = () =>
          request.signal.removeEventListener("abort", onClientAbort);
        const cappedStream = response.body
          ? streamRemoteMedia(response.body, headerController, detach, max)
          : null;
        if (!cappedStream) detach();
        const outHeaders = new Headers({
          "Content-Type": mime,
          "Cache-Control": "no-store",
        });
        if (lengthHeader && Number.isFinite(length) && length > 0) {
          outHeaders.set("Content-Length", String(length));
        }
        const acceptRanges = response.headers.get("accept-ranges");
        if (acceptRanges) outHeaders.set("Accept-Ranges", acceptRanges);
        const contentRange = response.headers.get("content-range");
        if (response.status === 206 && contentRange) {
          outHeaders.set("Content-Range", contentRange);
        }
        return new Response(cappedStream, {
          status: response.status === 206 ? 206 : 200,
          headers: outHeaders,
        });
      }
      return new Response("too many redirects", { status: 502 });
    }
    const file = item.file!;
    const st = statSync(file);
    const mime = getMediaFileMimeType(file, item.kind);
    const max = item.kind === "image" ? MAX_IMAGE : MAX_AV_BYTES;
    if (!mime || st.size > max)
      return new Response("unsupported artifact", { status: 415 });
    const range = parseByteRange(request.rangeHeader, st.size);
    if (range.kind === "invalid") {
      return new Response(null, {
        status: 416,
        headers: { "Content-Range": "bytes */" + st.size },
      });
    }
    const { start, end } =
      range.kind === "partial" ? range : { start: 0, end: st.size - 1 };
    const status = range.kind === "partial" ? 206 : 200;
    const headers = new Headers({
      "Content-Type": mime,
      "Content-Length": String(end - start + 1),
      "Accept-Ranges": "bytes",
      "Cache-Control": "no-store",
    });
    if (mime === "image/svg+xml") {
      headers.set("Content-Security-Policy", "sandbox; default-src 'none'");
      headers.set("X-Content-Type-Options", "nosniff");
    }
    if (status === 206)
      headers.set("Content-Range", `bytes ${start}-${end}/${st.size}`);
    if (request.method === "HEAD" || st.size === 0)
      return new Response(null, { status, headers });
    const stream = Readable.toWeb(
      createReadStream(file, { start, end, signal: request.signal }),
      {
        // Web 流默认按块计数，限制预读以便播放器跳转时及时停止读取。
        strategy: { highWaterMark: 1 },
      },
    ) as ReadableStream<Uint8Array>;
    return new Response(stream, { status, headers });
  } catch {
    return new Response("media unavailable", { status: 400 });
  }
}

export function handleChatMediaProtocol(session: Session, _workspaceRoot: string): void {
  session.protocol.handle(CHAT_MEDIA_SCHEME, async (request) => {
    try {
      const u = new URL(request.url);
      const id = u.pathname.slice(1);
      return await handleChatMediaRequest(id, {
        method: request.method,
        rangeHeader: request.headers.get('range'),
        signal: request.signal,
      });
    } catch { return new Response('media unavailable', { status: 400 }); }
  });
}

export async function registerRemoteMedia(url: string, kind: 'image' | 'video' | 'audio'): Promise<string> {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || await isPrivateHost(parsed.hostname)) throw new Error('媒体链接必须是可公开访问的 HTTPS 地址');
  const token = crypto.randomUUID();
  // Session is populated by the registrar installed below.
  rememberRegistration(token, { kind, url: parsed.href });
  return `${CHAT_MEDIA_ORIGIN}/${token}`;
}

export function registerLocalMediaFile(absPath: string, kind: 'image' | 'video' | 'audio'): string {
  const file = realpathSync(absPath);
  if (!getMediaFileMimeType(file, kind)) {
    throw new Error('unsupported media type');
  }
  const max = kind === 'image' ? MAX_IMAGE : MAX_AV_BYTES;
  const st = statSync(file);
  if (!st.isFile() || st.size > max) {
    throw new Error('media size or type is not allowed');
  }
  const token = crypto.randomUUID();
  rememberRegistration(token, { kind, file });
  return `${CHAT_MEDIA_ORIGIN}/${token}`;
}

export function registerArtifactMedia(_taskId: string, workspaceRelPath: string, relPath: string, kind: 'image' | 'video' | 'audio', workspaceRoot: string): string {
  const taskDir = path.resolve(workspaceRoot, workspaceRelPath);
  const lexicalFile = path.resolve(taskDir, relPath);
  const root = path.resolve(workspaceRoot);
  if (lexicalFile === taskDir || !lexicalFile.startsWith(`${taskDir}${path.sep}`) || !lexicalFile.startsWith(`${root}${path.sep}`)) throw new Error('artifact path escapes workspace');
  const file = realpathSync(lexicalFile);
  if (!file.startsWith(`${realpathSync(taskDir)}${path.sep}`) || !file.startsWith(`${realpathSync(root)}${path.sep}`)) throw new Error('artifact path escapes workspace');
  if (!getMediaFileMimeType(file, kind)) throw new Error('unsupported artifact type');
  const max = kind === 'image' ? MAX_IMAGE : MAX_AV_BYTES;
  if (!statSync(file).isFile() || statSync(file).size > max) throw new Error('artifact size or type is not allowed');
  const token = crypto.randomUUID();
  rememberRegistration(token, { kind, file });
  return `${CHAT_MEDIA_ORIGIN}/${token}`;
}

/**
 * Reads a previously registered media token into a bounded `data:` URL for E2EE WebSocket
 * transport when direct HTTP streaming is unavailable (e.g. Relay or WebView fallback).
 */
export async function readChatMediaDataUrl(
  tokenOrUri: string,
  offset?: number,
): Promise<
  | {
      ok: true;
      dataUrl: string;
      mimeType: string;
      offset?: number;
      totalBytes?: number;
    }
  | { ok: false; error: string }
> {
  try {
    return await runMediaRequest(
      (signal) => readChatMediaDataUrlInternal(tokenOrUri, offset, signal),
      new AbortController().signal,
      30_000,
    );
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "媒体读取失败",
    };
  }
}

async function readChatMediaDataUrlInternal(
  tokenOrUri: string,
  offset: number | undefined,
  signal: AbortSignal,
): Promise<
  | {
      ok: true;
      dataUrl: string;
      mimeType: string;
      offset?: number;
      totalBytes?: number;
    }
  | { ok: false; error: string }
> {
  const token = tokenOrUri.startsWith(`${CHAT_MEDIA_ORIGIN}/`)
    ? tokenOrUri.slice(CHAT_MEDIA_ORIGIN.length + 1)
    : tokenOrUri;
  if (
    offset !== undefined &&
    (!Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset >= MAX_AV_BYTES ||
      registrations.get(token)?.kind === "image")
  ) {
    return { ok: false, error: "无效的媒体偏移量" };
  }
  const controller = new AbortController();
  const res = await handleChatMediaRequest(token, {
    method: "GET",
    rangeHeader:
      offset === undefined
        ? null
        : `bytes=${offset}-${offset + MEDIA_CHUNK_BYTES - 1}`,
    signal: AbortSignal.any([signal, controller.signal]),
  });
  if (!res.ok || !res.body) {
    return { ok: false, error: `媒体读取失败（HTTP ${res.status}）` };
  }
  let maxBytes = 12 * 1024 * 1024;
  let part: { offset: number; totalBytes: number } | undefined;
  if (offset !== undefined) {
    // 不支持 Range 的上游只允许首次按原有上限返回完整文件。
    if (res.status === 206) {
      const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(
        res.headers.get("content-range") ?? "",
      );
      const totalBytes = Number(match?.[3]);
      const end = Math.min(offset + MEDIA_CHUNK_BYTES, totalBytes) - 1;
      if (
        !match ||
        Number(match[1]) !== offset ||
        Number(match[2]) !== end ||
        !Number.isSafeInteger(totalBytes) ||
        totalBytes <= offset ||
        totalBytes > MAX_AV_BYTES
      ) {
        await res.body.cancel();
        return { ok: false, error: "媒体分段范围无效" };
      }
      maxBytes = end - offset + 1;
      part = { offset, totalBytes };
    } else if (offset !== 0) {
      await res.body.cancel();
      return { ok: false, error: "媒体不支持分段读取" };
    }
  }
  const declaredLength = Number(res.headers.get("content-length") ?? 0);
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    await res.body.cancel().catch(() => undefined);
    return {
      ok: false,
      error: `媒体超过安全传输上限（${Math.round(maxBytes / (1024 * 1024))} MB）`,
    };
  }
  const mimeType =
    res.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ||
    "application/octet-stream";
  const chunks: Buffer[] = [];
  let total = 0;
  const reader = res.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        controller.abort();
        await reader.cancel().catch(() => undefined);
        return {
          ok: false,
          error: `媒体超过安全传输上限（${Math.round(maxBytes / (1024 * 1024))} MB）`,
        };
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  if (part && total !== maxBytes) return { ok: false, error: "媒体分段不完整" };
  const b64 = Buffer.concat(chunks, total).toString("base64");
  return {
    ok: true,
    mimeType,
    dataUrl: `data:${mimeType};base64,${b64}`,
    ...part,
  };
}

export async function readChatMediaThumbnail(token: string): Promise<string> {
  const item = registrations.get(token);
  if (!item || item.kind !== "video" || item.expiresAt <= Date.now())
    throw new Error("视频预览已过期，请重试");
  const stat = item.file ? statSync(item.file) : undefined;
  const key = item.file
    ? item.file + "\0" + stat!.size + ":" + stat!.mtimeMs
    : "url:" + item.url;
  const bytes = await readVideoThumbnail({
    key,
    file: item.file,
    read: (signal) =>
      handleChatMediaRequest(token, {
        method: "GET",
        rangeHeader: null,
        signal,
      }),
  });
  if (
    registrations.get(token) !== item ||
    (item.file && !statSync(item.file).isFile())
  )
    throw new Error("视频已被移除");
  return "data:image/jpeg;base64," + bytes.toString("base64");
}

const REGISTRATION_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_REGISTRATIONS = 1000;
const registrations = new Map<
  string,
  {
    kind: "image" | "video" | "audio";
    url?: string;
    file?: string;
    expiresAt: number;
  }
>();

/** Revokes any in-memory `opc-media://` tokens bound to a deleted local file. */
export function revokeMediaForFile(absPath: string): void {
  const normalized = path.resolve(absPath);
  invalidateVideoThumbnail(normalized);
  const comparable =
    process.platform === "win32" ? normalized.toLowerCase() : normalized;
  for (const [token, entry] of registrations) {
    if (!entry.file) continue;
    const entryPath = path.resolve(entry.file);
    const entryComparable =
      process.platform === "win32" ? entryPath.toLowerCase() : entryPath;
    if (entryComparable === comparable) {
      registrations.delete(token);
    }
  }
}
function rememberRegistration(token: string, value: { kind: 'image'|'video'|'audio'; url?: string; file?: string }): void {
  const now = Date.now();
  for (const [key, registration] of registrations) if (registration.expiresAt <= now) registrations.delete(key);
  while (registrations.size >= MAX_REGISTRATIONS) registrations.delete(registrations.keys().next().value!);
  registrations.set(token, { ...value, expiresAt: now + REGISTRATION_TTL_MS });
}
async function isPrivateHost(hostname: string): Promise<boolean> {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true;
  const addresses = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => []);
  return addresses.length === 0 || addresses.some(({address}) => {
    const a=address.toLowerCase();
    if (a.includes(':')) return a==='::1'||a==='::'||a.startsWith('fc')||a.startsWith('fd')||a.startsWith('fe80:')||a.startsWith('::ffff:127.')||a.startsWith('::ffff:10.')||a.startsWith('::ffff:192.168.')||a.startsWith('::ffff:169.254:');
    const [x=0,y=0] = a.split('.').map(Number);
    return x===10||x===127||x===0||x===169&&y===254||x===172&&y>=16&&y<=31||x===192&&y===168||x>=224;
  });
}
