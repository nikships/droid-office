import { AGENT_EFFORTS, type AgentEffort } from './protocol.js';

export interface EffortPickerOption {
  /** Wire effort ('low' | 'medium' | 'high' | 'xhigh' | 'max') or '' for Default. */
  value: AgentEffort | '';
  /** Short label shown on the right readout when selected. */
  label: string;
  /** Quiet note shown in the header when Default is active (what the model runs by default). */
  runs?: string;
}

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/** Deduplicates and sorts reasoning efforts along the canonical Low → Max ladder. */
export function orderEfforts(efforts: readonly AgentEffort[] | undefined): AgentEffort[] {
  const list = efforts ?? AGENT_EFFORTS;
  return [...new Set(list)].sort((a, b) => AGENT_EFFORTS.indexOf(a) - AGENT_EFFORTS.indexOf(b));
}

/** Builds the ordered slider stops (Default first, followed by supported efforts Low → Max). */
export function buildEffortOptions(efforts: readonly AgentEffort[] | undefined, labels: Readonly<Record<AgentEffort, string>>, defaultRuns?: AgentEffort): { options: EffortPickerOption[]; disabled: boolean } {
  const ordered = orderEfforts(efforts);
  return {
    options: [{ value: '', label: 'Default', ...(defaultRuns ? { runs: labels[defaultRuns] } : {}) }, ...ordered.map((e) => ({ value: e, label: labels[e] }))],
    disabled: ordered.length === 0,
  };
}

/** Normalized 0..1 stop fraction along the capsule track. */
export function stopFraction(index: number, count: number): number {
  return count > 1 ? clamp(index, 0, count - 1) / (count - 1) : 0;
}

/** Maps a pointer X coordinate inside a capsule track of `[left, left + width]` and height `height` to 0..1. */
export function pointerStepFraction(clientX: number, left: number, width: number, height: number): number {
  const radius = height / 2;
  const usable = width - radius * 2;
  if (usable <= 0) return 0;
  return clamp((clientX - left - radius) / usable, 0, 1);
}

/** Snaps a 0..1 track fraction to the nearest discrete stop index. */
export function nearestStopIndex(fraction: number, count: number): number {
  return count > 1 ? Math.round(clamp(fraction, 0, 1) * (count - 1)) : 0;
}
