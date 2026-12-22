export interface DemoTrackMeta {
  id: string;
  artist: string;
  title: string;
  album: string;
  /** Spotify track URI — the default/primary URI. Used when the user's service is Spotify. */
  trackUri: string;
  /** Optional Apple Music song URI — used when the user's service is Apple Music. */
  appleMusicUri?: string;
  /** Only present when Apple lists a different edition. */
  appleAlbum?: string;
  coverArtUrl: string;
  /** File-name slug used in src/data/seed/ */
  slug: string;
}

/** All demo tracks — single source of truth for Browse tiles + Listen playback. */
export const DEMO_TRACKS: DemoTrackMeta[] = [
  {
    id: "demo-around-the-world", artist: "Daft Punk", title: "Around the World",
    album: "Homework", appleAlbum: "Homework (25th Anniversary Edition)",
    trackUri: "spotify:track:1pKYYY0dkg23sQQXi0Q5zN", appleMusicUri: "apple:song:1609438415",
    coverArtUrl: "https://i.scdn.co/image/ab67616d0000b2738ac778cc7d88779f74d33311", slug: "daftpunk"
  },
  {
    id: "demo-weird-fishes", artist: "Radiohead", title: "Weird Fishes / Arpeggi",
    album: "In Rainbows",
    trackUri: "spotify:track:4wajJ1o7jWIg62YqpkHC7S", appleMusicUri: "apple:song:1109715168",
    coverArtUrl: "https://i.scdn.co/image/ab67616d0000b273de3c04b5fc750b68899b20a9", slug: "radiohead"
  },
  {
    id: "demo-oms-at-play", artist: "Pete Rango", title: "Oms at Play",
    album: "Savage Planet", appleAlbum: "Savage Planet - Single",
    trackUri: "spotify:track:7mYphBaMfblb6iu1saj3MC", appleMusicUri: "apple:song:1649816935",
    coverArtUrl: "https://i.scdn.co/image/ab67616d0000b27305b43e15352510b1b9c9a5a5", slug: "peterango"
  },
  {
    id: "demo-slack", artist: "Jamee Cornelia", title: "SLACK",
    album: "HARVEST", appleAlbum: "HARVEST (Album)",
    trackUri: "spotify:track:5bU8cB57AfhTtO0qj9zy3X", appleMusicUri: "apple:song:1871405273",
    coverArtUrl: "https://i.scdn.co/image/ab67616d0000b273e9c4a69ecd5c43229cfd03f3", slug: "jameecornelia"
  },
  {
    id: "demo-humble", artist: "Kendrick Lamar", title: "HUMBLE.",
    album: "DAMN.",
    trackUri: "spotify:track:7KXjTSCq5nL1LoYtL7XAwS", appleMusicUri: "apple:song:1440882165",
    coverArtUrl: "https://i.scdn.co/image/ab67616d0000b2738b52c6b9bc4e43d873869699", slug: "kendrick"
  },
  {
    id: "demo-bad-guy", artist: "Billie Eilish", title: "bad guy",
    album: "WHEN WE ALL FALL ASLEEP, WHERE DO WE GO?",
    trackUri: "spotify:track:2Fxmhks0bxGSBdJ92vM42m", appleMusicUri: "apple:song:1450695739",
    coverArtUrl: "https://i.scdn.co/image/ab67616d0000b27350a3147b4edd7701a876c6ce", slug: "billie"
  },
];

export const DEMO_TILES = DEMO_TRACKS.map(({ id, title, artist, coverArtUrl }) => ({
  id, title, subtitle: artist, imageUrl: coverArtUrl,
  href: `/listen/${id}?art=${encodeURIComponent(coverArtUrl)}`,
}));

/** Always select the album and URI together. Provider verification still checks the recording. */
export function demoRecording(demo: DemoTrackMeta, service?: string | null) {
  const { artist, title, album, trackUri, appleMusicUri, appleAlbum } = demo;
  if (service === "Apple Music" && appleMusicUri) {
    return { artist, title, album: appleAlbum ?? album, uri: appleMusicUri };
  }
  return { artist, title, album, uri: trackUri };
}
