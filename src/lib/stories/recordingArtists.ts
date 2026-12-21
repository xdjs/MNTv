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
export type RecordingCredit = ArtistCredit & { others?: ArtistCredit[] };
const known = new Map<string, RecordingCredit>();

// The reader checks an artist again by a service ID. Deezer's needs no account of ours.
const credit = (row: z.infer<typeof artist>): ArtistCredit | undefined =>
  row.deezer ? { provider: "deezer", id: row.deezer, name: row.name }
    : row.spotify ? { provider: "spotify", id: row.spotify, name: row.name } : undefined;

/**
 * Who made a recording, as Music Nerd knows them: its saved Apple Music links first, then
 * the recording's ISRC through Deezer and Spotify, all on Music Nerd's side. An Apple Music
 * listener never depends on Spotify for this. `apple` describes the song on Apple Music.
 * Undefined means "can't say" (not signed in, an older API, an outage) as well as "nobody":
 * the caller may then ask another way. Only a found answer is remembered.
 */
export async function recordingArtists(isrc: string, apple: { artists: string[]; song: string; storefront: string },
  signal: AbortSignal): Promise<RecordingCredit | undefined> {
  if (!/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(isrc)) return;
  // An artist is the same person on both APIs, but only one of them may know them.
  const { environment } = storiesApi();
  const key = environment + "|" + isrc;
  const saved = known.get(key);
  if (saved) return saved;
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.user?.id || signal.aborted) return;
  const body = { isrc, environment, apple: apple.artists.slice(0, 6), song: apple.song,
    ...(/^[a-z]{2}$/.test(apple.storefront) ? { storefront: apple.storefront } : {}) };
  const { data, error } = await supabase.functions.invoke("recording-artists", { body, signal });
  const found = error ? undefined : reply.safeParse(data).data?.artists;
  if (!found?.length || signal.aborted || storiesApi().environment !== environment) return;
  const [first, ...rest] = found.map(credit);
  if (!first) return;
  const others = rest.flatMap(other => other ?? []);
  const answer: RecordingCredit = { ...first, ...(others.length ? { others } : {}) };
  known.set(key, answer);
  return answer;
}
