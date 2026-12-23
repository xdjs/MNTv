import { authorizeInMusicWindow } from "@/lib/musicKitWindow";
import { ensureSupabaseSession } from "@/lib/ensureSupabaseSession";
import { supabase } from "@/integrations/supabase/client";
import { loadMusicKitSDK } from "@/lib/musickitLoader";
import { readAppleStorefront } from "@/lib/appleStorefront";
import { readAppleLibrary, type AppleMusicTaste } from "@/lib/appleLibrary";
import { fetchAppleDeveloperToken, saveAppleMusicToken } from "./useAppleMusicToken";

/** The parent tab owns the attempt. Consent precedes the TV guest session. */
export async function initiateAppleMusicAuth(signal?: AbortSignal): Promise<string | null> {
  let developerToken = "";
  const token = await authorizeInMusicWindow(async () => {
    const [fresh] = await Promise.all([fetchAppleDeveloperToken(), loadMusicKitSDK()]);
    if (!fresh || !window.MusicKit || signal?.aborted) throw new Error("Apple Music unavailable");
    developerToken = fresh;
    try {
      const current = window.MusicKit.getInstance();
      if (current) return current;
    } catch { /* First visit. */ }
    return window.MusicKit.configure({ developerToken, app: { name: "MusicNerd TV", build: "1.0.0" } });
  }, signal);
  if (!token || signal?.aborted) return null;
  await ensureSupabaseSession();
  if (signal?.aborted) return null;
  saveAppleMusicToken(token, developerToken);
  return token;
}

// ── Taste profile fetch (mirrors useSpotifyAuth.fetchSpotifyTaste) ────

export type { AppleMusicTaste };

export function fetchAppleMusicTaste(musicUserToken: string): Promise<AppleMusicTaste | null> {
  return readAppleLibrary(musicUserToken, async signal => {
    const { data, error } = await supabase.functions.invoke("apple-taste", {
      body: { musicUserToken, storefront: readAppleStorefront() },
      signal,
    });
    return error ? null : data;
  });
}
