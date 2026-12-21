import type { PublishedStory, StoryFeed } from "./reader";
import type { Outcome } from "./requestArtistCoverage";
import { withStoryDeadline } from "./withStoryDeadline";
import { waitForStoryPoll } from "./waitForStoryPoll";

type Submit = (artistId: string, signal: AbortSignal, about?: { track: string; song: string }) => Promise<Outcome>;

/** The song this feed has no stories about, as a key a session asks for once. */
export function songGapKey(feed: StoryFeed | null | undefined) {
  return feed?.songGap ? feed.songGap.artistId + "|" + feed.songGap.song : "";
}

/**
 * An artist with stories, playing a song with none about it: ask once for the
 * song to be researched, then follow the job. Its stories join behind the ones
 * on screen as they are saved, so the card being read never moves; the next
 * time the song is opened they lead. The stories on screen stay throughout.
 *
 * One job runs per artist. When another is already writing (this song's, from
 * before the feed was read again, or another song's), it is followed first;
 * if the song still has nothing when it ends and has not been asked for, it is
 * asked for then. Only a request the relay accepted uses up the song's ask.
 */
export async function followSongGap(
  initial: StoryFeed, signal: AbortSignal, apply: (next: StoryFeed) => void,
  asked: Set<string>, submit?: Submit,
) {
  const gap = initial.songGap;
  const key = songGapKey(initial);
  if (!gap || signal.aborted) return;
  const shown = initial.stories.map(story => story.id);
  let writing = initial.generating;
  try {
    for (let round = 0; round < 2; round++) {
      if (!writing) {
        if (!submit || asked.has(key)) return;
        const outcome = await withStoryDeadline(signal, child =>
          submit(gap.artistId, child, { track: gap.title, song: gap.song })).catch(() => null);
        if (signal.aborted) return;
        // Another job has the artist: follow it, and ask again when it is done.
        if (outcome !== "busy" && outcome !== null) asked.add(key);
        if (outcome !== "queued" && outcome !== "busy") return;
        apply({ ...initial, generating: true });
      }
      let current: StoryFeed = initial;
      for (let poll = 0; poll < 30; poll++) {
        await waitForStoryPoll(signal, poll < 12 ? 5000 : 10000);
        if (signal.aborted) return;
        current = await withStoryDeadline(signal, gap.refresh);
        if (signal.aborted) return;
        const place = (id: string) => shown.includes(id) ? shown.indexOf(id) : shown.length;
        const stories: PublishedStory[] = [...current.stories].sort((a, b) => place(a.id) - place(b.id));
        const added = stories.some(story => !shown.includes(story.id));
        shown.splice(0, shown.length, ...stories.map(story => story.id));
        if (added || !current.generating) apply({ ...current, stories });
        if (!current.generating) break;
      }
      // Done, unless the job that just ended was not this song's and the song is still owed.
      if (current.generating || !current.songGap || asked.has(key)) return;
      writing = false;
    }
  } catch { /* the stories already on screen stay */ }
}
