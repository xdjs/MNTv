import type { StoriesApi } from "./environment";

const switched = () => new DOMException("The Stories API was switched", "AbortError");

/** One request to one API. It stops with its caller or when the tester switches, and a late reply is discarded. */
export async function untilSwitched<T>(api: StoriesApi, signal: AbortSignal,
  work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const change = api.switched;
  if (!change) return work(signal);
  if (change.aborted) throw switched();
  const request = new AbortController();
  const stop = () => request.abort();
  if (signal.aborted) stop();
  signal.addEventListener("abort", stop);
  change.addEventListener("abort", stop);
  try {
    const value = await work(request.signal);
    if (change.aborted) throw switched();
    return value;
  } finally {
    signal.removeEventListener("abort", stop);
    change.removeEventListener("abort", stop);
  }
}
