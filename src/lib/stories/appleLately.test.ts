import { afterEach, beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ request: vi.fn(), read: vi.fn(), follow: vi.fn(), submit: vi.fn() }));
vi.mock("./followEmptyFeed", () => ({ followEmptyFeed: m.follow }));
vi.mock("./requestArtistCoverage", () => ({ requestArtistCoverage: m.submit }));
vi.mock("./playback", () => ({ playbackRequest: m.request }));
vi.mock("./reader", () => ({ readStories: m.read }));
vi.mock("@/hooks/useAppleMusicToken", () => ({ fetchAppleDeveloperToken: async () => "dev" }));
vi.mock("@/lib/appleStorefront", () => ({ readAppleStorefront: () => "us" }));
const { appleLately, appleRelease, forgetAsked } = await import("./appleLately");

const signal = new AbortController().signal;
const day = 86400_000, now = Date.parse("2026-12-20T12:00:00Z");
const album = (over: object = {}) => ({ id: "900", attributes: {
  name: "IKEBE 3000 - Single", artistName: "Blaqbonez & Asake", releaseDate: "2026-12-01", isSingle: true,
  url: "https://music.apple.com/us/album/900", artwork: { url: "https://img.example/{w}x{h}.jpg" }, ...over } });

it("writes a collab card when the release credits someone else, and a release card when it does not", () => {
  expect(appleRelease("Asake", album(), now)).toMatchObject({
    kind: "collab", headline: 'Asake teamed up with Blaqbonez on "IKEBE 3000"',
    song: { uri: "apple:album:900", title: "IKEBE 3000" }, imageUrl: "https://img.example/800x800.jpg",
  });
  const solo = appleRelease("BNXN", album({ name: "Still In Charge", artistName: "BNXN", isSingle: false }), now);
  expect(solo).toMatchObject({ kind: "new-release", headline: 'BNXN released a new album: "Still In Charge"' });
  expect(solo?.text).toMatch(/^Dropped this month\./);
});

it("leaves out a release older than 90 days, undated, or dated in the future", () => {
  expect(appleRelease("Asake", album({ releaseDate: new Date(now - 91 * day).toISOString() }), now)).toBeUndefined();
  expect(appleRelease("Asake", album({ releaseDate: undefined }), now)).toBeUndefined();
  expect(appleRelease("Asake", album({ releaseDate: new Date(now + 2 * day).toISOString() }), now)).toBeUndefined();
});

const artist = (id: string, name: string, release?: object) => ({ data: [{ id, attributes: { name }, views: {
  "latest-release": { data: release ? [release] : [] },
  "top-songs": { data: [{ id: "5" + id, attributes: { name: "Top Song", artistName: name } }] },
} }] });

