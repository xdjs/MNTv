import { afterEach, expect, it, vi } from "vitest";
import { playbackRequest } from "./playback";

vi.mock("@/hooks/useAppleMusicToken", () => ({ fetchAppleDeveloperToken: async () => "test" }));
vi.mock("@/lib/appleStorefront", () => ({ readAppleStorefront: () => "us" }));
afterEach(() => vi.unstubAllGlobals());

const song = {
  id: "1753189852", type: "songs",
  attributes: { name: "Gogo Wyne", artistName: "LATASHÁ", albumName: "Gogo Wyne - Single", isrc: "USA2P2020314" },
  relationships: { artists: { data: [{ id: "1080037462", type: "artists" }] } },
};

const resolve = (record: typeof song) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ data: [record] })));
  return playbackRequest({
    uri: "apple:song:" + record.id, title: record.attributes.name, album: record.attributes.albumName,
    artist: record.attributes.artistName,
  }, new AbortController().signal, async () => null);
};

it("binds the reviewed Apple recording to its verified artist without trusting similar names", async () => {
  expect(await resolve(song)).toEqual({
    credit: { name: "LATASHÁ", provider: "spotify", id: "2lW1SPnxy7JqGV84TcSINi" },
    track: "Gogo Wyne", album: "Gogo Wyne - Single",
  });
  expect(await resolve({ ...song, id: "1753189853" })).toBeUndefined();
  expect(await resolve({ ...song, attributes: { ...song.attributes, isrc: "OTHER" } })).toBeUndefined();
  expect(await resolve({ ...song, attributes: { ...song.attributes, artistName: "LATASHA" } })).toBeUndefined();
  expect(await resolve({ ...song, relationships: { artists: { data: [{ id: "442727466", type: "artists" }] } } })).toBeUndefined();
  expect(await resolve({ ...song, relationships: { artists: { data: Array(2).fill(song.relationships.artists.data[0]) } } })).toBeUndefined();
});
