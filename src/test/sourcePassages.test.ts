import { describe, expect, it } from "vitest";
import { buildSourcePassages, COPIED_RUN_WORDS, isLyricsPage, longestSharedRun, retellsToldPassage, toCitIndex, usablePassageSources } from "../../supabase/functions/_shared/sourcePassages";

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

describe("usablePassageSources", () => {
  const page = (citIndex: number, url: string, text: string, title = "") => ({ citIndex, url, title, text });
  it("drops YouTube transcripts and pages without text", () => {
    const kept = usablePassageSources([
      page(0, "https://www.youtube.com/watch?v=x", "transcript"),
      page(1, "https://youtu.be/x", "transcript"),
      page(2, "https://news.example/a", ""),
      page(3, "https://news.example/b", "an interview"),
    ]);
    expect(kept.map((c) => c.citIndex)).toEqual([3]);
  });
  it("keeps only pages naming a known album or song when the discography is known", () => {
    const kept = usablePassageSources([
      page(0, "https://jp.example/tk", "TK from Ling Tosite Sigure hosted error for 0"),
      page(1, "https://songstats.example/gorgeous", "Gorgeous by TK, 118 BPM"),
      page(2, "https://deezer.example/album", "track list", "Closure EP"),
    ], ["GORGEOUS", "Closure EP", "tk"]);
    expect(kept.map((c) => c.citIndex)).toEqual([1, 2]);
  });
  it("keeps every page when the discography is unknown", () => {
    expect(usablePassageSources([page(0, "https://a.example", "bio")], [])).toHaveLength(1);
  });
});

describe("retellsToldPassage", () => {
  const told = "I wrote it with Maverick Sabre. I know it's produced by P2J. And me and Maverick are just thinking about loads of experiences";
  it("catches the same passage quoted again", () => {
    expect(retellsToldPassage("It was a closing of a chapter. I wrote it with Maverick Sabre. I know it's produced by P2J.", [told])).toBe(true);
  });
  it("lets a different fact from the same page through", () => {
    expect(retellsToldPassage("Jack Saunders premiered the single on BBC Radio 1's New Music Show on Thursday night", [told])).toBe(false);
  });
});

describe("toCitIndex", () => {
  it.each([[3, 3], ["3", 3], [" 4 ", 4], ["", undefined], ["three", undefined], [1.5, undefined], [null, undefined]])(
    "%j → %j", (input, expected) => expect(toCitIndex(input)).toBe(expected),
  );
});

describe("longestSharedRun", () => {
  const source = "Four years ago, Atlanta's Dominique Jones got out of prison and learned to rap.";
  it("finds a copied sentence", () => {
    expect(longestSharedRun("Four years ago, Atlanta’s Dominique Jones got out of prison and learned to rap", source)).toBe(15);
  });
  it("stays short for a paraphrase that keeps names", () => {
    expect(longestSharedRun("Dominique Jones started rapping after his release from prison in Atlanta.", source)).toBeLessThan(COPIED_RUN_WORDS);
  });
});

describe("isLyricsPage", () => {
  it.each([
    ["https://www.lyricsify.com/lyrics/brakence/fy", true],
    ["https://www.letras.com/lalo-rodriguez/1688283/significado.html", true],
    ["https://genius.com/Brakence-fy-lyrics", true],
    ["https://genius.com/a/brakence-interview", false],
    ["https://pitchfork.com/reviews/albums/brakence-hypochondriac/", false],
  ])("%s → %s", (url, expected) => expect(isLyricsPage(url)).toBe(expected));
});
