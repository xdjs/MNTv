import { storyReference } from "./storyReference";

/** Leave the identifiers in the fragment, outside HTTP requests and referrers. */
export function storyLink(source: unknown) {
  const ref = storyReference(source);
  if (!ref) return;
  const { track, album, song, credit, others } = ref.request;
  const params = new URLSearchParams({ s: ref.id, t: track });
  if (album) params.set("a", album);
  if (song) params.set("r", song);
  for (const artist of [credit, ...others ?? []]) {
    params.append("c", artist.provider[0] + artist.id + ":" + artist.name);
  }
  const path = "/companion/stories#" + params;
  if (path.length <= 1500) return path;
}
