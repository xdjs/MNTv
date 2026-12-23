import { useEffect, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";
import { SHARED_STORIES, STAGING_STORIES } from "@/lib/stories/reader";

type Track = { artist: string; title: string };

/** Count a recording once after five seconds. An old read loses authority
 * when the route changes, including a quick A → B → A switch. */
export function useListenHistory(key: string, track: Track | null, playing: boolean, seconds: number) {
  const visit = useRef<{ counted: boolean }>();
  useEffect(() => {
    visit.current = { counted: false };
    return () => { visit.current = undefined; };
  }, [key]);

  useEffect(() => {
    const current = visit.current;
    if (STAGING_STORIES || !current || current.counted || !track || !playing ||
        !Number.isFinite(seconds) || seconds < 5) return;
    current.counted = true;
    const trackKey = track.artist + "::" + track.title;
    async function count() {
      const { data: { session } } = await supabase.auth.getSession();
      const userId = session?.user?.id;
      if (!userId || visit.current !== current) return;
      const { data, error } = await supabase.from("nugget_history").select("listen_count")
        .eq("track_key", trackKey).eq("user_id", userId).maybeSingle();
      if (error || visit.current !== current) return;
      if (data) {
        await supabase.from("nugget_history").update({
          listen_count: (data.listen_count ?? 0) + 1, updated_at: new Date().toISOString(),
        }).eq("track_key", trackKey).eq("user_id", userId);
      } else {
        // Only legacy generation creates an initial row before playback.
        await supabase.from("nugget_history").insert({
          track_key: trackKey, user_id: userId, listen_count: SHARED_STORIES ? 1 : 2, previous_nuggets: [],
        });
      }
    }
    void count().catch(() => { /* History is best effort and never blocks playback. */ });
  }, [key, playing, seconds, track]);
}
