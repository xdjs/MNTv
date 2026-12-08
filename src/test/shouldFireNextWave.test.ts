import { describe, it, expect } from "vitest";
import { shouldFireNextWave, type WaveGate } from "@/lib/shouldFireNextWave";

const ready: WaveGate = {
  wave: 1, inFlight: false, waveOneStreaming: false, nuggetCount: 3, lastTimestampSec: 40,
  currentTimeSec: 50, durationSec: 180, cooldownActive: false, exhausted: false,
  fromCache: false, tier: "nerd", cancelled: false,
};

describe("shouldFireNextWave", () => {
  it("fires once wave 1 has finished and the listener has caught up", () => {
    expect(shouldFireNextWave(ready)).toBe(true);
  });
  it("waits while wave 1 is still streaming, so two runs never write the same facts", () => {
    expect(shouldFireNextWave({ ...ready, waveOneStreaming: true, nuggetCount: 1 })).toBe(false);
  });
  it("waits while the listener is still on the newest nugget", () => {
    expect(shouldFireNextWave({ ...ready, currentTimeSec: 42 })).toBe(false);
  });
  it("stops at wave 3, on a full cached set, and with under 45s left", () => {
    expect(shouldFireNextWave({ ...ready, wave: 3 })).toBe(false);
    expect(shouldFireNextWave({ ...ready, fromCache: true, nuggetCount: 9 })).toBe(false);
    expect(shouldFireNextWave({ ...ready, currentTimeSec: 140 })).toBe(false);
  });
  it("extends a partial cached set", () => {
    expect(shouldFireNextWave({ ...ready, fromCache: true, nuggetCount: 2 })).toBe(true);
  });
  it("respects in-flight, cooldown, exhaustion, cancellation and short tracks", () => {
    for (const patch of [{ inFlight: true }, { cooldownActive: true }, { exhausted: true }, { cancelled: true }, { durationSec: 80 }, { nuggetCount: 0 }]) {
      expect(shouldFireNextWave({ ...ready, ...patch })).toBe(false);
    }
  });
});
