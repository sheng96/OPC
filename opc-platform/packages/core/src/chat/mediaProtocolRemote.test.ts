import { afterEach, expect, it, vi } from "vitest";
import {
  handleChatMediaRequest,
  readChatMediaDataUrl,
  registerRemoteMedia,
} from "./mediaProtocol";

vi.mock("node:dns/promises", () => ({
  lookup: vi.fn(async () => [{ address: "93.184.216.34" }]),
}));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("响应头之后正文停滞会超时、中止上游并返回可处理的错误", async () => {
  vi.useFakeTimers();
  let upstreamSignal: AbortSignal | undefined;
  const cancel = vi.fn();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url, options) => {
      upstreamSignal = options.signal;
      return new Response(new ReadableStream({ cancel }), {
        headers: { "content-type": "video/mp4" },
      });
    }),
  );
  const uri = await registerRemoteMedia(
    "https://media.example/stalled.mp4",
    "video",
  );
  const pending = readChatMediaDataUrl(uri);
  await vi.advanceTimersByTimeAsync(15_001);
  await expect(pending).resolves.toMatchObject({
    ok: false,
    error: "媒体数据接收超时",
  });
  expect(upstreamSignal?.aborted).toBe(true);
  expect(cancel).toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});
it("持续有小块数据时仍受 RPC 总读取时间限制", async () => {
  vi.useFakeTimers();
  let timer: ReturnType<typeof setInterval>;
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              timer = setInterval(
                () => controller.enqueue(new Uint8Array([1])),
                1000,
              );
            },
            cancel() {
              clearInterval(timer);
            },
          }),
          { headers: { "content-type": "video/mp4" } },
        ),
    ),
  );
  const uri = await registerRemoteMedia(
    "https://media.example/slow.mp4",
    "video",
  );
  const pending = readChatMediaDataUrl(uri);
  await vi.advanceTimersByTimeAsync(30_001);
  await expect(pending).resolves.toMatchObject({ ok: false });
  expect(vi.getTimerCount()).toBe(0);
});
it("远程 HEAD 不下载视频正文", async () => {
  const fetcher = vi.fn(
    async () =>
      new Response(null, {
        headers: { "content-type": "video/mp4", "content-length": "123" },
      }),
  );
  vi.stubGlobal("fetch", fetcher);
  const uri = await registerRemoteMedia(
    "https://media.example/head.mp4",
    "video",
  );
  const response = await handleChatMediaRequest(uri.split("/").pop()!, {
    method: "HEAD",
    rangeHeader: null,
    signal: new AbortController().signal,
  });
  expect(response.status).toBe(200);
  expect(response.body).toBeNull();
  expect(fetcher).toHaveBeenCalledWith(
    expect.any(URL),
    expect.objectContaining({ method: "HEAD" }),
  );
});
it("关闭客户端请求会中止仍在等待的上游正文并清理超时任务", async () => {
  vi.useFakeTimers();
  const cancel = vi.fn();
  let upstreamSignal: AbortSignal | undefined;
  vi.stubGlobal("fetch", vi.fn(async (_url, options) => {
    upstreamSignal = options.signal;
    return new Response(new ReadableStream({ cancel }), { headers: { "content-type": "video/mp4" } });
  }));
  const uri = await registerRemoteMedia("https://media.example/cancel.mp4", "video");
  const controller = new AbortController();
  const response = await handleChatMediaRequest(uri.split("/").pop()!, { method: "GET", rangeHeader: null, signal: controller.signal });
  const checked = expect(response.arrayBuffer()).rejects.toHaveProperty("name", "AbortError");
  controller.abort();
  await checked;
  expect(upstreamSignal?.aborted).toBe(true);
  expect(cancel).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});
