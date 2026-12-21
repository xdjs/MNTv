import { beforeEach, expect, it, vi } from "vitest";

vi.mock("./waitForStoryPoll", () => ({ waitForStoryPoll: async () => undefined }));
const { followSongGap, songGapKey } = await import("./followSongGap");

const signal = new AbortController().signal;
const story = (id: string) => ({ id }) as never;
const feed = () => ({
  stories: [story("a1"), story("a2")], generating: false,
  songGap: { artistId: "kygo", title: "Remind Me to Forget", song: "t".repeat(22), refresh: vi.fn() },
});
let asked: Set<string>;
beforeEach(() => { asked = new Set(); });

it("asks once for the song by its title, keeps the stories on screen, and adds the song's behind them", async () => {
  const submit = vi.fn(async () => "queued" as const);
  const initial = feed();
  initial.songGap.refresh
    .mockResolvedValueOnce({ stories: [story("a1"), story("a2")], generating: true })
    .mockResolvedValueOnce({ stories: [story("s1"), story("a1"), story("a2")], generating: false });
  const apply = vi.fn();
  await followSongGap(initial as never, signal, apply, asked, submit);
  expect(submit).toHaveBeenCalledWith("kygo", expect.anything(), { track: "Remind Me to Forget", song: "t".repeat(22) });
  expect(apply.mock.calls[0][0]).toMatchObject({ generating: true, stories: [{ id: "a1" }, { id: "a2" }] });
  expect(apply.mock.calls.at(-1)?.[0].stories.map((s: { id: string }) => s.id)).toEqual(["a1", "a2", "s1"]);
  // The same song is not asked for again this session, whatever its capitals.
  const again = feed();
  again.songGap.title = "REMIND ME TO FORGET";
  await followSongGap(again as never, signal, vi.fn(), asked, submit);
  expect(submit).toHaveBeenCalledTimes(1);
  expect(songGapKey(again as never)).toBe("kygo|remind me to forget");
});

it("leaves the feed alone when the song is covered, limited or can't be asked for", async () => {
  for (const outcome of ["covered", "limited", "disabled"] as const) {
    const apply = vi.fn();
    const initial = feed();
    await followSongGap(initial as never, signal, apply, new Set(), vi.fn(async () => outcome));
    expect(apply).not.toHaveBeenCalled();
    expect(initial.songGap.refresh).not.toHaveBeenCalled();
  }
  const apply = vi.fn();
  await followSongGap(feed() as never, signal, apply, new Set(), vi.fn(async () => { throw new Error("down"); }));
  await followSongGap(feed() as never, signal, apply, new Set(), undefined);
  await followSongGap({ stories: [], generating: false } as never, signal, apply, new Set(), vi.fn());
  expect(apply).not.toHaveBeenCalled();
});
