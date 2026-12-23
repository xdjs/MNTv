import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { usePlaybackStories } from "./usePlaybackStories";
import { stagingTracks } from "@/lib/stories/stagingCatalog";

const submit = vi.hoisted(() => vi.fn());
vi.mock("@/lib/stories/requestArtistCoverage", () => ({ requestArtistCoverage: submit }));
vi.mock("@/lib/stories/reader", async load => ({
  ...await load<typeof import("@/lib/stories/reader")>(), STAGING_STORIES: true, SHARED_STORIES: true,
}));

const track = stagingTracks(false)[0];
const token = async () => null;
const artistId = "aaaaaaaa-0000-4000-8000-aaaaaaaaaaaa";
const artist = { id: artistId, name: track.artist, spotify: track.credit.id, isExternalOnly: false };
const recommendation = { id: artistId, kind: "discovery", headline: "A recommendation", text: "A story",
  source: { url: "https://example.org/s" } };

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); submit.mockReset(); });

it.each([
  ["covered", "No verified story found"], ["disabled", "Research is off for this artist"],
  ["limited", "Research limit reached"], ["lost", "Couldn’t start research"],
  ["queued", "MusicNerd is researching"], ["pending", "Starting research"],
])("handles %s on return to an empty feed and replaces the notice with a recommendation", async (outcome, status) => {
  vi.stubEnv("VITE_AUTO_ARTIST_STORIES", "true");
  let show = false;
  const fetch = vi.fn(async (url: string) => Response.json(url.includes("/api/artists?") ? { artists: [artist] }
    : { status: "ok", artistId, generating: false, stories: { track: [], album: [], artist: show ? [recommendation] : [] } }));
  vi.stubGlobal("fetch", fetch);
  if (outcome === "lost") submit.mockRejectedValue(Error("network"));
  else if (outcome === "pending") submit.mockReturnValue(new Promise(() => {}));
  else submit.mockResolvedValue(outcome);
  const { result, rerender } = renderHook((playing: boolean) => usePlaybackStories(track.uri, track, token, playing),
    { initialProps: false });
  await waitFor(() => expect(result.current.status).toBe(""));
  expect(submit).not.toHaveBeenCalled();
  rerender(true);
  await waitFor(() => expect(result.current.status).toBe(status));
  rerender(false);
  const refocus = async () => {
    const n = fetch.mock.calls.length;
    act(() => { window.dispatchEvent(new Event("blur")); window.dispatchEvent(new Event("focus")); });
    await waitFor(() => expect(fetch.mock.calls.length).toBeGreaterThanOrEqual(n + 2));
  };
  await refocus();
  const ended = outcome === "queued" || outcome === "pending";
  await waitFor(() => expect(result.current.status).toBe(ended ? "No verified story found" : status));
  expect(result.current.researching).toBe(false);
  show = true;
  await refocus();
  await waitFor(() => expect(result.current.nuggets[0]?.headline).toBe(recommendation.headline));
  expect(result.current.status).toBe("");
  expect(submit).toHaveBeenCalledTimes(1);
});
