import { afterEach, expect, it, vi } from "vitest";
import { setCurrentCard } from "./currentCard";
import { followEmptyFeed } from "./followEmptyFeed";
import { followSongGap } from "./followSongGap";
import { storyStatus } from "./storyStatus";
import type { PublishedStory, StoryFeed } from "./reader";

const signal = new AbortController().signal;
const story = (id: string, kind: "track" | "artist"): PublishedStory => ({
  id, kind, headline: id, text: "Story", source: { url: "https://example.org/" },
});
const artist = story("a", "artist"), second = story("b", "artist"), song = story("s", "track");
const gap = { artistId: "artist", song: "t".repeat(22), title: "Recording" };
const saved: StoryFeed = { stories: [song, artist, second], generating: false };

afterEach(() => { vi.useRealTimers(); setCurrentCard(undefined); });

it("finishes an empty read when no new job was started", async () => {
  const refresh = vi.fn();
  const initial: StoryFeed = { stories: [], generating: false, gap: { ...gap, refresh } };
  refresh.mockResolvedValue(initial);
  const show = vi.fn(), submit = vi.fn().mockResolvedValue("covered"), asked = new Set<string>();
  await followEmptyFeed(initial, signal, show, asked, submit);
  await followEmptyFeed(initial, signal, show, asked, submit);
  expect(storyStatus(show.mock.lastCall?.[0])).toBe("No verified story found");
  expect(show.mock.calls.some(([row]) => row.generating)).toBe(false);
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(submit).toHaveBeenCalledTimes(1);
});

it.each(["covered", "lost"])("checks for a newly saved song with an artist card open (%s)", async outcome => {
  vi.useFakeTimers();
  const submit = outcome === "covered" ? vi.fn().mockResolvedValue(outcome) : vi.fn().mockRejectedValue(Error("lost"));
  const refresh = vi.fn().mockResolvedValue(saved), show = vi.fn();
  const initial: StoryFeed = { stories: [artist, second], generating: false, songGap: { ...gap, refresh } };
  setCurrentCard(artist.id);
  const done = followSongGap(initial, signal, show, new Set(), submit);
  await vi.advanceTimersByTimeAsync(1);
  expect(refresh).toHaveBeenCalledTimes(1);
  await done;
  expect(show.mock.lastCall?.[0].stories).toEqual([artist, song, second]);
  expect(show.mock.calls.some(([row]) => row.generating)).toBe(false);
  expect(submit).toHaveBeenCalledTimes(1);
});

it("does not post again after a lost acknowledgement and an idle read", async () => {
  const refresh = vi.fn(), submit = vi.fn().mockRejectedValue(Error("lost"));
  const initial: StoryFeed = { stories: [artist], generating: false, songGap: { ...gap, refresh } };
  refresh.mockResolvedValue(initial);
  await followSongGap(initial, signal, vi.fn(), new Set(), submit);
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(submit).toHaveBeenCalledTimes(1);
});

it("follows a live job found on the recheck without asking for another", async () => {
  vi.useFakeTimers();
  const refresh = vi.fn(), submit = vi.fn().mockResolvedValue("covered"), show = vi.fn();
  const initial: StoryFeed = { stories: [artist], generating: false, songGap: { ...gap, refresh } };
  refresh.mockResolvedValueOnce({ ...initial, generating: true }).mockResolvedValueOnce(saved);
  const done = followSongGap(initial, signal, show, new Set(), submit);
  await vi.advanceTimersByTimeAsync(1);
  expect(refresh).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(5000);
  await done;
  expect(show.mock.lastCall?.[0].stories).toContain(song);
  expect(submit).toHaveBeenCalledTimes(1);
  expect(refresh).toHaveBeenCalledTimes(2);
});

it("discards a song read after a skip", async () => {
  const controller = new AbortController(), show = vi.fn();
  const refresh = vi.fn(async () => { controller.abort(); return saved; });
  const initial = { stories: [artist], generating: false, songGap: { ...gap, refresh } };
  await followSongGap(initial, controller.signal, show, new Set(), async () => "covered");
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(show).not.toHaveBeenCalled();
});
