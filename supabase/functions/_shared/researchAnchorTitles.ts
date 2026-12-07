import { stripEditionSuffix } from "./stripEditionSuffix.ts";

const normalize = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** Same bar matchesArtistResearch uses for one title to establish identity. */
const DISTINCTIVE_LENGTH = 12;

/** Catalog titles to anchor artist research on, most identifying first.
 *  A search anchored on a short title ("Creep") returns articles that
 *  matchesArtistResearch can't attribute, so distinctive titles lead. */
export function researchAnchorTitles(titles: string[], artistName: string): string[] {
  const seen = new Set([normalize(artistName)]);
  const unique: string[] = [];
  for (const raw of titles) {
    const title = stripEditionSuffix(raw ?? "");
    const key = normalize(title);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    unique.push(title);
  }
  const distinctive = unique.filter((t) => normalize(t).length >= DISTINCTIVE_LENGTH);
  return [...distinctive, ...unique.filter((t) => !distinctive.includes(t))];
}
