import { afterEach, expect, it, vi } from "vitest";
import { observeMediaVisibility, watchMediaPlayback } from "./mediaPlayback";

function mediaFixture() {
  return Object.assign(new EventTarget(), {
    readyState: 0,
    paused: true,
    ended: false,
    currentTime: 0,
    duration: 100,
    tagName: "VIDEO",
    play: vi.fn(async () => undefined),
  }) as unknown as HTMLMediaElement;
}
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("首帧停滞只触发一次超时，重复 stalled 不会无限延后", async () => {
  vi.useFakeTimers();
  const media = mediaFixture();
  const timeout = vi.fn();
  const stop = watchMediaPlayback(media, timeout);
  await vi.advanceTimersByTimeAsync(10_000);
  media.dispatchEvent(new Event("stalled"));
  await vi.advanceTimersByTimeAsync(10_001);
  expect(timeout).toHaveBeenCalledTimes(1);
  media.dispatchEvent(new Event("waiting"));
  await vi.advanceTimersByTimeAsync(30_000);
  expect(timeout).toHaveBeenCalledTimes(1);
  stop();
  expect(vi.getTimerCount()).toBe(0);
});
it("首帧就绪会取消超时，后续缓冲停止仍能超时恢复", async () => {
  vi.useFakeTimers();
  const media = mediaFixture();
  const timeout = vi.fn();
  const ready = vi.fn();
  const stop = watchMediaPlayback(media, timeout, ready);
  media.dispatchEvent(new Event("loadeddata"));
  await vi.advanceTimersByTimeAsync(30_000);
  expect(timeout).not.toHaveBeenCalled();
  expect(ready).toHaveBeenCalled();
  media.dispatchEvent(new Event("waiting"));
  await vi.advanceTimersByTimeAsync(20_001);
  expect(timeout).toHaveBeenCalledTimes(1);
  stop();
});
it("刷新地址后恢复原来的播放位置，关闭预览会清理计时器", () => {
  vi.useFakeTimers();
  const media = mediaFixture();
  const position = { time: 42, playing: true };
  const stop = watchMediaPlayback(media, vi.fn(), vi.fn(), 20000, position);
  media.dispatchEvent(new Event("loadedmetadata"));
  expect(media.currentTime).toBe(42);
  expect(media.play).toHaveBeenCalledTimes(1);
  stop();
  expect(vi.getTimerCount()).toBe(0);
});
it("只有进入可见区域附近才会启动媒体加载", () => {
  let callback!: IntersectionObserverCallback;
  const disconnect = vi.fn();
  const observe = vi.fn();
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(fn: IntersectionObserverCallback) {
        callback = fn;
      }
      observe = observe;
      disconnect = disconnect;
    },
  );
  const visible = vi.fn();
  const stop = observeMediaVisibility({} as Element, visible);
  callback(
    [{ isIntersecting: false }] as IntersectionObserverEntry[],
    {} as IntersectionObserver,
  );
  expect(visible).not.toHaveBeenCalled();
  callback(
    [{ isIntersecting: true }] as IntersectionObserverEntry[],
    {} as IntersectionObserver,
  );
  expect(visible).toHaveBeenCalledOnce();
  expect(disconnect).toHaveBeenCalled();
  stop();
});
