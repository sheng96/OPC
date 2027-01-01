import { afterEach, describe, expect, it, vi } from "vitest";
import { mediaUrlExpiresAt, runMediaRequest } from "./mediaLoading";
import { createMediaRequestQueue } from "./mediaRequestQueue";
afterEach(() => vi.useRealTimers());

describe("媒体读取期限与队列", () => {
  it("超时会立即取消底层请求，并释放计时器", async () => {
    vi.useFakeTimers();
    let inner: AbortSignal | undefined;
    const pending = runMediaRequest(
      (signal) => {
        inner = signal;
        return new Promise(() => undefined);
      },
      new AbortController().signal,
      100,
    );
    const checked = expect(pending).rejects.toThrow("超时");
    await vi.advanceTimersByTimeAsync(101);
    await checked;
    expect(inner?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("预览关闭会立即结束等待，已取消的任务不会启动", async () => {
    const controller = new AbortController();
    controller.abort();
    const load = vi.fn();
    await expect(
      runMediaRequest(load, controller.signal, 1000),
    ).rejects.toHaveProperty("name", "AbortError");
    expect(load).not.toHaveBeenCalled();
  });
  it("优先采用服务端有效期，并为刷新留出余量", () => {
    expect(mediaUrlExpiresAt("https://server.test/video?exp=900000", 0)).toBe(
      720000,
    );
    expect(mediaUrlExpiresAt("https://server.test/video?exp=100000", 0)).toBe(
      70000,
    );
    expect(mediaUrlExpiresAt("blob:video", 0)).toBe(Infinity);
  });
  it("共享任务最后一个使用者离开才取消，排队任务取消后不会启动", async () => {
    const queue = createMediaRequestQueue<number>(1);
    let inner: AbortSignal | undefined;
    const load = vi.fn((signal: AbortSignal) => {
      inner = signal;
      return new Promise<number>((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    });
    const first = queue("same", load);
    const shared = queue("same", load);
    const waiting = vi.fn(async () => 2);
    const queued = queue("next", waiting);
    const firstChecked = expect(first.promise).rejects.toHaveProperty("name", "AbortError");
    const queuedChecked = expect(queued.promise).rejects.toHaveProperty("name", "AbortError");
    await Promise.resolve();
    first.release();
    expect(inner?.aborted).toBe(false);
    queued.release();
    shared.release();
    await Promise.all([firstChecked, queuedChecked]);
    expect(inner?.aborted).toBe(true);
    expect(waiting).not.toHaveBeenCalled();
    first.release();
  });
  it("24 个封面请求最多同时启动两个，相同请求共用任务", async () => {
    const queue = createMediaRequestQueue<number>(2);
    let active = 0;
    let peak = 0;
    const releases: Array<() => void> = [];
    const load = vi.fn(async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise<void>((resolve) => releases.push(resolve));
      active--;
      return 1;
    });
    const requests = Array.from({ length: 24 }, (_, i) =>
      queue(String(i), load),
    );
    const duplicate = queue("0", load);
    expect(duplicate.promise).toBe(requests[0]!.promise);
    for (let i = 0; i < 30; i++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      releases.splice(0).forEach((release) => release());
    }
    await Promise.all(requests.map((request) => request.promise));
    expect(load).toHaveBeenCalledTimes(24);
    expect(peak).toBe(2);
    requests.forEach((request) => request.release());
    duplicate.release();
  });
});
