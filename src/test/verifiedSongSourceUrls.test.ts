import { describe, it, expect } from "vitest";
import { verifiedSongSourceUrls } from "../../supabase/functions/_shared/verifiedSongSourceUrls";

const src = (url: string, verified = true) => ({ url, verified, citation: verified ? { excerpt: "x".repeat(50) } : undefined });
const row = (track_id: string, sources: Record<string, unknown>) => ({ track_id, sources });

describe("verifiedSongSourceUrls", () => {
  const titles = ["100°", "Beams - Single", "Slugger"];
  it("collects verified sources from this artist's own songs", () => {
    const rows = [row("real::DERBY::100°::::::nerd", { a: src("https://pigeonsandplanes.com/derby"), b: src("https://pigeonsandplanes.com/derby"), externalLinks: [{ url: "https://x" }] })];
    expect(verifiedSongSourceUrls(rows, "DERBY", titles)).toEqual(["https://pigeonsandplanes.com/derby"]);
  });
  it("skips a namesake's song, unverified sources and other artists", () => {
    const rows = [
      row("real::Derby::Ghosts of Portland::::::nerd", { a: src("https://portland.example/derby") }),
      row("real::DERBY::Beams::::::casual", { a: src("https://unverified.example", false) }),
      row("real::Frank Ocean::Slugger::::::nerd", { a: src("https://ocean.example") }),
    ];
    expect(verifiedSongSourceUrls(rows, "DERBY", titles)).toEqual([]);
  });
  it("matches catalog titles without Apple's edition suffix and caps at three", () => {
    const rows = ["a", "b", "c", "d"].map((k) => row("real::derby::Beams::::::nerd", { [k]: src(`https://${k}.example`) }));
    expect(verifiedSongSourceUrls(rows, "DERBY", titles)).toHaveLength(3);
  });
});
