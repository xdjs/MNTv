/** Only the service window we opened can resume a pending Apple connection.
 * Never forward a URL, a token or response data to the opener. */
export function returnFromMusicKit(): boolean {
  try {
    const marker = sessionStorage.getItem("mntv:music-window");
    if (!marker) return false;
    const [time, key] = marker.split(":");
    const elapsed = Date.now() - Number(time);
    if (!key || !Number.isFinite(elapsed) || elapsed < 0 || elapsed > 10 * 60_000) return false;
    window.name = "apple-music-service-view";
    // Wait for this navigation to commit before MusicKit re-targets the
    // window. A redirect initiated during load can be discarded by WebKit.
    const notify = () => {
      if (window.opener && !window.opener.closed) {
        window.opener.postMessage("mntv:music-return", location.origin);
      } else if (typeof BroadcastChannel !== "undefined") {
        const channel = new BroadcastChannel("mntv:" + key);
        channel.postMessage("mntv:music-return");
        window.setTimeout(() => channel.close(), 1000);
      } else window.close();
    };
    // A fully isolated browser window may have no route back. It must
    // never boot the app or leave a blank service window behind.
    window.setTimeout(() => window.close(), 8000);
    if (document.readyState === "complete") notify();
    else window.addEventListener("load", () => window.setTimeout(notify, 0), { once: true });
    return true;
  } catch { return false; }
}
