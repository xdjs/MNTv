// A subject photo is only right when the nugget itself names the subject.
// The writer sometimes picks a name from the source article that the card
// never prints (DERBY "100°", 2026-12-08: a Counting Crows photo on a card
// about "early-aughts twang-forward pop-rock").

const GENERIC_SUFFIXES = /\s+(musician|band|singer|rapper|artist|group|music|songs?|album|official)$/i;

const normalize = (s: string) =>
  ` ${s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;

/** True when the nugget copy names the image query's subject. */
export function copyNamesImageSubject(query: string, copy: string): boolean {
  const subject = normalize(query.replace(/\s*\([^)]*\)\s*$/, "").trim().replace(GENERIC_SUFFIXES, "")).trim();
  if (!subject) return false;
  return normalize(copy).includes(` ${subject} `);
}
