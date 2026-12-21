import { describe, expect, it } from "vitest";
import {
  filterReleases, groupReleases, latestRelease, newestFirst, releaseKind, releaseKindLabel,
  releaseTitle, releaseYear, searchKey, type Release,
} from "./discography";

function release(title: string, releaseDate: string, albumType = "album", totalTracks = 10): Release {
  return { id: title, title, imageUrl: "", releaseDate, albumType, totalTracks, href: "/album/" + title };
}

describe("releaseKind", () => {
  it("reads Spotify's album_type, and tells an EP from a single by its track count", () => {
    expect(releaseKind(release("A", "2020", "album"))).toBe("album");
    expect(releaseKind(release("A", "2020", "single", 1))).toBe("single");
    expect(releaseKind(release("A", "2020", "single", 3))).toBe("single");
    expect(releaseKind(release("A", "2020", "single", 5))).toBe("ep");
    expect(releaseKind(release("A", "2020", "compilation"))).toBe("compilation");
    expect(releaseKind(release("A", "2020", "COMPILATION"))).toBe("compilation");
  });
  it("reads Apple's title suffix before anything else", () => {
    expect(releaseKind(release("Night Drive - EP", "2020", "album", 5))).toBe("ep");
    expect(releaseKind(release("Night Drive - Single", "2020", "single", 4))).toBe("single");
    expect(releaseKind(release("Night Drive - Single", "2020", "album", 1))).toBe("single");
  });
  it("treats an unknown type as an album", () => {
    expect(releaseKind(release("A", "2020", ""))).toBe("album");
    expect(releaseKindLabel(release("A", "2020", "single", 6))).toBe("EP");
  });
});

describe("titles and years", () => {
  it("drops Apple's suffix from the title only at the end", () => {
    expect(releaseTitle("Night Drive - EP")).toBe("Night Drive");
    expect(releaseTitle("Night Drive - Single")).toBe("Night Drive");
    expect(releaseTitle("Single - Night Drive")).toBe("Single - Night Drive");
  });
  it("reads the year from any date precision", () => {
    expect(releaseYear("2019-03-01")).toBe("2019");
    expect(releaseYear("2019")).toBe("2019");
    expect(releaseYear("")).toBe("");
  });
});

describe("ordering and groups", () => {
  const all = [
    release("Old Album", "2001-05-01"),
    release("New Single", "2024-02-02", "single", 1),
    release("Undated", ""),
    release("New Album", "2023"),
    release("An EP", "2022-01-01", "single", 5),
    release("Best Of", "2010", "compilation"),
  ];

  it("sorts newest first with undated releases last", () => {
    expect(newestFirst(all).map(r => r.title)).toEqual(
      ["New Single", "New Album", "An EP", "Best Of", "Old Album", "Undated"]);
    expect(all[0].title).toBe("Old Album");
  });
  it("groups into Albums, Singles & EPs and Compilations, newest first in each", () => {
    expect(groupReleases(all).map(g => [g.label, g.releases.map(r => r.title)])).toEqual([
      ["Albums", ["New Album", "Old Album", "Undated"]],
      ["Singles & EPs", ["New Single", "An EP"]],
      ["Compilations", ["Best Of"]],
    ]);
  });
  it("leaves out a group with nothing in it", () => {
    expect(groupReleases([all[0]]).map(g => g.id)).toEqual(["albums"]);
    expect(groupReleases([])).toEqual([]);
  });
  it("picks the newest dated release as the latest", () => {
    expect(latestRelease(all)?.title).toBe("New Single");
    expect(latestRelease([release("Undated", "")])).toBeUndefined();
    expect(latestRelease([])).toBeUndefined();
  });
});

describe("search", () => {
  const all = ["Beyoncé", "LEMONADE", "Café  del Mar - EP"].map(title => release(title, "2020"));

  it("ignores case, accents and extra spaces", () => {
    expect(searchKey("  Beyoncé ")).toBe("beyonce");
    expect(filterReleases(all, "beyonce").map(r => r.title)).toEqual(["Beyoncé"]);
    expect(filterReleases(all, "LEMON").map(r => r.title)).toEqual(["LEMONADE"]);
    expect(filterReleases(all, "cafe del").map(r => r.title)).toEqual(["Café  del Mar - EP"]);
  });
  it("keeps everything for an empty query and nothing for no match", () => {
    expect(filterReleases(all, "   ")).toHaveLength(3);
    expect(filterReleases(all, "zzz")).toEqual([]);
  });
  it("does not match the suffix that is not shown", () => {
    expect(filterReleases(all, "ep")).toEqual([]);
  });
});
