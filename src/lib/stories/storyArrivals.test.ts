import { it, expect, afterEach } from "vitest";
import { storyArrivals } from "./storyArrivals";
import { setCurrentCard } from "./currentCard";
import type { PublishedStory } from "./reader";

const card = (id: string, kind: PublishedStory["kind"] = "artist"): PublishedStory =>
  ({ id, kind, headline: id, text: id, source: { url: "https://source.example/" }, imageUrl: undefined });
const [one, two, three, four] = ["a", "b", "c", "d"].map(id => card(id));
const song = card("s", "track"), album = card("x", "album");
const ids = (result: ReturnType<ReturnType<typeof storyArrivals>>) => result.stories.map(s => s.id);

afterEach(() => setCurrentCard(undefined));

it("keeps the card being read in place and inserts late song facts ahead of album and artist updates", () => {
  const update = storyArrivals([one, two, three]);
  setCurrentCard("b");
  expect(ids(update([album, four, one, two, three]))).toEqual(["a", "b", "x", "c", "d"]);
  expect(ids(update([album, song, four, one, two, three]))).toEqual(["a", "b", "s", "x", "c", "d"]);
  expect(update([song, album, four, one, two, three]).changed).toBe(false);
});

it("never jumps in front of an album card already being read on an initially empty track", () => {
  const update = storyArrivals([]);
  update([album, two]);
  setCurrentCard("x");
  expect(ids(update([song, album, two]))).toEqual(["x", "s", "b"]);
});

it("withdraws gone IDs and applies a correction even when no new ID appears", () => {
  const update = storyArrivals([one, two]);
  expect(update([one])).toMatchObject({ changed: true, stories: [one] });
  const edit = { ...one, text: "new" };
  expect(update([edit])).toMatchObject({ changed: true, stories: [edit] });
});
