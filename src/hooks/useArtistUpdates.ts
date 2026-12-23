import { readArtistUpdates, sameLabel, STAGING_STORIES, updatesForCredit } from "@/lib/stories/reader";
import { hasFactEvidence } from "../../supabase/functions/_shared/hasFactEvidence";
import type { FactEvidence } from "../../supabase/functions/_shared/hasFactEvidence";
import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { readAppleStorefront } from "@/lib/appleStorefront";
import type { UserProfile } from "@/mock/types";
import { useStoriesEnvironment } from "./useStoriesEnvironment";
import { appleBrowseCredits } from "@/lib/stories/appleBrowseCredits";

/**
 * One item for the "Your artists, lately" row on Browse.
 *
 * Mirrors the server-side `ArtistUpdate` shape in
 * supabase/functions/artist-updates/index.ts. Duplicated client-side so
 * the hook doesn't cross-import from a Deno edge function.
 */
export interface ArtistUpdate {
  artistId: string;
  artistName: string;
  artistImageUrl: string;
  /** "track" entries are catalog tracks for the Browse "Get into" lane.
   *  They arrive in the same array as facts (so they ride the existing
   *  cache and response shape) but carry no body and are never rendered
   *  as readable cards — see splitArtistUpdates. */
  kind: "new-release" | "collab" | "fact" | "track";
  headline: string;
  body: string;
  source?: {
    citation?: FactEvidence;
    type: string;
    title?: string;
    publisher?: string;
    url?: string;
  };
  nuggetId?: string;
  relatedTrackUri?: string;
  /** Track-level metadata for new-release/collab kinds. Set by the
   *  edge function via a follow-up call to /albums/:id/tracks; lets
   *  client navigate to /listen/ with a URI Spotify can actually play. */
  relatedTrackTitle?: string;
  relatedAlbumName?: string;
  /** Every artist credited on the related track, primary first. Absent
   *  on rows cached before the field existed. */
  relatedTrackArtists?: string[];
}

/** A top artist paired with their updates. Stays null while loading. */
export interface ArtistUpdateGroup {
  artistName: string;
  updates: ArtistUpdate[] | null;
  /** The lookup failed. We do not know whether this artist has stories. */
  unavailable?: boolean;
}

interface UseArtistUpdatesOptions {
  tier: "casual" | "curious" | "nerd";
  /** Cap on how many top artists we ask the edge function about. */
  maxArtists?: number;
  /** In-flight requests per user; matches usePreGeneratedStories. */
  maxConcurrent?: number;
}

// 3 artists per session, drawn round-robin from the user's top-10 pool.
// History: 5 → 3 → 1 → 3-with-rotation. The 1-artist phase kept Gemini
// pressure low at first paint but made the rail feel static across
// sessions; rotation gives variety without doubling cold-gen load
// (cache hits in the second/third session keep most fetches warm).
const DEFAULT_MAX_ARTISTS = 3;
const DEFAULT_CONCURRENCY = 2;

// Rotation pool: how many of the user's top artists we cycle through.
// "rotate through top 10". Pool > slice gives us
// enough material to feel fresh across ~3-4 sessions before repeats.
const ROTATION_POOL_SIZE = 10;
const LS_ROTATION_CURSOR_KEY = "musicnerd_artist_rotation_cursor";
const SS_ROTATION_RESOLVED_KEY = "musicnerd_artist_rotation_resolved";

// Cap at pool_size * 1000 so the persisted integer can't accidentally
// climb toward Number.MAX_SAFE_INTEGER from runaway effects or test
// loops. The modulo at slice time means any multiple of pool size is
// functionally equivalent, so wrapping here is purely a precaution.
const NEXT_CURSOR_CAP = ROTATION_POOL_SIZE * 1000;

