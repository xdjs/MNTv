import { useAccentColor } from "./useAccentColor";

/**
 * Syncs --backdrop-color to the cover art. --primary / --neon-glow / --ring
 * stay on the brand accent set in index.css.
 *
 * Use on pages that display both a player and cover art (e.g. Listen).
 */
export function useThemeSync(coverArtUrl?: string) {
  useAccentColor(coverArtUrl);
}
