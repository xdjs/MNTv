/** "Hail to the Thief (Live Recordings 2003-2009)" → "Hail to the Thief";
 *  "Paranoid Android - Remastered 2009" → "Paranoid Android". Articles name
 *  the work, not the catalog edition. */
export function stripEditionSuffix(title: string): string {
  return title
    .replace(/\s*[([][^)\]]*[)\]]\s*$/u, "")
    .replace(/\s+[-–—]\s+.*\b(remaster(ed)?|live|version|edit|mix|mono|stereo|deluxe|edition|anniversary|demo)\b.*$/iu, "")
    .trim();
}
