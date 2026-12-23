import { isNativeApp } from "@/lib/native/spotifyRemote";
import { STAGING_STORIES } from "@/lib/stories/reader";
import { useState, useCallback, useEffect, useMemo } from "react";
import { useChosenService } from "@/lib/native/service";
import type { UserProfile } from "@/mock/types";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { STORY_DEPTH } from "@/lib/storyDepth";

const PROFILE_KEY = "musicnerd_profile";
const PROFILE_UPDATED_EVENT = "musicnerd-profile-updated";

/** Dispatch a custom event so other useUserProfile hook instances re-read
 *  localStorage. Each useState call creates its own state slot — without
 *  this sync, PlayerProvider's profile goes stale when Connect.tsx saves,
 *  and the Apple Music engine never initializes.
 *  Vite SPA — no SSR guard needed. */
function notifyProfileUpdated(): void {
  window.dispatchEvent(new Event(PROFILE_UPDATED_EVENT));
}

/** Clear the stored profile from localStorage and notify all
 *  `useUserProfile` hook instances to flip their state to null. Top-level
 *  helper so `useSignOut` can wipe profile state without mounting the
 *  full `useUserProfile` hook (which carries a DB-sync useEffect and
 *  event listeners). Mirrors `clearSpotifyToken` / `clearAppleMusicToken`. */
export function clearStoredProfile(): void {
  localStorage.removeItem(PROFILE_KEY);
  if (typeof window !== "undefined") notifyProfileUpdated();
}

// ── DB profile sync ───────────────────────────────────────────────────────────
// Accept userId as a param — callers obtain it from AuthContext (no extra getSession() calls).

type TasteData = {
  topArtists?: string[];
  topTracks?: string[];
  artistImages?: Record<string, string>;
  artistIds?: Record<string, string>;
  trackImages?: UserProfile["trackImages"];
  /** Liked Songs (added 2026-05-10). Drives Stories rail with cascade
   *  window. Persisted in the same per-service blob so no migration. */
  likedTracks?: UserProfile["likedTracks"];
  /** ISO timestamp of the last successful Spotify-taste fetch. Persisted
   *  inside the per-service blob so the DB column shape stays unchanged. */
  refreshedAt?: string;
};

/** Legacy localStorage payload shape. Pre-rename profiles used `spotify*`
 *  prefixed keys even after Apple Music support landed. `parseStoredProfile`
 *  promotes these to the unprefixed keys on read.
 *  @deprecated Drop after soak — tracked in #51 P3.11. */
interface LegacyProfileShape {
  spotifyTopArtists?: string[];
  spotifyTopTracks?: string[];
  spotifyArtistImages?: Record<string, string>;
  spotifyArtistIds?: Record<string, string>;
  spotifyTrackImages?: UserProfile["trackImages"];
}

type StoredProfile = UserProfile & { ownerId?: string };

function matchesAccount(
  value: StoredProfile | null, userId: string | undefined, service?: UserProfile["streamingService"],
): value is StoredProfile {
  if (!value || (value.ownerId && value.ownerId !== userId)) return false;
  if (!service) return true;
  // Profiles saved before account binding need a matching database read
  // or a fresh sync. A service label alone cannot prove ownership.
  if (value.ownerId !== userId || value.streamingService !== service) return false;
  const wrongPrefix = service === "Spotify" ? "apple:" : "spotify:";
  return value.trackImages == null || (Array.isArray(value.trackImages)
    && value.trackImages.every(track => track && (track.uri == null
      || (typeof track.uri === "string" && !track.uri.startsWith(wrongPrefix)))));
}

function parseStoredProfile(raw: string | null): StoredProfile | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as UserProfile & LegacyProfileShape;
    const {
      spotifyTopArtists,
      spotifyTopTracks,
      spotifyArtistImages,
      spotifyArtistIds,
      spotifyTrackImages,
      ...rest
    } = parsed;
    return {
      ...rest,
      topArtists: rest.topArtists ?? spotifyTopArtists,
      topTracks: rest.topTracks ?? spotifyTopTracks,
      artistImages: rest.artistImages ?? spotifyArtistImages,
      artistIds: rest.artistIds ?? spotifyArtistIds,
      trackImages: rest.trackImages ?? spotifyTrackImages,
      // Tiers are gone: a stored casual/nerd choice reads back as the one depth.
      calculatedTier: STORY_DEPTH,
    };
  } catch {
    return null;
  }
}

// The router, player and feeds ask for the same account on mount. Share
// only an outstanding read. Nothing survives completion or crosses users.
const reading = new Map<string, Promise<UserProfile | null>>();
function loadProfileFromDB(userId: string): Promise<UserProfile | null> {
  const pending = reading.get(userId);
  if (pending) return pending;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  const task = readProfile(userId, controller.signal).finally(() => {
    clearTimeout(timer);
    reading.delete(userId);
  });
  reading.set(userId, task);
  return task;
}

