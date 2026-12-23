import { isNativeApp, SpotifyRemote } from "@/lib/native/spotifyRemote";
import { sameLabel } from "./reader";
import { remoteAlbum } from "./remoteAlbum";
import { spotifyTrack } from "./spotifyTrack";
import type { PlayingTrack } from "./playback";

export async function remoteCredit(id: string, live: NonNullable<PlayingTrack["spotifyCredit"]>, signal: AbortSignal) {
  if (!isNativeApp()) return;
  const result = await SpotifyRemote.getTrackCredit({ uri: "spotify:track:" + id }).catch(() => null);
  if (result && typeof result === "object" && "unavailable" in result && result.unavailable === true) {
    if (await remoteAlbum(id, live, signal)) return "saved" as const;
    return;
  }
  const track = spotifyTrack(id, result);
  if (track && track.id === live.id && sameLabel(track.name, live.name) && sameLabel(track.title, live.title) &&
    sameLabel(track.album, live.album)) return track;
}
