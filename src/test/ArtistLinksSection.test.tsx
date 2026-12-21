import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import ArtistLinksSection from "@/components/ArtistLinksSection";
import { artistLinkSections, artistPage } from "@/lib/artistLinks/artistLinkSections";

function sections(links: unknown[], spotify: string | null = null) {
  return artistLinkSections(artistPage.parse({
    status: "ok",
    artist: { id: "aaaaaaaa-0000-4000-8000-aaaaaaaaaaaa", spotify, deezer: null, linkOrder: null },
    links,
  }));
}
const link = (siteName: string, artistUrl: string, cardPlatformName: string, isMonetized = false) =>
  ({ siteName, artistUrl, cardPlatformName, siteImage: null, isMonetized });

describe("ArtistLinksSection", () => {
  it("lists Support first, then the other links, each opening safely in a new tab", () => {
    render(<ArtistLinksSection sections={sections([
      link("instagram", "https://instagram.com/theband", "Instagram"),
      link("bandcamp", "https://theband.bandcamp.com", "Bandcamp"),
      link("patreon", "https://patreon.com/theband", "Patreon", true),
    ], "a".repeat(22))} />);

    expect(screen.getByRole("heading", { name: "Links", level: 2 })).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 3 }).map(h => h.textContent)).toEqual(["Support", "More links"]);
    const support = within(screen.getByRole("list", { name: "Support" })).getAllByRole("link");
    expect(support.map(a => a.textContent)).toEqual(["Bandcamp", "Patreon"]);
    const more = within(screen.getByRole("list", { name: "More links" })).getAllByRole("link");
    expect(more.map(a => a.textContent)).toEqual(["Spotify", "Instagram"]);

    const all = screen.getAllByRole("link");
    expect(all.map(a => a.getAttribute("href"))).toEqual([
      "https://theband.bandcamp.com/", "https://patreon.com/theband",
      "https://open.spotify.com/artist/" + "a".repeat(22), "https://instagram.com/theband",
    ]);
    for (const a of all) {
      expect(a).toHaveAttribute("target", "_blank");
      expect(a).toHaveAttribute("rel", "noopener noreferrer");
    }
  });

  it("drops an unsafe URL and keeps the rest", () => {
    render(<ArtistLinksSection sections={sections([
      link("website", "javascript:alert(1)", "Website"),
      link("x", "https://x.com/theband", "X"),
    ])} />);
    expect(screen.getAllByRole("link").map(a => a.textContent)).toEqual(["X"]);
    expect(screen.queryByText("Website")).not.toBeInTheDocument();
  });

  it("refuses an unsafe URL even if one is handed to it directly", () => {
    render(<ArtistLinksSection sections={{
      support: [{ siteName: "shop", label: "Shop", href: "javascript:alert(1)" }],
      links: [{ siteName: "x", label: "X", href: "https://x.com/theband" }],
    }} />);
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.queryByRole("heading", { name: "Support" })).not.toBeInTheDocument();
  });

  it("has no Support or More links heading when there are no support links", () => {
    render(<ArtistLinksSection sections={sections([link("x", "https://x.com/theband", "X")])} />);
    expect(screen.getByRole("heading", { name: "Links" })).toBeInTheDocument();
    expect(screen.queryAllByRole("heading", { level: 3 })).toEqual([]);
  });

  it("renders nothing at all with no links", () => {
    const { container } = render(<ArtistLinksSection sections={sections([])} />);
    expect(container).toBeEmptyDOMElement();
    const unsafe = render(<ArtistLinksSection sections={sections([link("website", "ftp://x", "Website")])} />);
    expect(unsafe.container).toBeEmptyDOMElement();
  });
});
