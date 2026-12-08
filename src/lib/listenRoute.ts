// Build playback routes with exact song IDs for the listener’s service.
// Cross-service URIs are omitted so Listen can resolve a playable equivalent.
import { isSafeUrl } from "./urlSafety";

export interface ListenRouteParams {
  artist: string;
  artistId?: string;
  title: string;
  album?: string;
  /** Spotify track or Apple song URI, when known. */
  uri?: string;
  /** Selects which service’s song URIs can be passed to playback. */
  streamingService?: string | null;
  /** Every credited artist (the primary may be included; it is skipped).
   *  Without these Listen shows only the primary artist on a collab. */
  collaborators?: readonly string[];
  /** The track's cover art. Without it Listen falls back to the artist
   *  photo, which then shows as the song's cover and on every nugget. */
  art?: string;
}

export function buildListenRoute({
  artist,
  artistId,
  title,
  album,
  uri,
  streamingService,
  collaborators,
  art,
}: ListenRouteParams): string {
  const enc = encodeURIComponent;
  const isAppleUser = streamingService === "Apple Music";
  const isSpotifyTrackUri = !!uri && uri.startsWith("spotify:track:");
  const navUri = (isAppleUser ? uri?.startsWith("apple:song:") : isSpotifyTrackUri) ? uri! : "";
  const params = new URLSearchParams();
  if (artistId && navUri) params.set("artistId", artistId);
  const primary = artist.trim().toLowerCase();
  for (const name of collaborators ?? []) {
    if (name.trim() && name.trim().toLowerCase() !== primary) params.append("collaborator", name.trim());
  }
  if (art && isSafeUrl(art)) params.set("art", art);
  const query = params.toString();
  return `/listen/real::${enc(artist)}::${enc(title)}::${enc(album ?? "")}::${enc(navUri)}${query ? `?${query}` : ""}`;
}
