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

/** The Apple Music album the listener is on, as its page names it: the album a song picked there plays on through. */
export function appleFollowAlbum() {
  const [service, id] = browsed.replace(/^\/album\//, "").replace(/%3A/gi, ":").split("::");
  return browsed.startsWith("/album/") && service === "apple" && /^\d+$/.test(id ?? "") ? id : "";
}
