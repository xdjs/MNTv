type Artist = { id: string; name: string };

const spotifyId = /^[A-Za-z0-9]{22}$/;

/**
 * The artist credited first on every Spotify edition of one recording.
 * `found` is Spotify's track search reply. A band or guest credited after
 * them ("Prince" then "The Revolution") does not change whose recording it
 * is. Editions that disagree on the first artist are nobody: the caller
 * must never guess between artists.
 */
export function recordingArtist(found: unknown, isrc: string): Artist | null {
  const items = (found as { tracks?: { items?: unknown } } | null)?.tracks?.items;
  if (!Array.isArray(items)) return null;
  let artist: Artist | null = null;
  for (const item of items) {
    const row = item as { external_ids?: { isrc?: unknown }; artists?: unknown } | null;
    const code = row?.external_ids?.isrc;
    if (typeof code !== "string" || code.toUpperCase() !== isrc) continue;
    if (!Array.isArray(row?.artists) || !row.artists.length) return null;
    const { id, name } = row.artists[0] as Partial<Artist>;
    if (typeof id !== "string" || !spotifyId.test(id) || typeof name !== "string" || !name.trim()) return null;
    if (artist && artist.id !== id) return null;
    artist ??= { id, name };
  }
  return artist;
}
