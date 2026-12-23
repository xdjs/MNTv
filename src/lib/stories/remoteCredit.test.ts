import { afterEach, expect, it, vi } from "vitest";
import { playbackRequest } from "./playback";

const remote = vi.hoisted(() => ({ getTrackCredit: vi.fn() }));
vi.mock("@/lib/native/spotifyRemote", () => ({ SpotifyRemote: remote, isNativeApp: () => true }));
const first = { name: "Lead", id: "L".repeat(22) };
const guest = { name: "Guest", id: "G".repeat(22) };
const id = "z".repeat(22);
const catalog = { id, type: "track", name: "Tonight", artists: [first, guest], album: { name: "The Album" } };
const track = { uri: "spotify:track:" + id, artist: first.name, title: catalog.name, album: catalog.album.name,
  spotifyCredit: { ...first, title: catalog.name, album: catalog.album.name, primaryOnly: true } };
const signal = new AbortController().signal;
const token = vi.fn(async () => null);
const credit = { provider: "spotify", ...first };
afterEach(() => {
  expect(token).not.toHaveBeenCalled();
  vi.resetAllMocks();
});

it("rechecks the active App Remote track and brings every verified credit into the song feed", async () => {
  remote.getTrackCredit.mockResolvedValue(catalog);
  expect(await playbackRequest(track, signal, token)).toEqual({ credit, track: track.title, album: track.album,
    song: id, others: [{ provider: "spotify", ...guest }] });
  expect(remote.getTrackCredit).toHaveBeenCalledWith({ uri: track.uri });
});

it("retains a read-only artist fallback when a full recording cannot be checked", async () => {
  remote.getTrackCredit.mockRejectedValueOnce(new Error("Disconnected"));
  expect(await playbackRequest(track, signal, token)).toEqual({ credit });
  for (const change of [{ id: "x".repeat(22) }, { artists: [guest] }, { name: "Tonight (Live)" },
    { album: { name: "Live" } }, { artists: [{ ...first, name: "Someone else" }] }]) {
    remote.getTrackCredit.mockResolvedValueOnce({ ...catalog, ...change });
    expect(await playbackRequest(track, signal, token)).toEqual({ credit });
  }
});

it("drops the old result after a skip and rejects an untrusted route", async () => {
  const controller = new AbortController();
  remote.getTrackCredit.mockImplementationOnce(async () => {
    controller.abort();
    return catalog;
  });
  expect(await playbackRequest(track, controller.signal, token)).toBeUndefined();
  expect(await playbackRequest({ ...track, title: "Another" }, signal, token)).toBeUndefined();
  expect(await playbackRequest({ ...track, uri: "spotify:track:../../other" }, signal, token)).toBeUndefined();
  expect(remote.getTrackCredit).toHaveBeenCalledTimes(1);
});