beforeEach(() => {
  vi.useFakeTimers({ now, toFake: ["Date"] });
  m.request.mockReset().mockImplementation(async (track: { artist: string }) =>
    ({ credit: { provider: "spotify", id: "x", name: track.artist } }));
  m.read.mockReset().mockResolvedValue({ stories: [] });
  m.follow.mockReset().mockResolvedValue(undefined);
  forgetAsked();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it("finds the artists behind the listener's albums, with a release and saved stories, in order", async () => {
  const fetch = vi.fn(async (url: string) => {
    if (url.includes("/albums?ids=11,12")) return Response.json({ data: [
      { id: "12", relationships: { artists: { data: [{ id: "2" }] } } },
      { id: "11", relationships: { artists: { data: [{ id: "1" }] } } },
    ] });
    if (url.includes("/artists/1?")) return Response.json(artist("1", "Asake", album()));
    if (url.includes("/artists/2?")) return Response.json(artist("2", "Kygo"));
    return Response.json({ data: [] });
  });
  vi.stubGlobal("fetch", fetch);
  m.read.mockImplementation(async ({ credit }: { credit: { name: string } }) =>
    ({ stories: credit.name === "Kygo" ? [{ id: "s1", imageUrl: "https://img.example/a.jpg" }] : [] }));
  const progress = vi.fn();
  const songs = [
    { title: "Lungu Boy", subtitle: "Asake", uri: "apple:album:11" },
    { title: "Kids in Love", subtitle: "Kygo", uri: "apple:album:12" },
    { title: "A playlist", subtitle: "", uri: "apple:playlist:pl.1" },
  ];
  const artists = await appleLately(songs, signal, progress);
  expect(artists.map(a => [a.name, a.release?.kind, a.stories.length])).toEqual([["Asake", "collab", 0], ["Kygo", undefined, 1]]);
  expect(artists[1].song.uri).toBe("apple:song:52");
  expect(m.read.mock.calls[0][0]).toEqual({ credit: expect.objectContaining({ provider: "spotify" }) });
  expect(progress).toHaveBeenLastCalledWith(expect.objectContaining({ done: 2, total: 2 }));
  expect(m.follow).not.toHaveBeenCalled();
});

it("researches first stories for at most three artists a launch, and shows them as they arrive", async () => {
  const five = ["1", "2", "3", "4", "5"];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.includes("/albums?")) return Response.json({ data: five.map(id =>
      ({ id: "1" + id, relationships: { artists: { data: [{ id }] } } })) });
    const id = /\/artists\/(\d+)\?/.exec(url)?.[1] ?? "";
    return Response.json(artist(id, "Artist " + id));
  }));
  m.read.mockImplementation(async ({ credit, track }: { credit: { name: string }; track?: string }) => track
    ? { stories: [], generating: false, gap: { artistId: credit.name } } : { stories: [] });
  m.follow.mockImplementation(async (feed, _signal, apply) => {
    if (feed.gap.artistId === "Artist 1") apply({ stories: [{ id: "new", imageUrl: "https://img.example/n.jpg" }] });
  });
  const songs = five.map(id => ({ title: "Album", subtitle: "Artist " + id, uri: "apple:album:1" + id }));
  const artists = await appleLately(songs, signal, undefined, true);
  expect(m.follow).toHaveBeenCalledTimes(3);
  expect(m.follow.mock.calls.every(call => call[4] === m.submit)).toBe(true);
  expect(artists.map(a => [a.name, a.stories.length])).toEqual([["Artist 1", 1]]);
  // The same launch never asks again, but joins a job that is already writing.
  m.follow.mockClear();
  m.read.mockImplementation(async ({ credit, track }: { credit: { name: string }; track?: string }) => track
    ? { stories: [], generating: credit.name === "Artist 5", gap: { artistId: credit.name } } : { stories: [] });
  await appleLately(songs, signal, undefined, true);
  expect(m.follow.mock.calls.map(call => [call[0].gap.artistId, call[4]])).toEqual([["Artist 5", undefined]]);
});

it("never shows or researches another artist's stories when the top song is someone else's collab", async () => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => url.includes("/albums?")
    ? Response.json({ data: [{ id: "11", relationships: { artists: { data: [{ id: "1" }] } } }] })
    : Response.json({ data: [{ id: "1", attributes: { name: "Marshmello" }, views: {
      "latest-release": { data: [album({ name: "Solo", artistName: "Marshmello" })] },
      "top-songs": { data: [
        { id: "71", attributes: { name: "Harley Quinn", artistName: "Fuerza Regida & Marshmello" } },
        { id: "72", attributes: { name: "Alone", artistName: "Marshmello" } },
      ] },
    } }] })));
  m.request.mockImplementation(async (track: { uri: string }) => ({ credit: {
    provider: "spotify", id: "x", name: track.uri.endsWith(":71") ? "Fuerza Regida" : "Marshmello" } }));
  m.read.mockImplementation(async ({ credit }: { credit: { name: string } }) =>
    ({ stories: [{ id: credit.name, imageUrl: "https://img.example/a.jpg" }] }));
  const [artist] = await appleLately([{ title: "Joytime", subtitle: "Marshmello", uri: "apple:album:11" }], signal, undefined, true);
  expect(artist.stories.map(story => story.id)).toEqual(["Marshmello"]);
  expect(artist.song.title).toBe("Alone");
  // Only a collab credited to someone else: the release card stays, with no stories and no research.
  m.request.mockImplementation(async () => ({ credit: { provider: "spotify", id: "x", name: "Fuerza Regida" } }));
  const [only] = await appleLately([{ title: "Joytime", subtitle: "Marshmello", uri: "apple:album:11" }], signal, undefined, true);
  expect(only.stories).toEqual([]);
  expect(m.follow).not.toHaveBeenCalled();
});

it("leaves out an artist with neither a recent release nor a saved story", async () => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => url.includes("/albums?")
    ? Response.json({ data: [{ id: "11", relationships: { artists: { data: [{ id: "1" }] } } }] })
    : Response.json(artist("1", "Kodo"))));
  expect(await appleLately([{ title: "New World", subtitle: "Kodo", uri: "apple:album:11" }], signal)).toEqual([]);
});
