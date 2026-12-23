import { it, expect, vi } from "vitest";
import type { SongMemory } from "./followSharedSong";
import { sharedCoverage } from "./sharedCoverage";

const shared = { artistId: "a", song: "t".repeat(22), uncovered: ["b", "c", "d"], refresh: vi.fn() };
const first = { artistId: "a", refresh: vi.fn(), about: { track: "Hey", song: shared.song } };
const feed = { stories: [], generating: false, gap: first, shared };
const memory = (): SongMemory => ({ attempted: new Set(), songs: new Map(), linked: new Set() });

it("reserves one slot for a verified lead recording and never exceeds three artists", () => {
  const state = memory();
  const plan = sharedCoverage(feed, shared, state, true);
  expect(plan.ask).toEqual(["a", "b", "c"]);
  expect(plan.about).toEqual(first.about);
  expect(sharedCoverage(feed, shared, state, true).ask).toEqual([]);
  const other = { ...shared, song: "q".repeat(22) };
  expect(sharedCoverage({ ...feed, gap: { ...first, about: { ...first.about, song: other.song } } },
    other, state, true).ask).toEqual(["a", "d"]);
});

it("does not consume a slot on an idle read and waits for a busy lead", () => {
  const state = memory();
  expect(sharedCoverage(feed, shared, state, false).ask).toEqual([]);
  const busy = { ...feed, gap: { ...first, generating: true }, generating: true };
  expect(sharedCoverage(busy, shared, state, true).ask).toEqual(["b", "c"]);
  expect(sharedCoverage(feed, shared, state, true).ask).toEqual(["a"]);
});
