/** Bound each read or submission, including a stalled session refresh. */
export function withStoryDeadline<T>(parent: AbortSignal, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const controller = new AbortController();
    const stop = () => {
      controller.abort();
      clear();
      reject(new Error("Stories request stopped"));
    };
    const timer = window.setTimeout(stop, 12000);
    const clear = () => {
      window.clearTimeout(timer);
      parent.removeEventListener("abort", stop);
    };
    if (parent.aborted) return stop();
    parent.addEventListener("abort", stop, { once: true });
    void work(controller.signal).then(resolve, reject).finally(clear);
  });
}
