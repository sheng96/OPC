import { execFile } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { runMediaRequest } from "@opc/shared/mediaLoading";
import { createMediaRequestQueue } from "@opc/shared/mediaRequestQueue";

const runFile = promisify(execFile);
const requestThumbnail = createMediaRequestQueue<Buffer>(2);
const cache = new Map<string, { bytes: Buffer; expiresAt: number }>();
const active = new Map<string, Promise<Buffer>>();
const MAX_THUMBNAIL_BYTES = 256 * 1024;

export interface VideoThumbnailSource {
  key: string;
  file?: string;
  read?: (signal: AbortSignal) => Promise<Response>;
}

export function invalidateVideoThumbnail(file: string): void {
  for (const key of cache.keys())
    if (key.startsWith(file + "\0")) cache.delete(key);
}

export async function readVideoThumbnail(
  source: VideoThumbnailSource,
): Promise<Buffer> {
  const cached = cache.get(source.key);
  if (cached && cached.expiresAt > Date.now()) {
    cache.delete(source.key);
    cache.set(source.key, cached);
    return cached.bytes;
  }
  const existing = active.get(source.key);
  if (existing) return existing;
  if (active.size >= 18) throw new Error("封面生成繁忙，请稍后重试");
  const request = requestThumbnail(source.key, (signal) =>
    runMediaRequest(
      async (signal) => {
        let dir: string | undefined;
        try {
          let file = source.file;
          if (!file && source.read) {
            dir = await mkdtemp(path.join(tmpdir(), "buddy-media-thumbnail-"));
            file = path.join(dir, "source.video");
            const response = await source.read(signal);
            if (!response.ok || !response.body)
              throw new Error("无法读取封面源视频");
            await pipeline(
              Readable.fromWeb(
                response.body as NodeReadableStream,
              ),
              createWriteStream(file),
              { signal },
            );
          }
          if (!file) throw new Error("封面源视频不存在");
          const { stdout } = await runFile(
            process.env.BUDDY_FFMPEG_PATH?.trim() || "ffmpeg",
            [
              "-hide_banner",
              "-loglevel",
              "error",
              "-nostdin",
              "-threads",
              "2",
              // 输入只接受视频容器，避免伪装的视频文件让解码器加载其他文件或网络资源。
              "-protocol_whitelist",
              "file,pipe",
              "-format_whitelist",
              "mov,matroska,ogg",
              "-i",
              file,
              "-an",
              "-sn",
              "-dn",
              "-vf",
              "thumbnail=12,scale=480:320:force_original_aspect_ratio=decrease",
              "-frames:v",
              "1",
              "-threads",
              "2",
              "-c:v",
              "mjpeg",
              "-q:v",
              "4",
              "-f",
              "image2pipe",
              "pipe:1",
            ],
            {
              encoding: "buffer",
              timeout: 15_000,
              maxBuffer: MAX_THUMBNAIL_BYTES,
              windowsHide: true,
              signal,
            },
          );
          if (stdout.length < 4 || stdout[0] !== 0xff || stdout[1] !== 0xd8)
            throw new Error("视频没有可用画面");
          cache.set(source.key, {
            bytes: stdout,
            expiresAt: Date.now() + 5 * 60_000,
          });
          while (cache.size > 64) cache.delete(cache.keys().next().value!);
          return stdout;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "ENOENT")
            throw new Error("服务端未安装 FFmpeg，暂时无法生成视频封面", { cause: error });
          throw error;
        } finally {
          if (dir) await rm(dir, { recursive: true, force: true });
        }
      },
      signal,
      30_000,
    ),
  );
  const pending = request.promise.finally(() => {
    active.delete(source.key);
    request.release();
  });
  active.set(source.key, pending);
  return pending;
}
