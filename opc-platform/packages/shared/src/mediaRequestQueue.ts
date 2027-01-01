interface Job<T> {
  controller: AbortController;
  promise: Promise<T>;
  users: number;
  started: boolean;
  start: () => void;
  reject: (error: unknown) => void;
}

export function createMediaRequestQueue<T>(limit = 3) {
  const jobs = new Map<string, Job<T>>();
  const pending: Job<T>[] = [];
  let running = 0;
  const drain = () => {
    while (pending.length && running < limit) pending.shift()!.start();
  };
  return (
    key: string,
    load: (signal: AbortSignal) => Promise<T>,
    priority = false,
  ) => {
    let job = jobs.get(key);
    if (!job) {
      const controller = new AbortController();
      let resolve!: (value: T) => void;
      let reject!: (error: unknown) => void;
      const promise = new Promise<T>((ok, fail) => {
        resolve = ok;
        reject = fail;
      });
      const entry: Job<T> = {
        controller,
        promise,
        reject,
        users: 0,
        started: false,
        start() {
          entry.started = true;
          running++;
          void Promise.resolve()
            .then(() => {
              controller.signal.throwIfAborted();
              return load(controller.signal);
            })
            .then(resolve, reject)
            .finally(() => {
              if (jobs.get(key) === entry) jobs.delete(key);
              running--;
              drain();
            });
        },
      };
      jobs.set(key, entry);
      job = entry;
      if (priority) pending.unshift(entry);
      else pending.push(entry);
    } else if (priority && !job.started) {
      pending.splice(pending.indexOf(job), 1);
      pending.unshift(job);
    }
    const entry = job;
    entry.users++;
    drain();
    let released = false;
    return {
      promise: entry.promise,
      release() {
        if (released) return;
        released = true;
        if (--entry.users !== 0 || jobs.get(key) !== entry) return;
        jobs.delete(key);
        entry.controller.abort();
        if (!entry.started) {
          pending.splice(pending.indexOf(entry), 1);
          entry.reject(entry.controller.signal.reason);
        }
      },
    };
  };
}
