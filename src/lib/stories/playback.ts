import { z } from "zod";
import { readAppleStorefront } from "@/lib/appleStorefront";
import { mentions, sameLabel, type ArtistCredit, type StoryRequest } from "./reader";
import { appleRecordingCredit, stagingTracks } from "./stagingCatalog";
import { storiesApi } from "./environment";
import { recordingArtists } from "./recordingArtists";
import { spotifyRecordingArtist } from "./spotifyRecordingArtist";

export interface PlayingTrack {
  uri: string;
  artist: string;
  title: string;
  album?: string;
  artistId?: string;
  // From the SDK or active remote player, only when the track URI matches.
  spotifyCredit?: { id: string; name: string; title: string; album: string; primaryOnly?: boolean };
}

const spotifyId = /^[A-Za-z0-9]{22}$/;
const appleId = /^[1-9]\d{0,19}$/;

// A shared credit lists its artists in one name ("Prince & The Revolution",
// "A, B & C", "A feat. B"). An artist is on it only under their whole name,
// so "Princess Nokia" never names "Prince".
function names(credited: string, name: string) {
  const parts = credited.split(/\s*[&,+/]\s*|\s+(?:and|with|feat\.?|featuring|x|vs\.?)\s+/i);
  return sameLabel(credited, name) || parts.some(part => sameLabel(part, name));
}

const MAX_OTHERS = 5;

function matches(input: PlayingTrack, name: string, title: string, album?: string, shared = false) {
  return (sameLabel(input.artist, name) || shared && names(name, input.artist)) && sameLabel(input.title, title) &&
    (!input.album || !!album && sameLabel(input.album, album));
}

async function catalogTrack(id: string, apple: boolean, signal: AbortSignal,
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
  // Several artists on a song: it is the first one's recording, as on Apple Music.
  const artists = z.array(z.object({ id: z.string().regex(spotifyId), name: z.string() })).min(1);
  const row = z.object({ id: z.literal(id), type: z.literal("track"), artists, name: z.string(),
    album: z.object({ name: z.string() }) }).safeParse(json).data;
  if (row) return { ...row.artists[0], credited: row.artists, ids: row.artists.map(artist => artist.id),
    title: row.name, album: row.album.name };
}