/**
 * Returns the rotation start index for THIS session — stable across
 * remounts within the same browser tab session, but advances by
 * `sliceSize` between sessions.
 *
 * Storage:
 *   - localStorage cursor: offset that advances each session, capped
 *     at NEXT_CURSOR_CAP (1000× the pool) when written. Read on the
 *     first call of each session. The cap-wrap is intentionally
 *     non-monotonic (e.g. 9999 → 2 when sliceSize=3) — the slice-
 *     time modulo collapses any residue to an equivalent pool index,
 *     so a backward jump produces no visible rotation glitch.
 *   - sessionStorage resolved value: caches the start index for this
 *     session so multiple Browse mounts don't double-advance.
 *
 * Why both: localStorage gives session-to-session continuity (we keep
 * advancing instead of resetting on tab close); sessionStorage gives
 * within-session stability (a Browse remount mid-session shouldn't
 * skip artists ahead). The modulo cap on write keeps the stored
 * integer bounded — any multiple of pool size is functionally
 * equivalent since the slice-time modulo collapses them.
 */
export function resolveRotationStart(sliceSize: number): number {
  if (typeof window === "undefined") return 0;
  try {
    const cached = sessionStorage.getItem(SS_ROTATION_RESOLVED_KEY);
    if (cached !== null) {
      const n = parseInt(cached, 10);
      if (Number.isFinite(n) && n >= 0) return n;
    }
  } catch { /* noop */ }

  let cursor = 0;
  try {
    const raw = localStorage.getItem(LS_ROTATION_CURSOR_KEY);
    cursor = raw ? Math.max(0, parseInt(raw, 10) || 0) : 0;
  } catch { /* noop */ }

  try {
    sessionStorage.setItem(SS_ROTATION_RESOLVED_KEY, String(cursor));
    const next = (cursor + sliceSize) % NEXT_CURSOR_CAP;
    localStorage.setItem(LS_ROTATION_CURSOR_KEY, String(next));
  } catch { /* noop */ }

  return cursor;
}

export interface UseArtistUpdatesResult {
  /** One entry per top artist, preserving input order. `updates` is null until that artist resolves. */
  groups: ArtistUpdateGroup[];
  /** Flat list of all updates received so far (consumers that don't care about grouping). */
  allUpdates: ArtistUpdate[];
  /** Whether at least one artist is still being fetched. */
  loading: boolean;
  /** Count of artists we attempted (includes those still loading). */
  totalCount: number;
  /** Count of artists whose fetch has resolved (even if they returned zero updates). */
  readyCount: number;
}

const NO_GROUPS: ArtistUpdateGroup[] = [];

/**
 * Fan-out fetch for the user's top artists. Each artist resolves to an
 * array of up to 3 updates (one release card + two fact nuggets). The
 * edge function returns `{ updates: ArtistUpdate[] }`; we key the
 * response into per-artist groups so Browse can render a nested row
 * per artist rather than a flat mixed list.
 *
 * Results land incrementally so `Browse` can render filled rows
 * alongside still-loading skeletons. Matches the throttle pattern in
 * `usePreGeneratedStories.ts`.
 */
