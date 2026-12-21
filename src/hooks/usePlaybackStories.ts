import { useEffect, useMemo, useRef, useState } from "react";
import { makeTimestamp } from "./useAINuggets";
import { playbackRequest, type PlayingTrack } from "@/lib/stories/playback";
import { storyStatus } from "@/lib/stories/storyStatus";
import { followEmptyFeed } from "@/lib/stories/followEmptyFeed";
import { followSharedSong } from "@/lib/stories/followSharedSong";
import { requestArtistCoverage } from "@/lib/stories/requestArtistCoverage";
import { STAGING_STORIES, readStories, storySource, type StoryFeed } from "@/lib/stories/reader";
import { watchStoryRead } from "@/lib/stories/watchStoryRead";
import { useStoriesEnvironment } from "./useStoriesEnvironment";
import type { Nugget, Source } from "@/mock/types";

type Snapshot = { key: string; feed: StoryFeed | null | undefined };

export function usePlaybackStories(trackId: string, input: PlayingTrack | null,
  getSpotifyToken: () => Promise<string | null>, playing = false) {
  const environment = useStoriesEnvironment();
  const attempted = useRef({ staging: new Set<string>(), production: new Set<string>() });
  const linked = useRef({ staging: new Set<string>(), production: new Set<string>() });
  // First-play research is on wherever this reader runs, for the API being
  // read. A build turns it off with VITE_AUTO_ARTIST_STORIES=false.
  const enabled = import.meta.env.VITE_AUTO_ARTIST_STORIES !== "false" &&
    import.meta.env.MNTV_BUILD_TARGET !== "production" && STAGING_STORIES;
  // The API is part of the identity, so a switch starts over like a new song.
  const key = input ? JSON.stringify([input, environment]) : "";
  // Once a submission starts, pausing must not abort the acknowledgement.
  // Switching recordings and hiding the page still cancel the observer.
  const [startedKey, setStartedKey] = useState<string>();
  const submit = enabled && (playing || startedKey === key) ? requestArtistCoverage : undefined;
  const [snapshot, setSnapshot] = useState<Snapshot>();
  useEffect(() => {
    setStartedKey(previous => previous === key ? previous : undefined);
    if (!key) {
      setSnapshot(undefined);
      return;
    }
    const [track]: [PlayingTrack] = JSON.parse(key);
    const asked = attempted.current[environment];
    return watchStoryRead<StoryFeed>(async signal => {
      const request = await playbackRequest(track, signal, getSpotifyToken);
      if (!request || signal.aborted) return { stories: [], generating: false, unmatched: true };
      return readStories(request, signal);
    }, (feed, signal) => {
      const publish = (value: Snapshot["feed"]) => setSnapshot(previous => {
        // Pausing rechecks the feed. An idle GET is not a correction of a
        // just-rejected submission. New work or a returned story supersedes it.
        const prior = previous?.key === key ? previous.feed : undefined;
        if (value?.gap && !value.generating && !value.research && !value.limited && !value.delayed &&
          (prior?.research === "failed" || prior?.research === "finished" || prior?.research === "disabled" || prior?.limited)) {
          return previous;
        }
        return { key, feed: value };
      });
      publish(feed);
      // The song goes with each request, so the API can link what its artists share.
      const song = feed?.shared?.song;
      const ask = submit && ((id: string, child: AbortSignal) => submit(id, child, song));
      // Before the first artist's own request is counted: a song researches three artists at most.
      if (feed?.shared && signal) void followSharedSong(feed, signal, publish, asked, linked.current[environment], ask);
      if (feed?.gap && signal) {
        if (submit && !(feed.gap.generating ?? feed.generating) && !asked.has(feed.gap.artistId)) setStartedKey(key);
        void followEmptyFeed(feed, signal, publish, asked, ask);
      }
    });
  }, [key, environment, getSpotifyToken, submit]);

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
        // On a song with several artists, each card says whose story it is.
        ...(story.together ? { kindLabel: "Together" } : story.about ? { kindLabel: "The artist · " + story.about } : {}),
        headline: story.headline, text: story.text, imageUrl: story.imageUrl,
        timestampSec: makeTimestamp(index, items.length, 300), durationMs: 7000,
      };
    });
    return {
      nuggets, sources, loading: !!key && feed === undefined,
      error: feed === null ? "Stories unavailable" : null,
      listenCount: 1, fromCache: true, artistSummary: null, waveLoading: false,
      generating: !!feed?.generating,
      status: key ? storyStatus(feed) || (feed?.gap && !enabled ? "Automatic research is off" : "") : "",
      researching: !!key && (feed === undefined || feed?.research === "starting" || !!feed?.generating && !items.length),
    };
  }, [feed, key, trackId, enabled]);
}
