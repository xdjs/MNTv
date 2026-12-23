import { beforeEach, expect, it, vi } from "vitest";

vi.mock("./waitForStoryPoll", () => ({ waitForStoryPoll: async () => undefined }));
const { followSongGap, songGapKey } = await import("./followSongGap");

const signal = new AbortController().signal;
const story = (id: string) => ({ id, kind: id.startsWith("s") ? "track" : "artist" }) as never;
const song = "t".repeat(22);
const gapOf = (refresh = vi.fn()) => ({ artistId: "kygo", title: "Remind Me to Forget", song, refresh });
const feed = (over: object = {}) => ({ stories: [story("a1"), story("a2")], generating: false, songGap: gapOf(), ...over });
let asked: Set<string>;
beforeEach(() => { asked = new Set(); });
const ids = (apply: ReturnType<typeof vi.fn>) => apply.mock.calls.at(-1)?.[0].stories.map((s: { id: string }) => s.id);

it("puts the song's stories straight after the card being read, and first when no card is up", async () => {
  const { setCurrentCard } = await import("./currentCard");
  const run = async (reading: string | undefined) => {
    setCurrentCard(reading);
    const initial = feed({ stories: [story("a1"), story("a2"), story("a3")] });
    initial.songGap.refresh.mockResolvedValueOnce({
      stories: [story("s1"), story("s2"), story("a1"), story("a2"), story("a3")], generating: false,
    });
    const apply = vi.fn();
    await followSongGap(initial as never, signal, apply, new Set(), vi.fn(async () => "queued" as const));
    setCurrentCard(undefined);
    return ids(apply);
  };
  // Reading the second card: it stays second, and the song is next.
  expect(await run("a2")).toEqual(["a1", "a2", "s1", "s2", "a3"]);
  expect(await run("a1")).toEqual(["a1", "s1", "s2", "a2", "a3"]);
  // The story view is not open: the song leads when it is.
  expect(await run(undefined)).toEqual(["s1", "s2", "a1", "a2", "a3"]);
});

it("keeps the song's stories together when they arrive one at a time", async () => {
  const { setCurrentCard } = await import("./currentCard");
  setCurrentCard("a1");
  const initial = feed({ stories: [story("a1"), story("a2"), story("a3")] });
  initial.songGap.refresh
    .mockResolvedValueOnce({ stories: [story("s1"), story("a1"), story("a2"), story("a3")], generating: true, songGap: undefined })
    .mockResolvedValueOnce({ stories: [story("s1"), story("s2"), story("a1"), story("a2"), story("a3")], generating: false });
  const apply = vi.fn();
  await followSongGap(initial as never, signal, apply, new Set(), vi.fn(async () => "queued" as const));
  setCurrentCard(undefined);
  // The second lands beside the first, though the listener is still on the first card.
  expect(ids(apply)).toEqual(["a1", "s1", "s2", "a2", "a3"]);
});

it("keeps a story about the album behind the song's own when it was saved first", async () => {
  const { setCurrentCard } = await import("./currentCard");
  // Seen on an iPhone against staging (2026-12-21): artist, album, song, song.
  const album = { id: "b1", song: true, ofAlbum: true } as never;
  const own = (id: string) => ({ id, song: true }) as never;
  const run = async (reading: "a1" | "then b1") => {
    setCurrentCard("a1");
    const initial = feed({ stories: [story("a1"), story("a2")] });
    initial.songGap.refresh
      .mockResolvedValueOnce({ stories: [album, story("a1"), story("a2")], generating: true, songGap: undefined })
      .mockImplementationOnce(async () => {
        // The listener may have moved on to the album's card by the time the song's arrive.
        if (reading === "then b1") setCurrentCard("b1");
        return { stories: [own("s1"), own("s2"), album, story("a1"), story("a2")], generating: false };
      });
    const apply = vi.fn();
    await followSongGap(initial as never, signal, apply, new Set(), vi.fn(async () => "queued" as const));
    setCurrentCard(undefined);
    return ids(apply);
  };
  expect(await run("a1")).toEqual(["a1", "s1", "s2", "b1", "a2"]);
  // A card being read never moves: the song's follow it.
  expect(await run("then b1")).toEqual(["a1", "b1", "s1", "s2", "a2"]);
});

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
  // No card is up in this test, so the song's story leads.
  expect(ids(apply)).toEqual(["s1", "a1", "a2"]);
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
  expect(ids(apply)).toEqual(["s1", "a1", "a2"]);
  // Paused, with nothing to submit: a running job is still followed.
  const paused = feed({ generating: true });
  paused.songGap.refresh.mockResolvedValueOnce({ stories: [story("a1"), story("a2"), story("s1")], generating: false });
  const shown = vi.fn();
  await followSongGap(paused as never, signal, shown, new Set(), undefined);
  expect(ids(shown)).toEqual(["s1", "a1", "a2"]);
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
  expect(ids(apply)).toEqual(["s1", "a1", "a2"]);
});

it("leaves existing cards alone for disabled, limited, failed or absent research", async () => {
  for (const outcome of ["limited", "disabled"] as const) {
    const apply = vi.fn();
    const mine = new Set<string>();
    const initial = feed();
    await followSongGap(initial as never, signal, apply, mine, vi.fn(async () => outcome));
    expect(apply).not.toHaveBeenCalled();
    expect(initial.songGap.refresh).not.toHaveBeenCalled();
    expect(mine.size).toBe(1);
  }
  // A network error cannot tell us whether the relay received the request.
  const failed = new Set<string>();
  const apply = vi.fn();
  const lost = feed();
  lost.songGap.refresh.mockRejectedValueOnce(new Error("offline"));
  await followSongGap(lost as never, signal, apply, failed, vi.fn(async () => { throw new Error("down"); }));
  expect(failed.size).toBe(1);
  await followSongGap(feed() as never, signal, apply, new Set(), undefined);
  await followSongGap({ stories: [], generating: false } as never, signal, apply, new Set(), vi.fn());
  expect(apply).not.toHaveBeenCalled();
});