async function readProfile(userId: string, signal: AbortSignal): Promise<UserProfile | null> {
  const { data } = await supabase
    .from("profiles")
    .select("*")
    .eq("user_id", userId)
    .abortSignal(signal)
    .maybeSingle();

  if (!data) return null;

  const service = (data.streaming_service as UserProfile["streamingService"]) || "";
  const serviceKey = service === "Spotify" ? "spotify" : service === "Apple Music" ? "apple" : null;

  const musicTaste = data.music_taste as Record<string, TasteData> | null;
  const taste: TasteData | null = serviceKey ? (musicTaste?.[serviceKey] ?? null) : null;

  return {
    streamingService: service,
    lastFmUsername: data.last_fm_username || undefined,
    topArtists: taste?.topArtists ?? undefined,
    topTracks: taste?.topTracks ?? undefined,
    artistImages: taste?.artistImages ?? undefined,
    artistIds: taste?.artistIds ?? undefined,
    trackImages: taste?.trackImages ?? undefined,
    likedTracks: taste?.likedTracks ?? undefined,
    tasteRefreshedAt: taste?.refreshedAt ?? undefined,
    calculatedTier: STORY_DEPTH,
  };
}

/**
 * Resolve which streamingService to use when merging a local and DB profile.
 *
 * Priority:
 *  1. Preserve an explicit streamingService on whichever source is the base
 *  2. Fall back to "Spotify" only if topArtists is populated (legacy
 *     profile rows from before streaming_service was persisted; all such
 *     rows predate Apple Music support and are Spotify by construction)
 *  3. Otherwise empty string (guest-like state)
 *
 * Exported for unit testing. Used by useUserProfile's hydrate effect.
 */
export function resolveStreamingService(
  baseService: UserProfile["streamingService"] | undefined,
  topArtistsCount: number
): UserProfile["streamingService"] {
  if (baseService) return baseService;
  if (topArtistsCount > 0) return "Spotify";
  return "";
}

async function saveProfileToDB(p: UserProfile, userId: string): Promise<void> {
  const tasteData: TasteData | null =
    p.topArtists || p.topTracks
      ? {
          topArtists: p.topArtists ?? [],
          topTracks: p.topTracks ?? [],
          artistImages: p.artistImages ?? {},
          artistIds: p.artistIds ?? {},
          trackImages: p.trackImages ?? [],
          likedTracks: p.likedTracks ?? [],
          refreshedAt: p.tasteRefreshedAt,
        }
      : null;

  const serviceKey = p.streamingService === "Spotify" ? "spotify"
    : p.streamingService === "Apple Music" ? "apple" : null;

  await supabase.from("profiles").upsert(
    {
      user_id: userId,
      tier: STORY_DEPTH,
      streaming_service: p.streamingService,
      last_fm_username: p.lastFmUsername || null,
      // Continuing after a failed library read must not erase saved taste.
      ...(serviceKey && tasteData ? { music_taste: { [serviceKey]: tasteData } } : {}),
    },
    { onConflict: "user_id" }
  );
}

// ── Profile hook ──────────────────────────────────────────────────────────────

