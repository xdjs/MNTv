type Artist = { id: string; name: string };
/** `track` is the Spotify track of one edition; `others` are the rest of its credit, in order. */
type Recording = Artist & { track?: string; others?: Artist[] };

const spotifyId = /^[A-Za-z0-9]{22}$/;
const MAX_OTHERS = 5;

const artistOf = (value: unknown): Artist | null => {
  const { id, name } = (value ?? {}) as Partial<Artist>;
  return typeof id === "string" && spotifyId.test(id) && typeof name === "string" && name.trim() ? { id, name } : null;
};

/**
 * The artist credited first on every Spotify edition of one recording, with
 * the other artists credited after them. `found` is Spotify's track search
 * reply. A band or guest credited after them ("Prince" then "The
 * Revolution") does not change whose recording it is. Editions that disagree
 * on the first artist are nobody: the caller must never guess between artists.
 */
export function recordingArtist(found: unknown, isrc: string): Recording | null {
  const items = (found as { tracks?: { items?: unknown } } | null)?.tracks?.items;
  if (!Array.isArray(items)) return null;
  let artist: Artist | null = null;
  let track: string | undefined;
  const others: Artist[] = [];
  for (const item of items) {
    const row = item as { id?: unknown; external_ids?: { isrc?: unknown }; artists?: unknown } | null;
    const code = row?.external_ids?.isrc;
    if (typeof code !== "string" || code.toUpperCase() !== isrc) continue;
    if (!Array.isArray(row?.artists) || !row.artists.length) return null;
    const first = artistOf(row.artists[0]);
    if (!first) return null;
    if (artist && artist.id !== first.id) return null;
    artist ??= first;
    if (!track && typeof row.id === "string" && spotifyId.test(row.id)) track = row.id;
    for (const credited of row.artists.slice(1)) {
      const other = artistOf(credited);
      if (other && other.id !== first.id && !others.some((o) => o.id === other.id)) others.push(other);
    }
  }
  return artist && { ...artist, ...(track ? { track } : {}), ...(others.length ? { others: others.slice(0, MAX_OTHERS) } : {}) };
}
