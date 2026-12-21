import { resolveRotationStart } from "@/hooks/useArtistUpdates";
import type { HomeSong } from "./homeStories";

const POOL = 10;
const PER_VISIT = 3;
let chosen: { scope: string; songs: HomeSong[] } | undefined;

/**
 * Whose stories "Your artists, lately" opens with, as MNTV Web chose them: up to ten
 * artists from the listener's own rows, three at a time, moving on by three each time
 * the app is opened. The choice holds for the visit, so playing a song never reorders
 * the rail; `scope` (service and API) starts it again. With no rows yet, the song
 * playing now stands in, and nothing is held.
 */
export function railSongs(rows: HomeSong[], playing: HomeSong | undefined, scope: string): HomeSong[] {
  if (chosen?.scope === scope) return chosen.songs;
  const named = new Set<string>();
  const pool = rows.filter(song => {
    const key = song.subtitle.trim().toLowerCase();
    if (!key || named.has(key)) return false;
    named.add(key);
    return true;
  }).slice(0, POOL);
  if (!pool.length) return playing ? [playing] : [];
  const start = resolveRotationStart(PER_VISIT) % pool.length;
  chosen = { scope, songs: [...pool.slice(start), ...pool.slice(0, start)] };
  return chosen.songs;
}

/** For tests: forget the visit's choice. */
export function forgetRailSongs() { chosen = undefined; }
