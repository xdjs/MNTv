import type { StoryFeed } from "./reader";

/** Empty before playback is different from a completed search. */
export function storyStatus(feed: StoryFeed | null | undefined) {
  if (feed === undefined) return "Checking for stories";
  if (feed === null) return "Stories unavailable";
  if (feed.stories.length) return "";
  if (feed.lookupUnavailable) return "Artist lookup temporarily unavailable";
  if (feed.unmatched) return "Couldn’t identify this recording";
  if (feed.missing) return "This artist isn’t on Music Nerd yet";
  if (feed.generating) return "MusicNerd is researching";
  if (feed.research === "starting") return "Starting research";
  if (feed.research === "failed") return "Couldn’t start research";
  if (feed.research === "finished") return "No verified story found";
  if (feed.research === "disabled") return "Research is off for this artist";
  if (feed.limited) return "Research limit reached";
  if (feed.delayed) return "Research is taking longer";
  return "";
}
