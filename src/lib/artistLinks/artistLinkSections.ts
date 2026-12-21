import { z } from "zod";
import { isSafeUrl } from "@/lib/urlSafety";

// Turns the Music Nerd API's artist page (`GET /api/artist/{id}`) into the
// two lists the artist profile shows. Grouping, labels and order follow
// Music Nerd web (xdjs/MusicNerdWeb `src/lib/artist/getProfileLinks.ts`
// and `orderProfileLinks.ts`). Pure: no fetching and no React.

export interface ArtistLink {
  siteName: string;
  href: string;
  label: string;
  /** The platform's icon, when the API has a safe one. */
  iconUrl?: string;
}
export interface ArtistLinkSections {
  /** Ways to pay or back the artist: Bandcamp, Patreon, a shop, a crowdfund. */
  support: ArtistLink[];
  /** Everything else: listening, social, reference. */
  links: ArtistLink[];
}

export const NO_ARTIST_LINKS: ArtistLinkSections = { support: [], links: [] };

// Platforms Music Nerd web lists under Support even when the API has not
// marked them monetized.
const SUPPORT = new Set(["bandcamp", "inprocess", "supercollector", "subvert", "kickstarter"]);

const text = z.string().nullish();
const link = z.object({
  siteName: z.string().min(1), artistUrl: z.string(), cardPlatformName: text, siteImage: text,
  isMonetized: z.boolean().nullish(),
});
/** The parts of the response this section reads. Unknown fields are ignored. */
export const artistPage = z.object({
  status: z.literal("ok"),
  artist: z.object({
    id: z.string().uuid(), spotify: text, deezer: text,
    linkOrder: z.object({ links: z.string().array().nullish(), support: z.string().array().nullish() }).nullish(),
  }),
  links: z.unknown().array(),
});
export type ArtistPage = z.output<typeof artistPage>;

/** http(s) only, and never a URL that carries a username or password. */
function safeHref(value: unknown): string | undefined {
  if (!isSafeUrl(value)) return;
  try {
    const url = new URL(value);
    if (!url.username && !url.password) return url.href;
  } catch { /* not a URL */ }
}

function ordered(links: ArtistLink[], order: string[] | null | undefined): ArtistLink[] {
  const names = order ?? [];
  const rank = (name: string) => {
    const index = names.indexOf(name);
    return index < 0 ? names.length : index;
  };
  return links
    .map((row, index) => ({ row, index }))
    .sort((a, b) => rank(a.row.siteName) - rank(b.row.siteName) || a.index - b.index)
    .map(({ row }) => row);
}

export function artistLinkSections(page: ArtistPage): ArtistLinkSections {
  const { artist } = page;
  const support: ArtistLink[] = [];
  const links: ArtistLink[] = [];
  const seen = new Set<string>();
  const add = (list: ArtistLink[], row: ArtistLink) => {
    if (seen.has(row.href)) return;
    seen.add(row.href);
    list.push(row);
  };

  // The two catalog IDs are columns on the artist, not saved links.
  const spotify = artist.spotify?.trim();
  if (spotify && /^[A-Za-z0-9]{22}$/.test(spotify)) {
    add(links, { siteName: "spotify", label: "Spotify", href: "https://open.spotify.com/artist/" + spotify });
  }
  const deezer = artist.deezer?.trim();
  if (deezer && /^[1-9]\d*$/.test(deezer)) {
    add(links, { siteName: "deezer", label: "Deezer", href: "https://www.deezer.com/artist/" + deezer });
  }

  for (const raw of page.links) {
    const parsed = link.safeParse(raw);
    if (!parsed.success) continue;
    const { siteName, artistUrl, cardPlatformName, siteImage, isMonetized } = parsed.data;
    if (siteName === "spotify" || siteName === "deezer") continue;
    const href = safeHref(artistUrl);
    if (!href) continue;
    add(isMonetized || SUPPORT.has(siteName) ? support : links, {
      siteName, href, label: cardPlatformName?.trim() || siteName, iconUrl: safeHref(siteImage),
    });
  }

  return {
    support: ordered(support, artist.linkOrder?.support),
    links: ordered(links, artist.linkOrder?.links),
  };
}
