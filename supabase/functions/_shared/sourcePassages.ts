/**
 * The writer sees the same source text the fact check will use, so it can
 * only write what a single page actually says. Left out:
 * - citations without page text: a story citing them could never pass;
 * - YouTube pages: their text is an automatic transcript that misspells names;
 * - lyrics pages: a story must never reproduce song lyrics;
 * - when the artist's albums and songs are known, pages that mention none of
 *   them: these are usually about another artist with the same name.
 */
export interface PassageSource { citIndex: number; url: string; title: string; text?: string }

export function usablePassageSources<T extends PassageSource>(citations: T[], knownWorks: string[] = []): T[] {
  const works = knownWorks.map((w) => w.toLowerCase().trim()).filter((w) => w.length > 3);
  return citations.filter((c) => {
    if (!c.url || !c.text?.trim()) return false;
    try {
      const host = new URL(c.url).hostname;
      if (host === "youtu.be" || host === "youtube.com" || host.endsWith(".youtube.com")) return false;
      if (isLyricsPage(c.url)) return false;
    } catch { return false; }
    if (!works.length) return true;
    const text = `${c.title} ${c.text}`.toLowerCase();
    return works.some((w) => text.includes(w));
  });
}

export function buildSourcePassages(
  citations: PassageSource[],
  { maxSources = 15, maxCharacters = 2000 }: { maxSources?: number; maxCharacters?: number } = {},
): string {
  return citations
    .filter((c) => c.url && c.text?.trim())
    .slice(0, maxSources)
    .map((c) => `[CIT ${c.citIndex}] "${c.title}" — ${c.url}\n${c.text!.trim().slice(0, maxCharacters)}`)
    .join("\n\n---\n\n");
}

/** Writers sometimes return the citation number as a string ("3"). */
export function toCitIndex(value: unknown): number | undefined {
  const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof n === "number" && Number.isInteger(n) ? n : undefined;
}

const words = (s: string) => new Set(s.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter((w) => w.length > 2));

/**
 * True when a story's supporting passage mostly repeats one already told:
 * at least half the words of the shorter passage appear in the other.
 */
export function retellsToldPassage(excerpt: string, told: string[]): boolean {
  const a = words(excerpt);
  if (a.size < 4) return false;
  return told.some((t) => {
    const b = words(t);
    if (b.size < 4) return false;
    const [small, large] = a.size <= b.size ? [a, b] : [b, a];
    let shared = 0;
    for (const w of small) if (large.has(w)) shared++;
    return shared / small.size >= 0.5;
  });
}

const wordList = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);

/** Length of the longest run of consecutive words a story shares with its source. */
export function longestSharedRun(story: string, source: string): number {
  const a = wordList(story);
  const b = wordList(source);
  if (!a.length || !b.length) return 0;
  // Index source word positions, then extend matches from each story word.
  const at = new Map<string, number[]>();
  b.forEach((w, i) => { const l = at.get(w); if (l) l.push(i); else at.set(w, [i]); });
  let best = 0;
  for (let i = 0; i < a.length; i++) {
    for (const j of at.get(a[i]) ?? []) {
      let k = 0;
      while (i + k < a.length && j + k < b.length && a[i + k] === b[j + k]) k++;
      if (k > best) best = k;
    }
  }
  return best;
}

/** A story copies its source when it repeats ten or more words in a row. */
export const COPIED_RUN_WORDS = 10;

/** Lyrics sites, and Genius song pages (its /a/ articles are editorial). */
export function isLyricsPage(url: string): boolean {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, "");
    if (/lyric|letras|musixmatch|songtexte|paroles/.test(host)) return true;
    return host === "genius.com" && !u.pathname.startsWith("/a/");
  } catch { return true; }
}
