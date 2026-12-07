import { expect, it } from "vitest";
import { getSeedListenNuggets, getSeedCompanion } from "@/data/seedNuggets";
import { isShowableNugget } from "@/hooks/useAINuggets";

// Demo-track listen seeds are hand-curated and ship in the bundle, so they're
// exempt from the per-claim citation requirement (they predate it and carry
// source links but no verified excerpt). Everything generated or cached
// still needs hasFactEvidence.
it("serves curated demo listen seeds even without verified excerpts", async () => {
  const seeds = await getSeedListenNuggets("Daft Punk", "Around the World", "casual", 1);
  expect(seeds?.length).toBeGreaterThan(0);
});

it("keeps the citation requirement for demo companion seeds", async () => {
  expect(await getSeedCompanion("Daft Punk", "Around the World", "casual")).toBeNull();
});

it("shows curated seed sources but still hides unverified generated ones", () => {
  const nugget = { headline: "h", text: "t" };
  expect(isShowableNugget(nugget, { url: "https://example.com", curated: true })).toBe(true);
  expect(isShowableNugget(nugget, { url: "https://example.com" })).toBe(false);
  expect(isShowableNugget(nugget, undefined)).toBe(false);
});
