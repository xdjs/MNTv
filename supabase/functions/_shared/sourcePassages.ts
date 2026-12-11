/**
 * The writer sees the same source text the fact check will use, so it can
 * only write what a single page actually says. Citations without page text
 * are left out: a story citing them could never pass the check.
 */
export interface PassageSource { citIndex: number; url: string; title: string; text?: string }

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
