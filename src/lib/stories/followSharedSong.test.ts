import { beforeEach, expect, it, vi } from "vitest";

vi.mock("./waitForStoryPoll", () => ({ waitForStoryPoll: async () => undefined }));
const { followSharedSong } = await import("./followSharedSong");

const signal = new AbortController().signal;
const story = (id: string) => ({ id }) as never;
const base = (over: object = {}) => ({
  stories: [story("s1")], generating: false,
  shared: { song: "t".repeat(22), artistId: "first", uncovered: ["b", "c", "d", "e"], refresh: vi.fn() },
  ...over,
});
let attempted: Set<string>, linked: Set<string>;
beforeEach(() => { attempted = new Set(); linked = new Set(); });

it("asks for three artists at most on one song, counting the first artist's own request", async () => {
  const submit = vi.fn(async () => "limited" as const);
  await followSharedSong(base() as never, signal, vi.fn(), attempted, linked, submit);
  expect(submit.mock.calls.map(call => call[0])).toEqual(["b", "c", "d"]);
  submit.mockClear();
  attempted = new Set();
  const gap = { artistId: "first", generating: false, refresh: vi.fn() };
  await followSharedSong(base({ gap }) as never, signal, vi.fn(), attempted, linked, submit);
  expect(submit.mock.calls.map(call => call[0])).toEqual(["b", "c"]);
  // An artist is asked for once.
  submit.mockClear();
  await followSharedSong(base() as never, signal, vi.fn(), attempted, linked, submit);
  expect(submit.mock.calls.map(call => call[0])).toEqual(["d", "e"]);
});

it("names the song once when everyone is covered, so shared stories are linked", async () => {
  const submit = vi.fn(async () => "covered" as const);
  const feed = base();
  feed.shared.uncovered = [];
  await followSharedSong(feed as never, signal, vi.fn(), attempted, linked, submit);
  await followSharedSong(feed as never, signal, vi.fn(), attempted, linked, submit);
  expect(submit.mock.calls.map(call => call[0])).toEqual(["first"]);
});

it("follows the other artists' jobs and adds their stories behind the ones on screen", async () => {
  const submit = vi.fn(async () => "queued" as const);
  const feed = base();
  feed.shared.uncovered = ["b"];
  feed.shared.refresh
    .mockResolvedValueOnce({ stories: [story("s1")], generating: true })
    .mockResolvedValueOnce({ stories: [story("new"), story("s1")], generating: true })
    .mockResolvedValueOnce({ stories: [story("new"), story("s1"), story("last")], generating: false });
  const apply = vi.fn();
  await followSharedSong(feed as never, signal, apply, attempted, linked, submit);
  expect(apply.mock.calls.map(call => call[0].stories.map((s: { id: string }) => s.id))).toEqual([
    ["s1", "new"], ["s1", "new", "last"],
  ]);
});

it("leaves the polling to the first artist's follower, and does nothing without research", async () => {
  const submit = vi.fn(async () => "queued" as const);
  const feed = base({ gap: { artistId: "first", generating: true, refresh: vi.fn() } });
  await followSharedSong(feed as never, signal, vi.fn(), attempted, linked, submit);
  expect(feed.shared.refresh).not.toHaveBeenCalled();
  await followSharedSong(base() as never, signal, vi.fn(), new Set(), new Set(), undefined);
  expect(submit).toHaveBeenCalledTimes(3);
});
