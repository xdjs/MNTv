/** Keep only the latest eligible response. A hidden page has no authority to replay old copy. */
export function watchStoryRead<T>(
  read: (signal: AbortSignal) => Promise<T | null>,
  apply: (value: T | null | undefined, signal?: AbortSignal) => void,
  observe = true,
) {
  let current: AbortController | undefined;
  let blurred = false;
  const stop = () => {
    current?.abort();
    current = undefined;
  };
  const hide = () => {
    stop();
    apply(undefined);
  };
  const start = () => {
    if (current || (observe && document.visibilityState === "hidden")) return;
    blurred = false;
    const controller = (current = new AbortController());
    const { signal } = controller;
    const deliver = (result: T | null) => {
      if (!signal.aborted) apply(result, signal);
    };
    const timer = window.setTimeout(() => {
      deliver(null);
      controller.abort();
    }, 12000);
    const clear = () => window.clearTimeout(timer);
    signal.addEventListener("abort", clear, { once: true });
    void read(signal).then(deliver, () => deliver(null)).finally(clear);
  };
  const visibility = () => document.visibilityState === "hidden" ? hide() : start();
  const blur = () => { blurred = true; };
  const focus = () => {
    if (!blurred || document.visibilityState === "hidden") return;
    hide();
    start();
  };
  start();
  if (!observe) return stop;
  document.addEventListener("visibilitychange", visibility);
  window.addEventListener("pagehide", hide);
  window.addEventListener("pageshow", start);
  window.addEventListener("blur", blur);
  window.addEventListener("focus", focus);
  return () => {
    stop();
    document.removeEventListener("visibilitychange", visibility);
    window.removeEventListener("pagehide", hide);
    window.removeEventListener("pageshow", start);
    window.removeEventListener("blur", blur);
    window.removeEventListener("focus", focus);
  };
}
