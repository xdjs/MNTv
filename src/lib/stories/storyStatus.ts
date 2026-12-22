import type { StoryFeed } from "./reader";

type Result = StoryFeed | null | undefined;

/** On pause or return, keep only an empty notice for this selection. A fresh
 * idle read can end a pending search. It cannot undo a rejection or limit. */
export function nextStoryResult(prior: Result, next: Result): Result {
  if (!prior || prior.stories.length) return next;
  const pending = prior.generating || prior.research === "starting" || prior.delayed;
  if (!pending && !prior.research && !prior.limited) return next;
  if (next === undefined) return prior;
  if (!next?.gap || next.stories.length || next.generating || next.research || next.limited || next.delayed) return next;
  return pending ? { ...next, research: "finished" } : prior;
}

/** Empty before playback is different from a completed search. */
export function storyStatus(feed: Result) {
  if (feed === undefined) return "Checking for stories";
  if (feed === null) return "Stories unavailable";
  if (feed.stories.length) return "";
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
