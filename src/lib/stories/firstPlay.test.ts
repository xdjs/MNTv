import { afterEach, expect, it, vi } from "vitest";
import { readStories, type StoryFeed } from "./reader";
import { followEmptyFeed } from "./followEmptyFeed";
import { isPlayingRecording } from "./isPlayingRecording";

const artistId = "11111111-aaaa-4000-8000-111111111111";
const credit = { name: "The Artist", provider: "spotify" as const, id: "a".repeat(22) };
const request = { credit, track: "The Song", album: "The Album" };
const story = { id: artistId, kind: "artist", headline: "Headline", text: "Story", source: { url: "https://example.org/" } };
const page = (generating: boolean, artist: unknown[] = [], album: unknown[] = []) => Response.json({
  status: "ok", artistId, generating, stories: { artist, album, track: [] }, support: { kind: "support" },
});
async function fixture(data: Response, ...more: Response[]) {
  vi.useFakeTimers();
  const controller = new AbortController();
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ artists: [
    { id: artistId, spotify: credit.id, name: credit.name, isExternalOnly: false },
  ] }));
  [data, ...more].forEach(response => fetch.mockResolvedValueOnce(response));
  vi.stubGlobal("fetch", fetch);
  const feed = await readStories(request, controller.signal);
  const display = vi.fn<(value: StoryFeed | null) => void>();
  const queue = vi.fn().mockResolvedValue("queued");
  const attempts = new Set<string>();
  const follow = (active = true) => followEmptyFeed(feed, controller.signal, display, attempts, active ? queue : undefined);
  return { controller, fetch, feed, display, queue, follow };
}
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it("requires positive progress on the exact active service recording", () => {
  const uri = "apple:song:101";
  for (const progress of [0, -1, NaN, Infinity]) expect(isPlayingRecording(uri, uri, true, progress)).toBe(false);
  expect(isPlayingRecording(uri, uri, false, 4)).toBe(false);
  expect(isPlayingRecording(uri, "apple:song:102", true, 4)).toBe(false);
  expect(isPlayingRecording(undefined, undefined, true, 4)).toBe(false);
  expect(isPlayingRecording(uri, uri, true, 0.3)).toBe(true);
});

it("requests one artist job for a confirmed empty play, keeps the song and album on reads and stops on arrival", async () => {
  const { queue, fetch, display, follow } = await fixture(page(false), page(true), page(false, [story]));
  await follow(false);
  expect(queue).not.toHaveBeenCalled();
  const run = follow();
  await vi.advanceTimersByTimeAsync(1);
  expect(queue).toHaveBeenCalledExactlyOnceWith(artistId, expect.any(AbortSignal));
  expect(display).toHaveBeenLastCalledWith(expect.objectContaining({ generating: true }));
  await vi.advanceTimersByTimeAsync(120000);
  await run;
  expect(display.mock.lastCall?.[0]?.stories[0]).toMatchObject(story);
  expect(fetch).toHaveBeenCalledTimes(4);
  for (const [url] of fetch.mock.calls.slice(1)) expect(url).toBe(fetch.mock.calls[1][0]);
  expect(fetch.mock.calls[1][0]).toContain("/stories?track=The+Song&album=The+Album");
});

it("polls existing jobs even when new submissions are off", async () => {
  const { queue, display, follow } = await fixture(page(true), page(false, [story]));
  const run = follow(false);
  await vi.advanceTimersByTimeAsync(6000);
  await run;
  expect(queue).not.toHaveBeenCalled();
  expect(display.mock.lastCall?.[0]?.stories).toHaveLength(1);
});

it("never requests on malformed or already populated results", async () => {
  for (const input of [page(false, [null]), page(false, [story]), page(false, [], [{ ...story, kind: "album" }])]) {
    const { queue, follow } = await fixture(input);
    await follow();
    expect(queue).not.toHaveBeenCalled();
  }
});

it("stops polling and ignores the previous play when a listener skips", async () => {
  const { controller, queue, display, fetch, follow } = await fixture(page(false), page(false, [story]));
  const run = follow();
  await vi.advanceTimersByTimeAsync(1);
  controller.abort();
  await vi.advanceTimersByTimeAsync(200000);
  await run;
  expect(queue).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(display.mock.calls.flatMap(([f]) => f?.stories ?? [])).toHaveLength(0);
});

it("joins the winner when Generate reports an existing job", async () => {
  const { queue, display, follow, fetch } = await fixture(page(false), page(true), page(false, [story]));
  queue.mockResolvedValue("busy");
  const run = follow();
  await vi.advanceTimersByTimeAsync(11000);
  await run;
  expect(fetch).toHaveBeenCalledTimes(4);
  expect(display.mock.lastCall?.[0]?.stories[0]?.id).toBe(story.id);
  expect(queue).toHaveBeenCalledTimes(1);
});

it("recovers a lost acknowledgement by reading the job without a second submission", async () => {
  const { queue, display, follow } = await fixture(page(false), page(true), page(false, [story]));
  queue.mockRejectedValue(new Error("offline"));
  const run = follow();
  await vi.advanceTimersByTimeAsync(7000);
  await run;
  expect(display.mock.lastCall?.[0]?.stories[0]?.id).toBe(story.id);
  expect(queue).toHaveBeenCalledTimes(1);
});

