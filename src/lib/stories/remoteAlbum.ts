import { z } from "zod";
import { supabase } from "@/integrations/supabase/client";
import { SpotifyRemote } from "@/lib/native/spotifyRemote";
import { sameLabel } from "./reader";
import type { PlayingTrack } from "./playback";

type Live = NonNullable<PlayingTrack["spotifyCredit"]>;

/** An App Remote grant need not include Spotify Web API access. An exact
 * album row can identify a saved song, but cannot establish all credits. */
export async function remoteAlbum(id: string, live: Live, signal: AbortSignal) {
  const albumId = live.albumUri?.match(/^spotify:album:([A-Za-z0-9]{22})$/)?.[1];
  if (!albumId || !live.album.trim() || !live.title.trim() || !live.name.trim() || signal.aborted) return false;
  const uri = "spotify:track:" + id;
  const matches = (row: { title?: string; artist?: string; album?: string }) =>
    !!row.title && !!row.artist && !!row.album && sameLabel(row.title, live.title) && sameLabel(row.artist, live.name) && sameLabel(row.album, live.album);
  const current = async () => {
    const { connected, state } = await SpotifyRemote.getState();
    return !signal.aborted && connected && state && !state.isAd && !state.isEpisode && state.uri === uri &&
      state.albumUri === live.albumUri && state.artistUri === "spotify:artist:" + live.id && matches(state);
  };
  try {
    if (!await current()) return false;
    const { data, error } = await supabase.functions.invoke("spotify-album", {
      body: { albumId, service: "spotify" }, signal,
    });
    if (error || signal.aborted) return false;
    const row = z.object({ uri: z.string(), artist: z.string(), title: z.string(), album: z.string() });
    const artist = z.object({ id: z.literal(live.id), name: z.string() });
    const result = z.object({
      found: z.literal(true), album: z.object({ id: z.literal(albumId), name: z.string(), artist }),
      tracks: z.array(row),
    }).safeParse(data).data;
    if (!result || !sameLabel(result.album.name, live.album) || !sameLabel(result.album.artist.name, live.name)) return false;
    const found = result.tracks.filter(track => track.uri === uri);
    return found.length === 1 && matches(found[0]) && await current();
  } catch { return false; }
}
