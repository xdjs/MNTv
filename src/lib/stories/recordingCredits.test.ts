import { afterEach, expect, it, vi } from "vitest";
import { playbackRequest } from "./playback";
import { recordingArtists } from "./recordingArtists";
import { spotifyRecordingArtist } from "./spotifyRecordingArtist";

vi.mock("@/hooks/useAppleMusicToken", () => ({ fetchAppleDeveloperToken: async () => "test" }));
vi.mock("@/lib/appleStorefront", () => ({ readAppleStorefront: () => "us" }));
vi.mock("./spotifyRecordingArtist", () => ({ spotifyRecordingArtist: vi.fn() }));
vi.mock("./recordingArtists", () => ({ recordingArtists: vi.fn() }));
const lookup = vi.mocked(spotifyRecordingArtist);
// Music Nerd's own answer. Unset, it can't say, and the recording is looked up on Spotify.
const known = vi.mocked(recordingArtists);
afterEach(() => {
  vi.unstubAllGlobals();
  lookup.mockReset();
  known.mockReset();
});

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
    // The recording's code goes along, so the song can be checked and researched.
    track: "Gogo Wyne", album: "Gogo Wyne - Single", song: "USA2P2020314",
  });
  expect(known).not.toHaveBeenCalled();
  expect(await resolve({ ...song, id: "1753189853" })).toBeUndefined();
  expect(await resolve({ ...song, attributes: { ...song.attributes, isrc: "OTHER" } })).toBeUndefined();
  expect(await resolve({ ...song, attributes: { ...song.attributes, artistName: "LATASHA" } })).toBeUndefined();
  expect(await resolve({ ...song, relationships: { artists: { data: [{ id: "442727466", type: "artists" }] } } })).toBeUndefined();
  expect(await resolve({ ...song, relationships: { artists: { data: Array(2).fill(song.relationships.artists.data[0]) } } })).toBeUndefined();
});

const untitled = {
  id: "1440756421", type: "songs",
  attributes: { name: "Untitled (How Does It Feel)", artistName: "D'Angelo", albumName: "Voodoo", isrc: "USVI20000529" },
  relationships: { artists: { data: [{ id: "92091", type: "artists" }] } },
};

it("matches any Apple Music song to the one Spotify artist credited on the same recording", async () => {
  lookup.mockResolvedValue({ id: "336vr2M3Va0FjyvB55lJEd", name: "D'Angelo" });
  expect(await resolve(untitled)).toEqual({
    credit: { name: "D'Angelo", provider: "spotify", id: "336vr2M3Va0FjyvB55lJEd" },
    track: "Untitled (How Does It Feel)", album: "Voodoo", song: "USVI20000529",
  });
  expect(lookup).toHaveBeenCalledWith("USVI20000529", expect.any(AbortSignal));
});

it("asks Music Nerd who made an Apple Music recording first, and never Spotify when it knows", async () => {
  known.mockResolvedValue({ provider: "deezer", id: "1234", name: "D'Angelo" });
  expect(await resolve(untitled)).toEqual({
    credit: { name: "D'Angelo", provider: "deezer", id: "1234" },
    // The recording's own code names the song: no Spotify track is needed.
    track: "Untitled (How Does It Feel)", album: "Voodoo", song: "USVI20000529",
  });
  expect(known).toHaveBeenCalledWith("USVI20000529",
    { artists: ["92091"], song: "1440756421", storefront: "us" }, expect.any(AbortSignal));
  expect(lookup).not.toHaveBeenCalled();
  // Its answer is still checked against the name Apple Music shows.
  known.mockResolvedValue({ provider: "deezer", id: "1234", name: "Another Artist" });
  expect(await resolve(untitled)).toBeUndefined();
  // It can't say, or the request fails: the same recording on Spotify is asked.
  lookup.mockResolvedValue({ id: "336vr2M3Va0FjyvB55lJEd", name: "D'Angelo" });
  known.mockRejectedValue(new Error("offline"));
  expect((await resolve(untitled))?.credit).toEqual({ name: "D'Angelo", provider: "spotify", id: "336vr2M3Va0FjyvB55lJEd" });
});

