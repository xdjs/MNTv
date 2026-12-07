import { stripEditionSuffix } from "./stripEditionSuffix.ts";

/** A shared display name alone cannot establish that a source is about this artist. */
export function matchesArtistResearch(
  source: { title?: string; text?: string; highlights?: string[]; url?: string },
  identity: { id: string; name: string; service: "apple" | "spotify"; titles: string[] },
): boolean {
  const normalize = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const rawText = [source.title, source.text, ...(source.highlights ?? [])].filter(Boolean).join(" ");
  const text = normalize(rawText);
  const hasPhrase = (phrase: string) => ` ${text} `.includes(` ${normalize(phrase)} `);
  if (!hasPhrase(identity.name)) return false;
  try {
    const url = new URL(source.url ?? "");
    if (identity.service === "spotify" && url.hostname === "open.spotify.com" && url.pathname === `/artist/${identity.id}`) return true;
    if (identity.service === "apple" && url.hostname === "music.apple.com" && url.pathname.includes("/artist/") && url.pathname.split("/").at(-1) === identity.id) return true;
  } catch { /* A textual catalog match can still identify the source. */ }
  // Require one distinctive title or two separate catalog matches.
  // A single short name such as William cannot establish identity.
  const matches = [...new Set(identity.titles.flatMap(t => [normalize(t), normalize(stripEditionSuffix(t))]))].filter(title => title !== normalize(identity.name) && title.length >= 6 && hasPhrase(title));
  const quotedTitles = [...rawText.matchAll(/["“‘']([^"”’']+)["”’']/gu)].map(match => normalize(match[1]));
  return matches.some(title => title.length >= 12) || matches.filter(title => quotedTitles.includes(title)).length >= 2;
}
