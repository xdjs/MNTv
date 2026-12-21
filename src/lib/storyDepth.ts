/**
 * The one story depth every listener gets (six stories per song).
 *
 * Listener tiers (casual / curious / nerd) were removed in December 2026.
 * The backend contract and cache keys still carry a `tier` field, so every
 * request and cache key sends this value; it matches the rows the old
 * "curious" tier already cached.
 */
export const STORY_DEPTH = "curious" as const;