/** A supplied artist ID is a consistency check, never proof of a recording credit. */
export async function playbackRequest(input: PlayingTrack, signal: AbortSignal,
  getSpotifyToken: () => Promise<string | null>): Promise<StoryRequest | undefined> {
  const api = storiesApi();
  const apple = input.uri.startsWith("apple:song:");
  const prefix = apple ? "apple:song:" : "spotify:track:";
  const id = input.uri.slice(prefix.length);
  if (signal.aborted || !input.uri.startsWith(prefix) || !(apple ? appleId : spotifyId).test(id)) return;

  const reviewed = stagingTracks(apple).find(t => t.uri === input.uri);
  if (reviewed) {
    const { credit, title, album } = reviewed;
    if (!matches(input, credit.name, title, album)) return;
    if (input.artistId && input.artistId !== reviewed.artistId) return;
    const sdk = input.spotifyCredit;
    if (sdk && (sdk.id !== credit.id || !matches(input, sdk.name, sdk.title, sdk.album))) return;
    return { credit, track: reviewed.storyTitle, album };
  }

  const item = (!apple && input.spotifyCredit) || await catalogTrack(id, apple, signal, getSpotifyToken);
  if (!item || signal.aborted) return;
  // The page a song was opened from may name any artist on a shared credit.
  const credited = "credited" in item ? item.credited : [];
  const opened = credited.find(artist => sameLabel(input.artist, artist.name));
  if (!matches(input, opened?.name ?? item.name, item.title, item.album, apple)) return;
  if (input.artistId && input.artistId !== item.id && !("ids" in item && item.ids.includes(input.artistId))) return;
  if (!apple && !spotifyId.test(item.id)) return;
  const isrc = "isrc" in item ? item.isrc : undefined;
  // A reviewed binding is for one artist's own recording, never a shared credit.
  const reviewedCredit = apple && !("shared" in item && item.shared) ? appleRecordingCredit(id, item.id, isrc) : undefined;
  // Any other Apple Music song: who made the recording, as Music Nerd knows them. Its own
  // Apple Music links and the recording's code answer first; the same recording on Spotify
  // is only asked when they can't say (Pete, 2026-12-21).
  const lookup = apple && !reviewedCredit && isrc && "ids" in item;
  let known: Awaited<ReturnType<typeof recordingArtists>>;
  try {
    if (lookup) known = await recordingArtists(isrc, { artists: item.ids, song: id, storefront: readAppleStorefront() }, signal);
  } catch { /* it can't say: the recording is looked up on Spotify below */ }
  if (signal.aborted) return;
  const onSpotify = lookup && !known ? await spotifyRecordingArtist(isrc, signal) : undefined;
  if (signal.aborted) return;
  const found = known ?? (onSpotify && spotifyId.test(onSpotify.id) ? {
    provider: "spotify" as const, id: onSpotify.id, name: onSpotify.name,
    others: onSpotify.others?.map(other => ({ provider: "spotify" as const, ...other })),
  } : undefined);
  // What names the song to Music Nerd: its Spotify track, or for Apple Music the
  // recording's own code, which needs no Spotify at all.
  // A reviewed binding names the song the same way: its artist is known without any lookup.
  const song = apple ? isrc : id;
  let credit = apple
    ? reviewedCredit ?? (found ? { provider: found.provider, id: found.id, name: found.name } : undefined)
    : { provider: "spotify" as const, id: item.id, name: item.name };
  if (!credit) return;
  if (!sameLabel(credit.name, item.name) && !(found && names(item.name, credit.name))) {
    // A duo can use its full name in both catalogs and a shorter Music Nerd
    // name. Only accept the alternate label if this exact ISRC independently
    // leads to the same saved Spotify ID and the full Apple credit. The reader
    // checks that ID with the Music Nerd name again before asking for stories.
    if (!lookup || item.ids.length !== 1 || known?.others?.length || !known?.soloSpotifyId ||
      api !== storiesApi() || (known.provider === "spotify" && known.id !== known.soloSpotifyId)) return;
    const check = await spotifyRecordingArtist(isrc, signal).catch(() => undefined);
    if (signal.aborted || api !== storiesApi() || !check?.track || !spotifyId.test(check.track) || check.others?.length ||
      check.id !== known.soloSpotifyId || !sameLabel(check.name, item.name)) return;
    credit = { provider: "spotify", id: check.id, name: known.name };
  }
  // Everyone else on the song, in credit order: their stories join the first artist's.
  const others = (apple
    // Apple names its shared credit in the artist line or the title ("feat. X").
    ? (found?.others ?? []).filter(other => names(item.name, other.name) || mentions(item.title, other.name))
    : credited.filter(artist => artist.id !== credit.id)
  ).slice(0, MAX_OTHERS).map((other): ArtistCredit => ({
    provider: "provider" in other && other.provider === "deezer" ? "deezer" : "spotify", id: other.id, name: other.name,
  }));
  // The song on Spotify goes with the request: it is what lets Music Nerd check a song
  // before researching it, and link what the song's artists share.
  const shared = { ...(others.length ? { others } : {}), ...(song ? { song } : {}) };
  // Apple adds these to the album name. Music Nerd's album titles have neither.
  if (found) return { credit, track: item.title, album: item.album.replace(/ - (Single|EP)$/, ""), ...shared };
  // App Remote gives one primary artist, not the full credits. For a song
  // outside the reviewed examples, use only that artist's public feed. No
  // track query also keeps this read out of automatic research.
  if (!apple && input.spotifyCredit?.primaryOnly) return { credit };
  return { credit, track: item.title, album: item.album, ...shared };
}
