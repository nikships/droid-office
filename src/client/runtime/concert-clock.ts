/** A real change of position in the recording, not just a few late frames. */
const ADRIFT = 0.12;
/** How far the picture can run ahead or behind while smoothing the media clock's uneven ticks. */
const SLACK = 0.012;

export function pictureTime(before: number, heard: number, dt: number, rate: number): number {
  if (!heard) return before;
  if (!before || Math.abs(heard - before) > ADRIFT) return heard;
  const next = before + dt * rate;
  const off = next - heard;
  const drift = off * Math.exp(-(3 + 200 * Math.abs(off)) * dt);
  // A late start (wireless headphones) can take several frames to catch up. Rewinding would play a cue twice.
  return Math.max(before + dt / 4, heard + Math.max(-SLACK, Math.min(SLACK, drift)));
}
