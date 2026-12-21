import { beforeEach, expect, it, vi } from "vitest";
import type { SongMemory } from "./followSharedSong";

vi.mock("./waitForStoryPoll", () => ({ waitForStoryPoll: async () => undefined }));
const { followSharedSong } = await import("./followSharedSong");

const signal = new AbortController().signal;
const story = (id: string) => ({ id }) as never;
const base = (over: object = {}) => ({
  stories: [story("s1")], generating: false,
  shared: { song: "t".repeat(22), artistId: "first", uncovered: ["b", "c", "d", "e"], refresh: vi.fn() },
  ...over,
});
const gap = (generating = false) => ({ artistId: "first", generating, refresh: vi.fn() });
let memory: SongMemory;
beforeEach(() => { memory = { attempted: new Set(), songs: new Map(), linked: new Set() }; });
const asked = (submit: ReturnType<typeof vi.fn>) => submit.mock.calls.map(call => call[0]);

it("researches three artists a song at most, however often the song is read", async () => {
  const submit = vi.fn(async () => "limited" as const);
  await followSharedSong(base() as never, signal, vi.fn(), memory, submit);
  expect(asked(submit)).toEqual(["b", "c", "d"]);
  // Pause and play, or come back to the tab: the same song asks for nobody new.
  await followSharedSong(base() as never, signal, vi.fn(), memory, submit);
  expect(asked(submit)).toEqual(["b", "c", "d"]);
});

it("counts the first artist toward the three, whether asked for now or already being written", async () => {
  const submit = vi.fn(async () => "limited" as const);
  await followSharedSong(base({ gap: gap(), stories: [] }) as never, signal, vi.fn(), memory, submit);
  expect(asked(submit)).toEqual(["first", "b", "c"]);
  submit.mockClear();
  memory = { attempted: new Set(), songs: new Map(), linked: new Set() };
  await followSharedSong(base({ gap: gap(true), generating: true }) as never, signal, vi.fn(), memory, submit);
  expect(asked(submit)).toEqual(["b", "c"]);
});

it("asks for an artist once a session, on any song", async () => {
  const submit = vi.fn(async () => "limited" as const);
  await followSharedSong(base({ gap: gap(), stories: [] }) as never, signal, vi.fn(), memory, submit);
  submit.mockClear();
  const other = base({ gap: gap(), stories: [] });
  other.shared.song = "u".repeat(22);
  other.shared.uncovered = ["b", "z"];
  await followSharedSong(other as never, signal, vi.fn(), memory, submit);
  expect(asked(submit)).toEqual(["z"]);
});

it("names the song once to link shared stories, and never as a research request", async () => {
  const submit = vi.fn(async () => "covered" as const);
  const link = vi.fn(async () => undefined);
  const feed = base({ gap: gap() });
  feed.shared.uncovered = [];
  memory.attempted.add("first");
  await followSharedSong(feed as never, signal, vi.fn(), memory, submit, link);
  await followSharedSong(feed as never, signal, vi.fn(), memory, submit, link);
  expect(link.mock.calls.map(call => call.slice(0, 2))).toEqual([["first", "t".repeat(22)]]);
  // The first artist was already tried this session: linking must not ask again.
  expect(submit).not.toHaveBeenCalled();
});

it("adds stories behind the ones on screen as they are saved, then links what is new", async () => {
  const submit = vi.fn(async () => "queued" as const);
  const link = vi.fn(async () => undefined);
  const feed = base({ gap: gap() });
  feed.shared.uncovered = ["b"];
  feed.shared.refresh
    .mockResolvedValueOnce({ stories: [story("s1")], generating: true })
    .mockResolvedValueOnce({ stories: [story("a1"), story("s1")], generating: true })
    .mockResolvedValueOnce({ stories: [story("a1"), story("s1"), story("b1")], generating: false });
  const apply = vi.fn();
  await followSharedSong(feed as never, signal, apply, memory, submit, link);
  expect(apply.mock.calls.map(call => call[0].stories.map((s: { id: string }) => s.id))).toEqual([
    ["s1", "a1"], ["s1", "a1", "b1"],
  ]);
  expect(link).toHaveBeenCalledTimes(2);
});

it("says why when the first artist can't be researched and there is nothing to show", async () => {
  for (const [outcome, expected] of [
    ["limited", { limited: true }], ["disabled", { research: "disabled" }], [null, { research: "failed" }],
  ] as const) {
    memory = { attempted: new Set(), songs: new Map(), linked: new Set() };
    const submit = vi.fn(async () => { if (outcome === null) throw new Error("down"); return outcome; });
    const feed = base({ gap: gap(), stories: [] });
    feed.shared.uncovered = [];
    const apply = vi.fn();
    await followSharedSong(feed as never, signal, apply, memory, submit);
    expect(apply.mock.calls.at(-1)?.[0]).toMatchObject({ stories: [], generating: false, ...expected });
    expect(feed.shared.refresh).not.toHaveBeenCalled();
  }
});

it("reports no verified story when research ends with nothing, and does nothing without research", async () => {
  const submit = vi.fn(async () => "queued" as const);
  const feed = base({ gap: gap(), stories: [] });
  feed.shared.uncovered = [];
  feed.shared.refresh.mockResolvedValueOnce({ stories: [], generating: false, gap: gap() });
  const apply = vi.fn();
  await followSharedSong(feed as never, signal, apply, memory, submit);
  expect(apply.mock.calls.at(-1)?.[0]).toMatchObject({ stories: [], research: "finished" });
  const idle = vi.fn();
  await followSharedSong(base() as never, signal, idle, { attempted: new Set(), songs: new Map(), linked: new Set() }, undefined);
  expect(idle).not.toHaveBeenCalled();
});
