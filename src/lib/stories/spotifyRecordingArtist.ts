import { z } from "zod";
import { supabase } from "@/integrations/supabase/client";

const spotifyId = z.string().regex(/^[A-Za-z0-9]{22}$/);
const credited = z.object({ id: spotifyId, name: z.string().trim().min(1) });
const reply = z.object({ artist: credited.extend({
  track: spotifyId.optional().catch(undefined),
  others: z.array(credited).max(5).optional().catch(undefined),
}) });
/** `track` is the song on Spotify; `others` are the artists credited after the first. */
type Artist = { id: string; name: string; track?: string; others?: { id: string; name: string }[] };
const known = new Map<string, Artist>();

/** The Spotify artist credited first on a recording, by its ISRC, with the rest of its credit. Only a found answer is remembered. */
export async function spotifyRecordingArtist(isrc: string, signal: AbortSignal): Promise<Artist | undefined> {
  if (!/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(isrc)) return;
  const saved = known.get(isrc);
  if (saved) return saved;
  const { data, error } = await supabase.functions.invoke("spotify-recording", { body: { isrc } });
  const found = error ? undefined : reply.safeParse(data).data?.artist;
  if (!found?.id || !found.name || signal.aborted) return;
  const others = (found.others ?? []).flatMap(other => other.id && other.name ? [{ id: other.id, name: other.name }] : []);
  const artist: Artist = { id: found.id, name: found.name, track: found.track, ...(others.length ? { others } : {}) };
  known.set(isrc, artist);
  return artist;
}
