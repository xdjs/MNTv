import { expect, it, vi, beforeEach } from "vitest";
import { readStoryReference } from "./readStoryReference";
import { readStories } from "./reader";

vi.mock("./reader", async original => ({ ...await original<typeof import("./reader")>(), readStories: vi.fn() }));
const credit = { provider: "spotify" as const, id: "a".repeat(22), name: "The Band" };
const request = { credit, track: "Up", album: "III" };
const ref = { id: "aaaaaaaa-0000-4000-8000-aaaaaaaaaaaa", request };
const signal = new AbortController().signal;
const row = { id: ref.id, kind: "track" as const, headline: "Edited", text: "Fresh copy", imageUrl: undefined,
  source: { url: "https://source.org" } };

beforeEach(() => vi.mocked(readStories).mockReset());

it("places the requested published story first with its current source", async () => {
  vi.mocked(readStories).mockResolvedValueOnce({ generating: true, stories: [
    { ...row, id: "another" }, row,
  ] });
  const items = await readStoryReference(ref, signal);
  expect(items[0]).toMatchObject({ id: ref.id, text: row.text, sourceUrl: row.source.url, category: "track" });
  expect(items).toHaveLength(2);
  expect(readStories).toHaveBeenCalledWith(request, signal);
});

it("never substitutes a different story for a withdrawn or missing one", async () => {
  vi.mocked(readStories).mockResolvedValueOnce({ generating: false, stories: [{ ...row, id: "other" }] });
  expect(await readStoryReference(ref, signal)).toEqual([]);
});
