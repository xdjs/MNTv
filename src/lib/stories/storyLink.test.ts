import { expect, it } from "vitest";
import { storyLink } from "./storyLink";
import { parseStoryLink } from "./parseStoryLink";

const ref = {
  id: "eeeeeeee-0000-4000-8000-eeeeeeeeeeee",
  request: { credit: { provider: "spotify", id: "b".repeat(22), name: "A & B" },
    others: [{ provider: "deezer", id: "234", name: "An:Artist" }],
    track: "100% #1 / 他", album: "A+B & C", song: "USWB10400046" },
};

it("round trips the current artist, recording, other credits and story ID in a fragment", () => {
  const path = storyLink({ storyRef: ref, url: "https://publisher.example", token: "private" })!;
  expect(path).toMatch(/^\/companion\/stories#/);
  expect(path).not.toMatch(/publisher|token|private|https/);
  expect(parseStoryLink(path.slice(path.indexOf("#")))).toEqual(ref);
});

it("does not link a legacy, malformed or unbounded source", () => {
  expect(storyLink(null)).toBeUndefined();
  expect(storyLink({ url: "https://example.org" })).toBeUndefined();
  expect(storyLink({ storyRef: { ...ref, id: "../other" } })).toBeUndefined();
  expect(storyLink({ storyRef: { ...ref, request: { ...ref.request, track: "A".repeat(201) } } })).toBeUndefined();
  expect(parseStoryLink("#s=bad&t=title")).toBeUndefined();
  expect(parseStoryLink("#".repeat(5000))).toBeUndefined();
});
