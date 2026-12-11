import { describe, expect, it } from "vitest";
import { buildSourcePassages, toCitIndex } from "../../supabase/functions/_shared/sourcePassages";

describe("buildSourcePassages", () => {
  it("lists only citations with page text, trimmed, with their [CIT N] label", () => {
    const out = buildSourcePassages([
      { citIndex: 0, url: "https://a.example", title: "A", text: "x".repeat(50) },
      { citIndex: 1, url: "https://b.example", title: "B", text: "" },
      { citIndex: 2, url: "https://c.example", title: "C" },
    ], { maxCharacters: 10 });
    expect(out).toBe(`[CIT 0] "A" — https://a.example\n${"x".repeat(10)}`);
  });
  it("caps the number of sources", () => {
    const cits = Array.from({ length: 5 }, (_, i) => ({ citIndex: i, url: `https://${i}.example`, title: `${i}`, text: "t" }));
    expect(buildSourcePassages(cits, { maxSources: 2 }).match(/\[CIT /g)).toHaveLength(2);
  });
});

describe("toCitIndex", () => {
  it.each([[3, 3], ["3", 3], [" 4 ", 4], ["", undefined], ["three", undefined], [1.5, undefined], [null, undefined]])(
    "%j → %j", (input, expected) => expect(toCitIndex(input)).toBe(expected),
  );
});
