import { describe, it, expect } from "vitest";
import { splitAppleCredit } from "../../supabase/functions/_shared/creditedArtists";

describe("splitAppleCredit", () => {
  it("splits an Apple collab credit, primary first", () => {
    expect(splitAppleCredit("Pete Rango & jnthn", "Pete Rango")).toEqual(["Pete Rango", "jnthn"]);
  });
  it("handles the primary artist appearing second", () => {
    expect(splitAppleCredit("jnthn, Ty Symph & Pete Rango", "Pete Rango")).toEqual(["Pete Rango", "jnthn", "Ty Symph"]);
  });
  it("never splits an artist whose own name contains an ampersand", () => {
    expect(splitAppleCredit("Simon & Garfunkel", "Simon & Garfunkel")).toEqual(["Simon & Garfunkel"]);
  });
  it("falls back to the primary artist when the credit is missing", () => {
    expect(splitAppleCredit(undefined, "Pete Rango")).toEqual(["Pete Rango"]);
  });
});
