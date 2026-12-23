import type { CompanionNugget } from "@/mock/types";
import { readStories, storySource } from "./reader";
import type { StoryReference } from "./storyReference";

export async function readStoryReference(ref: StoryReference, signal: AbortSignal): Promise<CompanionNugget[]> {
  const { stories } = await readStories(ref.request, signal);
  const selected = stories.find(story => story.id === ref.id);
  if (signal.aborted || !selected) return [];
  return [selected, ...stories.filter(row => row.id !== ref.id)].map((story, index) => ({
    id: story.id, headline: story.headline, text: story.text, imageUrl: story.imageUrl,
    sourceName: storySource(story).publisher, sourceUrl: story.source.url,
    category: story.kind === "album" || story.ofAlbum ? "context" : story.kind === "track" || story.song
      ? "track" : story.kind === "discovery" ? "explore" : "history",
    timestamp: stories.length - index, listenUnlockLevel: 1,
  }));
}
