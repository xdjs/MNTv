import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AppRemotePlaybackEngine } from "./AppRemotePlaybackEngine";

const api = vi.hoisted(() => ({ addListener: vi.fn(), getState: vi.fn(), play: vi.fn(), resume: vi.fn(), pause: vi.fn() }));
vi.mock("@/lib/native/spotifyRemote", () => ({ SpotifyRemote: api, configureSpotifyRemote: vi.fn() }));
const track = { uri: "spotify:track:" + "A".repeat(22), albumUri: "spotify:album:" + "B".repeat(22),
  artistUri: "spotify:artist:" + "C".repeat(22), title: "One", artist: "A", album: "An album",
  durationMs: 120000, positionMs: 5000, isPaused: false };
const events = new Map<string, (value: unknown) => void>(), credit = vi.fn(), clock = vi.fn(), remove = vi.fn();
let player: AppRemotePlaybackEngine;

beforeEach(() => {
  vi.useFakeTimers();
  api.addListener.mockImplementation(async (event, fn) => { events.set(event, fn); return { remove }; });
  api.getState.mockResolvedValue({ connected: false });
  api.play.mockResolvedValue({ switchedApp: true });
  player = new AppRemotePlaybackEngine({ onSpotifyStateTrack: credit });
  player.onStateChange(clock);
});
afterEach(() => { player.cleanup(); vi.useRealTimers(); events.clear(); vi.resetAllMocks(); });

it("keeps a primary App Remote artist distinct from a complete recording credit", async () => {
  api.getState.mockResolvedValueOnce({ connected: true, state: track });
  await player.init();
  expect(credit.mock.calls[0][0]).toMatchObject({ spotifyUri: track.uri, appRemoteArtistUri: track.artistUri });
  expect(credit.mock.calls[0][0].artistUri).toBeUndefined();
});

it.each(["failed", "authFailed"])("allows another tap immediately after a %s Spotify handoff", async status => {
  await player.init();
  await player.loadTrack(track.uri);
  await player.play();
  expect(api.play).toHaveBeenCalledOnce();
  events.get("connection")!({ status });
  expect(api.play).toHaveBeenCalledOnce();
  await player.play();
  expect(api.play).toHaveBeenCalledTimes(2);
});

it("discards an offline snapshot, then keeps fresh position and album identity after reconnecting", async () => {
  api.getState.mockResolvedValueOnce({ connected: false, state: track });
  await player.init();
  expect(credit).not.toHaveBeenCalled();
  events.get("playerState")!({ ...track, receivedAt: Date.now() });
  vi.advanceTimersByTime(1000);
  expect(clock).toHaveBeenLastCalledWith(expect.objectContaining({ currentTime: 6, isPlaying: true }));
  events.get("connection")!({ status: "disconnected" });
  vi.advanceTimersByTime(5000);
  expect(clock).toHaveBeenLastCalledWith(expect.objectContaining({ currentTime: 0, isPlaying: false }));
  expect(credit).toHaveBeenLastCalledWith(null);
  events.get("playerState")!({ ...track, receivedAt: Date.now(), isPaused: true });
  const albumUri = "spotify:album:" + "Z".repeat(22);
  events.get("playerState")!({ ...track, albumUri, receivedAt: Date.now(), isPaused: true });
  vi.advanceTimersByTime(1000);
  expect(clock).toHaveBeenLastCalledWith(expect.objectContaining({ currentTime: 5, isPlaying: false }));
  expect(credit).toHaveBeenLastCalledWith(expect.objectContaining({ spotifyAlbumUri: albumUri }));
  player.cleanup();
  expect(remove).toHaveBeenCalledTimes(2);
  events.get("connection")!({ status: "failed" });
  expect(credit).not.toHaveBeenLastCalledWith(null);
});
