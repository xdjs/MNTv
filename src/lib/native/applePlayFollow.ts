/** What follows a song picked on its own: music like it, more by its artist, or the rest of its album. */
export type AppleFollow = "similar" | "artist" | "album";

let browsed = "";

/** Remembers the page the listener is on; the player page itself is not somewhere they browsed. */
export function noteBrowsedPath(pathname: string) {
  if (!pathname.startsWith("/listen/")) browsed = pathname;
}

/** A song started from an artist's page is followed by that artist, from an album by the album. */
export function appleFollow(): AppleFollow {
  if (browsed.startsWith("/artist/")) return "artist";
  if (browsed.startsWith("/album/")) return "album";
  return "similar";
}
