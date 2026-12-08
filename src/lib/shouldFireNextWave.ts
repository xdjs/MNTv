export interface WaveGate {
  /** Highest wave already on screen (1–3). */
  wave: number;
  inFlight: boolean;
  /** Wave 1 is still streaming. A wave started now would only know the
   *  first headline and rewrite the facts wave 1 is about to deliver. */
  waveOneStreaming: boolean;
  nuggetCount: number;
  lastTimestampSec: number;
  currentTimeSec: number;
  durationSec: number;
  cooldownActive: boolean;
  exhausted: boolean;
  fromCache: boolean;
  tier: "casual" | "curious" | "nerd";
  cancelled: boolean;
}

const TIER_COUNT = { casual: 3, curious: 6, nerd: 9 } as const;

/** Whether to request the next wave of nuggets for the playing track. */
export function shouldFireNextWave(g: WaveGate): boolean {
  if (g.wave >= 3 || g.inFlight || g.waveOneStreaming || g.cancelled) return false;
  if (g.nuggetCount === 0 || !g.durationSec || g.durationSec < 90) return false;
  if (g.cooldownActive || g.exhausted) return false;
  if (g.fromCache && g.nuggetCount >= TIER_COUNT[g.tier]) return false;
  if (g.currentTimeSec < g.lastTimestampSec + 5) return false;
  return g.durationSec - g.currentTimeSec >= 45;
}
