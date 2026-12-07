import { expect, it } from "vitest";
import { matchesArtistResearch } from "../../supabase/functions/_shared/matchesArtistResearch";
const identity = { id: "62jLhwXSHpY3qoNybvyemr", name: "LIL LIL", service: "spotify" as const, titles: ["BLACK PETAL ROSES", "ROUND N ROUND"] };
it("rejects the observed same-name research despite matching capitalization", () => {
  expect(matchesArtistResearch({ text: "LIL LIL made Fotzelicious with Kleptos, inspired by Fergalicious." }, identity)).toBe(false);
});
it("accepts research tying the artist to their actual catalog", () => {
  expect(matchesArtistResearch({ text: "Lil Lil discusses BLACK PETAL ROSES." }, identity)).toBe(true);
});
it("does not allow one source's identity evidence to validate another source", () => {
  const sources = [{ text: "LIL LIL discusses Black Petal Roses" }, { text: "Lil Lil discusses Fotzelicious" }];
  expect(sources.filter(s => matchesArtistResearch(s, identity))).toEqual([sources[0]]);
});
it("requires exact provider URL identity and rejects lookalike hosts", () => {
  expect(matchesArtistResearch({ text: "LIL LIL", url: `https://open.spotify.com/artist/${identity.id}` }, identity)).toBe(true);
  expect(matchesArtistResearch({ text: "LIL LIL", url: `https://open.spotify.com.evil.test/artist/${identity.id}` }, identity)).toBe(false);
});
it("accepts multiple catalog matches for artists whose song titles are short", () => {
  const doggone = { id: "2VNWt6p905PprUPc78Mfzt", name: "doggone", service: "spotify" as const, titles: ["William", "Unforgiven", "Siberia"] };
  expect(matchesArtistResearch({ text: 'doggone released "William", "Unforgiven" and "Siberia".' }, doggone)).toBe(true);
  expect(matchesArtistResearch({ text: 'doggone mentioned William.' }, doggone)).toBe(false);
  expect(matchesArtistResearch({ text: 'doggone mentioned William, William.' }, { ...doggone, titles: ["William", "William"] })).toBe(false);
});

it("rejects common catalog words appearing as ordinary prose", () => {
  expect(matchesArtistResearch({ text: "William will remember tonight forever." }, { id: "id", name: "William", service: "spotify", titles: ["Tonight", "Forever"] })).toBe(false);
});

it("matches a title without its edition suffix (Radiohead, 2026-12-07)", () => {
  const radiohead = { id: "657515", name: "Radiohead", service: "apple" as const, titles: ["Creep", "Hail to the Thief (Live Recordings 2003-2009)", "Paranoid Android - Remastered 2009"] };
  expect(matchesArtistResearch({ text: "Radiohead recorded Hail to the Thief in two weeks in Los Angeles." }, radiohead)).toBe(true);
  expect(matchesArtistResearch({ text: "Radiohead wrote Paranoid Android in three sections." }, radiohead)).toBe(true);
  expect(matchesArtistResearch({ text: "Radiohead hated playing Creep." }, radiohead)).toBe(false);
});
