// Decides whether a nugget's imageSearchQuery names a specific subject worth
// picturing (a person, place, building, ensemble, instrument) rather than the
// track's own artist. Subject queries are looked up before the cited article's
// hero image, which is usually a generic band photo; artist-only queries fall
// through to those generic images. Pure: shared by generate-nuggets and tests.

const GENERIC_SUFFIXES = /\s+(musician|band|singer|rapper|artist|group|music|songs?|album|official)$/i;
const PLACEHOLDERS = /^(n\/?a|none|null|omit|unknown|not needed|no image)$/i;

function normalize(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/^the\s+/, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** True for a non-empty, non-placeholder search query. */
export function isUsableImageQuery(query: unknown): query is string {
  if (typeof query !== "string") return false;
  const trimmed = query.trim();
  return trimmed.length >= 3 && trimmed.length <= 120 && !PLACEHOLDERS.test(trimmed);
}

/** True when `query` names something other than `artist` itself. */
export function isSubjectImageQuery(query: unknown, artist: string): query is string {
  if (!isUsableImageQuery(query)) return false;
  const trimmed = query.trim();
  const subject = normalize(trimmed.replace(GENERIC_SUFFIXES, ""));
  const artistKey = normalize(artist);
  if (!subject || !artistKey) return !!subject;
  return subject !== artistKey;
}
