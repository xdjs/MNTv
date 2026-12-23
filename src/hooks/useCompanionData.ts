import { useState, useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { STORY_DEPTH } from "@/lib/storyDepth";
import { STAGING_STORIES } from "@/lib/stories/reader";
import { readStoryReference } from "@/lib/stories/readStoryReference";
import { watchStoryRead } from "@/lib/stories/watchStoryRead";
import type { StoryReference } from "@/lib/stories/storyReference";
import type { CompanionNugget } from "@/mock/types";

interface CompanionData {
  artistSummary: string;
  nuggets: CompanionNugget[];
  externalLinks: { label?: string; name?: string; url: string }[];
  coverArtUrl?: string;
  artistImage?: string;
}

type Track = { artist: string; title: string; album?: string };

export function useCompanionData(track: Track | null, ref: StoryReference | undefined, listenCount: number) {
  const [data, setData] = useState<CompanionData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);

  useEffect(() => {
    if (!track) return;
    if (ref) {
      return watchStoryRead(signal => readStoryReference(ref, signal), rows => {
        setLoading(rows === undefined);
        setError(rows === null ? "Couldn’t check this story. Try again." :
          rows?.length === 0 ? "This story is no longer available for this song." : null);
        setData(rows?.length ? { artistSummary: "", externalLinks: [], nuggets: rows } : null);
      });
    }
    if (STAGING_STORIES) {
      setLoading(false);
      setError("Open the song in Music Nerd TV to see current stories.");
      return;
    }

    // A pre-existing short link still reads its legacy companion cache.
    let current = true;
    setLoading(true);
    setError(null);
    void supabase.functions.invoke("generate-companion", {
      body: { ...track, listenCount, tier: STORY_DEPTH },
    }).then(({ data, error }) => {
      if (!current) return;
      if (error || !data || data.error) setError("Couldn’t load this companion. Try again.");
      else setData(data);
    }).catch(() => {
      if (current) setError("Couldn’t load this companion. Try again.");
    }).finally(() => {
      if (current) setLoading(false);
    });
    return () => { current = false; };
  }, [track, ref, listenCount, retryKey]);

  return { data, loading, error, retry: () => setRetryKey(key => key + 1) };
}
