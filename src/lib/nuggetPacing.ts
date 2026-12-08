// How long a streamed nugget stays on screen before the next one may
// replace it. A flat 10s left a 25-word headline about 7s to be read
// once it had typed out — Pete, KILL EM, 2026-12-08: "coming in almost
// too fast and it didn't let me read the nugget".

/** Matches the immersive headline typewriter's per-character speed. */
const TYPE_MS_PER_CHAR = 18;
/** ~150 words per minute: relaxed reading while the music plays. */
const READ_MS_PER_WORD = 400;
const SETTLE_MS = 2_000;
const MIN_HOLD_MS = 15_000;
const MAX_HOLD_MS = 30_000;

/** Time to type `text` out and then read it, within sane bounds. */
export function nuggetHoldMs(text: string | undefined): number {
  const t = (text ?? "").trim();
  const words = t ? t.split(/\s+/).length : 0;
  const ms = t.length * TYPE_MS_PER_CHAR + words * READ_MS_PER_WORD + SETTLE_MS;
  return Math.min(MAX_HOLD_MS, Math.max(MIN_HOLD_MS, ms));
}
