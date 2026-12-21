/** Only known, non-editorial cards can accompany a paid first-play request.
 * An unfamiliar row or a malformed recommendation must fail closed.
 * A story linked from another artist (`linked: true`) is that artist's
 * research: it never counts as coverage of this one. */
export function isStoryCoverageGap(groups: {
  track: unknown[];
  album: unknown[];
  artist: unknown[];
}): boolean {
  const support = (row: unknown) =>
    !!row && typeof row === "object" && "kind" in row && row.kind === "support";
  if (!groups.track.every(support) || !groups.album.every(support)) {
    return false;
  }
  return groups.artist.every((row) => {
    if (support(row)) return true;
    if (!row || typeof row !== "object" || !("kind" in row)) return false;
    const linked = "linked" in row && row.linked === true && row.kind === "artist";
    if (row.kind !== "discovery" && !linked) return false;
    const { id, headline, text, source } = row as Record<string, unknown>;
    if (
      typeof id !== "string" ||
      !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id) ||
      typeof headline !== "string" || !headline.trim() ||
      typeof text !== "string" || !text.trim() ||
      !source || typeof source !== "object" ||
      !("url" in source) || typeof source.url !== "string" ||
      !/^https?:\/\//i.test(source.url)
    ) return false;
    try {
      const url = new URL(source.url);
      return !url.username && !url.password;
    } catch {
      return false;
    }
  });
}
