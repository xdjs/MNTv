import { describe, it, expect } from "vitest";
import { appleNowPlayingTrack } from "@/lib/engines/appleNowPlayingTrack";

describe("appleNowPlayingTrack", () => {
  it("maps a MusicKit item to the player's now-playing track with sized artwork", () => {
    const track = appleNowPlayingTrack({
      id: "1097861842",
      type: "song",
      attributes: {
        name: "No Surprises",
        artistName: "Radiohead",
        albumName: "OK Computer",
        artwork: { url: "https://is1-ssl.mzstatic.com/image/thumb/x/{w}x{h}bb.jpg" },
      },
    });
    expect(track).toEqual({
      title: "No Surprises",
      artist: "Radiohead",
      album: "OK Computer",
      albumArtUrl: "https://is1-ssl.mzstatic.com/image/thumb/x/640x640bb.jpg",
      spotifyUri: "apple:song:1097861842",
      spotifyAlbumUri: "",
    });
  });

  it("returns null when nothing is playing", () => {
    expect(appleNowPlayingTrack(null)).toBeNull();
    expect(appleNowPlayingTrack(undefined)).toBeNull();
  });

  it("leaves albumArtUrl empty when the item has no artwork", () => {
    const track = appleNowPlayingTrack({ id: "1", type: "song", attributes: { name: "A", artistName: "B" } });
    expect(track?.albumArtUrl).toBe("");
  });
});
