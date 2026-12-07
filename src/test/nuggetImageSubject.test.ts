import { describe, it, expect } from "vitest";
import { isSubjectImageQuery } from "../../supabase/functions/_shared/nuggetImageSubject";

describe("isSubjectImageQuery", () => {
  it.each(["Tottenham House", "Colin Greenwood", "Spike Stent", "Millennia Ensemble", "Gibson SG"])(
    "treats %s as a specific subject",
    (q) => expect(isSubjectImageQuery(q, "Radiohead")).toBe(true),
  );

  it.each(["Radiohead", "radiohead", "The Radiohead", "Radiohead musician", "Radiohead band", "  Radiohead  "])(
    "treats %j as the artist itself",
    (q) => expect(isSubjectImageQuery(q, "Radiohead")).toBe(false),
  );

  it.each([undefined, null, "", "  ", "N/A", "none", "omit", "x"])("rejects empty or placeholder %j", (q) => {
    expect(isSubjectImageQuery(q, "Radiohead")).toBe(false);
  });

  it("ignores accents and punctuation when comparing to the artist", () => {
    expect(isSubjectImageQuery("Beyonce", "Beyoncé")).toBe(false);
    expect(isSubjectImageQuery("Sigur Ros musician", "Sigur Rós")).toBe(false);
  });

  it("keeps a band member even when the name contains the artist's surname", () => {
    expect(isSubjectImageQuery("Jonny Greenwood", "Radiohead")).toBe(true);
  });
});
