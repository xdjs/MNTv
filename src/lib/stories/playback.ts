import { catalogTrack } from "./catalogTrack";
import { remoteCredit } from "./remoteCredit";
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
  spotifyCredit?: { id: string; name: string; title: string; album: string; albumUri?: string; primaryOnly?: boolean };
}

const spotifyId = /^[A-Za-z0-9]{22}$/;
const appleId = /^[1-9]\d{0,19}$/;

// Match whole artist names, including names inside a shared credit.
function names(credited: string, name: string) {
  const parts = credited.split(/\s*[&,+/]\s*|\s+(?:and|with|feat\.?|featuring|x|vs\.?)\s+/i);
  return sameLabel(credited, name) || parts.some(part => sameLabel(part, name));
}

const MAX_OTHERS = 5;

function matches(input: PlayingTrack, name: string, title: string, album?: string, shared = false) {
  return (sameLabel(input.artist, name) || shared && names(name, input.artist)) && sameLabel(input.title, title) &&
    (!input.album || !!album && sameLabel(input.album, album));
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

  const live = apple ? undefined : input.spotifyCredit;
  if (live && (!spotifyId.test(live.id) || !matches(input, live.name, live.title, live.album))) return;
  const checked = live?.primaryOnly ? await remoteCredit(id, live, signal) : undefined;
  const item = checked === "saved" ? live : checked ?? live ?? await catalogTrack(id, apple, signal, getSpotifyToken);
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
  // Prefer the recording's Apple links and ISRC before looking up a Spotify credit.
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
  const shared = { ...(others.length ? { others } : {}), ...(song ? { song } : {}) };
  // Apple adds these to the album name. Music Nerd's album titles have neither.
  if (found) return { credit, track: item.title, album: item.album.replace(/ - (Single|EP)$/, ""), ...shared };
  // A partial or contradictory remote catalog reply never authorizes song research.
  if (checked === "saved") return { credit, track: item.title, album: item.album, readOnly: true };
  if (live?.primaryOnly && !checked) return { credit };
  return { credit, track: item.title, album: item.album, ...shared };
}
