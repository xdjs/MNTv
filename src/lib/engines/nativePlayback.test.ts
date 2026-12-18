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
