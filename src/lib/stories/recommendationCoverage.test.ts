import { afterEach, expect, it, vi } from "vitest";
import { readStories, type StoryFeed } from "./reader";
import { followEmptyFeed } from "./followEmptyFeed";

const artistId = "11111111-aaaa-4000-8000-111111111111";
const credit = { provider: "spotify" as const, id: "s".repeat(22), name: "Band" };
const fact = { id: artistId, headline: "A headline", text: "A detail", source: { url: "https://example.org/s" } };
const discovery = { ...fact, kind: "discovery" };
const support = { kind: "support" };
const page = (generating: boolean, artist: unknown[], track: unknown[] = [], album: unknown[] = []) =>
  Response.json({ status: "ok", artistId, generating, stories: { artist, album, track } });

async function setup(pages: Response[], listening = true) {
  vi.useFakeTimers();
  const { signal } = new AbortController();
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({
    artists: [{ id: artistId, name: credit.name, spotify: credit.id, isExternalOnly: false }],
  }));
  for (const p of pages) fetch.mockResolvedValueOnce(p);
  vi.stubGlobal("fetch", fetch);
  const feed = await readStories({ credit, ...(listening && { track: "Song", album: "Album" }) }, signal);
  const submit = vi.fn().mockResolvedValue("queued");
  const show = vi.fn<(next: StoryFeed | null) => void>();
  const attempts = new Set<string>();
  const follow = (play = true) => followEmptyFeed(feed, signal, show, attempts, play ? submit : undefined);
  return { feed, fetch, submit, show, follow };
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it("keeps the fallback, starts once on play and waits through recommendations for a real story", async () => {
  const { feed, fetch, submit, show, follow } = await setup([
    page(false, [support, discovery]), page(true, [discovery]), page(false, [discovery, { ...fact, kind: "artist" }]),
  ]);
  expect(feed.stories[0].kind).toBe("discovery");
  await follow(false);
  expect(submit).not.toHaveBeenCalled();
  const run = follow();
  await vi.advanceTimersByTimeAsync(5001);
  expect(submit).toHaveBeenCalledExactlyOnceWith(artistId, expect.any(AbortSignal));
  expect(show.mock.lastCall?.[0]?.generating).toBe(true);
  await vi.advanceTimersByTimeAsync(5000);
  await run;
  await follow();
  expect(submit).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledTimes(4);
  expect(show.mock.lastCall?.[0]?.stories.map(s => s.kind)).toEqual(["artist"]);
});

it("joins existing work even in read-only mode and never treats a recommendation as success", async () => {
  const { feed, submit, follow, show } = await setup([page(true, [discovery]), page(false, [discovery])]);
  expect(feed.gap?.artistId).toBe(artistId);
  const run = follow(false);
  await vi.advanceTimersByTimeAsync(5001);
  await run;
  expect(submit).not.toHaveBeenCalled();
  expect(show.mock.lastCall?.[0]?.research).toBe("finished");
  expect(show.mock.lastCall?.[0]?.stories[0].kind).toBe("discovery");
});

it("rejoins after a lost acknowledgement even if the API keeps returning a recommendation", async () => {
  const { submit, follow, show } = await setup([
    page(false, [discovery]), page(true, [discovery]), page(false, [], [{ ...fact, kind: "track" }]),
  ]);
  submit.mockRejectedValueOnce(new Error("network"));
  const run = follow();
  await vi.advanceTimersByTimeAsync(5001);
  await run;
  expect(submit).toHaveBeenCalledTimes(1);
  expect(show.mock.lastCall?.[0]?.stories[0].kind).toBe("track");
});

it("never starts on browse, real coverage, unknown or malformed rows", async () => {
  for (const response of [
    page(false, [discovery, { ...fact, kind: "artist" }]), page(false, [discovery], [{ ...fact, kind: "track" }]),
    page(false, [discovery], [], [{ ...fact, kind: "album" }]), page(false, [discovery, null]),
    page(false, [discovery, { kind: "other" }]), page(false, [{ kind: "discovery" }]),
    page(false, [discovery, { ...fact, kind: "artist", text: "" }]), page(false, [], [discovery]),
  ]) expect((await setup([response])).feed.gap).toBeUndefined();
  expect((await setup([page(false, [discovery])], false)).feed.gap).toBeUndefined();
});

it.each(["disabled", "limited"])("restores the original recommendation when the relay replies %s", async outcome => {
  const { submit, follow, show, fetch } = await setup([page(false, [discovery, support])]);
  submit.mockResolvedValueOnce(outcome);
  await follow();
  await follow();
  const last = show.mock.lastCall?.[0];
  expect(last?.stories).toMatchObject([discovery]);
  expect(last?.generating).toBe(false);
  expect(last?.limited).toBe(outcome === "limited");
  expect(last?.research).toBe(outcome === "disabled" ? "disabled" : undefined);
  expect(submit).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledTimes(2);
});
