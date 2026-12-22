import { expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useBookmarks } from "@/hooks/useBookmarks";
import { usePublishedBookmarks } from "@/hooks/usePublishedBookmarks";
import { readStories } from "@/lib/stories/reader";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke } } }));
vi.mock("@/hooks/useSpotifyToken", () => ({
  useSpotifyToken: () => ({ hasSpotifyToken: true, getValidToken: async () => "mock" }),
}));
vi.mock("@/hooks/useAppleMusicToken", () => ({ useAppleMusicToken: () => ({ hasMusicToken: false }) }));
vi.mock("@/lib/stories/reader", async load => ({
  ...await load<typeof import("@/lib/stories/reader")>(), SHARED_STORIES: true, readStories: vi.fn(),
}));

const id = "aaaaaaaa-0000-4000-8000-aaaaaaaaaaaa";
const request = { credit: { provider: "deezer", id: "432", name: "Oasis" }, track: "Live Forever" };
const source = { id, storyRef: { id, request }, url: "https://publisher.example/one" };
const card = { trackId: "Oasis::Live Forever", kind: "artist", artist: "Oasis", title: "Live Forever",
  headline: "Before", body: "Withdrawn copy", source };

it("saves a reference, refetches current text only on Profile and removes it by ID after a rename", async () => {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) =>
    <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  let saved = false;
  const row = { id: "my-save", track_id: card.trackId, nugget_kind: card.kind, headline: "stories:" + id,
    body: "", source: { storyRef: { id, request } } };
  invoke.mockImplementation(async (_, { body }) => {
    if (body.action === "list") return { data: { bookmarks: saved ? [row] : [] } };
    saved = body.action === "add";
    return { data: { ok: true } };
  });
  const listening = renderHook(useBookmarks, { wrapper });
  await waitFor(() => expect(listening.result.current.loading).toBe(false));
  act(() => listening.result.current.toggle(card));
  await waitFor(() => expect(listening.result.current.bookmarks[0]?.id).toBe(row.id));
  expect(JSON.stringify(invoke.mock.calls)).not.toMatch(/Withdrawn|Before|publisher/);
  expect(listening.result.current.isBookmarked("Updated", card.trackId, "artist", source)).toBe(true);
  expect(readStories).not.toHaveBeenCalled();
  vi.mocked(readStories).mockResolvedValue({ generating: false, stories: [
    { id, kind: "artist", headline: "Updated", text: "Edited", imageUrl: undefined, source: { url: source.url } },
  ] });
  const profile = renderHook(() => usePublishedBookmarks(listening.result.current.bookmarks), { wrapper });
  await waitFor(() => expect(profile.result.current?.[0]?.headline).toBe("Updated"));
  act(() => listening.result.current.toggle({ ...card, headline: "Updated" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("bookmark-nugget",
    expect.objectContaining({ body: expect.objectContaining({ action: "remove", bookmarkId: row.id }) })));
});