it("carries the other artists Music Nerd knows on the recording, only those Apple also names", async () => {
  const shared = {
    id: "1700000003", type: "songs",
    attributes: { name: "Before You Know It", artistName: "Kygo & Ava Max", albumName: "Single - Single", isrc: "QZES72300003" },
    relationships: { artists: { data: [{ id: "1500000003", type: "artists" }, { id: "1500000004", type: "artists" }] } },
  };
  known.mockResolvedValue({ provider: "deezer", id: "11", name: "Kygo", others: [
    { provider: "deezer", id: "22", name: "Ava Max" }, { provider: "spotify", id: "s".repeat(22), name: "Someone Unnamed" },
  ] });
  expect(await resolve(shared)).toEqual({
    credit: { provider: "deezer", id: "11", name: "Kygo" }, track: "Before You Know It", album: "Single",
    others: [{ provider: "deezer", id: "22", name: "Ava Max" }], song: "QZES72300003",
  });
});

it("drops Apple's single and EP suffix from the album it asks stories for", async () => {
  lookup.mockResolvedValue({ id: "336vr2M3Va0FjyvB55lJEd", name: "D'Angelo" });
  const single = { ...untitled, attributes: { ...untitled.attributes, albumName: "Untitled - Single" } };
  expect((await resolve(single))?.album).toBe("Untitled");
});

it("leaves an Apple Music song unmatched when the recording's Spotify credit is missing or differs", async () => {
  lookup.mockResolvedValue(undefined);
  expect(await resolve(untitled)).toBeUndefined();
  lookup.mockResolvedValue({ id: "336vr2M3Va0FjyvB55lJEd", name: "Another Artist" });
  expect(await resolve(untitled)).toBeUndefined();
  lookup.mockResolvedValue({ id: "not-an-id", name: "D'Angelo" });
  expect(await resolve(untitled)).toBeUndefined();
  lookup.mockClear();
  expect(await resolve({ ...untitled, attributes: { ...untitled.attributes, isrc: undefined as never } })).toBeUndefined();
  expect(lookup).not.toHaveBeenCalled();
});

it("matches a song credited to an artist and their band to the artist", async () => {
  const kiss = {
    id: "214145442", type: "songs",
    attributes: { name: "Kiss", artistName: "Prince & The Revolution", albumName: "Parade", isrc: "USWB19901576" },
    relationships: { artists: { data: [{ id: "155814", type: "artists" }, { id: "5880321", type: "artists" }] } },
  };
  const prince = { id: "5a2EaR3hamoenG9rDuVn8j", name: "Prince" };
  lookup.mockResolvedValue(prince);
  expect(await resolve(kiss)).toEqual({
    credit: { provider: "spotify", ...prince }, track: "Kiss", album: "Parade", song: "USWB19901576",
  });
  for (const artistName of ["Prince, The Revolution", "Prince feat. Sheila E.", "Prince and The New Power Generation",
    "The Revolution & Prince", "Sheila E. x Prince", "Sheila E., Prince & The Revolution"]) {
    expect((await resolve({ ...kiss, attributes: { ...kiss.attributes, artistName } }))?.credit.id).toBe(prince.id);
  }
  for (const artistName of ["Princess Nokia", "Prince's Friends", "The Princes & The Revolution"]) {
    expect(await resolve({ ...kiss, attributes: { ...kiss.attributes, artistName } })).toBeUndefined();
  }
});

it("matches a shared Apple song opened from one of its artists' pages", async () => {
  const shared = {
    id: "1700000001", type: "songs",
    attributes: { name: "Better", artistName: "Ty Symph & Pete Rango", albumName: "Better - Single", isrc: "QZES72300001" },
    relationships: { artists: { data: [{ id: "1500000001", type: "artists" }, { id: "1500000002", type: "artists" }] } },
  };
  const first = { id: "5a2EaR3hamoenG9rDuVn8j", name: "Ty Symph" };
  lookup.mockResolvedValue(first);
  const read = (artist: string, artistId?: string) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ data: [shared] })));
    return playbackRequest({ uri: "apple:song:" + shared.id, title: "Better", album: "Better - Single", artist, artistId },
      new AbortController().signal, async () => null);
  };
  const expected = { credit: { provider: "spotify", ...first }, track: "Better", album: "Better", song: "QZES72300001" };
  expect(await read("Pete Rango", "1500000002")).toEqual(expected);
  expect(await read("Ty Symph")).toEqual(expected);
  expect(await read("Pete")).toBeUndefined();
  expect(await read("Pete Rango", "1500000009")).toBeUndefined();
});

