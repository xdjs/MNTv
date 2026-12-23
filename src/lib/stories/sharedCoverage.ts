import type { SongMemory } from "./followSharedSong";
import type { StoryFeed } from "./reader";

/** At most three artists per recording. A job already running for the lead
 * counts toward the cap, but must not use up this recording's own ask. */
export function sharedCoverage(feed: StoryFeed, shared: NonNullable<StoryFeed["shared"]>,
  memory: SongMemory, enabled: boolean) {
  const key = shared.artistId + ":" + (shared.song ?? "");
  const { gap, songGap } = feed;
  const about = gap?.about ?? (songGap && { track: songGap.title, song: songGap.song });
  const lead = shared.artistId;
  const busy = gap?.generating ?? songGap?.generating ?? false;
  const leadKey = about ? lead + "|" + about.song : lead;
  const asked = memory.songs.get(key) ?? new Set<string>();
  const ask: string[] = [];

  if (enabled) {
    memory.songs.set(key, asked);
    if (busy) asked.add(lead);
    const wanted = [...(gap || songGap ? [lead] : []), ...shared.uncovered];
    for (const id of wanted) {
      if ((id === lead && busy) || (asked.size >= 3 && !asked.has(id))) continue;
      const target = id === lead ? leadKey : id;
      if (memory.attempted.has(target)) continue;
      memory.attempted.add(target);
      asked.add(id);
      ask.push(id);
    }
  }
  return { ask, about, busy, leadKey };
}
