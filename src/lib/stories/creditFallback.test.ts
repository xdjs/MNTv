import { afterEach, it, expect, vi } from "vitest";
import { readStories, type StoryRequest } from "./reader";

const main = { name: "Alpha", spotify: "a".repeat(22), id: "aaaaaaaa-0000-4000-8000-aaaaaaaaaaaa", isExternalOnly: false };
const guest = { name: "Beta", spotify: "b".repeat(22), id: "bbbbbbbb-0000-4000-8000-bbbbbbbbbbbb", isExternalOnly: false };
const credit = (artist: typeof main) => ({ provider: "spotify" as const, id: artist.spotify, name: artist.name });
const request: StoryRequest = { credit: credit(main), others: [credit(guest)], track: "Together", song: "t".repeat(22) };
const card = { id: "dddddddd-0000-4000-8000-dddddddddddd", kind: "artist", headline: "Beta's first session",
  text: "A year before the tour", source: { url: "https://artist.org" } };
const signal = new AbortController().signal;

function serve(artists: typeof main[], leadTrack: unknown[] = [], guestRows: unknown[] = [card]) {
  const calls: URL[] = [];
  vi.stubGlobal("fetch", async (input: string) => {
    const url = new URL(input);
    calls.push(url);
    const name = url.searchParams.get("name");
    if (name) return Response.json({ artists: artists.filter(row => name === "spotify:artist:" + row.spotify) });
    const first = url.pathname.includes(main.id);
    return Response.json({ status: "ok", artistId: first ? main.id : guest.id, generating: false,
      stories: { track: first ? leadTrack : [], album: [], artist: first ? [{ ...card, id: main.id }] : guestRows } });
  });
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

it("shows a confirmed collaborator when the lead is missing, without delegating song ownership", async () => {
  const calls = serve([guest]);
  const result = await readStories(request, signal);
  expect(result.stories[0]).toMatchObject({ id: card.id, about: guest.name });
  expect(result.gap || result.shared || result.songGap).toBeUndefined();
  expect(calls.some(url => url.searchParams.has("track"))).toBe(false);
});

it("looks up verified credits together without serial network waits", async () => {
  const calls = serve([main, guest]);
  const pending = readStories(request, signal);
  expect(calls.map(url => url.pathname)).toEqual(["/api/artists", "/api/artists"]);
  await pending;
});

it("does not turn unreadable track or collaborator rows into permission to research", async () => {
  serve([main, guest], [{ kind: "track", headline: "incomplete" }], [null]);
  const result = await readStories(request, signal);
  expect(result.stories).toHaveLength(1);
  expect(result.shared?.uncovered).toEqual([]);
  expect(result.songGap).toBeUndefined();
});
