import type { PublishedStory, StoryFeed } from "./reader";
import type { Outcome } from "./requestArtistCoverage";
import { currentCard } from "./currentCard";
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
  const shown = initial.stories.map(story => story.id);
  const arrived = new Set<string>();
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
        // The cards on screen keep their order. New ones come next: straight after the card
        // being read, so the song's stories are the listener's next card and nothing moves
        // under them (Pete, 2026-12-21). With no card up yet, they lead.
        const fresh = current.stories.filter(story => !shown.includes(story.id));
        const kept = shown.flatMap(id => current.stories.find(story => story.id === id) ?? []);
        // They arrive one at a time: each joins the ones before it, so the song's cards stay
        // together, and never behind a card the listener has already moved past them to.
        // The song's own come before any about its album, whichever was saved first: they go in
        // ahead of an album card that is still to come, and never ahead of the card being read.
        const stories: PublishedStory[] = [...kept];
        const index = (id: string) => stories.findIndex(story => story.id === id);
        const own = fresh.filter(story => !story.ofAlbum);
        const firstNew = stories.findIndex(story => arrived.has(story.id));
        const lastOwn = stories.findLastIndex(story => arrived.has(story.id) && !story.ofAlbum);
        stories.splice(Math.max(index(currentCard()) + 1, lastOwn + 1, firstNew), 0, ...own);
        for (const story of own) arrived.add(story.id);
        const last = stories.findLastIndex(story => arrived.has(story.id));
        stories.splice(Math.max(index(currentCard()), last) + 1, 0, ...fresh.filter(story => story.ofAlbum));
        for (const story of fresh) arrived.add(story.id);
        const added = fresh.length > 0;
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
