import { describe, expect, it } from "vitest";
import { artistLinkSections, artistPage } from "./artistLinkSections";

const id = "aaaaaaaa-0000-4000-8000-aaaaaaaaaaaa";
const spotify = "a".repeat(22);

function link(siteName: string, artistUrl: string, extra: Record<string, unknown> = {}) {
  return { siteName, artistUrl, cardPlatformName: siteName[0].toUpperCase() + siteName.slice(1),
    siteImage: `https://icons.example/${siteName}.png`, isMonetized: false, platformTypeList: ["social"], ...extra };
}
function page(links: unknown[], artist: Record<string, unknown> = {}) {
  return artistPage.parse({
    status: "ok", artist: { id, name: "The Band", spotify, deezer: null, linkOrder: null, ...artist },
    links, sources: [], linkRevision: "x",
  });
}
const names = (rows: { siteName: string }[]) => rows.map(row => row.siteName);

describe("artistLinkSections", () => {
  it("puts monetized and support platforms under Support and the rest under links", () => {
    const sections = artistLinkSections(page([
      link("instagram", "https://instagram.com/theband"),
      link("bandcamp", "https://theband.bandcamp.com"),
      link("patreon", "https://patreon.com/theband", { isMonetized: true }),
      link("kickstarter", "https://kickstarter.com/theband"),
      link("x", "https://x.com/theband"),
    ]));
    expect(names(sections.support)).toEqual(["bandcamp", "patreon", "kickstarter"]);
    expect(names(sections.links)).toEqual(["spotify", "instagram", "x"]);
  });

  it("builds the Spotify and Deezer links from the artist's catalog IDs, once", () => {
    const sections = artistLinkSections(page(
      [link("spotify", "https://open.spotify.com/artist/" + spotify), link("deezer", "https://www.deezer.com/artist/27")],
      { deezer: "27" },
    ));
    expect(sections.links).toEqual([
      { siteName: "spotify", label: "Spotify", href: "https://open.spotify.com/artist/" + spotify },
      { siteName: "deezer", label: "Deezer", href: "https://www.deezer.com/artist/27" },
    ]);
  });

  it("builds no catalog link from an ID of the wrong shape", () => {
    const sections = artistLinkSections(page([], { spotify: "../evil", deezer: "abc" }));
    expect(sections).toEqual({ support: [], links: [] });
  });

  it("drops links whose URL is not a plain web address", () => {
    const sections = artistLinkSections(page([
      link("website", "javascript:alert(1)"),
      link("tiktok", " https://tiktok.com/@theband"),
      link("facebook", "https://user:pass@facebook.com/theband"),
      link("youtube", "kygomusic"),
      link("patreon", "data:text/html,x", { isMonetized: true }),
      { siteName: "broken" },
      link("soundcloud", "https://soundcloud.com/theband"),
    ], { spotify: null }));
    expect(sections.support).toEqual([]);
    expect(names(sections.links)).toEqual(["soundcloud"]);
  });

  it("labels a link with the platform's card name, falling back to its site name", () => {
    const sections = artistLinkSections(page([
      link("x", "https://x.com/theband", { cardPlatformName: "X" }),
      link("mirror", "https://mirror.xyz/theband", { cardPlatformName: null, siteImage: "javascript:void(0)" }),
    ], { spotify: null }));
    expect(sections.links).toEqual([
      { siteName: "x", href: "https://x.com/theband", label: "X", iconUrl: "https://icons.example/x.png" },
      { siteName: "mirror", href: "https://mirror.xyz/theband", label: "mirror", iconUrl: undefined },
    ]);
  });

  it("follows the artist's saved order, with unlisted links after it in API order", () => {
    const sections = artistLinkSections(page([
      link("instagram", "https://instagram.com/theband"),
      link("x", "https://x.com/theband"),
      link("bandcamp", "https://theband.bandcamp.com"),
      link("patreon", "https://patreon.com/theband", { isMonetized: true }),
      link("youtube", "https://youtube.com/@theband"),
    ], { linkOrder: { links: ["youtube", "spotify"], support: ["patreon"] } }));
    expect(names(sections.links)).toEqual(["youtube", "spotify", "instagram", "x"]);
    expect(names(sections.support)).toEqual(["patreon", "bandcamp"]);
  });

  it("lists the same address once", () => {
    const sections = artistLinkSections(page([
      link("website", "https://theband.example"), link("website", "https://theband.example"),
    ], { spotify: null }));
    expect(sections.links).toHaveLength(1);
  });
});
