import { currentCard } from "./currentCard";
import type { PublishedStory } from "./reader";

const album = (story: PublishedStory) => story.kind === "album" || story.ofAlbum;
const song = (story: PublishedStory) => !album(story) && (story.kind === "track" || story.song);

/** Keep the listener's place across a series of reads. Only still-published IDs
 * survive, with fresh text. Insert new song stories before unviewed album ones,
 * and append new artist stories in their original order. */
export function storyArrivals(initial: PublishedStory[]) {
  let previous = initial;
  const arrived = new Set<string>();
  return (next: PublishedStory[]) => {
    const live = new Map(next.map(row => [row.id, row]));
    const stories = previous.flatMap(row => live.get(row.id) ?? []);
    const kept = new Set(stories.map(row => row.id));
    const fresh = next.filter(row => !kept.has(row.id));
    if (stories.length === 0) arrived.clear();
    let after = stories.findIndex(row => row.id === currentCard()) + 1;
    // Include earlier arrivals in the same group even when the API lists
    // the latest save first. Never insert ahead of an active card.
    for (const group of [song, album]) {
      stories.forEach((row, i) => {
        if (arrived.has(row.id) && group(row)) after = Math.max(after, i + 1);
      });
      const batch = fresh.filter(group);
      stories.splice(after, 0, ...batch);
      after += batch.length;
      for (const row of batch) arrived.add(row.id);
    }
    stories.push(...fresh.filter(row => !song(row) && !album(row)));
    const changed = JSON.stringify(previous) !== JSON.stringify(stories);
    previous = stories;
    return { stories, changed, added: fresh.length > 0 };
  };
}
