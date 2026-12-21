import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ request: vi.fn(), read: vi.fn() }));
vi.mock("./playback", () => ({ playbackRequest: m.request }));
vi.mock("./reader", () => ({ readStories: m.read }));
const { homeStories } = await import("./homeStories");

const signal = new AbortController().signal;
const song = (subtitle: string, uri = "spotify:track:" + subtitle.length) => ({ title: "Song", subtitle, uri });
const story = (id: string, imageUrl: string | undefined = "https://img.example/a.jpg") => ({ id, imageUrl });

beforeEach(() => {
  m.request.mockReset().mockImplementation(async (track: { artist: string }) =>
    ({ credit: { provider: "spotify", id: "x", name: track.artist }, track: "Song" }));
  m.read.mockReset().mockResolvedValue({ stories: [story("1")], generating: false });
});

it("reads saved artist stories for each artist once, in the music app's order", async () => {
  const artists = await homeStories([song("Kygo"), song("Kygo", "spotify:track:9"), song("Sade")], signal);
  expect(artists.map(a => a.name)).toEqual(["Kygo", "Sade"]);
  expect(m.read).toHaveBeenCalledTimes(2);
  // The artist's feed, never a track query: a track query could report a gap to research.
  expect(m.read.mock.calls[0][0]).toEqual({ credit: { provider: "spotify", id: "x", name: "Kygo" } });
});

it("leaves out playlists, unmatched songs, artists with no stories and stories with no photo", async () => {
  m.request.mockImplementation(async (track: { artist: string }) =>
    track.artist === "Nobody" ? undefined : { credit: { provider: "spotify", id: "x", name: track.artist } });
  m.read.mockImplementation(async ({ credit }: { credit: { name: string } }) =>
    ({ stories: credit.name === "Empty" ? [] : credit.name === "Plain" ? [story("2", "")] : [story("1")] }));
  const artists = await homeStories([
    song("Mix", "apple:playlist:1"), song("Nobody"), song("Empty"), song("Plain"), song("Kygo"),
  ], signal);
  expect(artists.map(a => a.name)).toEqual(["Kygo"]);
});

it("keeps the other artists when one read fails", async () => {
  m.read.mockRejectedValueOnce(new Error("down"));
  expect((await homeStories([song("Kygo"), song("Sade")], signal)).map(a => a.name)).toEqual(["Sade"]);
});
