import { buildListenRoute } from "@/lib/listenRoute";
import type { ArtistCredit } from "./reader";

// Temporary, reviewed catalog bindings for the staging demo only. These
// identify artists/recordings, never Stories rows or their contents. Apple
// and Deezer numeric IDs are independent. See docs/current-stories.md.
const dutchyyy = { name: "Dutchyyy", provider: "spotify", id: "5RUy3e0zVDPXCvJCA3TUXi" } as const;
const fleetwood = { name: "Fleetwood Mac", provider: "spotify", id: "08GQAI4eElDnROBrJRGE0X" } as const;
const turnover = { name: "Turnover", provider: "spotify", id: "0gLjJuczGWhqKVMmVpIT52" } as const;

export const appleArtists = new Map<string, ArtistCredit>([
  // Dutchyyy has a second, unbound Apple URL in a staging fixture.
  // Only the particular recording verified below is usable for playback.
  ["158038", fleetwood],
  ["442727465", turnover],
  ["213181158", { name: "!!!", provider: "deezer", id: "2824" }],
  ["5970024", { name: "Bio Ritmo", provider: "deezer", id: "416544" }],
  ["1434846358", { name: "Star Moles", provider: "deezer", id: "99477362" }],
]);

const rumours = {
  credit: fleetwood, appleArtist: "158038", album: "Rumours",
  appleImage: "https://is1-ssl.mzstatic.com/image/thumb/Music124/v4/4d/13/ba/4d13bac3-d3d5-7581-2c74-034219eadf2b/081227970949.jpg/600x600bb.jpg",
  image: "57df7ce0eac715cf70e519a7", spotifySuffix: " - 2004 Remaster",
};

const examples = [
  { credit: dutchyyy, appleArtist: "1460045044", title: "No Time to Be Sad", album: "No Time to Be Sad", appleSuffix: " - Single",
    appleImage: "https://is1-ssl.mzstatic.com/image/thumb/Music118/v4/82/7d/da/827ddac6-1987-3b29-7f44-1700466281c8/artwork.jpg/600x600bb.jpg",
    apple: "1441031896", spotify: "4j5qfBJ1qhXh5bXSoNmjs8", image: "50c791150b6bc1b84b4ebbea" },
  { ...rumours, title: "Dreams", apple: "594061856", spotify: "5TDZyWDfbQFQJabbPwImVY" },
  { ...rumours, title: "Go Your Own Way", apple: "594061859", spotify: "07GvNcU1WdyZJq3XxP0kZa" },
  { credit: turnover, appleArtist: "442727465", title: "Dizzy On the Comedown", album: "Peripheral Vision",
    appleImage: "https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/66/74/26/667426e1-00ac-10d7-ad69-9f6d66f23b0b/67530.jpg/600x600bb.jpg",
    apple: "1493927292", spotify: "3vkj94FiLgUz3ysZcmIXPx", image: "8810645138bfcbd3707f2290" },
];

export function stagingTracks(apple: boolean) {
  return examples.map(row => {
    const uri = apple ? "apple:song:" + row.apple : "spotify:track:" + row.spotify;
    const title = !apple && "spotifySuffix" in row ? row.title + row.spotifySuffix : row.title;
    const album = apple && "appleSuffix" in row ? row.album + row.appleSuffix : row.album;
    const art = apple ? row.appleImage : "https://i.scdn.co/image/ab67616d0000b273" + row.image;
    const artist = row.credit.name;
    const streamingService = apple ? "Apple Music" : "Spotify";
    return {
      id: uri, uri, title, album, artist, subtitle: artist, imageUrl: art, credit: row.credit,
      // Only these exact ISRC-matched editions share a reviewed Stories title.
      storyTitle: row.title, artistId: apple ? row.appleArtist : row.credit.id,
      href: buildListenRoute({ artist, title, album, uri, art, streamingService }),
    };
  });
}
