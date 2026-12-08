const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const MAX_LINKS = 3;

/** The other artists a nugget names, spelled as the copy prints them, so the
 *  app can link each to its artist page. Trust-but-verify: a name the writer
 *  lists but the copy never prints would link to nothing on screen. */
export function mentionedArtists(candidates: unknown, copy: string, exclude: string[]): string[] {
  if (!Array.isArray(candidates)) return [];
  const skip = new Set(exclude.map((n) => n.trim().toLowerCase()));
  const found: string[] = [];
  for (const raw of candidates) {
    if (typeof raw !== "string" || !raw.trim()) continue;
    const match = copy.match(new RegExp(`(?<![\\p{L}\\p{N}])${escape(raw.trim())}(?![\\p{L}\\p{N}])`, "iu"));
    if (!match) continue;
    const name = match[0];
    if (skip.has(name.toLowerCase()) || found.some((f) => f.toLowerCase() === name.toLowerCase())) continue;
    found.push(name);
    if (found.length === MAX_LINKS) break;
  }
  return found;
}
