import { beforeEach, describe, expect, it } from "vitest";
import { forgetRailSongs, railSongs } from "@/lib/stories/railSongs";

const song = (artist: string, n = 1) => ({ title: "T" + n, subtitle: artist, uri: `apple:song:${artist.length}${n}` });
const rows = ["A", "B", "C", "D", "E"].map(a => song(a));
const names = (songs: { subtitle: string }[]) => songs.map(s => s.subtitle).join("");

beforeEach(() => { forgetRailSongs(); localStorage.clear(); sessionStorage.clear(); });

describe("railSongs", () => {
  it("holds its choice for the visit: the song just played never jumps to the front", () => {
    expect(names(railSongs(rows, undefined, "apple|staging"))).toBe("ABCDE");
    const afterPlaying = [song("Z"), ...rows];
    expect(names(railSongs(afterPlaying, song("Z"), "apple|staging"))).toBe("ABCDE");
  });

  it("moves on by three artists each time the app is opened", () => {
    railSongs(rows, undefined, "s");
    forgetRailSongs(); sessionStorage.clear();   // a new launch
    expect(names(railSongs(rows, undefined, "s"))).toBe("DEABC");
    forgetRailSongs(); sessionStorage.clear();
    expect(names(railSongs(rows, undefined, "s"))).toBe("BCDEA");
  });

  it("lists each artist once, and starts again for another service or API", () => {
    expect(names(railSongs([song("A"), song("a", 2), song("B")], undefined, "s"))).toBe("AB");
    expect(names(railSongs([song("Q")], undefined, "other"))).toBe("Q");
  });

  it("uses the song playing now only until the listener's rows arrive", () => {
    expect(names(railSongs([], song("Z"), "s"))).toBe("Z");
    expect(names(railSongs(rows, song("Z"), "s"))).toBe("ABCDE");
    expect(railSongs([], undefined, "t")).toEqual([]);
  });
});
