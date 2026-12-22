import { buildListenRoute } from "./listenRoute";

type Report = {
  spotifyUri: string; title: string; album: string; albumArtUrl?: string;
  artist: string; artistNames?: string[];
};

/** Preserve the actual recording on a player-led navigation. Only the
 * provider knows where one artist name ends and the next begins. */
export function reportedRoute(track: Report) {
  const [first, ...collaborators] = track.artistNames ?? [];
  return buildListenRoute({
    artist: first || track.artist,
    collaborators,
    title: track.title,
    album: track.album,
    uri: track.spotifyUri,
    streamingService: track.spotifyUri.startsWith("apple:") ? "Apple Music" : "Spotify",
    art: track.albumArtUrl,
  });
}
