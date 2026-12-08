import { describe, it, expect } from "vitest";
import { mentionedArtists } from "../../supabase/functions/_shared/mentionedArtists";

const copy = "DERBY discovered the music of Frank Ocean at fifteen. Pitchfork later placed DERBY alongside Frank Ocean and Kevin Abstract.";

describe("mentionedArtists", () => {
  it("keeps names the nugget actually prints, as printed", () => {
    expect(mentionedArtists(["frank ocean", "Kevin Abstract"], copy, ["DERBY"])).toEqual(["Frank Ocean", "Kevin Abstract"]);
  });
  it("drops the playing artist and names not in the copy", () => {
    expect(mentionedArtists(["DERBY", "Mk.gee", "Frank Ocean"], copy, ["DERBY"])).toEqual(["Frank Ocean"]);
  });
  it("ignores junk and duplicates, and caps at three", () => {
    const many = "A1 Band, B2 Band, C3 Band and D4 Band played.";
    expect(mentionedArtists(["A1 Band", "a1 band", 7, "", "B2 Band", "C3 Band", "D4 Band"], many, [])).toEqual(["A1 Band", "B2 Band", "C3 Band"]);
    expect(mentionedArtists(undefined, copy, [])).toEqual([]);
  });
  it("matches whole words only", () => {
    expect(mentionedArtists(["Ocean"], "Frank Oceanic waves", [])).toEqual([]);
  });
});
