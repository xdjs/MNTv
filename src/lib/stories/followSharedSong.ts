import type { PublishedStory, StoryFeed } from "./reader";
import type { Outcome } from "./requestArtistCoverage";
import { withStoryDeadline } from "./withStoryDeadline";
import { waitForStoryPoll } from "./waitForStoryPoll";

type Submit = (artistId: string, signal: AbortSignal) => Promise<Outcome>;
type Link = (artistId: string, song: string, signal: AbortSignal) => Promise<void>;
/** What a session remembers: artists already asked for, and who was asked for on each song. */
export type SongMemory = { attempted: Set<string>; songs: Map<string, Set<string>>; linked: Set<string> };

/** A first play researches at most this many of a song's artists (Pete, 2026-12-21). */
export const SONG_RESEARCH_MAX = 3;

/**
 * A song with several artists. Asks for research on its artists who have no
 * stories of their own, the first-credited artist first, three artists a song
 * at most however often it is read, and each artist once. Then follows their
 * jobs: stories join behind the ones on screen as they are saved, so the card
 * being read never moves. Before and after, it names the song to Music Nerd
 * so stories the artists share are linked; that request never researches.
 */
export async function followSharedSong(
  initial: StoryFeed, signal: AbortSignal, apply: (next: StoryFeed) => void,
  memory: SongMemory, submit?: Submit, link?: Link, quiet = false,
) {
  const shared = initial.shared;
  if (!shared || signal.aborted) return;
  const key = shared.artistId + ":" + (shared.song ?? "");
  const tell = async () => {
    if (shared.song && link) await link(shared.artistId, shared.song, signal).catch(() => undefined);
  };
  if (shared.song && !memory.linked.has(key)) {
    memory.linked.add(key);
    void tell();
  }
  const first = initial.gap;
  // Whoever this song has already asked for, or found being written, counts toward its three.
  const asked = memory.songs.get(key) ?? new Set<string>();
  memory.songs.set(key, asked);
  if (first?.generating) asked.add(first.artistId);
  const wanted = [
    ...(first && !first.generating ? [first.artistId] : []),
    ...shared.uncovered,
  ].filter(id => !memory.attempted.has(id));
  const ask = submit ? wanted.slice(0, Math.max(0, SONG_RESEARCH_MAX - asked.size)) : [];
  for (const id of ask) {
    memory.attempted.add(id);
    asked.add(id);
  }
  const keep = { shared: initial.shared };
  try {
    const mine = first && ask.includes(first.artistId);
    if (ask.length && !initial.stories.length) apply({ ...keep, stories: [], generating: false, research: "starting" });
    const outcomes = await Promise.all(ask.map(id =>
      withStoryDeadline(signal, child => submit!(id, child)).catch(() => null)));
    // `quiet`: the song's own follower is polling this same feed.
    if (signal.aborted || quiet) return;
    const started = outcomes.some(outcome => outcome === "queued" || outcome === "busy" || outcome === "covered");
    if (!started && !initial.generating) {
      // Nothing is being written. With nothing to show, say why for the first artist.
      if (!initial.stories.length && mine) {
        const outcome = outcomes[0];
        apply({ ...keep, stories: [], generating: false, limited: outcome === "limited",
          research: outcome === "disabled" ? "disabled" : outcome === null ? "failed" : undefined });
      }
      return;
    }
    const shown = initial.stories.map(story => story.id);
    const ordered = (stories: PublishedStory[]) => {
      const place = (id: string) => shown.includes(id) ? shown.indexOf(id) : shown.length;
      return [...stories].sort((a, b) => place(a.id) - place(b.id));
    };
    if (!initial.stories.length) apply({ ...keep, stories: [], generating: true });
    for (let poll = 0; poll < 30; poll++) {
      await waitForStoryPoll(signal, poll < 12 ? 5000 : 10000);
      if (signal.aborted) return;
      const current = await withStoryDeadline(signal, shared.refresh);
      if (signal.aborted) return;
      const stories = ordered(current.stories);
      const added = stories.some(story => !shown.includes(story.id));
      shown.splice(0, shown.length, ...stories.map(story => story.id));
      if (added || !current.generating) {
        apply({ ...current, stories, ...(!current.generating && !stories.length ? { research: "finished" as const } : {}) });
      }
      if (!current.generating) {
        // New stories may name another artist on the song: link them too.
        if (added) await tell();
        return;
      }
    }
    if (!signal.aborted && !shown.length) apply({ ...keep, stories: [], generating: false, delayed: true });
  } catch { /* the stories already on screen stay */ }
}
