import { afterEach, beforeEach, expect, it, vi } from "vitest";

const skipNext = vi.fn(async () => undefined);
vi.mock("./appleMusic", () => ({ AppleMusic: { skipNext } }));
const { skipAppleNext } = await import("./skipAppleNext");

beforeEach(() => { vi.useFakeTimers(); skipNext.mockClear(); });
afterEach(() => { vi.useRealTimers(); });

it("moves to the song the player has queued, and picks one only when nothing follows", async () => {
  // Seen on an iPhone (2026-12-21): Next on a song from an album page left the album.
  let playing = "apple:song:1";
  const pick = vi.fn();
  skipAppleNext(() => playing, pick);
  expect(skipNext).toHaveBeenCalledTimes(1);
  playing = "apple:song:2"; // the album's next track
  await vi.advanceTimersByTimeAsync(3000);
  expect(pick).not.toHaveBeenCalled();

  // Nothing was queued: the same song is still up, so a related one is picked.
  skipAppleNext(() => playing, pick);
  await vi.advanceTimersByTimeAsync(3000);
  expect(pick).toHaveBeenCalledTimes(1);
});

it("cancels an old fallback when the listener skips again or leaves", async () => {
  const pick = vi.fn();
  const cancel = skipAppleNext(() => "apple:song:1", pick);
  cancel();
  skipAppleNext(() => undefined, pick);
  await vi.advanceTimersByTimeAsync(3000);
  expect(pick).not.toHaveBeenCalled();
});