it.each(["limited", "disabled"])("stops after %s and does not resubmit for that artist", async outcome => {
  const { queue, fetch, display, follow } = await fixture(page(false));
  queue.mockResolvedValue(outcome);
  await follow();
  await follow();
  expect(display.mock.lastCall?.[0]).toMatchObject({ generating: false, limited: outcome === "limited" });
  expect(queue).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("reads again immediately when the artist already has a saved story", async () => {
  const { queue, display, follow } = await fixture(page(false), page(false, [story]));
  queue.mockResolvedValue("covered");
  await follow();
  expect(display.mock.lastCall?.[0]?.stories[0]?.id).toBe(story.id);
});

it("bounds pending reads and never requeues when a worker stalls", async () => {
  const { queue, fetch, display, follow } = await fixture(page(true), ...Array.from({ length: 30 }, () => page(true)));
  const run = follow();
  await vi.advanceTimersByTimeAsync(250000);
  await run;
  expect(fetch).toHaveBeenCalledTimes(32);
  expect(display.mock.lastCall?.[0]?.delayed).toBe(true);
  expect(queue).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

it("does not submit when a previous job completed with no publishable result", async () => {
  const { queue, display, follow } = await fixture(page(true), page(false));
  const run = follow();
  await vi.advanceTimersByTimeAsync(6000);
  await run;
  expect(display.mock.lastCall?.[0]?.generating).toBe(false);
  expect(queue).not.toHaveBeenCalled();
});

it("rejects an unexpected artist while waiting for publication", async () => {
  const wrong = await page(false, [story]).json();
  const { queue, display, follow } = await fixture(page(true), Response.json({
    ...wrong, artistId: "aaaaaaaa-0000-4000-8000-aaaaaaaaaaaa",
  }));
  const run = follow();
  await vi.advanceTimersByTimeAsync(6000);
  await run;
  expect(display).toHaveBeenLastCalledWith(null);
  expect(queue).not.toHaveBeenCalled();
});

it("shows the first story while the job is still running, then adds later ones behind it", async () => {
  const later = { ...story, id: "22222222-aaaa-4000-8000-222222222222", headline: "Later" };
  // The API lists newest first, so the later story arrives ahead of the one already on screen.
  const { display, follow, fetch } = await fixture(page(true), page(true, [story]), page(true, [story]), page(false, [later, story]));
  const done = follow();
  await vi.advanceTimersByTimeAsync(15000);
  await done;
  const shown = display.mock.calls.map(([feed]) => [feed?.generating, feed?.stories.map(s => s.headline)]);
  expect(shown).toEqual([[true, ["Headline"]], [false, ["Headline", "Later"]]]);
  expect(fetch).toHaveBeenCalledTimes(5);
});

it("keeps a first story on screen when the rest never arrive", async () => {
  const { display, follow } = await fixture(page(true), ...Array.from({ length: 30 }, () => page(true, [story])));
  const done = follow();
  await vi.advanceTimersByTimeAsync(300000);
  await done;
  expect(display).toHaveBeenCalledTimes(1);
  expect(display.mock.calls[0][0]?.stories).toHaveLength(1);
});

it("researches the song first, then asks again for the artist when the song's job ends", async () => {
  const song = "USEE10900606";
  const track = { ...story, id: "22222222-aaaa-4000-8000-222222222222", kind: "track" };
  const withSong = (generating: boolean, artist: unknown[] = []) => Response.json({
    status: "ok", artistId, generating, stories: { artist, album: [], track: [track] }, support: { kind: "support" },
  });
  vi.useFakeTimers();
  const controller = new AbortController();
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ artists: [
    { id: artistId, spotify: credit.id, name: credit.name, isExternalOnly: false },
  ] }));
  // Empty, then the song's story with its job done, then the artist's job running and done.
  [page(false), withSong(false), withSong(true), withSong(false, [story])].forEach(r => fetch.mockResolvedValueOnce(r));
  vi.stubGlobal("fetch", fetch);
  const feed = await readStories({ ...request, song }, controller.signal);
  expect(feed.gap?.about).toEqual({ track: "The Song", song });
  const display = vi.fn<(value: StoryFeed | null) => void>();
  // The song's job, the artist's job, then nothing more is owed.
  const queue = vi.fn().mockResolvedValueOnce("queued").mockResolvedValueOnce("queued").mockResolvedValue("covered");
  const done = followEmptyFeed(feed, controller.signal, display, new Set(), queue);
  await vi.runAllTimersAsync();
  await done;
  // Every ask names the song: the relay decides what is still owed.
  expect(queue).toHaveBeenCalledTimes(3);
  for (const call of queue.mock.calls) expect(call[2]).toEqual({ track: "The Song", song });
  const last = display.mock.calls.at(-1)?.[0];
  expect(last?.generating).toBe(false);
  expect(last?.stories.map(s => s.kind)).toEqual(["track", "artist"]);
});
