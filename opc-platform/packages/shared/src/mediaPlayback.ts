export function watchMediaPlayback(
  media: HTMLMediaElement,
  onTimeout: () => void,
  onReady: () => void = () => undefined,
  timeoutMs = 20_000,
  position?: { time: number; playing: boolean },
  onWaiting: () => void = () => undefined,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  const clear = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  const ready = () => {
    clear();
    if (!timedOut) onReady();
  };
  const wait = () => {
    if (timer || timedOut) return;
    onWaiting();
    timer = setTimeout(() => {
      timedOut = true;
      clear();
      onTimeout();
    }, timeoutMs);
  };
  const stalled = () => {
    if (media.readyState < 2 || !media.paused) wait();
  };
  const onProgress = () => {
    if (media.readyState >= 3) ready();
  };
  const metadata = () => {
    if (position && position.time > 0) {
      try {
        media.currentTime = Math.min(
          position.time,
          Number.isFinite(media.duration)
            ? Math.max(0, media.duration - 0.01)
            : position.time,
        );
      } catch {
        /* 媒体尚未允许跳转时，保留原生播放入口。 */
      }
      if (position.playing) void media.play().catch(() => undefined);
    }
    if (media.tagName === "AUDIO") ready();
  };
  const listeners = {
    loadstart: wait,
    waiting: wait,
    stalled,
    seeking: wait,
    loadedmetadata: metadata,
    loadeddata: ready,
    canplay: ready,
    playing: ready,
    seeked: onProgress,
    timeupdate: onProgress,
    error: clear,
    ended: clear,
  };
  for (const [event, listener] of Object.entries(listeners))
    media.addEventListener(event, listener);
  if (media.readyState < 2) wait();
  else ready();
  return () => {
    if (
      position &&
      Number.isFinite(media.currentTime) &&
      media.currentTime > 0
    ) {
      position.time = media.currentTime;
      position.playing = !media.paused && !media.ended;
    }
    clear();
    for (const [event, listener] of Object.entries(listeners))
      media.removeEventListener(event, listener);
  };
}

export function observeMediaVisibility(
  element: Element,
  visible: () => void,
): () => void {
  if (typeof IntersectionObserver === "undefined") {
    visible();
    return () => undefined;
  }
  const observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        visible();
        observer.disconnect();
      }
    },
    { rootMargin: "240px" },
  );
  observer.observe(element);
  return () => observer.disconnect();
}
