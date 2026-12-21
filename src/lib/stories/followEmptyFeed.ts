import type { StoryFeed } from "./reader";
import type { Outcome } from "./requestArtistCoverage";
import { withStoryDeadline } from "./withStoryDeadline";
import { waitForStoryPoll } from "./waitForStoryPoll";

type Submit = (artistId: string, signal: AbortSignal) => Promise<Outcome>;

/** Ask once per artist while listening, or join a job already underway. */
export async function followEmptyFeed(
  initial: StoryFeed, signal: AbortSignal, apply: (next: StoryFeed | null) => void,
  attempted: Set<string>, submit?: Submit,
) {
  const gap = initial.gap;
  // A recommendation may be visible while editorial coverage is still missing.
  if (!gap || signal.aborted) return;
  try {
    // On a song with several artists, their stories stay up while this artist is researched.
    const kept = initial.shared ? { stories: initial.stories, shared: initial.shared } : { stories: [] };
    // The artist's own job: on a shared song the feed's flag also covers the other artists'.
    if (!(gap.generating ?? initial.generating)) {
      if (!submit || attempted.has(gap.artistId)) return;
      attempted.add(gap.artistId);
      apply({ ...kept, generating: false, research: "starting" });
      // A lost response may still have queued work. Recheck with GET, never a second POST.
      const outcome = await withStoryDeadline(signal, child => submit(gap.artistId, child)).catch(() => null);
      if (signal.aborted) return;
      if (outcome === "disabled" || outcome === "limited") {
        apply({ stories: initial.stories, generating: false, limited: outcome === "limited", research: outcome === "disabled" ? "disabled" : undefined });
        return;
      }
      if (outcome === "covered" || outcome === null) {
        // A concurrent listener may have finished while we were deciding.
        const current = await withStoryDeadline(signal, gap.refresh);
        if (signal.aborted) return;
        if (!current.gap || !current.generating) {
          apply(outcome === null && current.gap ? { ...current, research: "failed" } : current);
          return;
        }
      }
      apply({ ...kept, generating: true });
    }
    attempted.add(gap.artistId);
    // A story is shown as soon as it is saved, while the job writes the rest.
    // The API lists newest first. Stories already on screen keep their place
    // and later ones join behind them, so the card being read never moves.
    const shown: string[] = [];
    for (let poll = 0; poll < 30; poll++) {
      await waitForStoryPoll(signal, poll < 12 ? 5000 : 10000);
      if (signal.aborted) return;
      const current = await withStoryDeadline(signal, gap.refresh);
      if (signal.aborted) return;
      if (current.gap) {
        if (current.generating) continue;
        apply({ ...current, research: "finished" });
        return;
      }
      const place = (id: string) => shown.includes(id) ? shown.indexOf(id) : shown.length;
      const stories = [...current.stories].sort((a, b) => place(a.id) - place(b.id));
      const added = stories.some(story => !shown.includes(story.id));
      shown.splice(0, shown.length, ...stories.map(story => story.id));
      if (added || !current.generating) apply({ ...current, stories });
      if (!current.generating) return;
    }
    if (!signal.aborted && !shown.length) apply({ stories: [], generating: false, delayed: true });
  } catch {
    if (!signal.aborted) apply(null);
  }
}
