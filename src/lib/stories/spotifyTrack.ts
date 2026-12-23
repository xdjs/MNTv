import { z } from "zod";

const spotifyId = /^[A-Za-z0-9]{22}$/;

export function spotifyTrack(id: string, json: unknown) {
  // Several artists on a song: it is the first one's recording, as on Apple Music.
  const artists = z.array(z.object({ id: z.string().regex(spotifyId), name: z.string().trim().min(1) })).min(1);
  const row = z.object({ id: z.literal(id), type: z.literal("track"), artists, name: z.string(),
    album: z.object({ name: z.string() }) }).safeParse(json).data;
  if (row) return { ...row.artists[0], credited: row.artists, ids: row.artists.map(artist => artist.id),
    title: row.name, album: row.album.name };
}
