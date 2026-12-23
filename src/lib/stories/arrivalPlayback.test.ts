import { it, expect, vi, afterEach } from "vitest";
import { followEmptyFeed } from "./followEmptyFeed";
import { followSharedSong } from "./followSharedSong";
import { setCurrentCard } from "./currentCard";
import type { StoryFeed, PublishedStory } from "./reader";

vi.mock("./waitForStoryPoll", () => ({ waitForStoryPoll: async () => undefined }));
const signal = new AbortController().signal;
const artist: PublishedStory = { id: "a", kind: "artist", headline: "Artist", text: "Text",
  source: { url: "https://source.org" }, imageUrl: undefined };
const more = { ...artist, id: "b" };
const song = { ...artist, id: "s", kind: "track" as const, song: true };
const album = { ...artist, id: "x", kind: "album" as const };
const refresh = () => vi.fn().mockResolvedValueOnce({ stories: [album, artist, more], generating: true })
  .mockResolvedValueOnce({ stories: [song, album, artist, more], generating: false });
afterEach(() => setCurrentCard(undefined));

it("puts new song stories next on shared recordings and carries the exact title to the relay", async () => {
  setCurrentCard("a");
  const apply = vi.fn(), submit = vi.fn().mockResolvedValue("queued");
  const about = { track: "Together", song: "t".repeat(22) };
  const read = refresh();
  const first = { artistId: "lead", refresh: read };
  const initial: StoryFeed = { stories: [artist, more], generating: false, shared: { ...first, song: about.song,
    uncovered: ["guest1", "guest2", "guest3"] }, songGap: { ...first, title: about.track, song: about.song } };
  const memory = { attempted: new Set<string>(), songs: new Map(), linked: new Set<string>() };
  await followSharedSong(initial, signal, apply, memory, submit);
  expect(submit.mock.calls.map(c => c[0])).toEqual(["lead", "guest1", "guest2"]);
  expect(submit.mock.calls[0][2]).toEqual(about);
  expect(submit.mock.calls[1][2]).toBeUndefined();
  expect(apply.mock.lastCall?.[0].stories.map((s: PublishedStory) => s.id)).toEqual(["a", "s", "x", "b"]);
  await followSharedSong(initial, signal, apply, memory, submit);
  expect(submit).toHaveBeenCalledTimes(3);
  expect(read).toHaveBeenCalledTimes(2);
});

it("keeps a verified first card when a subsequent poll throws", async () => {
  const apply = vi.fn();
  const read = vi.fn().mockResolvedValueOnce({ stories: [artist], generating: true }).mockRejectedValue(new Error("offline"));
  await followEmptyFeed({ stories: [], generating: true, gap: { artistId: "lead", refresh: read } },
    signal, apply, new Set());
  expect(apply.mock.lastCall?.[0]?.stories).toEqual([artist]);
});

it("keys distinct empty songs separately even on the same artist", async () => {
  const attempted = new Set<string>(), submit = vi.fn().mockResolvedValue("disabled");
  for (const track of ["a", "a", "b"]) {
    const gap = { artistId: "lead", about: { track, song: track.repeat(22) }, refresh: refresh() };
    await followEmptyFeed({ stories: [], generating: false, gap }, signal, vi.fn(), attempted, submit);
  }
  expect(submit.mock.calls.map(c => c[2]?.track)).toEqual(["a", "b"]);
});
