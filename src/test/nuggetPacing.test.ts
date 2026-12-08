import { describe, it, expect } from "vitest";
import { nuggetHoldMs } from "@/lib/nuggetPacing";

describe("nuggetHoldMs", () => {
  it("gives a typical 25-word headline time to type and then be read", () => {
    const headline = "Pete Rango placed a track on HBO's show Insecure alongside vocalist Cherele after years of studio sessions bridging Florida and Los Angeles.";
    const ms = nuggetHoldMs(headline);
    expect(ms).toBeGreaterThanOrEqual(15_000);
    expect(nuggetHoldMs(`${headline} It later appeared again in a second season, credited under the label he founded.`)).toBeGreaterThan(ms);
  });

  it("never drops below the floor for short text", () => {
    expect(nuggetHoldMs("Short.")).toBe(15_000);
    expect(nuggetHoldMs("")).toBe(15_000);
  });

  it("caps very long text so the song keeps moving", () => {
    expect(nuggetHoldMs("word ".repeat(400))).toBe(30_000);
  });
});
