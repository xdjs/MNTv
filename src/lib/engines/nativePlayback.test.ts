import { afterEach, describe, expect, it, vi } from "vitest";
import { AppleNativePlaybackEngine } from "./AppleNativePlaybackEngine";
import { AppRemotePlaybackEngine } from "./AppRemotePlaybackEngine";
import { AppleMusic } from "@/lib/native/appleMusic";
import { SpotifyRemote } from "@/lib/native/spotifyRemote";

const song = vi.hoisted(() => ({
  uri: "spotify:track:" + "a".repeat(22), artist: "Turnover", artistUri: "spotify:artist:0gLjJuczGWhqKVMmVpIT52",
  album: "Peripheral Vision", title: "Humming", isPaused: false, positionMs: 5, durationMs: 1000,
}));
vi.mock("@/lib/native/appleMusic", () => ({
  rememberAppleStorefront: vi.fn(),
  AppleMusic: {
    addListener: vi.fn(),
    getStatus: vi.fn().mockResolvedValue({ status: "authorized" }),
    getState: vi.fn().mockResolvedValue({ state: { ...song, uri: "apple:song:1493926984" } }),
  },
}));
vi.mock("@/lib/native/spotifyRemote", () => ({
  configureSpotifyRemote: vi.fn(),
  SpotifyRemote: {
    addListener: vi.fn().mockResolvedValue({ remove: vi.fn() }),
    getState: vi.fn().mockResolvedValue({ state: song }),
  },
}));
afterEach(() => { vi.clearAllMocks(); vi.useRealTimers(); });

describe.each([
  { name: "Apple Music", Engine: AppleNativePlaybackEngine, api: AppleMusic },
  { name: "Spotify", Engine: AppRemotePlaybackEngine, api: SpotifyRemote },
])("$name", ({ Engine, api }) => {
  it("removes a late listener without posting state or starting a clock after disconnect", async () => {
    vi.useFakeTimers();
    const onReady = vi.fn(), onSpotifyStateTrack = vi.fn(), remove = vi.fn().mockResolvedValue(undefined);
    vi.mocked(api.addListener).mockResolvedValueOnce({ remove });
    const engine = new Engine({ onReady, onSpotifyStateTrack });
    const started = engine.init();
    engine.cleanup();
    await started;
    expect(remove).toHaveBeenCalledOnce();
    expect(onReady).not.toHaveBeenCalled();
    expect(onSpotifyStateTrack).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});

it("keeps the App Remote primary artist distinct from a verified single-artist recording", async () => {
  const onSpotifyStateTrack = vi.fn();
  const engine = new AppRemotePlaybackEngine({ onSpotifyStateTrack });
  try {
    await engine.init();
    expect(onSpotifyStateTrack.mock.calls[0][0]).toMatchObject({
      spotifyUri: song.uri, appRemoteArtistUri: song.artistUri,
    });
    expect(onSpotifyStateTrack.mock.calls[0][0].artistUri).toBeUndefined();
  } finally {
    engine.cleanup();
  }
});

it.each([
  { name: "advertisement", isAd: true, isEpisode: false, uri: song.uri },
  { name: "episode", isAd: false, isEpisode: true, uri: "spotify:episode:podcast" },
  { name: "no track", isAd: false, isEpisode: false, uri: "" },
])("clears the Spotify credit and song clock for $name, then accepts the same song again", async invalid => {
  vi.useFakeTimers();
  const credit = vi.fn(), clock = vi.fn();
  const engine = new AppRemotePlaybackEngine({ onSpotifyStateTrack: credit });
  engine.onStateChange(clock);
  try {
    await engine.init();
    const emit = vi.mocked(SpotifyRemote.addListener).mock.calls[0][1] as (state: unknown) => void;
    const paused = { ...song, positionMs: 0, isPaused: true, receivedAt: Date.now() };
    emit(paused);
    expect(credit).toHaveBeenLastCalledWith(expect.objectContaining({ spotifyUri: song.uri }));
    emit({ ...song, ...invalid, receivedAt: Date.now(), positionMs: 400 });
    expect(credit).toHaveBeenLastCalledWith(null);
    const stopped = { currentTime: 0, isPlaying: false, duration: 0, unavailableItem: !!invalid.uri };
    expect(clock).toHaveBeenLastCalledWith(stopped);
    vi.advanceTimersByTime(1000);
    expect(clock).toHaveBeenLastCalledWith(stopped);
    emit(paused);
    expect(credit).toHaveBeenLastCalledWith(expect.objectContaining({ spotifyUri: song.uri }));
  } finally { engine.cleanup(); }
});

it("invalidates Apple's song when an item has no catalog URI, including a cleared queue", async () => {
  vi.useFakeTimers();
  const credit = vi.fn(), clock = vi.fn();
  vi.mocked(AppleMusic.addListener).mockResolvedValueOnce({ remove: vi.fn() });
  const engine = new AppleNativePlaybackEngine({ onSpotifyStateTrack: credit });
  engine.onStateChange(clock);
  try {
    await engine.init();
    const emit = vi.mocked(AppleMusic.addListener).mock.calls[0][1];
    const paused = { ...song, id: "1493926984", uri: "apple:song:1493926984", isPaused: true, positionMs: 0, receivedAt: Date.now() };
    emit(paused);
    emit({ ...paused, id: "", uri: "", isPaused: false, positionMs: 350 });
    expect(credit).toHaveBeenLastCalledWith(null);
    vi.advanceTimersByTime(1000);
    expect(clock).toHaveBeenLastCalledWith({ currentTime: 0, isPlaying: false, duration: 0, unavailableItem: true });
    emit({ ...paused, id: "", uri: "", title: "", artist: "", album: "" });
    expect(clock).toHaveBeenLastCalledWith({ currentTime: 0, isPlaying: false, duration: 0, unavailableItem: false });
    emit(paused);
    expect(credit).toHaveBeenLastCalledWith(expect.objectContaining({ spotifyUri: paused.uri }));
  } finally { engine.cleanup(); }
});
