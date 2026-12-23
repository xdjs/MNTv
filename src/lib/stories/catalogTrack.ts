import { z } from "zod";
import { readAppleStorefront } from "@/lib/appleStorefront";
import { spotifyTrack } from "./spotifyTrack";

const appleId = /^[1-9]\d{0,19}$/;

export async function catalogTrack(id: string, apple: boolean, signal: AbortSignal,
  getSpotifyToken: () => Promise<string | null>) {
  const store = readAppleStorefront();
  if (apple && !/^[a-z]{2}$/.test(store)) return;
  const token = apple ? await (await import("@/hooks/useAppleMusicToken")).fetchAppleDeveloperToken()
    : await getSpotifyToken();
  if (!token || signal.aborted) return;
  const url = apple ? "https://api.music.apple.com/v1/catalog/" + store + "/songs/" + id + "?include=artists"
    : "https://api.spotify.com/v1/tracks/" + id;
  const res = await fetch(url, {
    headers: { Authorization: "Bearer " + token }, signal, redirect: "error", credentials: "omit",
    referrerPolicy: "no-referrer", cache: "no-store",
  });
  if (!res.ok) return;
  const json: unknown = await res.json();
  if (apple) {
    const artists = z.object({ data: z.array(z.object({ id: z.string().regex(appleId), type: z.literal("artists") })).min(1) });
    const song = z.object({ id: z.literal(id), type: z.literal("songs"), relationships: z.object({ artists }),
      attributes: z.object({ name: z.string(), artistName: z.string(), albumName: z.string(), isrc: z.string().nullish() }) });
    const row = z.object({ data: z.tuple([song]) }).safeParse(json).data?.data[0];
    if (row) return { id: row.relationships.artists.data[0].id, name: row.attributes.artistName,
      shared: row.relationships.artists.data.length > 1, ids: row.relationships.artists.data.map(artist => artist.id),
      title: row.attributes.name, album: row.attributes.albumName, isrc: row.attributes.isrc ?? undefined };
    return;
  }
  return spotifyTrack(id, json);
}
