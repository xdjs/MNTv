import type { Nugget, Source } from "@/mock/types";
import { makeTimestamp } from "@/hooks/useAINuggets";
import { storySource, type PublishedStory, type StoryRequest } from "./reader";
import { storyReference } from "./storyReference";

export function storyCards(trackId: string, items: PublishedStory[], request?: StoryRequest) {
  const sources = new Map<string, Source>();
  const nuggets = items.map((story, index): Nugget => {
    const storyRef = storyReference({ storyRef: { id: story.id, request } });
    sources.set(story.id, { ...storySource(story), ...(storyRef && { storyRef }) });
    return {
      id: "stories:" + story.id, sourceId: story.id, trackId,
      kind: story.kind === "album" ? "context" : story.kind,
      // On a song with several artists, each card says whose story it is.
      ...(story.ofAlbum ? { kindLabel: "The album" } : story.song ? { kindLabel: "The song" }
        : story.together ? { kindLabel: "Together" }
        : story.about ? { kindLabel: "The artist · " + story.about } : {}),
      headline: story.headline, text: story.text, imageUrl: story.imageUrl,
      timestampSec: makeTimestamp(index, items.length, 300), durationMs: 7000,
    };
  });
  return { nuggets, sources };
}
