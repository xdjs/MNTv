/**
 * Apple Music gives a song's credit as one string ("Pete Rango & jnthn"),
 * not a list. Split it into names, primary first, without ever cutting the
 * primary artist's own name apart ("Simon & Garfunkel" stays whole).
 */
export function splitAppleCredit(credit: string | undefined, primary: string): string[] {
  const text = credit?.trim();
  if (!text || !text.includes(primary)) return [primary];
  const rest = text
    .replace(primary, "")
    .split(/\s*(?:,|&)\s*/)
    .map((name) => name.trim())
    .filter(Boolean);
  return [primary, ...rest];
}
