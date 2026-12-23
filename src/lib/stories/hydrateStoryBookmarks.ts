import type { Bookmark } from "@/hooks/useBookmarks";
import { hasFactEvidence } from "../../../supabase/functions/_shared/hasFactEvidence";
import { readStories, storySource, type StoryFeed } from "./reader";
import { storyReference } from "./storyReference";

// Only the profile needs the full stories. Limit simultaneous lookups and
// reuse a recording's response across all its saved cards for this read.
export async function hydrateStoryBookmarks(bookmarks: Bookmark[], signal: AbortSignal) {
  const reads = new Map<string, Promise<StoryFeed | null>>();
  const checked = new Map<Bookmark, Bookmark>();
  const queue = bookmarks.values();
  async function worker() {
    for (const bookmark of queue) {
      if (signal.aborted) return;
      const ref = storyReference(bookmark.source);
      if (!ref) {
        if (hasFactEvidence(bookmark, bookmark.source)) checked.set(bookmark, bookmark);
        continue;
      }
      const key = JSON.stringify(ref.request);
      if (!reads.has(key)) reads.set(key, readStories(ref.request, signal).catch(() => null));
      const feed = await reads.get(key);
      const story = feed?.stories.find(row => row.id === ref.id);
      if (story) checked.set(bookmark, {
        ...bookmark, headline: story.headline, body: story.text, image_url: story.imageUrl ?? null,
        source: { ...storySource(story), storyRef: ref },
      });
    }
  }
  await Promise.all(Array.from({ length: 3 }, worker));
  return signal.aborted ? [] : bookmarks.flatMap(row => checked.get(row) ?? []);
}
