import { isNativeSong } from "@/lib/native/isNativeSong";
import type { RemotePlayerState } from "@/lib/native/spotifyRemote";
import type { PlaybackState } from "./types";
import type { SpotifyStateTrack } from "./SpotifyPlaybackEngine";

/** Extrapolate from the latest reported position until Spotify pauses,
 * interrupts the song or goes offline. No timer can advance a retired song. */
export function remoteClock(
  publish: (state: PlaybackState) => void,
  credit?: (track: SpotifyStateTrack | null) => void,
) {
  let state: RemotePlayerState | null = null;
  function tick() {
    if (!state || !isNativeSong(state)) return;
    const elapsed = state.isPaused ? 0 : Math.max(0, Date.now() - state.receivedAt);
    const position = Math.min(state.positionMs + elapsed, state.durationMs || Infinity);
    publish({ isPlaying: !state.isPaused, currentTime: position / 1000, duration: state.durationMs / 1000 });
  }
  function update(next: RemotePlayerState | null) {
    const previous = state;
    state = next;
    if (!next || !isNativeSong(next)) {
      if (next || previous) {
        credit?.(null);
        publish({ isPlaying: false, currentTime: 0, duration: 0,
          unavailableItem: !!(next?.isAd || next?.isEpisode || next?.uri) });
      }
      return;
    }
    if (!previous || !isNativeSong(previous) || previous.uri !== next.uri ||
        previous.artistUri !== next.artistUri || previous.albumUri !== next.albumUri ||
        previous.album !== next.album || previous.title !== next.title || previous.artist !== next.artist ||
        (next.albumArt && next.albumArt !== previous.albumArt)) {
      credit?.({
        title: next.title, artist: next.artist, appRemoteArtistUri: next.artistUri,
        album: next.album, albumArtUrl: next.albumArt ?? "",
        spotifyUri: next.uri, spotifyAlbumUri: next.albumUri,
      });
    }
    tick();
  }
  return { tick, update, get song() { return state && isNativeSong(state) ? state : null; } };
}
