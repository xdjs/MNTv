import { useEffect, useMemo, useState } from "react";
import { makeTimestamp } from "./useAINuggets";
import { playbackRequest, type PlayingTrack } from "@/lib/stories/playback";
import { readStories, storySource, type StoryFeed } from "@/lib/stories/reader";
import { watchStoryRead } from "@/lib/stories/watchStoryRead";
import type { Nugget, Source } from "@/mock/types";

type Snapshot = { key: string; feed: StoryFeed | null | undefined };

export function usePlaybackStories(trackId: string, input: PlayingTrack | null,
  getSpotifyToken: () => Promise<string | null>) {
  const key = input ? JSON.stringify(input) : "";
  const [snapshot, setSnapshot] = useState<Snapshot>();
  useEffect(() => {
    if (!key) {
      setSnapshot(undefined);
      return;
    }
    const track: PlayingTrack = JSON.parse(key);
    return watchStoryRead<StoryFeed>(async signal => {
      const request = await playbackRequest(track, signal, getSpotifyToken);
      if (!request || signal.aborted) return { stories: [], generating: false };
      return readStories(request, signal);
    }, feed => setSnapshot({ key, feed }));
  }, [key, getSpotifyToken]);

  // Effects run after paint. Suppress old cards, source links and errors
  // synchronously while a different recording is being resolved.
  const feed = snapshot?.key === key ? snapshot.feed : undefined;
  return useMemo(() => {
    const sources = new Map<string, Source>();
    const items = feed?.stories ?? [];
    const nuggets = items.map((story, index): Nugget => {
      sources.set(story.id, storySource(story));
      return {
        id: "stories:" + story.id, sourceId: story.id, trackId,
        kind: story.kind === "album" ? "context" : story.kind,
        headline: story.headline, text: story.text, imageUrl: story.imageUrl,
        timestampSec: makeTimestamp(index, items.length, 300), durationMs: 7000,
      };
    });
    return {
      nuggets, sources, loading: !!key && feed === undefined,
      error: feed === null ? "Stories unavailable" : null,
      listenCount: 1, fromCache: true, artistSummary: null, waveLoading: false,
      generating: !!feed?.generating,
    };
  }, [feed, key, trackId]);
}
