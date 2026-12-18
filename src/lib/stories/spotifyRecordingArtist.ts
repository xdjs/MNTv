import { z } from "zod";
import { supabase } from "@/integrations/supabase/client";

const reply = z.object({ artist: z.object({ id: z.string().regex(/^[A-Za-z0-9]{22}$/), name: z.string().trim().min(1) }) });
type Artist = { id: string; name: string };
const known = new Map<string, Artist>();

/** The one Spotify artist credited on a recording, by its ISRC. Only a found answer is remembered. */
export async function spotifyRecordingArtist(isrc: string, signal: AbortSignal): Promise<Artist | undefined> {
  if (!/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(isrc)) return;
  const saved = known.get(isrc);
  if (saved) return saved;
  const { data, error } = await supabase.functions.invoke("spotify-recording", { body: { isrc } });
  const found = error ? undefined : reply.safeParse(data).data?.artist;
  if (!found?.id || !found.name || signal.aborted) return;
  const artist = { id: found.id, name: found.name };
  known.set(isrc, artist);
  return artist;
}
