import { authorizeInMusicWindow } from "@/lib/musicKitWindow";
import { ensureSupabaseSession } from "@/lib/ensureSupabaseSession";
import { supabase } from "@/integrations/supabase/client";
import { loadMusicKitSDK } from "@/lib/musickitLoader";
import { readAppleStorefront } from "@/lib/appleStorefront";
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

export interface AppleMusicTaste {
  topArtists: string[];
  topTracks: string[];
  artistImages: Record<string, string>;
  artistIds: Record<string, string>;
  trackImages: { title: string; artist: string; imageUrl: string; uri?: string }[];
  displayName: string | null;
}

/**
 * Fetch a taste profile from the user's Apple Music library.
 *
 * Calls the `apple-taste` edge function which combines
 * `/me/history/heavy-rotation` with `/me/recent/played/tracks` into a
 * weighted-frequency ranking. Response matches `spotify-taste` shape
 * plus `partial: true` so callers can treat Apple taste as softer signal.
 *
 * Returns null on any failure — the caller (Connect.tsx) continues
 * onboarding with empty taste data rather than blocking the flow.
 */
export async function fetchAppleMusicTaste(musicUserToken: string): Promise<AppleMusicTaste | null> {
  try {
    const { data, error } = await supabase.functions.invoke("apple-taste", {
      body: { musicUserToken, storefront: readAppleStorefront() },
    });
    if (error) {
      console.error("[AppleMusic] fetchAppleMusicTaste failed:", error);
      return null;
    }
    // Shape check: Array.isArray alone is insufficient because a
    // `[1, 2, 3]` payload passes but breaks every downstream string
    // consumer. Verify the element type too. Same for trackImages
    // (downstream code reads .title / .artist / .imageUrl).
    if (
      !data ||
      !Array.isArray(data.topArtists) ||
      !data.topArtists.every((a: unknown) => typeof a === "string") ||
      !Array.isArray(data.topTracks ?? []) ||
      !Array.isArray(data.trackImages ?? [])
    ) {
      console.warn("[AppleMusic] fetchAppleMusicTaste returned unexpected shape:", data);
      return null;
    }
    return {
      topArtists: data.topArtists as string[],
      topTracks: (data.topTracks ?? []) as string[],
      artistImages: (data.artistImages ?? {}) as Record<string, string>,
      artistIds: (data.artistIds ?? {}) as Record<string, string>,
      trackImages: (data.trackImages ?? []) as AppleMusicTaste["trackImages"],
      displayName: (data.displayName ?? null) as string | null,
    };
  } catch (err) {
    console.error("[AppleMusic] fetchAppleMusicTaste exception:", err);
    return null;
  }
}
