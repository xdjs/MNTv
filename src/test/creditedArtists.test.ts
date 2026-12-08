import { describe, it, expect } from "vitest";
import { splitAppleCredit } from "../../supabase/functions/_shared/creditedArtists";

describe("splitAppleCredit", () => {
  it("splits an Apple collab credit in Apple's order", () => {
    expect(splitAppleCredit("Pete Rango & jnthn", "Pete Rango")).toEqual(["Pete Rango", "jnthn"]);
  });
  it("keeps Apple's order whichever artist's page the song came from, so both pages share one song identity", () => {
    expect(splitAppleCredit("jnthn & Pete Rango", "Pete Rango")).toEqual(["jnthn", "Pete Rango"]);
    expect(splitAppleCredit("jnthn & Pete Rango", "jnthn")).toEqual(["jnthn", "Pete Rango"]);
    expect(splitAppleCredit("jnthn, Ty Symph & Pete Rango", "Pete Rango")).toEqual(["jnthn", "Ty Symph", "Pete Rango"]);
  });
  it("never splits an artist whose own name contains an ampersand", () => {
    expect(splitAppleCredit("Simon & Garfunkel", "Simon & Garfunkel")).toEqual(["Simon & Garfunkel"]);
    expect(splitAppleCredit("Simon & Garfunkel & Pete Rango", "Simon & Garfunkel")).toEqual(["Simon & Garfunkel", "Pete Rango"]);
  });
  it("falls back to the page's artist when the credit is missing or doesn't name them", () => {
    expect(splitAppleCredit(undefined, "Pete Rango")).toEqual(["Pete Rango"]);
    expect(splitAppleCredit("Someone Else", "Pete Rango")).toEqual(["Pete Rango"]);
  });
});
