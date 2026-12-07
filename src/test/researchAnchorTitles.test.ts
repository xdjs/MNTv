import { describe, it, expect } from "vitest";
import { researchAnchorTitles } from "../../supabase/functions/_shared/researchAnchorTitles";

describe("researchAnchorTitles", () => {
  it("puts titles distinctive enough to prove identity first, without edition suffixes", () => {
    expect(researchAnchorTitles(["Creep", "Let Down", "No Surprises", "Hail to the Thief (Live Recordings 2003-2009)", "Paranoid Android - Remastered 2009"], "Radiohead"))
      .toEqual(["No Surprises", "Hail to the Thief", "Paranoid Android", "Creep", "Let Down"]);
  });

  it("drops duplicates, blanks and the artist's own name", () => {
    expect(researchAnchorTitles(["Tinashe", "Nasty", "Nasty (Sped Up)", "  "], "Tinashe")).toEqual(["Nasty"]);
  });

  it("returns an empty list when there are no titles", () => {
    expect(researchAnchorTitles([], "Radiohead")).toEqual([]);
  });
});
