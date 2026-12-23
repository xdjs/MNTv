import { expect, it } from "vitest";
import { storyCards } from "./storyCards";

const id = "aaaaaaaa-0000-4000-8000-aaaaaaaaaaaa";
const request = { credit: { provider: "deezer" as const, id: "123", name: "The Band" }, track: "Up" };
const row = { id, kind: "track" as const, song: true, headline: "Edited", text: "New copy",
  imageUrl: undefined, source: { url: "https://source.org" } };

it("carries the resolved playback request and the exact source with the displayed card", () => {
  const { sources, nuggets } = storyCards("now", [row], request);
  expect(nuggets[0]).toMatchObject({ sourceId: id, kindLabel: "The song", trackId: "now" });
  expect(sources.get(id)).toMatchObject({ storyRef: { id, request }, url: row.source.url });
});

it("keeps artist-only reads out of the recording companion", () => {
  expect(storyCards("now", [row], { credit: request.credit }).sources.get(id)?.storyRef).toBeUndefined();
});
