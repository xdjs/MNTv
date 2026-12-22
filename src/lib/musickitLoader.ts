// The sign-in window and playback engine share one SDK request.
const MUSICKIT_SRC = "https://js-cdn.music.apple.com/musickit/v3/musickit.js";
const LOAD_TIMEOUT_MS = 15_000;
let sdkPromise: Promise<void> | null = null;

/** Reset module-level SDK state only for tests. */
export function _resetMusicKitLoaderForTests(): void {
  sdkPromise = null;
}

export function loadMusicKitSDK(): Promise<void> {
  if (typeof window === "undefined" || window.MusicKit) return Promise.resolve();
  if (sdkPromise) return sdkPromise;
  sdkPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${MUSICKIT_SRC}"]`);
    const script = existing ?? document.createElement("script");
    const cleanup = () => {
      clearTimeout(timeout);
      document.removeEventListener("musickitloaded", ready);
      window.removeEventListener("musickitloaded", ready);
      script.removeEventListener("error", failed);
    };
    const ready = () => { cleanup(); resolve(); };
    const failed = () => {
      cleanup();
      // An errored or timed-out element never issues another request.
      script.remove();
      sdkPromise = null;
      reject(new Error("MusicKit JS did not load"));
    };
    const timeout = window.setTimeout(failed, LOAD_TIMEOUT_MS);
    document.addEventListener("musickitloaded", ready);
    window.addEventListener("musickitloaded", ready);
    script.addEventListener("error", failed);
    if (!existing) {
      script.src = MUSICKIT_SRC;
      script.async = true;
      document.head.appendChild(script);
    }
  });
  return sdkPromise;
}
