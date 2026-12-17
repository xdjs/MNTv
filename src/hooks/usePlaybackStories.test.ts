import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { usePlaybackStories } from "./usePlaybackStories";
import { stagingTracks } from "@/lib/stories/stagingCatalog";
import { readStories, type StoryFeed } from "@/lib/stories/reader";
import type { PlayingTrack } from "@/lib/stories/playback";

vi.mock("@/lib/stories/reader", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/stories/reader")>(), readStories: vi.fn(),
}));

const [first, second] = stagingTracks(true);
const token = async () => null;
const feed: StoryFeed = {
  stories: [{
    id: "story-id", headline: "A story", text: "The full story", kind: "artist",
    source: { url: "https://example.org/story", title: "Interview" }, imageUrl: undefined,
  }],
  generating: false,
};

const read = vi.mocked(readStories);
const useTestStories = (input: PlayingTrack | null) => usePlaybackStories(input?.uri ?? "", input, token);

afterEach(() => read.mockReset());

it("discards a late response when the active artist changes", async () => {
  let finish!: (data: StoryFeed) => void;
  read.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  read.mockResolvedValueOnce({ stories: [], generating: false });
  const { result, rerender } = renderHook(useTestStories, { initialProps: first });
  await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  const signal = read.mock.calls[0][1];
  rerender(second);
  expect(signal.aborted).toBe(true);
  await waitFor(() => expect(result.current.loading).toBe(false));
  await act(async () => finish(feed));
  expect(result.current.nuggets).toEqual([]);
  expect(result.current.sources.size).toBe(0);
});

it("clears a displayed card on a conflicting credit or playback switch", async () => {
  read.mockResolvedValue(feed);
  const { result, rerender } = renderHook(useTestStories, { initialProps: first });
  await waitFor(() => expect(result.current.nuggets).toHaveLength(1));
  expect(result.current.nuggets[0]).toMatchObject({ trackId: first.uri, timestampSec: 0, text: "The full story" });
  rerender({ ...first, artistId: "999" });
  expect(result.current.nuggets).toEqual([]);
  expect(result.current.sources.size).toBe(0);
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.status).toBe("Couldn’t match this recording to a Music Nerd artist");
  expect(read).toHaveBeenCalledTimes(1);
});

it("re-reads on return and drops withdrawn material without touching a stored cache", async () => {
  read.mockResolvedValueOnce(feed).mockResolvedValueOnce({ stories: [], generating: false });
  const { result } = renderHook(useTestStories, { initialProps: first });
  await waitFor(() => expect(result.current.nuggets).toHaveLength(1));
  act(() => window.dispatchEvent(new Event("pagehide")));
  expect(result.current.nuggets).toEqual([]);
  act(() => window.dispatchEvent(new Event("pageshow")));
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  expect(result.current.nuggets).toEqual([]);
  expect(result.current.sources.size).toBe(0);
});

it("distinguishes a failed request from an empty response", async () => {
  read.mockRejectedValueOnce(new Error("offline"));
  const { result } = renderHook(useTestStories, { initialProps: first });
  await waitFor(() => expect(result.current.error).toBe("Stories unavailable"));
  expect(result.current.nuggets).toEqual([]);
  expect(result.current.loading).toBe(false);
});
