import { useSyncExternalStore } from "react";
import { storiesApi, watchStoriesEnvironment } from "@/lib/stories/environment";

/** Re-renders when an internal tester switches between the staging and production APIs. */
export function useStoriesEnvironment() {
  return useSyncExternalStore(watchStoriesEnvironment, () => storiesApi().environment);
}
