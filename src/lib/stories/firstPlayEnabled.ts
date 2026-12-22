/** This build can ask. The relay independently enforces its own limits and stop switches. */
export function firstPlayEnabled() {
  return import.meta.env.VITE_AUTO_ARTIST_STORIES !== "false";
}
