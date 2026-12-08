import { stripEditionSuffix } from "./stripEditionSuffix.ts";

type CacheRow = { track_id: string; sources: unknown };
const MAX_PAGES = 3;
const norm = (s: string) => stripEditionSuffix(s.replace(/\s+-\s+(Single|EP)$/u, "")).trim().toLowerCase();

/** Pages that verified nuggets already cited for this artist's own songs.
 *  A row counts only when its song title is in the artist's catalog, so a
 *  same-name artist's songs never lend their sources. */
export function verifiedSongSourceUrls(rows: CacheRow[], artistName: string, catalogTitles: string[]): string[] {
  const titles = new Set(catalogTitles.map(norm));
  const urls: string[] = [];
  for (const row of rows) {
    const [prefix, artist, title] = row.track_id.split("::");
    if (prefix !== "real" || artist?.trim().toLowerCase() !== artistName.trim().toLowerCase() || !titles.has(norm(title ?? ""))) continue;
    if (!row.sources || typeof row.sources !== "object") continue;
    for (const s of Object.values(row.sources as Record<string, unknown>)) {
      const source = s as { url?: unknown; verified?: unknown; citation?: unknown };
      if (!source || source.verified !== true || !source.citation || typeof source.url !== "string") continue;
      if (!urls.includes(source.url)) urls.push(source.url);
      if (urls.length === MAX_PAGES) return urls;
    }
  }
  return urls;
}
