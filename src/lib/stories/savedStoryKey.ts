import { storiesApi } from "./environment";

/** Session saves stay with the API their story came from. */
export function savedStoryKey(nuggetId: string) {
  return "mntv:saved:" + storiesApi().environment + ":" + nuggetId;
}
