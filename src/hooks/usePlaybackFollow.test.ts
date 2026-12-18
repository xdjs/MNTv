import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { SpotifyStateTrack } from "@/lib/engines/SpotifyPlaybackEngine";
import { usePlaybackFollow } from "./usePlaybackFollow";

const song = (id: string): SpotifyStateTrack => ({
  title: id, artist: "Turnover", album: "Peripheral Vision", spotifyUri: "apple:song:" + id,
  spotifyAlbumUri: "", albumArtUrl: "",
});
const a = song("1493926984"), b = song("1493927292"), c = song("1493927300");
const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
function mount(report: SpotifyStateTrack | undefined = undefined) {
  vi.useFakeTimers();
  const initial = {
    route: a.spotifyUri, loaded: a.spotifyUri, reported: report as SpotifyStateTrack | null | undefined,
    playing: true, navigating: { current: false }, navigate: vi.fn(),
  };
  const hook = renderHook(usePlaybackFollow, { initialProps: initial, reactStrictMode: true });
  return { ...hook, initial, navigate: initial.navigate };
}
afterEach(() => vi.useRealTimers());

it("follows an acknowledged song's quick skip even if the next report is paused", () => {
  const { initial, rerender, navigate, result } = mount(a);
  advance(500);
  rerender({ ...initial, reported: b });
  expect(result.current).toBe(true);
  expect(navigate).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(encodeURIComponent(b.spotifyUri)));
  advance(3000);
  rerender({ ...initial, reported: b, playing: false });
  expect(result.current).toBe(true);
  expect(navigate).toHaveBeenCalledOnce();
  rerender({ ...initial, route: b.spotifyUri, loaded: b.spotifyUri, reported: b, playing: false });
  expect(result.current).toBe(false);
});

it("does not bounce to a previous song during a slow manual selection", () => {
  const { initial, navigate, result, rerender } = mount(b);
  expect(result.current).toBe(true);
  rerender({ ...initial, playing: false });
  expect(result.current).toBe(true);
  advance(3000);
  rerender({ ...initial, playing: true });
  expect(navigate).not.toHaveBeenCalled();
  rerender({ ...initial, reported: a });
  expect(result.current).toBe(false);
});

it("rechecks a new playing URI after the startup window and cancels superseded skips", () => {
  const { initial, navigate, rerender } = mount();
  advance(500);
  rerender({ ...initial, reported: b });
  advance(300);
  rerender({ ...initial, reported: c });
  expect(navigate).not.toHaveBeenCalled();
  advance(1300);
  expect(navigate).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(encodeURIComponent(c.spotifyUri)));
});

it.each(["cleared", "route", "unmount", "paused"])("cancels pending follows on %s", reason => {
  const { initial, navigate, rerender, result, unmount } = mount();
  rerender({ ...initial, reported: b });
  if (reason === "unmount") unmount();
  else if (reason === "route") rerender({ ...initial, route: c.spotifyUri, loaded: a.spotifyUri, reported: b });
  else {
    rerender({ ...initial, reported: reason === "cleared" ? null : b, playing: false });
    expect(result.current).toBe(true);
  }
  advance(2500);
  expect(navigate).not.toHaveBeenCalled();
});

it("allows a preview before a report but clears on an explicitly unbound item", () => {
  const { initial, navigate, result, rerender } = mount();
  expect(result.current).toBe(false);
  rerender({ ...initial, reported: null, playing: false });
  expect(result.current).toBe(true);
  advance(3000);
  expect(navigate).not.toHaveBeenCalled();
});
