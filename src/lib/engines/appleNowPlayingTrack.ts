// Maps MusicKit's now-playing item to the player's now-playing track shape.
// Listen swaps its placeholder cover for `albumArtUrl` from this track, so
// Apple Music must report one just like the Spotify SDK does.
import type { SpotifyStateTrack } from "./SpotifyPlaybackEngine";

const ARTWORK_SIZE = 640;

export function appleNowPlayingTrack(item: MusicKit.MediaItem | null | undefined): SpotifyStateTrack | null {
  if (!item) return null;
  const a = item.attributes ?? {};
  return {
    title: a.name ?? "",
    artist: a.artistName ?? "",
    album: a.albumName ?? "",
    albumArtUrl: a.artwork?.url?.replace("{w}", String(ARTWORK_SIZE)).replace("{h}", String(ARTWORK_SIZE)) ?? "",
    spotifyUri: `apple:song:${item.id}`,
    spotifyAlbumUri: "",
  };
}
