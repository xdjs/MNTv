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
