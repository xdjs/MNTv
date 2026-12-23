type Authorization = { authorize(): Promise<string> };

/** MusicKit JS v3 targets this named window. Reserve it during the click,
 * before waiting for our developer token. Only the SDK returns credentials. */
export function authorizeInMusicWindow(
  prepare: () => Promise<Authorization>, signal?: AbortSignal,
): Promise<string | null> {
  if (signal?.aborted) return Promise.resolve(null);
  const popup = window.open("about:blank", "apple-music-service-view", "popup,width=650,height=650");
  if (!popup || popup === window) return Promise.resolve(null);
  let channel: BroadcastChannel | undefined;
  try {
    const key = crypto.randomUUID();
    popup.sessionStorage.setItem("mntv:music-window", Date.now() + ":" + key);
    if (typeof BroadcastChannel !== "undefined") channel = new BroadcastChannel("mntv:" + key);
  } catch { /* The standard MusicKit flow can work without storage. */ }

  return new Promise(resolve => {
    let finished = false;
    let music: Authorization | undefined;
    let attempts = 0;
    const finish = (token: string | null) => {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      clearInterval(watchClosed);
      channel?.close();
      signal?.removeEventListener("abort", cancel);
      window.removeEventListener("message", returned);
      if (!popup.closed) popup.close();
      resolve(token);
    };
    const cancel = () => finish(null);
    const start = async () => {
      if (finished || popup.closed || !music || attempts >= 2) return cancel();
      const current = ++attempts;
      try {
        const token = await music.authorize();
        if (token) finish(token);
        else if (attempts === current) cancel();
      } catch {
        if (attempts === current) cancel();
      }
    };
    const returned = (event: MessageEvent) => {
      if (event.origin !== location.origin || event.source !== popup || event.data !== "mntv:music-return") return;
      // Apple sent the signed-in window back to us without finishing.
      // Ask MusicKit to resume in the same window, once, from this tab.
      if (attempts) void start();
    };
    // Apple sign-in can clear both window.opener and the window name.
    // This origin-scoped channel exists only for the marked window.
    if (channel) channel.onmessage = event => {
      if (event.data === "mntv:music-return" && attempts) void start();
    };
    // On a redirected second attempt MusicKit may leave its promise
    // pending after cancellation. Give a successful grant time to settle.
    let closedAt = 0;
    const watchClosed = setInterval(() => {
      if (!popup.closed) return;
      closedAt ||= Date.now();
      if (Date.now() - closedAt >= 4000) cancel();
    }, 500);
    const timeout = setTimeout(cancel, 10 * 60_000);
    window.addEventListener("message", returned);
    signal?.addEventListener("abort", cancel, { once: true });
    prepare().then(ready => { music = ready; void start(); }, cancel);
  });
}
