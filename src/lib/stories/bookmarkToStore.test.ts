import { expect, it } from "vitest";
import { bookmarkToStore } from "./bookmarkToStore";
import { storyReference } from "./storyReference";

const id = "aaaaaaaa-0000-4000-8000-aaaaaaaaaaaa";
const request = { credit: { provider: "deezer", id: "432", name: "Oasis" }, track: "Live Forever" };
const base = { trackId: "real::Oasis::Live Forever", artist: "Oasis", title: "Live Forever", kind: "artist",
  headline: "Original", body: "Old text", imageUrl: "https://old.org/image" };

it("saves only the stable identity required by the existing bookmark service", () => {
  const payload = bookmarkToStore({ ...base, source: { id, storyRef: { id, request, extra: "private" },
    url: "https://old.org" } });
  expect(payload).toEqual({ ...base, headline: "stories:" + id, body: "", imageUrl: undefined,
    source: { storyRef: { id, request } } });
  expect(storyReference(payload.source)).toEqual({ id, request });
});

it("keeps legacy saves intact and never persists an invalid shared source", () => {
  expect(bookmarkToStore(base)).toBe(base);
  expect(() => bookmarkToStore({ ...base, source: { id: "other", storyRef: { id, request } } })).toThrow();
});
