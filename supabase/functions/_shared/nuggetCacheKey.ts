/** The shared `nugget_cache.track_id` for a song's listening nuggets.
 *  Keyed by artist, title and tier only. The streaming service's track
 *  URI and the album are left blank so Apple Music and Spotify listeners
 *  (and every entry point: search, album, story rail) read and write one
 *  row, and a song is researched once per tier. Shared by the website and
 *  the edge functions so both sides agree byte for byte. */
export function nuggetCacheKey({ artist, title, tier }: { artist: string; title: string; tier: string }): string {
  return `real::${artist}::${title}::::::${tier}`;
}
