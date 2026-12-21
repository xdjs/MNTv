import type { PublishedStory, StoryFeed } from "./reader";
import type { Outcome } from "./requestArtistCoverage";
import { withStoryDeadline } from "./withStoryDeadline";
import { waitForStoryPoll } from "./waitForStoryPoll";

type Submit = (artistId: string, signal: AbortSignal, about?: { track: string; song: string }) => Promise<Outcome>;

/** The song this feed has no stories about, as a key a session asks for once. */
export function songGapKey(feed: StoryFeed | null | undefined) {
  return feed?.songGap ? feed.songGap.artistId + "|" + feed.songGap.title.toLowerCase() : "";
}

/**
 * An artist with stories, playing a song with none about it: ask once for the
 * song to be researched, then follow the job. Its stories join behind the ones
 * on screen as they are saved, so the card being read never moves; the next
 * time the song is opened they lead. The stories on screen stay throughout.
 */
export async function followSongGap(
  initial: StoryFeed, signal: AbortSignal, apply: (next: StoryFeed) => void,
  asked: Set<string>, submit?: Submit,
) {
  const gap = initial.songGap;
  const key = songGapKey(initial);
  if (!gap || !submit || signal.aborted || asked.has(key)) return;
  asked.add(key);
  try {
    const outcome = await withStoryDeadline(signal, child => submit(gap.artistId, child, { track: gap.title, song: gap.song })).catch(() => null);
    if (signal.aborted || (outcome !== "queued" && outcome !== "busy")) return;
    const shown = initial.stories.map(story => story.id);
    apply({ ...initial, generating: true });
    for (let poll = 0; poll < 30; poll++) {
      await waitForStoryPoll(signal, poll < 12 ? 5000 : 10000);
      if (signal.aborted) return;
      const current = await withStoryDeadline(signal, gap.refresh);
      if (signal.aborted) return;
      const place = (id: string) => shown.includes(id) ? shown.indexOf(id) : shown.length;
      const stories: PublishedStory[] = [...current.stories].sort((a, b) => place(a.id) - place(b.id));
      const added = stories.some(story => !shown.includes(story.id));
      shown.splice(0, shown.length, ...stories.map(story => story.id));
      if (added || !current.generating) apply({ ...current, stories });
      if (!current.generating) return;
    }
  } catch { /* the stories already on screen stay */ }
}
