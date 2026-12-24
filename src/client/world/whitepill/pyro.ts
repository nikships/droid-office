import * as THREE from 'three';
import { PALETTE } from './act';
import type { Answer } from './pyro/answer';
import { buildFire } from './pyro/fire';
import { buildLight } from './pyro/light';
import { buildPaper } from './pyro/paper';
import { buildPills } from './pyro/pills';
import { ANSWERS, rigUniforms, TONES } from './pyro/rig';
import { beatAt, KICKS, ramp, timeOfBeat, type Cue } from './score';

export type Effects = {
  /** Sweeping light beams, 0 to 1. */
  beams?: number;
  /** Laser fans, 0 to 1. */
  lasers?: number;
  /** Rows of flame and spark jets that fire on the kick, 0 to 1. */
  jets?: number;
  /** Falling paper and tiny pills, 0 to 1, released at `since` seconds. */
  confetti?: number;
  fireworks?: number;
  /**
   * Fireworks that draw giant capsules in red, blue and white, 0 to 1. They burst on the beat: three on
   * each bar's one, two on its three, and one more into every other bar. The first burst is on the first
   * such beat at or after `since`; raise this 1.2 s earlier to see it climb.
   */
  burst?: number;
  /** When the cannons fire and the first shell may launch. Left out, both have been going for a while. */
  since?: number;
  /** Up to four: lamps use them all, laser fans the first and the last. */
  colors?: readonly THREE.ColorRepresentation[];
  center?: THREE.Vector3;
  /** Size of the rig in metres. */
  span?: number;
  /** Where `fireworks` and `burst` go up, when that isn't over the lamps. They fill about `span` either side of `center` and 0.6 to 1.4 of it above. */
  sky?: { center: THREE.Vector3; span?: number };
  /** What the owner has thrown, from `answers`: a shell goes up from each burst, and every lamp swings to where it opens. */
  answers?: readonly Answer[];
  /** How bright the scene's own light is, 0 night to 1 noon. Paper has to match it. */
  light?: number;
  /** Follow the colony's hills. True unless said otherwise; false is a flat floor. */
  land?: boolean;
};

export type Pyro = {
  group: THREE.Group;
  update(cue: Cue, effects: Effects): void;
  dispose(): void;
};

const WARM: readonly THREE.ColorRepresentation[] = [PALETTE.gold, PALETTE.cream, PALETTE.poppy, '#3fc4e0'];
const kicked = (beat: number) => (KICKS.some(([from, to]) => beat / 4 + 1 >= from && beat / 4 + 1 < to) ? 1 : 0);

export function buildPyro(soft: boolean): Pyro {
  const group = new THREE.Group();
  const uniforms = rigUniforms();
  const kinds = [buildLight(uniforms), buildFire(uniforms), buildPaper(uniforms), buildPills(uniforms)];
  for (const kind of kinds) group.add(...kind.meshes);
  return {
    group,
    update(cue, effects) {
      const { beams = 0, lasers = 0, jets = 0, confetti = 0, fireworks = 0, burst = 0, since, colors = WARM, center, span = 24, light = 1, land = true, sky, answers = [] } = effects;
      const beat = Math.floor(cue.beat);
      uniforms.uTime.value = cue.time;
      uniforms.uBeat.value = cue.beat;
      uniforms.uSpb.value = timeOfBeat(beat + 1) - timeOfBeat(beat);
      uniforms.uKick.value = cue.kick;
      uniforms.uClap.value = cue.clap;
      uniforms.uSoft.value = soft || cue.soft ? 1 : 0;
      uniforms.uSince.value = since ?? -200;
      uniforms.uSinceBeat.value = since === undefined ? -1000 : beatAt(since) - 0.01;
      if (center) uniforms.uCenter.value.copy(center);
      else uniforms.uCenter.value.set(0, 0, 0);
      uniforms.uSpan.value = span;
      uniforms.uSky.value.copy(sky?.center ?? uniforms.uCenter.value);
      uniforms.uSkySpan.value = sky?.span ?? span;
      uniforms.uSkyScale.value = (uniforms.uSkySpan.value / 24) ** 0.85;
      uniforms.uLand.value = land ? 1 : 0;
      uniforms.uScale.value = (span / 24) ** 0.85;
      uniforms.uLight.value = light;
      uniforms.uTones.value.forEach((tone, i) => void tone.set(colors[i % colors.length] ?? WARM[i % TONES]));
      for (let i = 0; i < 3; i++) uniforms.uFired.value.setComponent((((beat - i) % 3) + 3) % 3, kicked(beat - i));
      uniforms.uBeams.value = beams;
      uniforms.uLasers.value = lasers;
      uniforms.uJets.value = jets;
      uniforms.uConfetti.value = confetti;
      uniforms.uFireworks.value = fireworks;
      uniforms.uBurst.value = burst;
      const { uBurstAt, uAnswer, uAimed } = uniforms;
      for (const slot of uBurstAt.value) slot.w = -1000;
      uAimed.value.set(0, 0, 0, 0);
      let pull = 0;
      let firmest = 0;
      for (const { id, at, beat: on, spot } of answers) {
        const slot = id % ANSWERS;
        // A slot goes to its latest pill once that one has burst.
        if (cue.beat >= on || uBurstAt.value[slot].w < 0) {
          uBurstAt.value[slot].set(at.x, at.y, at.z, on);
          uAnswer.value[slot].set(spot.x, spot.y, spot.z, id * 3.7);
        }
        const aim = ramp(cue.beat, on, on + 0.9) * (1 - ramp(cue.beat, on + 2.4, on + 3.6));
        pull += aim;
        firmest = Math.max(firmest, aim);
        uAimed.value.x += spot.x * aim;
        uAimed.value.y += spot.y * aim;
        uAimed.value.z += spot.z * aim;
      }
      if (pull > 0) uAimed.value.multiplyScalar(1 / pull);
      uAimed.value.w = firmest * (uniforms.uSoft.value ? 0.4 : 1);
      for (const kind of kinds) kind.show();
    },
    dispose() {
      group.removeFromParent();
      for (const { meshes, shared } of kinds) {
        for (const mesh of meshes) {
          mesh.geometry.dispose();
          (mesh.material as THREE.Material).dispose();
        }
        for (const geometry of shared) geometry.dispose();
      }
      group.clear();
    },
  };
}
