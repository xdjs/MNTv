import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { usePlaybackStories } from "@/hooks/usePlaybackStories";
import { playbackRequest } from "./playback";

const remote = vi.hoisted(() => ({ getTrackCredit: vi.fn(), getState: vi.fn() }));
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@/lib/native/spotifyRemote", () => ({ SpotifyRemote: remote, isNativeApp: () => true }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke } } }));
vi.mock("./reader", async load => ({
  ...await load<typeof import("./reader")>(), STAGING_STORIES: true, SHARED_STORIES: true,
}));
const submit = vi.hoisted(() => vi.fn());
vi.mock("./requestArtistCoverage", () => ({ requestArtistCoverage: submit }));
const artist = { id: "6i6WlGzQtXtz7GcC5H5st5", name: "10cc" };
const credit = { provider: "spotify", ...artist };
const album = { id: "5FPOXQ7ssVwLwSxqL4rGYa", artist, name: "Tenology", albumType: "compilation" };
const albumUri = "spotify:album:" + album.id;
const song = { title: "Silly Love", artist: "10cc", album: album.name, uri: "spotify:track:5RBgRb7I6NViUcy9brvr9t" };
const live = { ...song, albumUri, artistUri: "spotify:artist:" + artist.id, isAd: false, isEpisode: false };
const input = { ...song, spotifyCredit: { ...artist, title: song.title, album: album.name, albumUri, primaryOnly: true } };
const reply = { found: true, album, tracks: [song] };
const token = vi.fn(async () => null);
const read = (signal = new AbortController().signal) => playbackRequest(input, signal, token);

beforeEach(() => {
  remote.getTrackCredit.mockResolvedValue({ unavailable: true });
  remote.getState.mockResolvedValue({ connected: true, state: live });
  invoke.mockResolvedValue({ data: reply });
});
afterEach(() => {
  expect(token).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("can read the exact Tenology song without a full credit grant or a research target", async () => {
  expect(await read()).toEqual({ credit, track: song.title, album: album.name, readOnly: true });
  expect(invoke).toHaveBeenCalledExactlyOnceWith("spotify-album", {
    body: { albumId: album.id, service: "spotify" }, signal: expect.any(AbortSignal),
  });
});

it("requires the same active track, album and primary credit before and after the lookup", async () => {
  for (const change of [{ uri: "spotify:track:" + "X".repeat(22) }, { isAd: true }, { isEpisode: true },
    { artist: "Someone" }, { artistUri: "" }, { albumUri: "" }, { title: "A" }]) {
    remote.getState.mockResolvedValueOnce({ connected: true, state: live })
      .mockResolvedValueOnce({ connected: true, state: { ...live, ...change } });
    expect(await read()).toEqual({ credit });
  }
  expect(invoke).toHaveBeenCalledTimes(7);
  remote.getState.mockResolvedValueOnce({ connected: false, state: live });
  expect(await read()).toEqual({ credit });
  expect(invoke).toHaveBeenCalledTimes(7);
});

it("never overrides conflicting catalog evidence or turns a missing album match into a song", async () => {
  remote.getTrackCredit.mockResolvedValueOnce({ id: "wrong" });
  expect(await read()).toEqual({ credit });
  expect(invoke).not.toHaveBeenCalled();
  for (const change of [{ album: { ...album, id: "other" } }, { found: false }, { tracks: [song, song] },
    { album: { ...album, artist: { ...artist, id: "wrong" } } }, { tracks: [{ ...song, title: "Silly Love (Live)" }] },
    { tracks: [{ ...song, artist: "Another" }] }, { tracks: [] }, { tracks: [{ ...song, uri: "other" }] }]) {
    invoke.mockResolvedValueOnce({ data: { ...reply, ...change } });
    expect(await read()).toEqual({ credit });
  }
  const controller = new AbortController();
  invoke.mockImplementationOnce(() => { controller.abort(); return { data: reply }; });
  expect(await read(controller.signal)).toBeUndefined();
});

it("does not submit a paid job for an empty album-confirmed read during playback", async () => {
  vi.stubEnv("VITE_AUTO_ARTIST_STORIES", "true");
  const artistId = "aaaaaaaa-0000-4000-8000-aaaaaaaaaaaa";
  const fetch = vi.fn(async (url: string) => Response.json(url.includes("/api/artists?")
    ? { artists: [{ name: song.artist, id: artistId, spotify: artist.id, isExternalOnly: false }] }
    : { status: "ok", artistId, generating: false, stories: { artist: [], album: [], track: [] } }));
  vi.stubGlobal("fetch", fetch);
  const { result, unmount } = renderHook(() => usePlaybackStories(song.uri, input, token, true));
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(fetch.mock.calls.map(([path]) => path)).toContainEqual(expect.stringContaining("track=Silly+Love&album=Tenology"));
  expect(result.current.nuggets).toHaveLength(0);
  unmount();
});
