import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { usePlaybackStories } from "./usePlaybackStories";
import { switchStoriesEnvironment } from "@/lib/stories/environment";
import { stagingTracks } from "@/lib/stories/stagingCatalog";
import { readStories, type StoryFeed } from "@/lib/stories/reader";
import { requestArtistCoverage } from "@/lib/stories/requestArtistCoverage";

vi.mock("@/lib/stories/buildKind", () => ({ INTERNAL_BUILD: true, PUBLIC_BUILD: false }));
vi.mock("@/lib/stories/requestArtistCoverage", () => ({ requestArtistCoverage: vi.fn() }));
vi.mock("@/lib/stories/reader", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/stories/reader")>(), STAGING_STORIES: true, readStories: vi.fn(),
}));

const [track] = stagingTracks(true);
const token = async () => null;
const read = vi.mocked(readStories);
const ask = vi.mocked(requestArtistCoverage);
const card = (name: string): StoryFeed => ({
  generating: false,
  stories: [{ id: name, kind: "artist", headline: name, text: name + " story", imageUrl: undefined,
    source: { url: "https://" + name + ".example/article", title: name } }],
});
const gap: StoryFeed = {
  stories: [], generating: false,
  gap: { artistId: "aaaaaaaa-0000-4000-8000-aaaaaaaaaaaa", refresh: async () => gap },
};
const listening = () => renderHook(() => usePlaybackStories(track.uri, track, token, true));

afterEach(() => {
  cleanup();
  switchStoriesEnvironment("staging");
  vi.unstubAllEnvs();
  vi.resetAllMocks();
  localStorage.clear();
});

it("drops a slow staging story that arrives after switching to production", async () => {
  let arrive!: (feed: StoryFeed) => void;
  read.mockImplementationOnce(() => new Promise(resolve => { arrive = resolve; }));
  read.mockResolvedValueOnce(card("production"));
  const { result } = listening();
  await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  act(() => switchStoriesEnvironment("production"));
  expect(read.mock.calls[0][1].aborted).toBe(true);
  await waitFor(() => expect(result.current.nuggets.map(n => n.headline)).toEqual(["production"]));
  await act(async () => arrive(card("staging")));
  expect(result.current.nuggets.map(n => n.headline)).toEqual(["production"]);
  expect([...result.current.sources.values()].map(s => s.url)).toEqual(["https://production.example/article"]);
});

it("clears the staging card and its link as soon as the tester switches", async () => {
  read.mockResolvedValueOnce(card("staging")).mockImplementationOnce(() => new Promise(() => {}));
  const { result } = listening();
  await waitFor(() => expect(result.current.nuggets).toHaveLength(1));
  act(() => switchStoriesEnvironment("production"));
  expect(result.current.nuggets).toEqual([]);
  expect(result.current.sources.size).toBe(0);
  expect(result.current.loading).toBe(true);
});

it("asks for research on staging and never on production", async () => {
  vi.stubEnv("VITE_AUTO_ARTIST_STORIES", "true");
  read.mockResolvedValue(gap);
  ask.mockResolvedValue("disabled");
  const { result } = listening();
  await waitFor(() => expect(ask).toHaveBeenCalledOnce());
  ask.mockClear();
  read.mockClear();
  act(() => switchStoriesEnvironment("production"));
  await waitFor(() => expect(result.current.status).toBe("Automatic research is off"));
  expect(read).toHaveBeenCalled();
  expect(ask).not.toHaveBeenCalled();
});
