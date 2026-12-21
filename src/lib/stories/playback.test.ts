import { afterEach, expect, it, vi } from "vitest";
import { playbackRequest } from "./playback";
import { stagingTracks } from "./stagingCatalog";
import { listenMetadata } from "./listenMetadata";

const signal = new AbortController().signal;
const token = async () => null;

afterEach(() => vi.unstubAllGlobals());

it("maps the reviewed recordings to the same artist and song, keeping both providers playable", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const apple = stagingTracks(true);
  const spotify = stagingTracks(false);
  expect(apple.length).toBeGreaterThan(2);
  for (const [i, a] of apple.entries()) {
    const s = spotify[i];
    expect((await playbackRequest(a, signal, token))?.credit).toEqual(s.credit);
    expect((await playbackRequest(s, signal, token))?.track).toEqual(a.title);
    expect(listenMetadata(decodeURIComponent(a.href.split("?")[0].slice(8)))?.trackUri).toBe(a.uri);
    expect(await playbackRequest({ ...s, artistId: "b".repeat(22) }, signal, token)).toBeUndefined();
    expect(await playbackRequest({ ...a, artist: "Someone else" }, signal, token)).toBeUndefined();
    expect(await playbackRequest({ ...a, title: a.title + " (Live)" }, signal, token)).toBeUndefined();
  }
  expect(fetch).not.toHaveBeenCalled();
});

it("requires the exact catalog recording and an unambiguous, consistent artist credit", async () => {
  const id = "z".repeat(22), artist = { name: "Test Artist", id: "q".repeat(22) };
  const input = { uri: "spotify:track:" + id, title: "Song", artist: artist.name, album: "Album" };
  const track = { type: "track", id, name: input.title, album: { name: input.album }, artists: [artist] };
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  for (const response of [
    { ...track, id: "w".repeat(22) }, { ...track, artists: [] },
    { ...track, name: "Another song" }, { ...track, album: { name: "Other" } },
  ]) {
    fetch.mockResolvedValueOnce(Response.json(response));
    expect(await playbackRequest(input, signal, async () => "test")).toBeUndefined();
  }
  fetch.mockResolvedValueOnce(Response.json(track));
  expect(await playbackRequest(input, signal, async () => "test")).toMatchObject({
    credit: { provider: "spotify", id: artist.id }, track: input.title, album: input.album,
  });
  expect(await playbackRequest({ ...input, artistId: artist.id }, signal, token)).toBeUndefined();
  expect(await playbackRequest({ ...input, uri: "spotify:track:../" }, signal, token)).toBeUndefined();
  expect(await playbackRequest({ ...input, spotifyCredit: { ...artist, title: "Another", album: "Album" } }, signal, token)).toBeUndefined();
  expect(fetch).toHaveBeenCalledTimes(5);
});

it("allows only the confirmed artist feed for a Spotify App Remote primary credit", async () => {
  const song = { uri: "spotify:track:" + "a".repeat(22), title: "Humming", artist: "Turnover", album: "Peripheral Vision" };
  const credit = { name: song.artist, id: "0gLjJuczGWhqKVMmVpIT52", title: song.title, album: song.album, primaryOnly: true };
  const read = (spotifyCredit: typeof credit) => playbackRequest({ ...song, spotifyCredit }, signal, token);
  expect(await read(credit)).toEqual({ credit: { provider: "spotify", id: credit.id, name: song.artist } });
  expect(await read({ ...credit, name: "Another artist" })).toBeUndefined();
  expect(await read({ ...credit, title: "Humming (Live)" })).toBeUndefined();
  expect(await read({ ...credit, id: "invalid" })).toBeUndefined();
  expect(await playbackRequest({ ...song, artistId: "x".repeat(22), spotifyCredit: credit }, signal, token)).toBeUndefined();
});

it("gives a Spotify song with several artists to the first one, from any of their pages", async () => {
  const id = "z".repeat(22), first = { name: "Drake", id: "q".repeat(22) }, guest = { name: "Future", id: "r".repeat(22) };
  const input = { uri: "spotify:track:" + id, title: "Song", artist: first.name, album: "Album" };
  const track = { type: "track", id, name: input.title, album: { name: input.album }, artists: [first, guest] };
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(track)));
  const read = (change: object) => playbackRequest({ ...input, ...change }, signal, async () => "test");
  // The others on the song ride along, with the song itself, so their stories can join.
  const expected = {
    credit: { provider: "spotify", ...first }, track: "Song", album: "Album",
    others: [{ provider: "spotify", ...guest }], song: id,
  };
  expect(await read({})).toEqual(expected);
  expect(await read({ artistId: first.id })).toEqual(expected);
  expect(await read({ artist: guest.name, artistId: guest.id })).toEqual(expected);
  expect(await read({ artist: "Futures" })).toBeUndefined();
  expect(await read({ artist: "Drake, Future" })).toBeUndefined();
  expect(await read({ artistId: "x".repeat(22) })).toBeUndefined();
});
