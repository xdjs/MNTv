import { afterEach, expect, it, vi } from "vitest";
import type { RemotePlayerState } from "@/lib/native/spotifyRemote";
import { remoteClock } from "./remoteClock";

const song: RemotePlayerState = {
  uri: "spotify:track:" + "A".repeat(22), title: "One", artist: "Band", album: "Debut",
  albumUri: "spotify:album:" + "B".repeat(22), artistUri: "spotify:artist:" + "C".repeat(22),
  positionMs: 3000, durationMs: 5000, isPaused: false, isEpisode: false, isAd: false, contextTitle: "",
  canSeek: true, canSkipNext: true, receivedAt: 10000,
};
afterEach(() => vi.useRealTimers());

it("limits elapsed time to the current track and keeps the paused position still", () => {
  vi.useFakeTimers().setSystemTime(15000);
  const publish = vi.fn(), credit = vi.fn();
  const clock = remoteClock(publish, credit);
  clock.update(song);
  expect(publish).toHaveBeenLastCalledWith({ isPlaying: true, currentTime: 5, duration: 5 });
  clock.update({ ...song, positionMs: 3500, isPaused: true });
  clock.tick();
  expect(publish).toHaveBeenLastCalledWith({ isPlaying: false, currentTime: 3.5, duration: 5 });
  expect(credit).toHaveBeenCalledOnce();
  clock.update(null);
  clock.tick();
  expect(clock.song).toBeNull();
  expect(publish).toHaveBeenCalledTimes(4);
  expect(credit).toHaveBeenLastCalledWith(null);
});
