import type { StoryFeed } from "./reader";
import type { requestArtistCoverage } from "./requestArtistCoverage";
import { withStoryDeadline } from "./withStoryDeadline";
import { waitForStoryPoll } from "./waitForStoryPoll";
import { storyArrivals } from "./storyArrivals";
import { sharedCoverage } from "./sharedCoverage";

type Link = (artistId: string, song: string, signal: AbortSignal) => Promise<void>;
export type SongMemory = { attempted: Set<string>; songs: Map<string, Set<string>>; linked: Set<string> };

/** One poller per shared recording. Only the verified first credit can
 * request the song. Collaborators get their own artist coverage. */
export async function followSharedSong(
  initial: StoryFeed, signal: AbortSignal, apply: (next: StoryFeed) => void,
  memory: SongMemory, submit?: typeof requestArtistCoverage, link?: Link,
) {
  const shared = initial.shared;
  if (!shared || signal.aborted) return;
  const { artistId, song } = shared;
  const key = artistId + ":" + (song ?? "");
  const tell = async () => {
    if (song && link) await link(artistId, song, signal).catch(() => undefined);
  };
  if (song && link && !memory.linked.has(key)) {
    memory.linked.add(key);
    void tell();
  }

  const { ask, about, busy, leadKey } = sharedCoverage(initial, shared, memory, !!submit);
  const mine = ask.includes(artistId);
  const send = (id: string) => withStoryDeadline(signal, child =>
    id === artistId && about ? submit!(id, child, about) : submit!(id, child)).catch(() => null);
  const update = storyArrivals(initial.stories);
  let shown = initial.stories;
  try {
    if (ask.length && !shown.length) apply({ ...initial, research: "starting" });
    const outcomes = await Promise.all(ask.map(send));
    if (signal.aborted) return;
    const started = outcomes.some(result => result === "queued" || result === "busy" || result === "covered");
    const leadResult = outcomes[ask.indexOf(artistId)];
    if (!started && !initial.generating) {
      if (!shown.length && mine) {
        apply({ ...initial, limited: leadResult === "limited",
          research: leadResult === "disabled" ? "disabled" : leadResult === null ? "failed" : undefined });
      }
      return;
    }
    // A busy lead may be writing a different song. An initially empty artist
    // can still need their own stories after finishing this song.
    let remaining = submit && about && (busy || leadResult === "busy" || initial.gap && leadResult === "queued")
      ? initial.gap ? 2 : 1 : 0;
    if (!shown.length) apply({ ...initial, generating: true });
    let added = false;
    for (let poll = 0; poll < 30; poll++) {
      await waitForStoryPoll(signal, poll < 12 ? 5000 : 10000);
      if (signal.aborted) return;
      const current = await withStoryDeadline(signal, shared.refresh);
      if (signal.aborted) return;
      const result = update(current.stories);
      shown = result.stories;
      added ||= result.added;
      if (result.changed || !current.generating) apply({ ...current, stories: shown });
      if (current.generating) continue;
      if (remaining && (current.gap || current.songGap || initial.gap && current.shared?.leadUncovered)) {
        remaining--;
        memory.attempted.add(leadKey);
        const outcome = await send(artistId);
        if (signal.aborted) return;
        if (outcome === "busy" || outcome === "queued") {
          apply({ ...current, stories: shown, generating: true });
          continue;
        }
      }
      if (!shown.length) apply({ ...current, research: "finished" });
      if (added) await tell();
      return;
    }
    if (!signal.aborted && !shown.length) apply({ ...initial, generating: false, delayed: true });
  } catch {
    if (!signal.aborted) apply({ stories: shown, generating: false, delayed: !shown.length });
  }
}
