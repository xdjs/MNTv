import { afterEach, expect, it, vi } from "vitest";
import { readArtistUpdates } from "./reader";
import { readArtistLinks } from "../artistLinks/readArtistLinks";

const request = vi.hoisted(() => vi.fn());
vi.mock("./playback", () => ({ playbackRequest: request }));
vi.mock("./buildKind", () => ({ INTERNAL_BUILD: false, PUBLIC_BUILD: true }));

const song = { uri: "apple:song:1245", artist: "Turnover", title: "Humming" };
const credit = { name: song.artist, provider: "spotify", id: "a".repeat(22) };
const id = "11111111-1111-4111-8111-111111111111";
const artist = { id, name: song.artist, spotify: credit.id, deezer: null, isExternalOnly: false, linkOrder: null };
const card = { id, kind: "artist", headline: "Band", text: "Story", source: { url: "https://example.org/interview" } };

afterEach(() => { vi.unstubAllGlobals(); request.mockReset(); });

it("uses the Apple page ID and one recording check for both updates and links", async () => {
  request.mockResolvedValue({ credit });
  const fetch = vi.fn(async (url: string) => Response.json(url.includes("/api/artists?") ? { artists: [artist] }
    : url.endsWith("/stories") ? { status: "ok", generating: false, artistId: id,
      stories: { track: [], album: [], artist: [card] } } : { status: "ok", artist, links: [] }));
  vi.stubGlobal("fetch", fetch);
  const signal = new AbortController().signal;
  const [rows] = await Promise.all([readArtistUpdates(song.artist, "23", true, signal, [song]),
    readArtistLinks(song.artist, "23", true, signal, [song])]);
  expect(request).toHaveBeenCalledOnce();
  expect(request.mock.calls[0][0]).toMatchObject({ ...song, artistId: "23" });
  expect(rows).toMatchObject([{ headline: card.headline, artistId: "23", nuggetId: id }]);
  expect(fetch.mock.calls.map(c => c[0]).filter(url => url.includes("/stories"))).toEqual([
    "https://api.musicnerd.net/api/artist/" + id + "/stories",
  ]);
});

it("never borrows an artist from a different Apple profile or a shared credit", async () => {
  request.mockResolvedValue({ credit, others: [credit] });
  const signal = new AbortController().signal;
  const rows = await readArtistUpdates(song.artist, "23", true, signal, [{ ...song, artist: "Other" }, song]);
  expect(rows).toEqual([]);
  expect(request).toHaveBeenCalledOnce();
});
