import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useArtistLatestFacts } from "./useArtistLatestFacts";
import { useArtistUpdates, type ArtistUpdate } from "./useArtistUpdates";
import { switchStoriesEnvironment } from "@/lib/stories/environment";
import { readArtistUpdates } from "@/lib/stories/reader";

vi.mock("@/lib/stories/buildKind", () => ({ INTERNAL_BUILD: true, PUBLIC_BUILD: false }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: vi.fn() } } }));
vi.mock("@/lib/stories/reader", () => ({ STAGING_STORIES: true, SHARED_STORIES: true, readArtistUpdates: vi.fn() }));

// jsdom has neither helper. The rail only needs its own controller here.
vi.stubGlobal("AbortSignal", Object.assign(AbortSignal, {
  any: ([signal]: AbortSignal[]) => signal, timeout: () => new AbortController().signal,
}));

const read = vi.mocked(readArtistUpdates);
const fact = (headline: string): ArtistUpdate => ({
  artistId: "spotify-id", artistName: "The Band", artistImageUrl: "", kind: "fact", headline, body: "Body",
});
const profile = { streamingService: "Spotify" as const, topArtists: ["The Band"], artistIds: { "The Band": "spotify-id" },
  calculatedTier: "curious" as const };

afterEach(() => {
  cleanup();
  switchStoriesEnvironment("staging");
  vi.resetAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

it("hides an artist's staging facts as soon as the tester switches", async () => {
  read.mockResolvedValueOnce([fact("staging")]).mockResolvedValueOnce([fact("production")]);
  const { result } = renderHook(() => useArtistLatestFacts("The Band", "curious", "spotify-id"));
  await waitFor(() => expect(result.current.updates.map(u => u.headline)).toEqual(["staging"]));
  act(() => switchStoriesEnvironment("production"));
  expect(result.current.updates).toEqual([]);
  await waitFor(() => expect(result.current.updates.map(u => u.headline)).toEqual(["production"]));
});

it("drops an artist's slow staging facts that arrive after the switch", async () => {
  let arrive!: (rows: ArtistUpdate[]) => void;
  read.mockImplementationOnce(() => new Promise(resolve => { arrive = resolve; }))
    .mockResolvedValueOnce([fact("production")]);
  const { result } = renderHook(() => useArtistLatestFacts("The Band", "curious", "spotify-id"));
  await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  act(() => switchStoriesEnvironment("production"));
  expect(read.mock.calls[0][3].aborted).toBe(true);
  await waitFor(() => expect(result.current.updates.map(u => u.headline)).toEqual(["production"]));
  await act(async () => arrive([fact("staging")]));
  expect(result.current.updates.map(u => u.headline)).toEqual(["production"]);
});

it("hides the Home rail's staging facts on the switch and reads them again from production", async () => {
  read.mockResolvedValueOnce([fact("staging")]).mockResolvedValueOnce([fact("production")]);
  const { result } = renderHook(() => useArtistUpdates(profile, { tier: "curious" }));
  await waitFor(() => expect(result.current.allUpdates.map(u => u.headline)).toEqual(["staging"]));
  act(() => switchStoriesEnvironment("production"));
  expect(result.current.allUpdates).toEqual([]);
  await waitFor(() => expect(result.current.allUpdates.map(u => u.headline)).toEqual(["production"]));
});
