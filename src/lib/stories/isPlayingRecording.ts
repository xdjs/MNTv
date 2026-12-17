/** A route or static preview alone is never an instruction to start research. */
export function isPlayingRecording(
  target: string | null | undefined, actual: string | null | undefined, playing: boolean, seconds: number,
) {
  return !!target && actual === target && playing && Number.isFinite(seconds) && seconds > 0;
}
