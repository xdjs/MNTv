import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useNativeMusic, type NativeService } from "./useNativeMusic";
import { AppleMusic } from "./appleMusic";
import { SpotifyRemote } from "./spotifyRemote";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

const remove = vi.hoisted(() => vi.fn());
vi.mock("./appleMusic", () => ({
  rememberAppleStorefront: vi.fn(),
  AppleMusic: {
    getStatus: vi.fn().mockResolvedValue({ status: "authorized", canPlay: true }),
    getState: vi.fn().mockResolvedValue({}),
    getRecommended: vi.fn().mockResolvedValue({ sections: [] }),
    addListener: vi.fn().mockResolvedValue({ remove }),
    play: vi.fn().mockResolvedValue(null),
  },
}));
vi.mock("./spotifyRemote", () => ({
  configureSpotifyRemote: vi.fn().mockResolvedValue({ installed: true }),
  SpotifyRemote: {
    getState: vi.fn().mockResolvedValue({ installed: true, connected: true, state: { uri: "spotify:track:2" } }),
    getRecommended: vi.fn().mockResolvedValue({ sections: [{ title: "Spotify", items: [{ uri: "spotify:track:2" }] }] }),
    addListener: vi.fn().mockResolvedValue({ remove }),
  },
}));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("discards late state, pending album navigation, rows and listener handles after switching", async () => {
  const state = deferred<Awaited<ReturnType<typeof AppleMusic.getState>>>();
  const rows = deferred<Awaited<ReturnType<typeof AppleMusic.getRecommended>>>();
  const handle = deferred<Awaited<ReturnType<typeof AppleMusic.addListener>>>();
  vi.mocked(AppleMusic.getState).mockReturnValueOnce(state.promise);
  vi.mocked(AppleMusic.getRecommended).mockReturnValueOnce(rows.promise);
  vi.mocked(AppleMusic.addListener).mockReturnValueOnce(handle.promise);
  const { result, rerender } = renderHook((service: NativeService) => useNativeMusic(service, true),
    { initialProps: "Apple Music" as NativeService });
  await waitFor(() => expect(AppleMusic.getRecommended).toHaveBeenCalledOnce());
  const navigate = vi.fn();
  act(() => result.current.playItem({ uri: "apple:album:1" }, navigate));
  rerender("Spotify");
  await waitFor(() => expect(result.current.sections[0]?.title).toBe("Spotify"));
  await act(async () => {
    state.resolve({ status: "authorized", state: {
      uri: "apple:song:1", id: "1", artist: "Example", title: "Song", album: "One",
      durationMs: 3000, positionMs: 0, receivedAt: Date.now(), isPaused: true,
    } });
    rows.resolve({ sections: [{ title: "Apple Music", uri: "apple:recent", items: [] }] });
    handle.resolve({ remove: async () => { remove(); } });
  });
  expect(navigate).not.toHaveBeenCalled();
  expect(result.current.sections[0]?.title).toBe("Spotify");
  expect(result.current.nowPlaying?.uri).toBe("spotify:track:2");
  expect(remove).toHaveBeenCalledOnce();
});

it("clears the last track while the service picker is closed to playback", async () => {
  const { result, rerender } = renderHook((service: NativeService | null) => useNativeMusic(service, true),
    { initialProps: "Spotify" as NativeService | null });
  await waitFor(() => expect(result.current.sections[0]?.title).toBe("Spotify"));
  rerender(null);
  expect(result.current.nowPlaying).toBeNull();
  expect(result.current.sections).toEqual([]);
  expect(SpotifyRemote.getRecommended).toHaveBeenCalledOnce();
});

it("clears the floating player on disconnect and ignores recommendations from the old connection", async () => {
  const rows = deferred<Awaited<ReturnType<typeof SpotifyRemote.getRecommended>>>();
  vi.mocked(SpotifyRemote.getRecommended).mockReturnValueOnce(rows.promise);
  const { result } = renderHook(() => useNativeMusic("Spotify", true));
  await waitFor(() => expect(result.current.nowPlaying?.uri).toBe("spotify:track:2"));
  const connected = vi.mocked(SpotifyRemote.addListener).mock.calls.find(([name]) => String(name) === "connection")![1];
  act(() => (connected as (e: unknown) => void)({ status: "failed" }));
  await act(async () => { rows.resolve({ sections: [{ title: "Old", uri: "stale", items: [{ uri: "spotify:track:2", title: "Old", subtitle: "Previous artist", container: false, playable: true }] }] }); });
  expect(result.current.nowPlaying).toBeNull();
  expect(result.current.sections).toEqual([]);
  expect(result.current.setup?.kind).toBe("wakeSpotify");
});
