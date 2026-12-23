import type { StoryFeed } from "./reader";
import type { Outcome } from "./requestArtistCoverage";
import { storyArrivals } from "./storyArrivals";
import { withStoryDeadline } from "./withStoryDeadline";
import { waitForStoryPoll } from "./waitForStoryPoll";

type Submit = (artistId: string, signal: AbortSignal, about?: { track: string; song: string }) => Promise<Outcome>;

/** The song this feed has no stories about, as a key a session asks for once. */
export function songGapKey(feed: StoryFeed | null | undefined) {
  return feed?.songGap ? feed.songGap.artistId + "|" + feed.songGap.song : "";
}

/**
 * An artist with stories, playing a song with none about it: ask once for the
 * song to be researched, then follow the job. Its stories come in straight after
 * the card being read as they are saved, so that card never moves and the song is
 * what the listener sees next; the next time the song is opened they lead.
 *
 * One job runs per artist. When another is already writing (this song's, from
 * before the feed was read again, or another song's), it is followed first;
 * if the song still has nothing when it ends and has not been asked for, it is
 * asked for then. A missing acknowledgement is unsafe to retry on focus.
 */
export async function followSongGap(
  initial: StoryFeed, signal: AbortSignal, apply: (next: StoryFeed) => void,
  asked: Set<string>, submit?: Submit,
) {
  const gap = initial.songGap;
  const key = songGapKey(initial);
  if (!gap || signal.aborted) return;
  const update = storyArrivals(initial.stories);
  let writing = initial.generating;
  try {
    for (let round = 0; round < 2; round++) {
      let recheck = false;
      if (!writing) {
        if (!submit || asked.has(key)) return;
        // Reserve before awaiting so two readers or a hidden tab cannot submit twice.
        asked.add(key);
        const outcome = await withStoryDeadline(signal, child =>
          submit(gap.artistId, child, { track: gap.title, song: gap.song })).catch(() => null);
        if (signal.aborted) return;
        // Another job has the artist: follow it, and ask again when it is done.
        if (outcome === "busy") asked.delete(key);
        if (outcome === "disabled" || outcome === "limited") return;
        // A listener may have finished first, or the response may have been lost.
        recheck = outcome === "covered" || outcome === null;
        if (!recheck) apply({ ...initial, generating: true });
      }
      let current: StoryFeed = initial;
      for (let poll = 0; poll < 30; poll++) {
        if (!recheck || poll > 0) await waitForStoryPoll(signal, poll < 12 ? 5000 : 10000);
        if (signal.aborted) return;
        current = await withStoryDeadline(signal, gap.refresh);
        // Publishing the same cards again can close the reader. A correction
        // to the text or its source matters even when the IDs are unchanged.
        if (recheck && poll === 0 && !current.generating &&
          JSON.stringify(current.stories) === JSON.stringify(initial.stories)) return;
        if (signal.aborted) return;
        const { stories, changed } = update(current.stories);
        if (changed || !current.generating) apply({ ...current, stories });
        if (!current.generating) break;
      }
      // Done, unless the job that just ended was not this song's and the song is still owed.
      if (current.generating || !current.songGap || asked.has(key)) return;
      writing = false;
    }
  } catch { /* the stories already on screen stay */ }
}
