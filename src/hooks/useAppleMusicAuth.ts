/**
 * Apple Music authorization via MusicKit JS v3.
 *
 * Unlike Spotify's PKCE redirect flow, Apple Music uses a popup:
 *   1. Fetch Developer Token from our edge function
 *   2. Load MusicKit JS SDK (lazy singleton)
 *   3. Configure MusicKit with the Developer Token
 *   4. Call MusicKit.getInstance().authorize() — shows Apple popup
 *   5. Returns a Music User Token directly (no redirect, no callback page)
 *
 * The Music User Token has no refresh mechanism — if it expires or the user
 * revokes access, the app must prompt them to re-authorize.
 */

import { supabase } from "@/integrations/supabase/client";
import { loadMusicKitSDK } from "@/lib/musickitLoader";
import { readAppleStorefront } from "@/lib/appleStorefront";
import { readAppleLibrary, type AppleMusicTaste } from "@/lib/appleLibrary";
import { fetchAppleDeveloperToken, saveAppleMusicToken } from "./useAppleMusicToken";

// ── Auth flow ─────────────────────────────────────────────────────────

/**
 * Kick off Apple Music authorization.
 * On success, persists tokens to localStorage and returns the Music User Token.
 * On cancellation or failure, returns null.
 */
export async function initiateAppleMusicAuth(): Promise<string | null> {
  try {
    // 1. Fetch Developer Token from edge function
    const developerToken = await fetchAppleDeveloperToken();
    if (!developerToken) {
      console.error("[AppleMusic] No developer token — cannot authorize");
      return null;
    }

    // 2. Load MusicKit JS
    await loadMusicKitSDK();
    if (!window.MusicKit) {
      console.error("[AppleMusic] MusicKit failed to load");
      return null;
    }

    // 3. Configure MusicKit with the Developer Token
    await window.MusicKit.configure({
      developerToken,
      app: { name: "MusicNerd TV", build: "1.0.0" },
    });

    const music = window.MusicKit.getInstance();

    // 4. Open authorize popup — resolves with Music User Token
    const musicUserToken = await music.authorize();
    if (!musicUserToken) {
      console.warn("[AppleMusic] Authorization cancelled or denied");
      return null;
    }

    // 5. Persist tokens
    saveAppleMusicToken(musicUserToken, developerToken);
    return musicUserToken;
  } catch (err) {
    console.error("[AppleMusic] initiateAppleMusicAuth failed:", err);
    return null;
  }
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
