import { storiesApi } from "@/lib/stories/environment";
import { applePageCredit, type ArtistSong } from "@/lib/stories/applePageCredit";
export type { ArtistSong } from "@/lib/stories/applePageCredit";
import { resolveArtist, sameLabel, type ArtistCredit } from "@/lib/stories/reader";
import { appleArtists } from "@/lib/stories/stagingCatalog";
import { untilSwitched } from "@/lib/stories/untilSwitched";
import { artistLinkSections, artistPage, NO_ARTIST_LINKS, type ArtistLinkSections } from "./artistLinkSections";

/**
 * Which Music Nerd artist an artist page is about. A Spotify page carries
 * the Spotify artist ID. An Apple Music page only counts when its Apple ID
 * has a reviewed binding; an artist is never matched by display name alone.
 */
export function artistLinksCredit(name: string, id: string | undefined, apple: boolean): ArtistCredit | undefined {
  if (!id || !name.trim()) return;
  const credit = apple ? appleArtists.get(id) : { provider: "spotify" as const, id, name };
  if (credit && sameLabel(credit.name, name)) return credit;
}

/**
 * The artist's links from the Music Nerd API. Two public GETs, both without
 * credentials: the exact read-only catalog-ID lookup the Stories reader
 * uses, then `GET /api/artist/{id}`. Unknown artist or no links: empty.
 */
export async function readArtistLinks(name: string, id: string | undefined, apple: boolean,
  signal: AbortSignal, songs: ArtistSong[] = []): Promise<ArtistLinkSections> {
  const credit = artistLinksCredit(name, id, apple) ?? (apple && id ? await applePageCredit(name, id, songs, signal) : undefined);
  if (!credit || signal.aborted) return NO_ARTIST_LINKS;
  const api = storiesApi();
  const artistId = await resolveArtist(api, credit, signal);
  if (!artistId || signal.aborted) return NO_ARTIST_LINKS;
  const json = await untilSwitched(api, signal, async request => {
    if (!api.origin) throw new Error("Music Nerd links unavailable");
    const response = await fetch(api.origin + "/api/artist/" + artistId, {
      credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer", redirect: "error", signal: request,
    });
    if (!response.ok) throw new Error("Music Nerd links unavailable");
    return response.json() as Promise<unknown>;
  });
  const page = artistPage.parse(json);
  // The page must be the artist the lookup named, bound to the same catalog ID.
  if (page.artist.id !== artistId || page.artist[credit.provider] !== credit.id) return NO_ARTIST_LINKS;
  return artistLinkSections(page);
}
