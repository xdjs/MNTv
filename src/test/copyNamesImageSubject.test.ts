import { describe, it, expect } from "vitest";
import { copyNamesImageSubject } from "../../supabase/functions/_shared/copyNamesImageSubject";

describe("copyNamesImageSubject", () => {
  it("accepts a subject the nugget names", () => {
    expect(copyNamesImageSubject("Frank Ocean", "DERBY discovered the music of Frank Ocean at fifteen.")).toBe(true);
    expect(copyNamesImageSubject("XXXTentacion", "Pete Rango ran live sound for touring acts like XXXTentacion.")).toBe(true);
    expect(copyNamesImageSubject("Manhattan School of Music", "jnthn left the Manhattan School of Music.")).toBe(true);
  });
  it("ignores Wikipedia disambiguation and generic suffixes", () => {
    expect(copyNamesImageSubject("Push (instrument)", "He built the beat on an Ableton Push.")).toBe(true);
    expect(copyNamesImageSubject("Frank Ocean musician", "Frank Ocean's Blonde")).toBe(true);
  });
  it("rejects a subject only the source mentions (DERBY: Counting Crows on a card about 'twang-forward pop-rock')", () => {
    expect(copyNamesImageSubject("Counting Crows", "DERBY split a childhood between a mother's home where country music played and a father's house tuned to early-aughts twang-forward pop-rock.")).toBe(false);
  });
  it("matches whole words, accents and case loosely", () => {
    expect(copyNamesImageSubject("Beyoncé", "a nod to beyonce")).toBe(true);
    expect(copyNamesImageSubject("Crow", "Counting Crows")).toBe(false);
  });
});
