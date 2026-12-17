import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useCurrentlyPlaying } from "./useCurrentlyPlaying";

const { getValidToken } = vi.hoisted(() => ({ getValidToken: vi.fn(async () => "test-only") }));
vi.mock("./useSpotifyToken", () => ({ useSpotifyToken: () => ({ hasSpotifyToken: true, getValidToken }) }));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("does not restore a previous Spotify song or artist after a newer poll or suppression", async () => {
  vi.useFakeTimers();
  const replies: Array<(response: Response) => void> = [];
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(resolve => replies.push(resolve))));
  const track = (id: string) => Response.json({
    currently_playing_type: "track",
    item: { name: id, uri: "spotify:track:" + id, artists: [{ name: id, uri: "spotify:artist:" + id }] },
  });
  const { result, rerender } = renderHook(
    (suppressPolling: boolean) => useCurrentlyPlaying({ suppressPolling }), { initialProps: false },
  );
  await act(() => vi.advanceTimersByTimeAsync(5000));
  await act(async () => replies[1](track("current")));
  expect(result.current?.artistUri).toBe("spotify:artist:current");
  await act(async () => replies[0](track("stale")));
  expect(result.current?.artistUri).toBe("spotify:artist:current");
  await act(() => vi.advanceTimersByTimeAsync(5000));
  rerender(true);
  await act(async () => replies[2](track("after-pause")));
  expect(result.current).toBeNull();
});
