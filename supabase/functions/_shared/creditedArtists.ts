/**
 * Apple Music gives a song's credit as one string ("jnthn & Pete Rango"),
 * not a list. Split it into names in Apple's order, so a collab has the
 * same lead artist (and so the same nugget cache row) whichever artist's
 * page it was opened from. The page's artist's own name is never cut
 * apart ("Simon & Garfunkel" stays whole).
 */
export function splitAppleCredit(credit: string | undefined, primary: string): string[] {
  const text = credit?.trim();
  if (!text || !text.includes(primary)) return [primary];
  const at = text.indexOf(primary);
  const names = (part: string) => part.split(/\s*(?:,|&)\s*/).map((name) => name.trim()).filter(Boolean);
  return [...names(text.slice(0, at)), primary, ...names(text.slice(at + primary.length))];
}
