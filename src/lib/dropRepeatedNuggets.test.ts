import { describe, expect, it } from "vitest";
import { dropRepeatedNuggets } from "./dropRepeatedNuggets";
import type { Nugget } from "@/mock/types";

const n = (id: string, headline: string, text = "body"): Nugget =>
  ({ id, trackId: "t", timestampSec: 0, durationMs: 0, headline, text, kind: "artist", sourceId: "s" });

describe("dropRepeatedNuggets", () => {
  it("keeps the first of two stories with the same headline", () => {
    const out = dropRepeatedNuggets([
      n("a", "Patrice Rushen arranged Sheena Easton's album."),
      n("b", "Patrice Rushen brought jazz to the charts"),
      n("c", "patrice rushen arranged Sheena Easton's album"),
    ]);
    expect(out.map((x) => x.id)).toEqual(["a", "b"]);
  });

  it("keeps different stories", () => {
    expect(dropRepeatedNuggets([n("a", "One"), n("b", "Two")])).toHaveLength(2);
  });
});
