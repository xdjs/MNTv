import { afterEach, describe, expect, it, vi } from "vitest";
import { artistLinksCredit, readArtistLinks } from "./readArtistLinks";

const id = "aaaaaaaa-0000-4000-8000-aaaaaaaaaaaa";
const spotify = "a".repeat(22);
const row = { id, name: "The Band", spotify, deezer: null, isExternalOnly: false };
const root = "https://musicnerd-api-staging.vercel.app";
const signal = new AbortController().signal;
const links = [
  { siteName: "bandcamp", artistUrl: "https://theband.bandcamp.com", cardPlatformName: "Bandcamp", siteImage: null, isMonetized: false, platformTypeList: ["listen"] },
  { siteName: "instagram", artistUrl: "https://instagram.com/theband", cardPlatformName: "Instagram", siteImage: null, isMonetized: false, platformTypeList: ["social"] },
];

function serve(artists: unknown[] = [row], artist: Record<string, unknown> = {}) {
  const fn = vi.fn()
    .mockResolvedValueOnce(Response.json({ artists }))
    .mockResolvedValueOnce(Response.json({
      status: "ok", artist: { id, name: "The Band", spotify, deezer: null, linkOrder: null, ...artist }, links,
    }));
  vi.stubGlobal("fetch", fn);
  return fn;
}

afterEach(() => vi.unstubAllGlobals());

describe("readArtistLinks", () => {
  it("reads with two credential-free GETs: the exact Spotify-ID lookup, then the artist", async () => {
    const fetch = serve();
    const sections = await readArtistLinks("The Band", spotify, false, signal);
    expect(sections.support.map(l => l.siteName)).toEqual(["bandcamp"]);
    expect(sections.links.map(l => l.siteName)).toEqual(["spotify", "instagram"]);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[0][0]).toBe(`${root}/api/artists?name=spotify%3Aartist%3A${spotify}&readOnly=true`);
    expect(fetch.mock.calls[1][0]).toBe(`${root}/api/artist/${id}`);
    for (const [, init] of fetch.mock.calls) {
      expect(init).toMatchObject({ credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", cache: "no-store" });
      expect(init.method).toBeUndefined();
      expect(init.headers).toBeUndefined();
      expect(init.body).toBeUndefined();
    }
  });

  it("shows nothing for an artist Music Nerd does not have, without a second request", async () => {
    const fetch = serve([]);
    expect(await readArtistLinks("The Band", spotify, false, signal)).toEqual({ support: [], links: [] });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("shows nothing when the Spotify ID belongs to an artist with another name", async () => {
    const fetch = serve([{ ...row, name: "Someone Else" }]);
    expect(await readArtistLinks("The Band", spotify, false, signal)).toEqual({ support: [], links: [] });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("shows nothing when the artist page is for a different artist or catalog ID", async () => {
    serve([row], { id: "bbbbbbbb-0000-4000-8000-bbbbbbbbbbbb" });
    expect(await readArtistLinks("The Band", spotify, false, signal)).toEqual({ support: [], links: [] });
    serve([row], { spotify: "b".repeat(22) });
    expect(await readArtistLinks("The Band", spotify, false, signal)).toEqual({ support: [], links: [] });
  });

  it("makes no request without an ID, and none for an Apple artist with no reviewed binding", async () => {
    const fetch = serve();
    expect(await readArtistLinks("The Band", undefined, false, signal)).toEqual({ support: [], links: [] });
    expect(await readArtistLinks("The Band", "999999", true, signal)).toEqual({ support: [], links: [] });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("maps an Apple artist only through its reviewed binding and matching name", () => {
    expect(artistLinksCredit("Fleetwood Mac", "158038", true))
      .toEqual({ name: "Fleetwood Mac", provider: "spotify", id: "08GQAI4eElDnROBrJRGE0X" });
    expect(artistLinksCredit("Fleetwood Mac Tribute", "158038", true)).toBeUndefined();
    expect(artistLinksCredit("Fleetwood Mac", "158039", true)).toBeUndefined();
    expect(artistLinksCredit("The Band", spotify, false)).toEqual({ provider: "spotify", id: spotify, name: "The Band" });
  });

  it("rejects when the API answers with an error", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json({ artists: [row] }))
      .mockResolvedValueOnce(new Response("no", { status: 500 })));
    await expect(readArtistLinks("The Band", spotify, false, signal)).rejects.toThrow();
  });
});
