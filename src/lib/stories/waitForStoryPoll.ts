/** Stop immediately on a skip, a hidden document or unmount. */
export function waitForStoryPoll(signal: AbortSignal, ms: number) {
  return new Promise<void>(resolve => {
    if (signal.aborted) return resolve();
    const done = () => {
      window.clearTimeout(id);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const id = window.setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}
