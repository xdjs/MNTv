import { describe, it, expect } from "vitest";
import { splitArtistMentions } from "@/lib/splitArtistMentions";

describe("splitArtistMentions", () => {
  it("marks each mention of a linked artist", () => {
    expect(splitArtistMentions("Frank Ocean's Blonde shaped DERBY; Frank Ocean again.", ["Frank Ocean"])).toEqual([
      { text: "Frank Ocean", artist: "Frank Ocean" },
      { text: "'s Blonde shaped DERBY; " },
      { text: "Frank Ocean", artist: "Frank Ocean" },
      { text: " again." },
    ]);
  });
  it("prefers the longer name when two overlap", () => {
    expect(splitArtistMentions("Simon & Garfunkel toured", ["Simon", "Simon & Garfunkel"])).toEqual([
      { text: "Simon & Garfunkel", artist: "Simon & Garfunkel" },
      { text: " toured" },
    ]);
  });
  it("returns the text whole when there is nothing to link", () => {
    expect(splitArtistMentions("No names here", [])).toEqual([{ text: "No names here" }]);
    expect(splitArtistMentions("Oceanic", ["Ocean"])).toEqual([{ text: "Oceanic" }]);
  });
});