it("carries the other artists Spotify credits on an Apple Music song, only those Apple also names", async () => {
  const shared = {
    id: "1700000002", type: "songs",
    attributes: { name: "Before You Know It (feat. Guest)", artistName: "Kygo & Ava Max", albumName: "Single - Single", isrc: "QZES72300002" },
    relationships: { artists: { data: [{ id: "1500000003", type: "artists" }, { id: "1500000004", type: "artists" }] } },
  };
  const kygo = { id: "5a2EaR3hamoenG9rDuVn8j", name: "Kygo" };
  const ava = { id: "a".repeat(22), name: "Ava Max" }, guest = { id: "g".repeat(22), name: "Guest" };
  const stranger = { id: "s".repeat(22), name: "Someone Unnamed" };
  lookup.mockResolvedValue({ ...kygo, track: "t".repeat(22), others: [ava, guest, stranger] });
  expect(await resolve(shared)).toEqual({
    credit: { provider: "spotify", ...kygo }, track: shared.attributes.name, album: "Single",
    others: [{ provider: "spotify", ...ava }, { provider: "spotify", ...guest }], song: "QZES72300002",
  });
  // One artist: nobody to share with. The song still goes, so it can be checked and researched.
  lookup.mockResolvedValue({ ...kygo, track: "t".repeat(22) });
  const solo = await resolve({ ...shared, attributes: { ...shared.attributes, artistName: "Kygo" } });
  expect(solo).not.toHaveProperty("others");
  expect(solo?.song).toBe("QZES72300002");
});

const solo = {
  id: "334186573", type: "songs",
  attributes: { name: "Sara Smile", artistName: "Daryl Hall & John Oates", albumName: "Do What You Want, Be What You Are", isrc: "USRC17500581" },
  relationships: { artists: { data: [{ id: "180586", type: "artists" }] } },
};
const duo = { provider: "deezer" as const, id: "3529", name: "Hall & Oates", soloSpotifyId: "77tT1kLj6mCWtFNqiOmP9H" };
const sameRecording = { id: duo.soloSpotifyId, track: "4DB4IOHzLFfwVK6ZyGQGYs", name: solo.attributes.artistName };

it("checks an alternate artist name against the same recording and exact saved artist ID", async () => {
  known.mockResolvedValue(duo);
  lookup.mockResolvedValue(sameRecording);
  expect(await resolve(solo)).toEqual({
    credit: { provider: "spotify", id: duo.soloSpotifyId, name: duo.name },
    track: solo.attributes.name, album: solo.attributes.albumName, song: solo.attributes.isrc,
  });
  expect(lookup).toHaveBeenCalledWith(solo.attributes.isrc, expect.any(AbortSignal));
});

it("never infers an alias from names, conflicting IDs, shared billing or an incomplete catalog answer", async () => {
  known.mockResolvedValue(duo);
  for (const reply of [undefined, { ...sameRecording, id: "x".repeat(22) }, { ...sameRecording, name: "Unrelated" },
    { ...sameRecording, track: undefined }, { ...sameRecording, others: [{ name: "Guest", id: "a".repeat(22) }] }]) {
    lookup.mockResolvedValue(reply);
    expect(await resolve(solo)).toBeUndefined();
  }
  lookup.mockResolvedValue(sameRecording);
  expect(await resolve({ ...solo, relationships: { artists: { data: [
    ...solo.relationships.artists.data, { id: "3529", type: "artists" },
  ] } } })).toBeUndefined();
  known.mockResolvedValue({ ...duo, others: [{ provider: "deezer", name: "Guest", id: "11" }] });
  expect(await resolve(solo)).toBeUndefined();
  known.mockResolvedValue({ ...duo, provider: "spotify", id: "b".repeat(22) });
  expect(await resolve(solo)).toBeUndefined();
  known.mockResolvedValue({ ...duo, soloSpotifyId: undefined });
  expect(await resolve(solo)).toBeUndefined();
  known.mockResolvedValue(duo);
  lookup.mockRejectedValue(new Error("offline"));
  expect(await resolve(solo)).toBeUndefined();
});
