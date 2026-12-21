import { afterEach, beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ request: vi.fn(), read: vi.fn() }));
vi.mock("./playback", () => ({ playbackRequest: m.request }));
vi.mock("./reader", () => ({ readStories: m.read }));
vi.mock("@/hooks/useAppleMusicToken", () => ({ fetchAppleDeveloperToken: async () => "dev" }));
vi.mock("@/lib/appleStorefront", () => ({ readAppleStorefront: () => "us" }));
const { appleLately, appleRelease } = await import("./appleLately");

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
});

it("leaves out an artist with neither a recent release nor a saved story", async () => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => url.includes("/albums?")
    ? Response.json({ data: [{ id: "11", relationships: { artists: { data: [{ id: "1" }] } } }] })
    : Response.json(artist("1", "Kodo"))));
  expect(await appleLately([{ title: "New World", subtitle: "Kodo", uri: "apple:album:11" }], signal)).toEqual([]);
});
