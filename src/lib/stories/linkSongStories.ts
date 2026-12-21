import { supabase } from "@/integrations/supabase/client";
import { storiesApi } from "./environment";

/**
 * Tells Music Nerd which song is playing, when it has several artists, so the
 * stories its artists share are linked to each of them. The API reads the
 * song's credit from Spotify itself: nothing here says who is on it. Links
 * only, with no research. A failure is silent: the stories are still shown.
 */
export async function linkSongStories(artistId: string, song: string, signal: AbortSignal): Promise<void> {
  const { environment } = storiesApi();
  if (signal.aborted || !/^(?:[A-Za-z0-9]{22}|[A-Z]{2}[A-Z0-9]{3}\d{7})$/.test(song)) return;
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.user?.id || signal.aborted || storiesApi().environment !== environment) return;
  await supabase.functions.invoke("artist-coverage", { body: { artistId, environment, song, link: true }, signal })
    .catch(() => undefined);
}
