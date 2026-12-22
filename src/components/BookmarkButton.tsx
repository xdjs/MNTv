import { forwardRef, useState } from "react";
import { Heart } from "lucide-react";
import { useBookmarks } from "@/hooks/useBookmarks";
import { SHARED_STORIES, STAGING_STORIES } from "@/lib/stories/reader";
import { savedStoryKey } from "@/lib/stories/savedStoryKey";
import type { Nugget, Source } from "@/mock/types";

type Props = {
  activeNugget: Nugget;
  activeSource: Source | null | undefined;
  artist: string;
  trackTitle: string;
  expanded?: boolean;
};

export const BookmarkButton = forwardRef<HTMLButtonElement, Props>(function BookmarkButton({
  activeNugget, activeSource, artist, trackTitle, expanded = false,
}, ref) {
  const { signedIn, isBookmarked, toggle } = useBookmarks();
  const sessionOnly = STAGING_STORIES || SHARED_STORIES && (!signedIn || !activeSource?.storyRef);
  const key = savedStoryKey(activeNugget.id);
  const [localSave, setLocalSave] = useState(() => sessionOnly && sessionStorage.getItem(key) === "1");
  if (!SHARED_STORIES && !signedIn) return null;
  const saved = sessionOnly ? localSave : isBookmarked(
    activeNugget.headline || activeNugget.text, activeNugget.trackId, activeNugget.kind, activeSource,
  );
  return (
    <button ref={ref}
      aria-label={saved ? "Remove bookmark" : "Save nugget"}
      aria-pressed={saved}
      className={`tv-focus-visible active:scale-95 transition-transform flex items-center gap-1.5 ${
        expanded ? "md:gap-2 rounded-xl px-4 py-2.5 md:px-6 md:py-3 text-sm md:text-base font-medium hover:bg-white/15"
          : "text-xs px-3 py-1.5 rounded-full"
      } ${saved ? "bg-rose-500/20 text-rose-300" : "bg-white/10 text-white/85"}`}
      onClick={(e) => {
        e.stopPropagation();
        if (sessionOnly) {
          if (saved) sessionStorage.removeItem(key);
          else sessionStorage.setItem(key, "1");
          setLocalSave(!saved);
          return;
        }
        toggle({
          trackId: activeNugget.trackId,
          artist,
          title: trackTitle,
          kind: activeNugget.kind,
          headline: activeNugget.headline || activeNugget.text,
          body: activeNugget.text,
          source: activeSource ?? null,
          imageUrl: activeNugget.imageUrl ?? undefined,
        });
      }}
    >
      <Heart size={expanded ? 16 : 12} fill={saved ? "currentColor" : "none"} />
      {saved ? "Saved" : "Save"}{sessionOnly && " this session"}
    </button>
  );
});
