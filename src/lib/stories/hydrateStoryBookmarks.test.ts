import { expect, it, vi } from "vitest";
import { hydrateStoryBookmarks } from "./hydrateStoryBookmarks";
import { readStories } from "./reader";
import type { Bookmark } from "@/hooks/useBookmarks";

vi.mock("./reader", async original => ({ ...await original<typeof import("./reader")>(), readStories: vi.fn() }));
const id = "aaaaaaaa-0000-4000-8000-aaaaaaaaaaaa";
const request = { credit: { provider: "deezer", id: "123", name: "The Band" }, track: "Up" };
const saved = { id: "mine", source: { storyRef: { id, request } }, headline: "old", body: "obsolete" } as Bookmark;

it("reads once per recording, replaces copied text and omits withdrawn stories", async () => {
  vi.mocked(readStories).mockResolvedValueOnce({ generating: false, stories: [
    { id, kind: "track", headline: "Latest", text: "Updated", source: { url: "https://source.org/" }, imageUrl: undefined },
  ] });
  const withdrawn = { ...saved, source: { storyRef: { id: id.replace(/^a/, "b"), request } } };
  const list = await hydrateStoryBookmarks([saved, withdrawn], new AbortController().signal);
  expect(list).toHaveLength(1);
  expect(list[0]).toMatchObject({ id: "mine", headline: "Latest", body: "Updated",
    source: { url: "https://source.org/", storyRef: { id, request } } });
  expect(readStories).toHaveBeenCalledOnce();
});

it("does not render a cached story when publication cannot be checked", async () => {
  vi.mocked(readStories).mockRejectedValueOnce(new Error("offline"));
  expect(await hydrateStoryBookmarks([saved], new AbortController().signal)).toEqual([]);
});
