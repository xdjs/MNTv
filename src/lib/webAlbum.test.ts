import { describe, expect, it } from "vitest";
import { webAlbum } from "./webAlbum";

describe.each(["apple", "spotify"] as const)("web album %s", service => {
  const album = { name: "One", imageUrl: "https://example.org/art.jpg" };
  const tracks = [1, 2, 3].map(i => ({
    title: i === 1 ? "Opener" : "Same title", artist: "Band",
    uri: service === "apple" ? "apple:song:" + i : "spotify:track:" + String(i).padStart(22, "0"),
  }));
  it("uses the selected edition and recording order through Next, end and Previous", () => {
    const queue = webAlbum(service, album, tracks, tracks[1]);
    expect(queue?.current.trackUri).toBe(tracks[1].uri);
    expect(queue?.current.route).toContain(encodeURIComponent(album.imageUrl));
    const next = queue?.step(tracks[1].uri, 1);
    expect(next?.current.trackUri).toBe(tracks[2].uri);
    expect(next?.step(tracks[2].uri, 1)).toBeUndefined();
    expect(next?.step(tracks[2].uri, -1)?.current.trackUri).toBe(tracks[1].uri);
    expect(next?.step(tracks[1].uri, -1)).toBeUndefined();
  });

  it("does not mix providers or let a late skip take over a new selection", () => {
    const broken = [tracks[0], { ...tracks[1], uri: "spotify:episode:12" }, tracks[2]];
    const queue = webAlbum(service, album, broken, broken[0]);
    expect(queue?.step(tracks[0].uri, 1)?.current.trackUri).toBe(tracks[2].uri);
    expect(queue?.step("apple:song:5777", 1)).toBeUndefined();
    expect(webAlbum(service, album, broken, broken[1])).toBeUndefined();
  });
});
