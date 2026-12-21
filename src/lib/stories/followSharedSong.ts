import type { StoryFeed } from "./reader";
import type { Outcome } from "./requestArtistCoverage";
import { withStoryDeadline } from "./withStoryDeadline";
import { waitForStoryPoll } from "./waitForStoryPoll";

type Submit = (artistId: string, signal: AbortSignal) => Promise<Outcome>;

/** A first play researches at most this many of a song's artists (Pete, 2026-12-21). */
export const SONG_RESEARCH_MAX = 3;

/**
 * A song with several artists: ask for the others who have no stories of
 * their own, in credit order, within the song's limit of three researched
 * artists (the first artist's own request counts). An artist is asked for
 * once. With everyone covered, one request still goes to the first artist's
 * relay so stories the artists share are linked.
 *
 * When the first artist needs no research, this also follows the other
 * artists' jobs and applies their stories as they are saved. Otherwise the
 * first artist's follower is already polling the same feed.
 */
export async function followSharedSong(
  initial: StoryFeed, signal: AbortSignal, apply: (next: StoryFeed) => void,
  attempted: Set<string>, linked: Set<string>, submit?: Submit,
) {
  const shared = initial.shared;
  if (!shared || !submit || signal.aborted) return;
  const first = initial.gap && !initial.gap.generating && !attempted.has(initial.gap.artistId) ? 1 : 0;
  const ask = shared.uncovered.filter(id => !attempted.has(id)).slice(0, SONG_RESEARCH_MAX - first);
  for (const id of ask) attempted.add(id);
  // Nobody to research: say which song this is once, so its artists' shared stories are linked.
  const key = shared.song && shared.artistId + ":" + shared.song;
  if (!ask.length && !first && key && !linked.has(key)) {
    linked.add(key);
    ask.push(shared.artistId);
  }
  try {
    const outcomes = await Promise.all(ask.map(id =>
      withStoryDeadline(signal, child => submit(id, child)).catch(() => null)));
    // The first artist's own follower polls this same feed while anything is being written.
    if (signal.aborted || initial.gap) return;
    const started = outcomes.some(outcome => outcome === "queued" || outcome === "busy");
    if (!started && !initial.generating) return;
    let count = initial.stories.length;
    for (let poll = 0; poll < 30; poll++) {
      await waitForStoryPoll(signal, poll < 12 ? 5000 : 10000);
      if (signal.aborted) return;
      const current = await withStoryDeadline(signal, shared.refresh);
      if (signal.aborted) return;
      // Stories only ever join: the card being read keeps its place.
      if (current.stories.length > count || !current.generating) {
        const place = (id: string) => {
          const at = initial.stories.findIndex(story => story.id === id);
          return at < 0 ? initial.stories.length : at;
        };
        count = current.stories.length;
        apply({ ...current, stories: [...current.stories].sort((a, b) => place(a.id) - place(b.id)) });
      }
      if (!current.generating) return;
    }
  } catch { /* the stories already on screen stay */ }
}
