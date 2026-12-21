import { beforeEach, expect, it, vi } from "vitest";

vi.mock("./waitForStoryPoll", () => ({ waitForStoryPoll: async () => undefined }));
const { followSongGap, songGapKey } = await import("./followSongGap");

const signal = new AbortController().signal;
const story = (id: string) => ({ id }) as never;
const song = "t".repeat(22);
const gapOf = (refresh = vi.fn()) => ({ artistId: "kygo", title: "Remind Me to Forget", song, refresh });
const feed = (over: object = {}) => ({ stories: [story("a1"), story("a2")], generating: false, songGap: gapOf(), ...over });
let asked: Set<string>;
beforeEach(() => { asked = new Set(); });
const ids = (apply: ReturnType<typeof vi.fn>) => apply.mock.calls.at(-1)?.[0].stories.map((s: { id: string }) => s.id);

it("asks once for the song with its Spotify track, keeps the stories on screen, and adds the song's behind them", async () => {
  const submit = vi.fn(async () => "queued" as const);
  const initial = feed();
  initial.songGap.refresh
    .mockResolvedValueOnce({ stories: [story("a1"), story("a2")], generating: true, songGap: gapOf() })
    .mockResolvedValueOnce({ stories: [story("s1"), story("a1"), story("a2")], generating: false });
  const apply = vi.fn();
  await followSongGap(initial as never, signal, apply, asked, submit);
  expect(submit).toHaveBeenCalledWith("kygo", expect.anything(), { track: "Remind Me to Forget", song });
  expect(apply.mock.calls[0][0]).toMatchObject({ generating: true, stories: [{ id: "a1" }, { id: "a2" }] });
  expect(ids(apply)).toEqual(["a1", "a2", "s1"]);
  // The song is keyed by its Spotify track, so a respelled title is the same song.
  const again = feed();
  again.songGap.title = "REMIND ME TO FORGET (feat. Miguel)";
  await followSongGap(again as never, signal, vi.fn(), asked, submit);
  expect(submit).toHaveBeenCalledTimes(1);
  expect(songGapKey(again as never)).toBe("kygo|" + song);
});

it("rejoins a job already writing after the feed is read again, without asking twice", async () => {
  const submit = vi.fn(async () => "queued" as const);
  asked.add("kygo|" + song);
  const initial = feed({ generating: true });
  initial.songGap.refresh.mockResolvedValueOnce({ stories: [story("a1"), story("a2"), story("s1")], generating: false });
  const apply = vi.fn();
  await followSongGap(initial as never, signal, apply, asked, submit);
  expect(submit).not.toHaveBeenCalled();
  expect(ids(apply)).toEqual(["a1", "a2", "s1"]);
  // Paused, with nothing to submit: a running job is still followed.
  const paused = feed({ generating: true });
  paused.songGap.refresh.mockResolvedValueOnce({ stories: [story("a1"), story("a2"), story("s1")], generating: false });
  const shown = vi.fn();
  await followSongGap(paused as never, signal, shown, new Set(), undefined);
  expect(ids(shown)).toEqual(["a1", "a2", "s1"]);
});

it("waits out another song's job for the same artist, then asks for this one", async () => {
  const submit = vi.fn().mockResolvedValueOnce("busy").mockResolvedValueOnce("queued");
  const initial = feed();
  initial.songGap.refresh
    .mockResolvedValueOnce({ stories: [story("a1"), story("a2")], generating: false, songGap: gapOf() })
    .mockResolvedValueOnce({ stories: [story("a1"), story("a2"), story("s1")], generating: false });
  const apply = vi.fn();
  await followSongGap(initial as never, signal, apply, asked, submit);
  expect(submit).toHaveBeenCalledTimes(2);
  expect(asked.has("kygo|" + song)).toBe(true);
  expect(ids(apply)).toEqual(["a1", "a2", "s1"]);
});

it("uses up the ask only when the relay answered, and leaves the feed alone when there is nothing to do", async () => {
  for (const outcome of ["covered", "limited", "disabled"] as const) {
    const apply = vi.fn();
    const mine = new Set<string>();
    const initial = feed();
    await followSongGap(initial as never, signal, apply, mine, vi.fn(async () => outcome));
    expect(apply).not.toHaveBeenCalled();
    expect(initial.songGap.refresh).not.toHaveBeenCalled();
    expect(mine.size).toBe(1);
  }
  // A request that never got through can be made again.
  const failed = new Set<string>();
  const apply = vi.fn();
  await followSongGap(feed() as never, signal, apply, failed, vi.fn(async () => { throw new Error("down"); }));
  expect(failed.size).toBe(0);
  await followSongGap(feed() as never, signal, apply, new Set(), undefined);
  await followSongGap({ stories: [], generating: false } as never, signal, apply, new Set(), vi.fn());
  expect(apply).not.toHaveBeenCalled();
});
