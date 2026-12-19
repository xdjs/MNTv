import { z } from "zod";
import { readAppleStorefront } from "@/lib/appleStorefront";
import { sameLabel, type StoryRequest } from "./reader";
import { appleRecordingCredit, stagingTracks } from "./stagingCatalog";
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

// "Prince & The Revolution" is Prince's recording: Apple writes the band or
// guest into the artist name, where Spotify credits them after the artist.
// The name has to end there, so "Princess Nokia" is never "Prince".
function leads(credited: string, name: string) {
  const [full, lead] = [credited, name].map(s => s.normalize("NFC").trim().toLowerCase().replace(/\s+/g, " "));
  return !!lead && full.startsWith(lead) && /^ ?(&|,|and |with |feat\.? |featuring |x |\+)/.test(full.slice(lead.length));
}

function matches(input: PlayingTrack, name: string, title: string, album?: string) {
  return sameLabel(input.artist, name) && sameLabel(input.title, title) &&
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
      shared: row.relationships.artists.data.length > 1,
      title: row.attributes.name, album: row.attributes.albumName, isrc: row.attributes.isrc ?? undefined };
    return;
  }
  const artists = z.tuple([z.object({ id: z.string().regex(spotifyId), name: z.string() })]);
  const row = z.object({ id: z.literal(id), type: z.literal("track"), artists, name: z.string(),
    album: z.object({ name: z.string() }) }).safeParse(json).data;
  if (row) return { ...row.artists[0], title: row.name, album: row.album.name };
}

/** A supplied artist ID is a consistency check, never proof of a recording credit. */
export async function playbackRequest(input: PlayingTrack, signal: AbortSignal,
  getSpotifyToken: () => Promise<string | null>): Promise<StoryRequest | undefined> {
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
  if (!item || signal.aborted || !matches(input, item.name, item.title, item.album)) return;
  if (input.artistId && input.artistId !== item.id) return;
  if (!apple && !spotifyId.test(item.id)) return;
  const isrc = "isrc" in item ? item.isrc : undefined;
  // A reviewed binding is for one artist's own recording, never a shared credit.
  const reviewedCredit = apple && !("shared" in item && item.shared) ? appleRecordingCredit(id, item.id, isrc) : undefined;
  // Any other Apple Music song: the artist credited on the same recording on Spotify.
  const found = apple && !reviewedCredit && isrc ? await spotifyRecordingArtist(isrc, signal) : undefined;
  if (signal.aborted) return;
  const credit = apple
    ? reviewedCredit ?? (found && spotifyId.test(found.id) ? { provider: "spotify" as const, id: found.id, name: found.name } : undefined)
    : { provider: "spotify" as const, id: item.id, name: item.name };
  if (!credit || !(sameLabel(credit.name, item.name) || found && leads(item.name, credit.name))) return;
  // Apple adds these to the album name. Music Nerd's album titles have neither.
  if (found) return { credit, track: item.title, album: item.album.replace(/ - (Single|EP)$/, "") };
  // App Remote gives one primary artist, not the full credits. For a song
  // outside the reviewed examples, use only that artist's public feed. No
  // track query also keeps this read out of automatic research.
  if (!apple && input.spotifyCredit?.primaryOnly) return { credit };
  return { credit, track: item.title, album: item.album };
}
