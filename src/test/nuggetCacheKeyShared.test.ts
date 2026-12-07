import { it, expect } from "vitest";
import { nuggetCacheKey } from "../../supabase/functions/_shared/nuggetCacheKey";

it("keys a song's nuggets by artist, title and tier, not by streaming service", () => {
  expect(nuggetCacheKey({ artist: "Radiohead", title: "All I Need", tier: "nerd" })).toBe("real::Radiohead::All I Need::::::nerd");
});

it("keeps tiers separate", () => {
  expect(nuggetCacheKey({ artist: "A", title: "B", tier: "casual" })).not.toBe(nuggetCacheKey({ artist: "A", title: "B", tier: "nerd" }));
});
