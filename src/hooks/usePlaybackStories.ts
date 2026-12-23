import { firstPlayEnabled } from "@/lib/stories/firstPlayEnabled";
import { useEffect, useMemo, useRef, useState } from "react";
import { storyCards } from "@/lib/stories/storyCards";
import { playbackRequest, type PlayingTrack } from "@/lib/stories/playback";
import { storyStatus } from "@/lib/stories/storyStatus";
import { followEmptyFeed } from "@/lib/stories/followEmptyFeed";
import { followSharedSong, type SongMemory } from "@/lib/stories/followSharedSong";
import { followSongGap } from "@/lib/stories/followSongGap";
import { linkSongStories } from "@/lib/stories/linkSongStories";
import { requestArtistCoverage } from "@/lib/stories/requestArtistCoverage";
import { SHARED_STORIES, readStories, type StoryRequest, type StoryFeed } from "@/lib/stories/reader";
import { watchStoryRead } from "@/lib/stories/watchStoryRead";
import { useStoriesEnvironment } from "./useStoriesEnvironment";

type Snapshot = { key: string; request?: StoryRequest; feed: StoryFeed | null | undefined };

export function usePlaybackStories(trackId: string, input: PlayingTrack | null,
  getSpotifyToken: () => Promise<string | null>, playing = false) {
  const environment = useStoriesEnvironment();
  const attempted = useRef({ staging: new Set<string>(), production: new Set<string>() });
  const songs = useRef({
    staging: { songs: new Map<string, Set<string>>(), linked: new Set<string>() },
    production: { songs: new Map<string, Set<string>>(), linked: new Set<string>() },
  });
  // First-play research is on wherever this reader runs, for the API being
  // read. A build turns it off with VITE_AUTO_ARTIST_STORIES=false.
  const enabled = SHARED_STORIES && firstPlayEnabled();
  // The API is part of the identity, so a switch starts over like a new song.
  const key = input ? JSON.stringify([input, environment]) : "";
  // Once a submission starts, pausing must not abort the acknowledgement.
  // Switching recordings and hiding the page still cancel the observer.
  const [startedKey, setStartedKey] = useState<string>();
  const startResearch = enabled && (playing || startedKey === key) ? requestArtistCoverage : undefined;
  const [snapshot, setSnapshot] = useState<Snapshot>();
  useEffect(() => {
    setStartedKey(previous => previous === key ? previous : undefined);
    if (!key) {
      setSnapshot(undefined);
      return;
    }
    const [track]: [PlayingTrack] = JSON.parse(key);
    const asked = attempted.current[environment];
    let resolved: StoryRequest | undefined;
    return watchStoryRead<StoryFeed>(async signal => {
      const request = await playbackRequest(track, signal, getSpotifyToken);
      if (!request || signal.aborted) return { stories: [], generating: false, unmatched: true };
      resolved = request;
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
        return { key, request: resolved, feed: value };
      });
      publish(feed);
      if (!signal || !feed) return;
      const submit = resolved?.readOnly ? undefined : startResearch;
      if (submit && (feed.gap || feed.songGap || feed.shared)) setStartedKey(key);
      if (feed.shared) {
        const memory: SongMemory = { attempted: asked, ...songs.current[environment] };
        void followSharedSong(feed, signal, publish, memory, submit, submit ? linkSongStories : undefined);
      } else if (feed.songGap) {
        void followSongGap(feed, signal, publish, asked, submit);
      } else if (feed.gap) {
        void followEmptyFeed(feed, signal, publish, asked, submit);
      }
    });
  }, [key, environment, getSpotifyToken, startResearch]);

  // Effects run after paint. Suppress old cards, source links and errors
  // synchronously while a different recording is being resolved.
  const { feed, request } = snapshot?.key === key ? snapshot : {};
  return useMemo(() => {
    const items = feed?.stories ?? [];
    return {
      ...storyCards(trackId, items, request), loading: !!key && feed === undefined,
      error: feed === null ? "Stories unavailable" : null,
      listenCount: 1, fromCache: true, artistSummary: null, waveLoading: false,
      generating: !!feed?.generating,
      status: key ? storyStatus(feed) || (feed?.gap && !enabled ? "Automatic research is off" : "") : "",
      researching: !!key && (feed === undefined || feed?.research === "starting" || !!feed?.generating && !items.length),
    };
  }, [feed, request, key, trackId, enabled]);
}
