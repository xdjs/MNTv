import { useEffect, useState } from "react";
import { usePrivyAuth } from "./privyStore";

// The shared MusicNerd API (xdjs/MusicNerdAPI) that MusicNerdWeb reads the
// profile photo from. It accepts the same Privy token MNTV already holds.
const MUSICNERD_API_URL = "https://api.musicnerd.net";
// The API hands back a one-hour signed URL; refresh before it expires.
const REFRESH_MS = 45 * 60 * 1000;

/** The listener's MusicNerd profile photo (null when logged out or none set),
 *  plus a short status for diagnosing a missing photo in the prototype. */
export function useMusicNerdPhoto(): { url: string | null; status: string } {
  const { authenticated, getAccessToken } = usePrivyAuth();
  const [url, setUrl] = useState<string | null>(null);
  const [status, setStatus] = useState("idle");

  useEffect(() => {
    if (!authenticated) { setUrl(null); setStatus("logged out"); return; }
    let cancelled = false;
    const load = async () => {
      try {
        setStatus("loading");
        const token = await getAccessToken();
        if (cancelled) return;
        if (!token) { setStatus("no Privy token"); return; }
        const res = await fetch(`${MUSICNERD_API_URL}/api/user/profile-image`, {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        });
        const data = (await res.json().catch(() => ({}))) as { url?: string | null; error?: string };
        if (cancelled) return;
        if (!res.ok) { setStatus(`${res.status} ${data.error ?? ""}`.trim()); return; }
        setUrl(data.url ?? null);
        setStatus(data.url ? "ok" : "no photo on this account");
      } catch (e) {
        // Keep whatever we had; the initial or icon still shows.
        if (!cancelled) setStatus(`failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    };
    load();
    const id = setInterval(load, REFRESH_MS);
    return () => { cancelled = true; clearInterval(id); };
  }, [authenticated, getAccessToken]);

  return { url, status };
}
