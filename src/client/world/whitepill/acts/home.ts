import * as THREE from 'three';
import { shade } from '../../concert/lobby';
import { look, type MakeAct, release, unculled } from '../act';
import { greet, HOME, openHome, rock } from '../pill/home';
import { NAME } from '../pill/keepsake';
import { SHUTS, WALLS } from '../pill/nesting';
import { DURATION, ramp, timeOfBar } from '../score';

/** Seconds. The pill is there and rocks as it is put down, and everything is still again before the song is over. */
const LAID = timeOfBar(WALLS[HOME - 1] + SHUTS);
const STILL = DURATION - 0.06;
const SEEN = timeOfBar(WALLS[HOME - 1] + 0.3);
const EMBER = new THREE.Color('#ff7a2e');

/** Their own office, by its own light. The last chord rings out in the jukebox, whoever is at a desk waves, and then nothing is different in it but the pill, which stays. */
export const home: MakeAct = async (kit) => {
  const { host } = kit;
  const { set, jukebox, neon, pill, stand, ways } = await openHome(kit);
  const laid = { position: pill.position.clone(), quaternion: pill.quaternion.clone() };
  const seen = unculled(host, pill);
  const grade = look({ film: 0, bloom: 0, bloomThreshold: 0.55, saturation: 1, vignette: 0, grain: 0 });
  const parts = ways.through(HOME, host, () => set.venue);
  const to = new THREE.Vector3();
  const ember = new THREE.Color();
  return {
    ...parts,
    id: 'home',
    scene: set.scene,
    look: grade,
    focus: (_, out) => out.copy(stand.pill),
    press({ time }, { deeds, eye, ahead }) {
      const away = to.subVectors(stand.pill, eye).length();
      if (time < LAID || away > 2.6 || to.dot(ahead) < 0.93 * away) return true;
      deeds.note('nudge', time, stand.pill);
      host.sound('click', 0.6);
      return true;
    },
    prompt: () => null,
    update({ bar, time }, { eye, deeds }) {
      const calm = 1 - ramp(time, STILL - 0.3, STILL);
      set.begin();
      set.guard(() => {
        const { lease } = set;
        seen();
        // They may have one from the last time.
        const kept = jukebox.getObjectByName(NAME);
        if (kept) lease.hide(kept);
        const nudged = deeds.last('nudge');
        rock(pill, laid, nudged ? time - nudged.time : time - LAID, (nudged ? 0.3 : 0.2) * calm);
        pill.visible = bar > WALLS[HOME - 1] + SHUTS;
        // The last chord goes on in its light for as long as it can be heard.
        const lit = ramp(time, SEEN - 0.3, SEEN) * Math.exp(-1.1 * Math.max(0, time - SEEN)) * calm;
        lease.copy(neon.emissive, ember.copy(neon.emissive).lerp(EMBER, lit));
        lease.set(neon, 'emissiveIntensity', neon.emissiveIntensity + 2.4 * lit * (0.85 + 0.15 * Math.sin(time * 26)));
        grade.bloom = 0.7 * lit;
        lease.add(jukebox, pill);
        pill.updateMatrixWorld(true);
        greet(set, eye, ramp(time, SEEN, SEEN + 0.35) * calm, time - SEEN - 0.15);
        if (host.office) grade.hands.setScalar(shade(host.office.sky.lightAt(eye)));
      });
    },
    drawn: () => set.end(),
    dispose() {
      set.dispose();
      release(pill);
    },
  };
};
