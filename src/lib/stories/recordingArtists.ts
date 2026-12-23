import { z } from "zod";
import { supabase } from "@/integrations/supabase/client";
import { storiesApi } from "./environment";
import type { ArtistCredit } from "./reader";

const artist = z.object({
  id: z.string().uuid(), name: z.string().trim().min(1),
  spotify: z.string().regex(/^[A-Za-z0-9]{22}$/).nullable(), deezer: z.string().regex(/^[1-9]\d*$/).nullable(),
});
const reply = z.object({ artists: z.array(artist).max(6) });
/** The recording's first artist as a credit the reader can check, with the rest of its credit. */
export type RecordingCredit = ArtistCredit & {
  others?: ArtistCredit[];
  /** Only present for one Apple artist mapped to one Music Nerd artist. */
  soloSpotifyId?: string;
};
const known = new Map<string, RecordingCredit>();
// "Nobody Music Nerd knows" is remembered for a while too: the home screen reads the same
// songs every time it opens, and each ask costs lookups at other services. A failure is
// remembered only briefly, so an outage is retried soon.
const NOBODY_MS = 30 * 60_000;
const FAILED_MS = 60_000;
const missed = new Map<string, number>();

// The reader checks an artist again by a service ID. Deezer's needs no account of ours.
const credit = (row: z.infer<typeof artist>): ArtistCredit | undefined =>
  row.deezer ? { provider: "deezer", id: row.deezer, name: row.name }
    : row.spotify ? { provider: "spotify", id: row.spotify, name: row.name } : undefined;

/**
 * Who made a recording, as Music Nerd knows them: its saved Apple Music links first, then
 * the recording's ISRC through Deezer and Spotify, all on Music Nerd's side. An Apple Music
 * listener never depends on Spotify for this. `apple` describes the song on Apple Music.
 * Undefined means "can't say" (not signed in, an older API, an outage) as well as "nobody":
 * the caller may then ask another way. A found answer is remembered for the session, and
 * "nobody" for half an hour, so reopening the home screen does not ask again.
 */
export async function recordingArtists(isrc: string, apple: { artists: string[]; song?: string; storefront: string },
  signal: AbortSignal): Promise<RecordingCredit | undefined> {
  if (!/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(isrc)) return;
  // An artist is the same person on both APIs, but only one of them may know them.
  const { environment } = storiesApi();
  // The same ISRC can be reissued with different artist links. Never reuse
  // another catalog row's binding, including a cached miss.
  const key = JSON.stringify([environment, isrc, apple.storefront, apple.song, apple.artists]);
  const saved = known.get(key);
  if (saved) return saved;
  if ((missed.get(key) ?? 0) > Date.now()) return;
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.user?.id || signal.aborted) return;
  const body = { isrc, environment, apple: apple.artists.slice(0, 6), ...(apple.song ? { song: apple.song } : {}),
    ...(/^[a-z]{2}$/.test(apple.storefront) ? { storefront: apple.storefront } : {}) };
  const { data, error } = await supabase.functions.invoke("recording-artists", { body, signal });
  const found = error ? undefined : reply.safeParse(data).data?.artists;
  if (signal.aborted || storiesApi().environment !== environment) return;
  const [first, ...rest] = (found ?? []).map(credit);
  if (!first) {
    missed.set(key, Date.now() + (found ? NOBODY_MS : FAILED_MS));
    return;
  }
  const others = rest.flatMap(other => other ?? []);
  const soloSpotifyId = apple.artists.length === 1 && found?.length === 1 ? found[0].spotify : undefined;
  const answer: RecordingCredit = {
    ...first, ...(others.length ? { others } : {}), ...(soloSpotifyId ? { soloSpotifyId } : {}),
  };
  known.set(key, answer);
  return answer;
}