export function useUserProfile() {
  const { user, loading: authLoading } = useAuth();
  // Native Stories has one feed. Derive the player profile from the listener's
  // device choice without loading or rewriting a legacy web taste profile.
  const nativeStories = STAGING_STORIES && isNativeApp();
  const service = useChosenService(nativeStories);
  // The legacy type requires the depth field.
  const deviceProfile = useMemo<UserProfile | null>(() => service
    ? { streamingService: service, calculatedTier: STORY_DEPTH }
    : null, [service]);

  // A cached web profile belongs to one account and one player. The callback
  // can arrive at / without the tab that started OAuth, so neither the pending
  // flag nor a leftover Apple token can identify the active account.
  const userId = user?.id;
  const expectedService = isNativeApp() ? undefined
    : user?.app_metadata?.provider === "spotify" ? "Spotify"
    : user?.is_anonymous ? "Apple Music" : undefined;
  const [stored, setStored] = useState(() => getStoredProfile());
  const [checkedUser, setCheckedUser] = useState<string>();
  const profile = !authLoading && matchesAccount(stored, userId, expectedService) ? stored : null;
  const loading = !!userId && !profile && checkedUser !== userId;

  useEffect(() => {
    const sync = () => setStored(getStoredProfile());
    const onStorage = (event: StorageEvent) => {
      if (event.key === PROFILE_KEY || event.key === null) sync();
    };
    window.addEventListener(PROFILE_UPDATED_EVENT, sync);
    window.addEventListener("storage", onStorage);
    // A sibling may have finished onboarding between render and subscription.
    sync();
    return () => {
      window.removeEventListener(PROFILE_UPDATED_EVENT, sync);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  useEffect(() => {
    if (nativeStories || !userId) {
      setCheckedUser(undefined);
      return;
    }
    let cancelled = false;
    const before = localStorage.getItem(PROFILE_KEY);
    loadProfileFromDB(userId).then((remote) => {
      if (cancelled || !remote || localStorage.getItem(PROFILE_KEY) !== before) return;
      const fresh = { ...remote, ownerId: userId,
        streamingService: resolveStreamingService(remote.streamingService, remote.topArtists?.length ?? 0) };
      if (!matchesAccount(fresh, userId, expectedService)) return;
      const local = parseStoredProfile(before);
      // Never combine two services' IDs, art or listening history. A current
      // snapshot can lack artwork, particularly on an Apple library import.
      const keepLocal = matchesAccount(local, userId, expectedService)
        && local.streamingService === fresh.streamingService
        && (local.tasteRefreshedAt || local.topArtists?.length || local.topTracks?.length);
      const next = keepLocal ? { ...local, lastFmUsername: local.lastFmUsername || fresh.lastFmUsername } : fresh;
      if (JSON.stringify(next) === before) return;
      localStorage.setItem(PROFILE_KEY, JSON.stringify(next));
      notifyProfileUpdated();
    }).catch(() => {
      // A failed read can fall through to Connect, never to a different account.
    }).finally(() => {
      if (!cancelled) setCheckedUser(userId);
    });
    return () => { cancelled = true; };
  }, [nativeStories, userId, expectedService]);

  // Mutating callbacks write to localStorage then dispatch the profile-updated
  // event. The event fires synchronously and the listener above re-reads
  // localStorage, so the originating instance gets its own update through the
  // same path as every other instance — single data flow, no double-set.
  const saveProfile = useCallback(async (p: UserProfile) => {
    if (nativeStories) return;
    // Persist what was passed — DON'T auto-stamp tasteRefreshedAt
    // here. Earlier this hook stamped on any save with `topArtists`,
    // which falsely-reset the 24h TTL on saves that didn't actually
    // re-fetch from Spotify (e.g. a future settings save that
    // rebuilds the profile object without carrying the existing
    // timestamp). `applyTastePatch` is now the only path that
    // stamps tasteRefreshedAt — it's called only when fresh Spotify
    // data has just landed (post-signin sync, background refresh).
    const next = { ...p, ownerId: user?.id };
    if (!matchesAccount(next, user?.id, expectedService)) return;
    localStorage.setItem(PROFILE_KEY, JSON.stringify(next));
    notifyProfileUpdated();
    if (user?.id) await saveProfileToDB(p, user.id);
  }, [nativeStories, user?.id, expectedService]);

  const clearProfile = useCallback(() => {
    clearStoredProfile();
  }, []);

  if (nativeStories) return { profile: deviceProfile, loading: false, saveProfile, clearProfile };
  return { profile, loading, saveProfile, clearProfile };
}

export function getStoredProfile(): StoredProfile | null {
  return parseStoredProfile(localStorage.getItem(PROFILE_KEY));
}

/**
 * Merge a fresh taste patch onto the stored profile, persist to
 * localStorage + DB, and notify all `useUserProfile` instances.
 *
 * Used by `useBackgroundTasteRefresh` so the refresh path doesn't have
 * to construct a `UserProfile` from scratch — it picks up lastFm/
 * streamingService from whatever's already cached.
 *
 * Always stamps `tasteRefreshedAt = now` so the TTL window resets.
 * Returns true if the merge happened, false if there's nothing to merge
 * onto (no stored profile yet).
 */
export async function applyTastePatch(
  patch: {
    topArtists?: string[];
    topTracks?: string[];
    artistImages?: Record<string, string>;
    artistIds?: Record<string, string>;
    trackImages?: UserProfile["trackImages"];
    likedTracks?: UserProfile["likedTracks"];
    spotifyDisplayName?: string;
  },
  userId: string | null
): Promise<boolean> {
  const current = parseStoredProfile(localStorage.getItem(PROFILE_KEY));
  if (!userId || !matchesAccount(current, userId, "Spotify")) return false;
  const merged: UserProfile = {
    ...current,
    topArtists: patch.topArtists ?? current.topArtists,
    topTracks: patch.topTracks ?? current.topTracks,
    artistImages: patch.artistImages ?? current.artistImages,
    artistIds: patch.artistIds ?? current.artistIds,
    trackImages: patch.trackImages ?? current.trackImages,
    likedTracks: patch.likedTracks ?? current.likedTracks,
    spotifyDisplayName: patch.spotifyDisplayName ?? current.spotifyDisplayName,
    tasteRefreshedAt: new Date().toISOString(),
  };
  localStorage.setItem(PROFILE_KEY, JSON.stringify(merged));
  notifyProfileUpdated();
  if (userId) {
    try {
      await saveProfileToDB(merged, userId);
    } catch (err) {
      console.warn("[applyTastePatch] DB save failed:", err);
    }
  }
  return true;
}

// ── Greeting ──────────────────────────────────────────────────────────────────

export function greeting(userName?: string): string {
  const firstName = userName?.trim().split(/\s+/)[0];
  if (firstName) return `Good evening, ${firstName}`;
  return "Good evening";
}
