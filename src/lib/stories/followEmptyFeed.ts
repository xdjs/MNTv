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
  if (!gap || initial.stories.length || signal.aborted) return;
  try {
    if (!initial.generating) {
      if (!submit || attempted.has(gap.artistId)) return;
      attempted.add(gap.artistId);
      apply({ stories: [], generating: false, research: "starting" });
      // A lost response may still have queued work. Recheck with GET, never a second POST.
      const outcome = await withStoryDeadline(signal, child => submit(gap.artistId, child)).catch(() => null);
      if (signal.aborted) return;
      if (outcome === "disabled" || outcome === "limited") {
        apply({ stories: [], generating: false, limited: outcome === "limited", research: outcome === "disabled" ? "disabled" : undefined });
        return;
      }
      if (outcome === "covered" || outcome === null) {
        // A concurrent listener may have finished while we were deciding.
        const current = await withStoryDeadline(signal, gap.refresh);
        if (signal.aborted) return;
        if (current.stories.length || !current.generating || !current.gap) {
          apply(outcome === null && !current.stories.length ? { ...current, research: "failed" } : current);
          return;
        }
      }
      apply({ stories: [], generating: true });
    }
    attempted.add(gap.artistId);
    for (let poll = 0; poll < 30; poll++) {
      await waitForStoryPoll(signal, poll < 12 ? 5000 : 10000);
      if (signal.aborted) return;
      const current = await withStoryDeadline(signal, gap.refresh);
      if (signal.aborted) return;
      if (current.stories.length || !current.generating || !current.gap) {
        apply(current.stories.length || !current.gap ? current : { ...current, research: "finished" });
        return;
      }
    }
    if (!signal.aborted) apply({ stories: [], generating: false, delayed: true });
  } catch {
    if (!signal.aborted) apply(null);
  }
}
