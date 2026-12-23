import { expect, it } from "vitest";
import { reportedRoute } from "./reportedRoute";
import { listenMetadata } from "./stories/listenMetadata";

it("keeps the provider URI and carries the full billing without splitting names on commas", () => {
  const uri = "spotify:track:" + "a".repeat(22);
  const link = new URL(reportedRoute({
    artist: "Earth, Wind & Fire, Guest", artistNames: ["Earth, Wind & Fire", "Guest"],
    title: "Single", album: "Album", spotifyUri: uri, albumArtUrl: "https://example.com/cover.jpg",
  }), "https://example.com");
  expect(listenMetadata(link.pathname.slice(8))).toEqual({
    artist: "Earth, Wind & Fire", title: "Single", album: "Album", trackUri: uri,
  });
  expect(link.searchParams.getAll("collaborator")).toEqual(["Guest"]);
  expect(link.searchParams.get("art")).toBe("https://example.com/cover.jpg");
});

it("keeps a MusicKit artist line intact", () => {
  const path = reportedRoute({ artist: "A & B", title: "Two", album: "Album", spotifyUri: "apple:song:2" });
  expect(listenMetadata(path.slice(8))).toMatchObject({ artist: "A & B", trackUri: "apple:song:2" });
});
