import { expect, it } from "vitest";
import { appleFollow, appleFollowAlbum, noteBrowsedPath } from "./applePlayFollow";

it("follows a song with the album it was picked from, by that album's Apple Music ID", () => {
  noteBrowsedPath("/album/apple::1440833098::Tenology::159260351");
  noteBrowsedPath("/listen/apple::1"); // the player page is not somewhere the listener browsed
  expect([appleFollow(), appleFollowAlbum()]).toEqual(["album", "1440833098"]);
  noteBrowsedPath("/album/spotify::4aawyAB9vmqN3uQ7FjRGTy::Sheet%20Music");
  expect([appleFollow(), appleFollowAlbum()]).toEqual(["album", ""]);
  noteBrowsedPath("/artist/apple::159260351::10cc");
  expect([appleFollow(), appleFollowAlbum()]).toEqual(["artist", ""]);
  noteBrowsedPath("/browse");
  expect([appleFollow(), appleFollowAlbum()]).toEqual(["similar", ""]);
});
