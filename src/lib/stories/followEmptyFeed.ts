import type { StoryFeed } from "./reader";
import type { Outcome } from "./requestArtistCoverage";
import { withStoryDeadline } from "./withStoryDeadline";
import { waitForStoryPoll } from "./waitForStoryPoll";

type Submit = (artistId: string, signal: AbortSignal, about?: { track: string; song: string }) => Promise<Outcome>;

/**
 * Ask once per artist while listening, or join a job already underway. With the song being
 * played, the song is researched first (Pete, 2026-12-21): one job runs per artist, so when
 * a job ends the relay is asked again, and it starts what is still owed. A song with nothing
 * written about it gives way to the artist in the same play; then the artist follows the song.
 */
export async function followEmptyFeed(
  initial: StoryFeed, signal: AbortSignal, apply: (next: StoryFeed | null) => void,
  attempted: Set<string>, submit?: Submit,
) {
  const gap = initial.gap;
  // A recommendation may be visible while editorial coverage is still missing.
  if (!gap || signal.aborted) return;
  const ask = (child: AbortSignal) => gap.about ? submit!(gap.artistId, child, gap.about) : submit!(gap.artistId, child);
  try {
    if (!initial.generating) {
      if (!submit || attempted.has(gap.artistId)) return;
      attempted.add(gap.artistId);
      apply({ stories: [], generating: false, research: "starting" });
      // A lost response may still have queued work. Recheck with GET, never a second POST.
      const outcome = await withStoryDeadline(signal, child => ask(child)).catch(() => null);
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
          apply(current.gap ? { ...current, research: outcome === null ? "failed" : "finished" } : current);
          return;
        }
      }
      apply({ stories: [], generating: true });
    }
    attempted.add(gap.artistId);
    // A story is shown as soon as it is saved, while the job writes the rest.
    // The API lists newest first. Stories already on screen keep their place
    // and later ones join behind them, so the card being read never moves.
    const shown: string[] = [];
    // The song's job, then the artist's: two more asks at most, each when a job has ended.
    let asks = gap.about && submit ? 2 : 0;
    const owed = async () => {
      if (!submit || asks < 1) return false;
      asks--;
      const next = await withStoryDeadline(signal, child => ask(child)).catch(() => null);
      return next === "queued" || next === "busy";
    };
    for (let poll = 0; poll < 30; poll++) {
      await waitForStoryPoll(signal, poll < 12 ? 5000 : 10000);
      if (signal.aborted) return;
      const current = await withStoryDeadline(signal, gap.refresh);
      if (signal.aborted) return;
      if (current.gap) {
        if (current.generating) continue;
        // Nothing about the song: the artist is researched next.
        if (await owed()) continue;
        if (signal.aborted) return;
        apply({ ...current, research: "finished" });
        return;
      }
      const place = (id: string) => shown.includes(id) ? shown.indexOf(id) : shown.length;
      const stories = [...current.stories].sort((a, b) => place(a.id) - place(b.id));
      const added = stories.some(story => !shown.includes(story.id));
      shown.splice(0, shown.length, ...stories.map(story => story.id));
      if (added || !current.generating) apply({ ...current, stories });
      if (!current.generating) {
        // The song's stories are in: the artist's are still owed.
        if (await owed()) { apply({ ...current, stories, generating: true }); continue; }
        return;
      }
    }
    if (!signal.aborted && !shown.length) apply({ stories: [], generating: false, delayed: true });
  } catch {
    if (!signal.aborted) apply(null);
  }
}
