import { AppleMusic } from "./appleMusic";

/**
 * Next, in the iPhone app on Apple Music: the player already holds what follows the song
 * (the rest of its album, more by its artist, or its station; see applePlayFollow), so Next
 * moves to that. Only when the same song is still up a moment later, because nothing was
 * queued, is a related song picked instead.
 */
export function skipAppleNext(playing: () => string | undefined, pick: () => void, waitMs = 2500) {
  const before = playing();
  AppleMusic.skipNext().catch(() => {});
  const timer = setTimeout(() => { if (before && playing() === before) pick(); }, waitMs);
  return () => clearTimeout(timer);
}
