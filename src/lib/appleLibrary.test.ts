import { afterEach, describe, expect, it, vi } from "vitest";
import { readAppleLibrary } from "./appleLibrary";

const artist = { id: "123", type: "artists", attributes: { name: "10cc" } };
const song = {
  id: "456", type: "songs", attributes: { name: "Silly Love", artistName: "10cc" },
  relationships: { artists: { data: [artist] } },
};
const library = {
  id: "i.library", type: "library-songs",
  attributes: { ...song.attributes, playParams: { catalogId: song.id } },
};
const response = (...data: unknown[]) => ({ data: { data } });
const none = async () => null;
const stuck = () => new Promise<never>(() => {});
function kit() {
  const instance = { isAuthorized: true, musicUserToken: "current", api: { music: vi.fn() } };
  vi.stubGlobal("MusicKit", { getInstance: () => instance });
  return instance;
}
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("Apple library in the authorized tab", () => {
  it("keeps a good enriched response and avoids a second read", async () => {
    const { api } = kit();
    const good = { topArtists: ["10cc"], topTracks: ["Silly Love — 10cc"], artistIds: { "10cc": "123" } };
    expect(await readAppleLibrary("current", async () => good)).toMatchObject(good);
    expect(api.music).not.toHaveBeenCalled();
  });

  it("recovers recent songs, preserving exact artist IDs and deduplicating tracks", async () => {
    const { api } = kit();
    api.music.mockResolvedValueOnce(response(song, song)).mockRejectedValueOnce(new Error("unavailable"));
    expect(await readAppleLibrary("current", none)).toMatchObject({
      topArtists: ["10cc"], artistIds: { "10cc": "123" },
      topTracks: ["Silly Love — 10cc"], trackImages: [{ uri: "apple:song:456" }],
    });
    expect(api.music.mock.calls.map(call => call[0])).toEqual(["/v1/me/recent/played/tracks", "/v1/me/history/heavy-rotation"]);
    expect(api.music.mock.calls[0][1]).toMatchObject({ limit: 30, types: "songs" });
  });

  it("tries the library when history has no playable songs, including an empty server result", async () => {
    const { api } = kit();
    api.music.mockResolvedValueOnce(response({ ...song, type: "music-videos" }, { id: "124", type: "songs" }))
      .mockResolvedValueOnce(response()).mockResolvedValueOnce(response(
        { ...library, attributes: song.attributes },
        { ...library, relationships: { catalog: { data: [{ ...song, id: "987" }] } } },
        library,
      ));
    const value = await readAppleLibrary("current", async () => ({ topArtists: [], topTracks: [] }));
    expect(value?.trackImages.map(t => t.uri)).toEqual(["apple:song:456"]);
    expect(api.music.mock.calls[2][0]).toBe("/v1/me/library/songs");
  });

  it("uses the linked catalog recording instead of the library ID or title matching", async () => {
    const { api } = kit();
    api.music.mockRejectedValueOnce(new Error()).mockResolvedValueOnce(response())
      .mockResolvedValueOnce(response({ ...library, attributes: { name: "Local" }, relationships: { catalog: { data: [song] } } }));
    const result = await readAppleLibrary("current", none);
    expect(result?.topTracks).toEqual(["Silly Love — 10cc"]);
    expect(result?.artistIds).toEqual({ "10cc": "123" });
  });

  it("keeps usable artist data if songs cannot be loaded", async () => {
    const { api } = kit();
    api.music.mockResolvedValue(response());
    const value = await readAppleLibrary("current", async () => ({ topArtists: ["10cc"] }));
    expect(value?.topArtists).toEqual(["10cc"]);
  });

  it("does not load a different Apple identity or accept foreign track data", async () => {
    const { api } = kit();
    expect(await readAppleLibrary("previous", async () => ({
      topArtists: ["10cc"], topTracks: ["Silly Love — 10cc"],
      trackImages: [{ ...song.attributes, title: "Silly Love", artist: "10cc", imageUrl: "", uri: "spotify:track:other" }],
    }))).toBeNull();
    expect(api.music).not.toHaveBeenCalled();
  });

  it("discards late credentials changed during an SDK read", async () => {
    const music = kit();
    music.api.music.mockImplementation(async () => {
      music.musicUserToken = "another";
      return response(song);
    });
    expect(await readAppleLibrary("current", none)).toBeNull();
  });

  it("returns a retryable result when all sources have no usable data", async () => {
    const { api } = kit();
    api.music.mockResolvedValue(response());
    expect(await readAppleLibrary("current", async () => ({ topArtists: [3] }))).toBeNull();
    expect(await readAppleLibrary("current", async () => { throw new Error(); })).toBeNull();
  });

  it("aborts a hung edge call and makes progress with browser results", async () => {
    vi.useFakeTimers();
    const { api } = kit();
    api.music.mockResolvedValue(response(song));
    const edge = vi.fn((_signal: AbortSignal) => stuck());
    const result = readAppleLibrary("current", edge);
    await vi.advanceTimersByTimeAsync(3500);
    expect(edge.mock.calls[0][0].aborted).toBe(true);
    expect((await result)?.topTracks).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("bounds a completely stalled import to under ten seconds", async () => {
    vi.useFakeTimers();
    kit().api.music.mockImplementation(stuck);
    const result = readAppleLibrary("current", stuck);
    await vi.advanceTimersByTimeAsync(9500);
    expect(await result).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
});
