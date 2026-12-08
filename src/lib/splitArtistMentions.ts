export type MentionSegment = { text: string; artist?: string };

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Split nugget copy into plain text and linkable artist mentions. Longer
 *  names win, so "Simon & Garfunkel" isn't cut down to "Simon". */
export function splitArtistMentions(text: string, names: string[]): MentionSegment[] {
  const usable = names.filter((n) => n.trim()).sort((a, b) => b.length - a.length);
  if (!usable.length) return [{ text }];
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])(${usable.map(escape).join("|")})(?![\\p{L}\\p{N}])`, "giu");
  const segments: MentionSegment[] = [];
  let last = 0;
  for (const m of text.matchAll(pattern)) {
    const at = m.index ?? 0;
    if (at > last) segments.push({ text: text.slice(last, at) });
    const artist = usable.find((n) => n.toLowerCase() === m[0].toLowerCase()) ?? m[0];
    segments.push({ text: m[0], artist });
    last = at + m[0].length;
  }
  if (last < text.length) segments.push({ text: text.slice(last) });
  return segments.length ? segments : [{ text }];
}
