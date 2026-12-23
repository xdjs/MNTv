import { z } from "zod";
import {
  buildUniqueAppleTracks,
  isValidAppleCatalogId,
  rankAppleArtists,
  type AppleResource,
  type ArtistRankSummary,
} from "../../supabase/functions/_shared/apple-utils";

const taste = z.object({
  topArtists: z.array(z.string().trim().min(1)),
  topTracks: z.array(z.string().trim().min(1)).default([]),
  artistImages: z.record(z.string()).default({}),
  artistIds: z.record(z.string()).default({}),
  trackImages: z.array(z.object({
    title: z.string(), artist: z.string(), imageUrl: z.string(),
    uri: z.string().regex(/^apple:song:[0-9]+$/).optional(),
  })).default([]),
  displayName: z.string().nullable().default(null),
});

export type AppleMusicTaste = ArtistRankSummary & {
  topTracks: string[];
  trackImages: { title: string; artist: string; imageUrl: string; uri?: string }[];
  displayName: string | null;
};

// SDK calls can outlive the network timeout. A late result must never
// replace a newer sign-in or hold the Continue button indefinitely.
async function bounded<T>(read: (signal: AbortSignal) => Promise<T>, ms: number): Promise<T | null> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      read(controller.signal),
      new Promise<null>(resolve => {
        timer = setTimeout(() => { resolve(null); controller.abort(); }, ms);
      }),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function catalogSong(item: AppleResource): AppleResource[] {
  if (item?.type === "songs" && isValidAppleCatalogId(item.id)) return [item];
  if (item?.type !== "library-songs") return [];
  // A personal library ID (i.…), an upload or a music video is not a
  // playable catalog song. Never guess a replacement from its title.
  const linked = (item.relationships?.catalog as { data?: AppleResource[] })?.data?.[0];
  const catalogId = (item.attributes?.playParams as { catalogId?: string })?.catalogId;
  if (linked && (linked.type !== "songs" || (catalogId && catalogId !== linked.id))) return [];
  const id = linked?.id ?? catalogId;
  if (!isValidAppleCatalogId(id)) return [];
  return [{ id, type: "songs", attributes: linked?.attributes ?? item.attributes, relationships: linked?.relationships }];
}

function hasTrackCredit(song: AppleResource): boolean {
  const attributes = song.attributes;
  return typeof attributes?.name === "string" && !!attributes.name.trim()
    && typeof attributes.artistName === "string" && !!attributes.artistName.trim();
}

async function fromMusicKit(token: string): Promise<AppleMusicTaste | null> {
  const instance = window.MusicKit?.getInstance();
  if (!instance?.api?.music || !instance.isAuthorized || instance.musicUserToken !== token) return null;
  const read = async (path: string, params: Record<string, string | number>) => {
    const response = await bounded(signal => instance.api!.music(path, params, { fetchOptions: { signal } }), 3000);
    const data = response?.data?.data;
    return Array.isArray(data) ? data : [];
  };
  const [recent, rotation] = await Promise.all([
    read("/v1/me/recent/played/tracks", { types: "songs", limit: 30, include: "artists" }),
    read("/v1/me/history/heavy-rotation", { limit: 10 }),
  ]);
  let songs = recent.flatMap(catalogSong).filter(hasTrackCredit);
  if (!songs.length && instance.musicUserToken === token) {
    const library = await read("/v1/me/library/songs", { limit: 25, include: "catalog" });
    songs = library.flatMap(catalogSong).filter(hasTrackCredit);
  }
  if (!instance.isAuthorized || instance.musicUserToken !== token) return null;
  const artists = rankAppleArtists(songs, rotation);
  const tracks = buildUniqueAppleTracks(songs);
  return {
    ...artists,
    topTracks: tracks.map(track => track.title + " — " + track.artist),
    trackImages: tracks,
    displayName: null,
  };
}

/** Keep the enriched server result when available. MusicKit can still
 * read the listener's music in the original authorized tab when a
 * server-side history request is refused or returns no songs. */
export async function readAppleLibrary(
  token: string, edge: (signal: AbortSignal) => Promise<unknown>,
): Promise<AppleMusicTaste | null> {
  const parsed = taste.safeParse(await bounded(edge, 3500));
  const primary = parsed.success ? parsed.data as AppleMusicTaste : null;
  if (primary?.topTracks.length) return primary;
  const browser = await fromMusicKit(token).catch(() => null);
  if (browser?.topTracks.length) return browser;
  if (primary?.topArtists.length) return primary;
  return browser?.topArtists.length ? browser : null;
}
