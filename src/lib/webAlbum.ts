import { buildListenRoute } from "./listenRoute";
import { isSafeUrl } from "./urlSafety";

type Song = { uri: string; title: string; artist: string; album?: string; imageUrl?: string };
type Album = { name: string; imageUrl?: string };
type Entry = {
  title: string; artist: string; trackUri: string; route: string;
  album: string; coverArtUrl: string; trackId: string;
};

type Queue = {
  current: Entry;
  hasPrevious: boolean;
  step: (uri: string | null | undefined, direction: 1 | -1) => Queue | undefined;
};

/** Keep a single catalog result in order, including different recordings with the same title. */
export function webAlbum(service: "apple" | "spotify", album: Album, tracks: Song[], selected?: Song) {
  const apple = service === "apple";
  const valid = apple ? /^apple:song:[1-9]\d{0,19}$/ : /^spotify:track:[a-zA-Z0-9]{22}$/;
  const playable = tracks.filter(t => valid.test(t.uri) && t.title && t.artist);

  const at = (index: number): Queue | undefined => {
    const song = playable[index];
    if (!song) return;
    const { title, artist, uri } = song;
    const name = song.album || album.name;
    const art = song.imageUrl || album.imageUrl || "";
    const route = buildListenRoute({
      title, artist, uri, album: name, art, streamingService: apple ? "Apple Music" : "Spotify",
    });
    return {
      current: {
        title, artist, album: name, route, trackUri: uri,
        trackId: route.slice("/listen/".length).split("?")[0],
        coverArtUrl: isSafeUrl(art) ? art : "",
      },
      hasPrevious: index > 0,
      step: (from, direction) => from === uri ? at(index + direction) : undefined,
    };
  };
  return selected && at(playable.indexOf(selected));
}
