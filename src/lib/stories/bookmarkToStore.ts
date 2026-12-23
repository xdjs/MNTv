import type { BookmarkPayload } from "@/hooks/useBookmarks";
import { storyReference } from "./storyReference";

export function bookmarkToStore(nugget: BookmarkPayload): BookmarkPayload {
  const { source } = nugget;
  if (!source || typeof source !== "object" || !("storyRef" in source)) return nugget;
  const storyRef = storyReference(source);
  if (!storyRef) throw new Error("Couldn’t confirm which story to save");
  return { ...nugget, headline: "stories:" + storyRef.id, body: "", source: { storyRef }, imageUrl: undefined };
}
