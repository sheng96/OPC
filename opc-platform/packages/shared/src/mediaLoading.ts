export interface MediaLoadProgress {
  loadedBytes: number;
  totalBytes: number;
}

export function runMediaRequest<T>(
  load: (signal: AbortSignal) => Promise<T>,
  signal: AbortSignal,
  timeoutMs: number,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const controller = new AbortController();
    const abort = () => controller.abort(signal.reason);
    const timer = setTimeout(
      () => controller.abort(new Error("媒体加载超时，请重试或下载后打开")),
      timeoutMs,
    );
    const cleanup = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
    };
    controller.signal.addEventListener(
      "abort",
      () => {
        cleanup();
        reject(controller.signal.reason);
      },
      { once: true },
    );
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    if (!controller.signal.aborted) {
      void Promise.resolve()
        .then(() => {
          controller.signal.throwIfAborted();
          return load(controller.signal);
        })
        .then(
          (value) => {
            cleanup();
            resolve(value);
          },
          (error) => {
            cleanup();
            reject(error);
          },
        );
    }
  });
}

export function mediaUrlExpiresAt(src: string, now = Date.now()): number {
  if (!/^https?:/i.test(src)) return Number.POSITIVE_INFINITY;
  try {
    const exp = Number(new URL(src).searchParams.get("exp"));
    return exp > 0
      ? Math.min(exp - 30_000, now + 12 * 60_000)
      : now + 12 * 60_000;
  } catch {
    return now + 12 * 60_000;
  }
}
