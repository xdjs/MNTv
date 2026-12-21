import { useEffect, useState } from "react";
import { NO_ARTIST_LINKS, type ArtistLinkSections } from "@/lib/artistLinks/artistLinkSections";
import { readArtistLinks } from "@/lib/artistLinks/readArtistLinks";
import { STAGING_STORIES } from "@/lib/stories/reader";
import { useStoriesEnvironment } from "./useStoriesEnvironment";

/**
 * An artist's Music Nerd links, wherever the Stories reader is available
 * (the same switch as the page's other Music Nerd API content). Empty while
 * loading, on any failure, and for an artist Music Nerd does not have.
 */
export function useArtistLinks(artistName: string, artistId: string | undefined,
  service: "apple" | "spotify"): ArtistLinkSections {
  const environment = useStoriesEnvironment();
  const identity = JSON.stringify([artistName, artistId, service, environment]);
  const [loaded, setLoaded] = useState({ identity: "", sections: NO_ARTIST_LINKS });

  useEffect(() => {
    if (!STAGING_STORIES || !artistName || !artistId) return;
    const controller = new AbortController();
    readArtistLinks(artistName, artistId, service === "apple", controller.signal).then(
      sections => { if (!controller.signal.aborted) setLoaded({ identity, sections }); },
      () => { /* no section when Music Nerd cannot be read */ },
    );
    return () => controller.abort();
  }, [artistName, artistId, service, identity]);

  return loaded.identity === identity ? loaded.sections : NO_ARTIST_LINKS;
}
