import { playbackRequest } from "./playback";
import { readStories, type PublishedStory } from "./reader";

export type HomeSong = { title: string; subtitle: string; uri: string; image?: string };
/** A recent release from the music service's catalog; `song` is what its card plays. */
export type HomeRelease = {
  kind: "new-release" | "collab"; headline: string; text: string; imageUrl?: string; song: HomeSong; url?: string;
};
export type HomeArtist = { name: string; image?: string; song: HomeSong; release?: HomeRelease; stories: PublishedStory[] };
/** `researching` counts artists whose first stories are being written right now. */
export type HomeProgress = { artists: HomeArtist[]; done: number; total: number; researching: number };

const MAX_SONGS = 10;
const MAX_ARTISTS = 6;
const MAX_STORIES = 6;

/**
 * Saved stories for the artists behind the listener's own songs, in the
 * order the music app listed the songs. Read-only: an artist with no saved
 * stories is left out, and nothing here starts research.
 */
export async function homeStories(songs: HomeSong[], signal: AbortSignal, apple = false,
  onProgress?: (progress: HomeProgress) => void, research = false): Promise<HomeArtist[]> {
  // Apple Music lists albums, and its catalog has the releases: a fuller rail.
  if (apple) return (await import("./appleLately")).appleLately(songs, signal, onProgress, research);
  const named = new Set<string>();
  const picks = songs.filter(song => {
    const key = song.subtitle.trim().toLowerCase();
    if (!key || named.has(key) || !/^(apple:song|spotify:track):/.test(song.uri)) return false;
    named.add(key);
    return true;
  }).slice(0, MAX_SONGS);
  const found = await Promise.all(picks.map(async (song): Promise<HomeArtist | undefined> => {
    try {
      const request = await playbackRequest({ uri: song.uri, artist: song.subtitle, title: song.title },
        signal, async () => null);
      if (!request || signal.aborted) return;
      const feed = await readStories({ credit: request.credit }, signal);
      const stories = feed.stories.filter(story => story.imageUrl).slice(0, MAX_STORIES);
      if (stories.length) return { name: request.credit.name, song, stories };
    } catch { /* one artist's failure never empties the rail */ }
  }));
  const artists = new Map<string, HomeArtist>();
  for (const artist of found) if (artist && !artists.has(artist.name)) artists.set(artist.name, artist);
  return [...artists.values()].slice(0, MAX_ARTISTS);
}
