import { storyReference } from "./storyReference";

export function parseStoryLink(hash: string) {
  if (!hash.startsWith("#") || hash.length > 1500) return;
  const params = new URLSearchParams(hash.slice(1));
  const [credit, ...others] = params.getAll("c").map(value => {
    const sep = value.indexOf(":");
    if (sep < 2 || !["s", "d"].includes(value[0])) return;
    return { provider: value[0] === "s" ? "spotify" : "deezer", id: value.slice(1, sep), name: value.slice(sep + 1) };
  });
  return storyReference({ storyRef: { id: params.get("s"), request: {
    credit, others: others.length ? others : undefined,
    track: params.get("t"), album: params.get("a") ?? undefined, song: params.get("r") ?? undefined,
  } } });
}