export function useArtistUpdates(
  profile: UserProfile | null,
  {
    tier,
    maxArtists = DEFAULT_MAX_ARTISTS,
    maxConcurrent = DEFAULT_CONCURRENCY,
  }: UseArtistUpdatesOptions,
): UseArtistUpdatesResult {
  const [groups, setGroups] = useState<ArtistUpdateGroup[]>([]);
  // Rows read from one Music Nerd API are never shown under the other.
  const environment = useStoriesEnvironment();
  const [readFrom, setReadFrom] = useState(environment);
  const [loading, setLoading] = useState(false);
  const [readyCount, setReadyCount] = useState(0);
  // Scoped per `(artist, tier)` so switching tiers re-fetches but a
  // re-render doesn't re-fire in-flight requests.
  const inFlightRef = useRef<Set<string>>(new Set());

  // Per-session rotation cursor — compute once at mount via useRef
  // (resolveRotationStart writes to localStorage as a side effect).
  const rotationStart = useRef<number>(resolveRotationStart(maxArtists)).current;

  // The actual artist names we'll fetch this session: take a slice of
  // size `maxArtists` from the top-`ROTATION_POOL_SIZE` pool starting
  // at `rotationStart`, with wraparound.
  const rotatedArtists = useMemo(() => {
    const all = profile?.topArtists ?? [];
    const pool = all.slice(0, ROTATION_POOL_SIZE);
    if (pool.length === 0) return [] as string[];
    const start = rotationStart % pool.length;
    const out: string[] = [];
    const seen = new Set<string>();
    // Cap by min(maxArtists, pool.length) so a small pool (new account
    // with < 3 top artists) doesn't wrap and render the same artist
    // twice in the rail.
    const sliceSize = Math.min(maxArtists, pool.length);
    for (let i = 0; i < sliceSize; i++) {
      const candidate = pool[(start + i) % pool.length];
      if (seen.has(candidate)) continue;
      seen.add(candidate);
      out.push(candidate);
    }
    return out;
  }, [profile?.topArtists, maxArtists, rotationStart]);

  // Stable content signature of the artist slice we're about to fetch.
  // useUserProfile re-renders with a new `profile.topArtists` array
  // identity every time the DB hydrate effect runs (even when the
  // content is identical), which previously re-fired this effect and
  // wedged the fan-out: the second run's fetchOne short-circuited on
  // inFlightRef keys still held by the first run, while the first run's
  // cancelled=true closure suppressed its own setState. Content-keyed
  // deps keep the effect stable across identity-only re-renders.
  //
  // INVARIANT: order matters. We treat `[A, B] != [B, A]` as a real
  // change because the rail renders artists in rotation order.
  const apple = profile?.streamingService === "Apple Music";
  const storefront = apple ? readAppleStorefront() : "";
  const artistIds = profile?.artistIds ?? {};
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    if (!STAGING_STORIES) return;
    const recheck = () => setRefresh(value => value + 1);
    document.addEventListener("visibilitychange", recheck);
    window.addEventListener("focus", recheck);
    return () => {
      document.removeEventListener("visibilitychange", recheck);
      window.removeEventListener("focus", recheck);
    };
  }, []);
  const songs = apple && STAGING_STORIES ? (profile?.trackImages ?? []).slice(0, 15)
    .map(({ uri, title, artist }) => ({ uri, title, artist })) : [];
  const topArtistsSig = JSON.stringify([rotatedArtists.map(name => [name, artistIds[name]]), songs]);

  useEffect(() => {
    setReadFrom(environment);
    if (!rotatedArtists.length || STAGING_STORIES && document.hidden) {
      setLoading(false);
      setGroups([]);
      setReadyCount(0);
      return;
    }

    const artists = rotatedArtists;
    // Seed the groups with null-updates placeholders so Browse can
    // render one skeleton row per artist immediately while the edge
    // function calls are in flight.
    setGroups(artists.map((name) => ({ artistName: name, updates: null })));
    setReadyCount(0);
    setLoading(true);

    let cancelled = false;
    const controller = new AbortController();
    // The Apple taste feed mixes recent songs with heavy rotation artists.
    // Only fill a missing song sample. Never override a conflicting sample.
    const missing = apple && STAGING_STORIES ? artists.flatMap(name => {
      const id = artistIds[name];
      const sampled = songs.some(track => track.uri?.startsWith("apple:song:") && sameLabel(track.artist, name));
      return id && !sampled ? [{ id, name }] : [];
    }) : [];
    const fallback = missing.length ? appleBrowseCredits(missing, storefront, controller.signal) : undefined;

    async function fetchOne(artist: string): Promise<void> {
      const artistId = artistIds[artist];
      const key = `${apple}::${storefront}::${artist}::${artistId ?? ""}::${tier}`;
      if (!STAGING_STORIES && inFlightRef.current.has(key)) return;
      inFlightRef.current.add(key);
      try {
        if (STAGING_STORIES) {
          const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]);
          let updates = await readArtistUpdates(artist, artistId, apple, signal);
          if (!updates.length && fallback && artistId && !cancelled) {
            const credit = await fallback(artist, artistId, signal);
            if (credit) updates = await updatesForCredit(artist, artistId, credit, signal);
          }
          if (!cancelled) setGroups(prev => prev.map(g => g.artistName === artist ? { ...g, updates } : g));
          return;
        }
        // Hard timeout. Without it, a hung edge function (Gemini
        // cold-start, Exa rate limit) pins the global "Loading
        // artist updates" pill on screen indefinitely. Allow the 50s
        // concurrent-request poll plus bounded research, writing and
        // verification; the old 30s limit abandoned valid responses.
        const invokePromise = supabase.functions.invoke("artist-updates", {
          body: { artist, tier, ...(apple ? { service: "apple", storefront, artistId } : artistId ? { spotifyArtistId: artistId } : {}) },
        });
        let timeoutId: ReturnType<typeof setTimeout> | undefined;
        const timeoutPromise = new Promise<{ timedOut: true }>((resolve) => {
          timeoutId = setTimeout(() => resolve({ timedOut: true }), 95_000);
        });
        const raceResult = await Promise.race<
          Awaited<typeof invokePromise> | { timedOut: true }
        >([invokePromise, timeoutPromise]);
        // Clear the timer regardless of which side won — without this
        // the timeout closure stays scheduled, accumulating per artist
        // fetch over the session.
        if (timeoutId) clearTimeout(timeoutId);
        if (cancelled) return;
        if ("timedOut" in raceResult) {
          if (import.meta.env.DEV) {
            console.warn(`[artist-updates] ${artist} TIMEOUT after 95s — resolving empty`);
          }
          setGroups((prev) =>
            prev.map((g) => (g.artistName === artist ? { ...g, updates: [] } : g)),
          );
          return;
        }
        const { data, error } = raceResult;
        if (error) {
          if (import.meta.env.DEV) {
            console.warn(`[artist-updates] ${artist} failed:`, error.message);
          }
          // Resolve with empty set so the placeholder flips out of
          // loading state — no partial row stays skeletal forever.
          setGroups((prev) =>
            prev.map((g) => (g.artistName === artist ? { ...g, updates: [] } : g)),
          );
          return;
        }
        const received = ((data?.updates as ArtistUpdate[] | undefined) ?? []).filter(u => u.kind !== "fact" || hasFactEvidence(u, u.source));
        // Also reject old deployed-backend/cache responses with a different ID.
        const updates = artistId ? received.filter((u) => u.artistId === artistId) : apple ? [] : received;
        setGroups((prev) =>
          prev.map((g) => (g.artistName === artist ? { ...g, updates } : g)),
        );
      } catch (e) {
        if (cancelled) return;
        if (import.meta.env.DEV) {
          console.warn(`[artist-updates] ${artist} threw:`, e);
        }
        setGroups((prev) =>
          prev.map((g) => (g.artistName === artist ? { ...g, updates: [], unavailable: true } : g)),
        );
      } finally {
        inFlightRef.current.delete(key);
        if (!cancelled) setReadyCount((n) => n + 1);
      }
    }

    (async () => {
      let index = 0;
      const worker = async () => {
        while (index < artists.length) {
          const i = index++;
          await fetchOne(artists[i]);
        }
      };
      const workers: Promise<void>[] = [];
      for (let w = 0; w < Math.min(maxConcurrent, artists.length); w++) {
        workers.push(worker());
      }
      await Promise.all(workers);
      if (!cancelled) setLoading(false);
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
    // Content-keyed (not identity): `topArtistsSig` is a stable string
    // of the sliced artist names. useUserProfile re-issues new array
    // identities on every DB-hydrate notification; using those directly
    // as deps wedged the hook (see block comment above `topArtistsSig`).
    // `tier` / `maxArtists` / `maxConcurrent` are primitives — safe.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topArtistsSig, tier, maxArtists, maxConcurrent, apple, storefront, refresh, environment]);

  const current = readFrom === environment ? groups : NO_GROUPS;
  const allUpdates = useMemo(
    () => current.flatMap((g) => g.updates ?? []),
    [current],
  );

  return {
    groups: current,
    allUpdates,
    loading,
    totalCount: current.length,
    readyCount,
  };
}
