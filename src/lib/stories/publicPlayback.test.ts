import { afterEach, expect, it, vi } from "vitest";
import { readStories, SHARED_STORIES, STAGING_STORIES } from "./reader";
import { playbackRequest } from "./playback";
import { stagingTracks, appleRecordingCredit } from "./stagingCatalog";

vi.mock("./buildKind", () => ({ INTERNAL_BUILD: false, PUBLIC_BUILD: true }));

const signal = new AbortController().signal;
const credit = { provider: "spotify" as const, id: "a".repeat(22), name: "112" };
const id = "cccccccc-0000-4000-8000-000000000001";
const story = { id, kind: "track", headline: "A late edit", text: "They left out a word for radio.",
  source: { url: "https://example.org/interview" } };

afterEach(() => vi.unstubAllGlobals());

it("uses the public reader without trusting any reviewed staging example", async () => {
  expect(SHARED_STORIES).toBe(true);
  expect(STAGING_STORIES).toBe(false);
  expect(stagingTracks(false)).toEqual([]);
  expect(appleRecordingCredit("1347421223", "1460045044", "QZARB1844151")).toBeUndefined();
  const input = { artist: "Fleetwood Mac", title: "Dreams - 2004 Remaster", album: "Rumours",
    uri: "spotify:track:5TDZyWDfbQFQJabbPwImVY" };
  expect(await playbackRequest(input, signal, async () => null)).toBeUndefined();
});

it("uses production GETs and distinguishes an implicit song reference from an album story", async () => {
  const ofAlbum = { ...story, id: "cccccccc-0000-4000-8000-000000000002",
    headline: "112 recorded Part III in Nashville" };
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ artists: [
    { id, name: credit.name, spotify: credit.id, isExternalOnly: false },
  ] })).mockResolvedValueOnce(Response.json({ status: "ok", artistId: id, generating: false,
    stories: { track: [ofAlbum, story], album: [], artist: [] } }));
  vi.stubGlobal("fetch", fetch);
  const feed = await readStories({ credit, track: "Peaches & Cream", album: "Part III" }, signal);
  expect(feed.stories.map(s => [s.id, !!s.ofAlbum])).toEqual([[id, false], [ofAlbum.id, true]]);
  expect(fetch.mock.calls.every(([url]) => new URL(url).origin === "https://api.musicnerd.net")).toBe(true);
});
