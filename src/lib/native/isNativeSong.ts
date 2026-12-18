/** Only a song may supply a listening clock. An ad can retain the previous URI. */
export function isNativeSong(item: { uri: string; isAd?: boolean; isEpisode?: boolean }) {
  if (item.isAd || item.isEpisode) return false;
  return /^spotify:track:[A-Za-z0-9]+$/.test(item.uri) || /^apple:song:[1-9]\d*$/.test(item.uri);
}
