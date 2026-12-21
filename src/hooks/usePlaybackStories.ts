import { useEffect, useMemo, useRef, useState } from "react";
import { makeTimestamp } from "./useAINuggets";
import { playbackRequest, type PlayingTrack } from "@/lib/stories/playback";
import { storyStatus } from "@/lib/stories/storyStatus";
import { followEmptyFeed } from "@/lib/stories/followEmptyFeed";
import { followSharedSong, type SongMemory } from "@/lib/stories/followSharedSong";
import { followSongGap, songGapKey } from "@/lib/stories/followSongGap";
import { linkSongStories } from "@/lib/stories/linkSongStories";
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
  const songsAsked = useRef({ staging: new Set<string>(), production: new Set<string>() });
  const songs = useRef({
    staging: { songs: new Map<string, Set<string>>(), linked: new Set<string>() },
    production: { songs: new Map<string, Set<string>>(), linked: new Set<string>() },
  });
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
      const owed = !feed?.shared ? []
        : feed.gap && !feed.gap.generating ? [feed.gap.artistId, ...feed.shared.uncovered] : feed.shared.uncovered;
      // Everyone on the song has stories, and the song has none: the song is researched.
      // Its follower then does the polling, so the shared one only asks and links.
      const forSong = !!feed?.songGap && !!signal && !owed.some(id => !asked.has(id));
      if (feed?.shared && signal) {
        // A song with several artists has one follower for all of them.
        if (submit && owed.some(id => !asked.has(id))) setStartedKey(key);
        const memory: SongMemory = { attempted: asked, ...songs.current[environment] };
        void followSharedSong(feed, signal, publish, memory, submit, linkSongStories, forSong);
      }
      if (forSong && feed && signal) {
        if (submit && !songsAsked.current[environment].has(songGapKey(feed))) setStartedKey(key);
        void followSongGap(feed, signal, publish, songsAsked.current[environment], submit);
      } else if (feed?.shared) {
        // Handled above.
      } else if (feed?.gap && signal) {
        if (submit && !feed.generating && !asked.has(feed.gap.artistId)) setStartedKey(key);
        void followEmptyFeed(feed, signal, publish, asked, submit);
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
        ...(story.ofAlbum ? { kindLabel: "The album" } : story.song ? { kindLabel: "The song" }
          : story.together ? { kindLabel: "Together" }
          : story.about ? { kindLabel: "The artist · " + story.about } : {}),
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
