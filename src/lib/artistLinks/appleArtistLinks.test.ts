import { afterEach, beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("@/lib/stories/playback", () => ({ playbackRequest: m.request }));
const { readArtistLinks } = await import("./readArtistLinks");

const id = "aaaaaaaa-0000-4000-8000-aaaaaaaaaaaa";
const spotify = "a".repeat(22);
const row = { id, name: "Dutchyyy", spotify, deezer: null, isExternalOnly: false };
const signal = new AbortController().signal;
const links = [{ siteName: "bandcamp", artistUrl: "https://dutchyyy.bandcamp.com", cardPlatformName: "Bandcamp",
  siteImage: null, isMonetized: false, platformTypeList: ["listen"] }];
const song = (title: string, artist = "Dutchyyy", n = 1) => ({ uri: "apple:song:" + n, title, artist });

beforeEach(() => {
  m.request.mockReset();
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(Response.json({ artists: [row] }))
    .mockResolvedValueOnce(Response.json({
      status: "ok", artist: { id, name: "Dutchyyy", spotify, deezer: null, linkOrder: null }, links })));
});
afterEach(() => vi.unstubAllGlobals());

it("identifies an Apple Music artist through one of their own songs, then reads their links", async () => {
  m.request.mockResolvedValue({ credit: { provider: "spotify", id: spotify, name: "Dutchyyy" } });
  const sections = await readArtistLinks("Dutchyyy", "1441031895", true, signal,
    [song("Portal_Gun", "Someone & Dutchyyy", 9), song("RawSauce")]);
  expect(sections.support.map(link => link.siteName)).toEqual(["bandcamp"]);
  // Only the song credited to this artist alone was tried.
  expect(m.request).toHaveBeenCalledTimes(1);
  expect(m.request.mock.calls[0][0]).toEqual({ uri: "apple:song:1", artist: "Dutchyyy", title: "RawSauce", artistId: "1441031895" });
});

it("shows nothing when the songs say another artist, there is no song, or the lookup fails", async () => {
  m.request.mockResolvedValue({ credit: { provider: "spotify", id: spotify, name: "Dutchy" } });
  expect((await readArtistLinks("Dutchyyy", "1441031895", true, signal, [song("RawSauce")])).support).toEqual([]);
  expect((await readArtistLinks("Dutchyyy", "1441031895", true, signal, [])).support).toEqual([]);
  m.request.mockRejectedValue(new Error("down"));
  expect((await readArtistLinks("Dutchyyy", "1441031895", true, signal, [song("RawSauce")])).links).toEqual([]);
  expect(fetch).not.toHaveBeenCalled();
});

it("tries three of their songs at most", async () => {
  m.request.mockResolvedValue(undefined);
  await readArtistLinks("Dutchyyy", "1441031895", true, signal, [1, 2, 3, 4, 5].map(n => song("Song " + n, "Dutchyyy", n)));
  expect(m.request).toHaveBeenCalledTimes(3);
});
