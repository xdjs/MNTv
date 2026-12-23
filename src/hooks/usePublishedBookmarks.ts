import { useEffect, useState } from "react";
import type { Bookmark } from "./useBookmarks";
import { hydrateStoryBookmarks } from "@/lib/stories/hydrateStoryBookmarks";
import { storyReference } from "@/lib/stories/storyReference";
import { watchStoryRead } from "@/lib/stories/watchStoryRead";

/** Playback needs bookmark IDs only. Revalidate shared stories only when
 * showing their text, including when Profile is brought back into view. */
export function usePublishedBookmarks(rows: Bookmark[]) {
  const [checked, setChecked] = useState<{ rows: Bookmark[]; items: Bookmark[] }>();
  const shared = rows.some(item => storyReference(item.source));
  useEffect(() => {
    if (!shared) return;
    return watchStoryRead(
      signal => hydrateStoryBookmarks(rows, signal),
      items => setChecked(items === undefined ? undefined : { rows, items: items ?? [] }),
    );
  }, [rows, shared]);
  if (!shared) return rows;
  return checked?.rows === rows ? checked.items : undefined;
}
