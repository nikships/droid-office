import * as THREE from 'three';
import { lens, look, type MakeAct } from '../act';
import { buildEndings, DECK } from '../endings';
import { type Cue, ramp, sung, timeOfBar } from '../score';

const SAW = 'I saw fourteen';
const FREE = 'You were free';
const ROCKETS = 'Rockets land';
const LOVE = 'Of course I still';
const { lerp, clamp } = THREE.MathUtils;
const smoother = (k: number) => k * k * k * (k * (k * 6 - 15) + 10);

export const bridge: MakeAct = async () => {
  const scene = new THREE.Scene();
  const endings = await buildEndings();
  scene.add(endings.group);
  const { hero } = endings.tree;
  const { berth } = endings;
  const grade = look({ bloom: 0.85, bloomThreshold: 0.85, vignette: 0.4, saturation: 1.05, grain: 0.03, film: 1 });

  // The camera leaves the first light by the same factor every second, so each moment holds more endings than the last.
  const pull = { from: sung(SAW, 'saw') - 0.06, to: sung(FREE, 'You') + 0.5, near: 1.3, far: 800 };
  const crane = { from: sung(FREE, 'one') - 0.1, to: sung(ROCKETS, 'named') };
  const settle = { from: sung(ROCKETS, 'me') + 0.1, to: sung(LOVE, 'still') + 0.3 };
  const touchdown = sung(ROCKETS, 'me') + 0.12;
  const release = sung(ROCKETS, 'Rockets') - 0.35;
  const strike = touchdown - 1.0;

  const beacon = new THREE.Vector3();
  const eye = new THREE.Vector3();
  const aim = new THREE.Vector3();
  const [wide, wideAim] = [new THREE.Vector3(0, 118, 0), new THREE.Vector3(0, 292, 0)];
  const low = berth.clone().add(new THREE.Vector3(-36, 10, 104));
  const lowAim = berth.clone().add(new THREE.Vector3(3, 30, 0));
  const deckEye = berth.clone().add(new THREE.Vector3(0, 23.5, 55));
  const deckAim = berth.clone().add(new THREE.Vector3(0, DECK.height + 7, 3));

  /** It falls from where the first ending hung and brakes evenly to a stop on the deck. */
  function booster(time: number) {
    const s = clamp((time - release) / (touchdown - release), 0, 1);
    const across = 1 - (1 - Math.min(1, s * 1.7)) ** 3;
    return {
      s,
      height: (hero.y - DECK.height) * (1 - s) ** 2,
      drift: [lerp(hero.x - berth.x, 0, across), lerp(hero.z - berth.z, 0, across)] as const,
    };
  }

  return {
    id: 'bridge',
    scene,
    look: grade,
    update(cue: Cue) {
      const { time, soft } = cue;
      const free = ramp(time, sung(FREE, 'You'), sung(FREE, 'one') + 0.25);
      const lift = ramp(time, sung(FREE, 'one') + 0.1, sung(ROCKETS, 'like'));
      const flight = booster(time);
      const lit = ramp(time, timeOfBar(90) - 0.7, timeOfBar(90) + 0.5);
      const falling = time >= release;
      const off = ramp(time, touchdown - 0.02, touchdown + 0.3);
      if (falling) beacon.set(berth.x + flight.drift[0], DECK.height + flight.height - 1.5, berth.z + flight.drift[1]);
      else beacon.copy(hero);
      const small = ramp(time, pull.from + 0.5, pull.from + 1.9);
      const far = falling ? 1 - ramp(flight.s, 0.55, 0.95) : 1;
      endings.update({
        tree: { free, path: ramp(time, sung(FREE, 'You') + 0.1, sung(FREE, 'every')), lift, glow: ramp(time, pull.from - 0.2, pull.from + 1.4), time, soft },
        landing: {
          height: falling ? flight.height : 900,
          drift: falling ? flight.drift : [0, 0],
          burn: falling ? ramp(time, release, release + 0.5) * (1 - off) : 0,
          legs: ramp(time, touchdown - 1.35, touchdown - 0.55),
          steam: time - strike,
          ember: ramp(time, touchdown - 0.1, touchdown + 0.3) * (0.62 + 0.38 * Math.exp(-(time - touchdown) * 0.55)),
          lamps: ramp(time, sung(ROCKETS, 'ships'), sung(ROCKETS, 'after')) * 0.8,
          time,
          soft,
        },
        beacon: { at: beacon, power: lit * (1 - off) * lerp(0.42, falling ? 0.9 : 0.5 + 0.35 * free, small) * far, wide: lerp(0.62, 0.36, small) },
        dawn: lerp(0, 1, ramp(time, crane.from, crane.to)),
      });
      endings.tag.uniforms.uLight.value = lit;
      endings.tag.uniforms.uWarm.value = free;
      endings.tag.mesh.visible = time < pull.to;
      endings.landing.group.visible = time > crane.from - 0.4;
      grade.exposure = 1;
    },
    camera(cue, camera) {
      const { time, soft } = cue;
      // Reduced motion holds four still shots and cuts between them.
      const p = soft ? Number(time >= sung(SAW, 'fourteen')) : clamp((time - pull.from) / (pull.to - pull.from), 0, 1);
      const q = p ** 0.78;
      const eased = q * q * (3 - 2 * q);
      const away = pull.near * (pull.far / pull.near) ** eased;
      const back = clamp(away / pull.far, 0, 1);
      // Swing from the light itself to the middle of the crown only once the crown is in view.
      const turn = smoother(clamp(Math.log(away / 30) / Math.log(pull.far / 30), 0, 1));
      eye.set(lerp(hero.x, wide.x, turn), lerp(hero.y - 0.2, wide.y, turn), hero.z + away);
      aim.set(lerp(hero.x, wideAim.x, turn), lerp(hero.y - 0.19, wideAim.y, turn), lerp(hero.z, 0, turn));
      eye.x += 0.34 * away * (1 - turn) * back;
      let fov = lerp(34, 48, turn);
      const crossing = soft ? Number(time >= sung(ROCKETS, 'ships')) : clamp((time - crane.from) / (crane.to - crane.from), 0, 1);
      const c = smoother(crossing);
      if (c > 0) {
        eye.lerp(low, c);
        // Stay above the ship while passing over it.
        eye.y += Math.sin(Math.PI * c) * 46;
        eye.x -= Math.sin(Math.PI * c) * 60;
        aim.lerp(lowAim, c);
        const flight = booster(time);
        const follow = ramp(time, crane.from + 0.5, crane.to) * (1 - ramp(time, touchdown - 0.9, touchdown + 0.2));
        aim.y += Math.min(150, flight.height * 0.8) * follow;
        fov = lerp(fov, 42, c);
      }
      const s = soft ? Number(time >= sung(LOVE, 'Of')) : smoother(clamp((time - settle.from) / (settle.to - settle.from), 0, 1));
      if (s > 0) {
        eye.lerp(deckEye, s);
        aim.lerp(deckAim, s);
        fov = lerp(fov, 38, s);
        if (!soft) eye.z -= (time - settle.from) * 0.5 * s;
      }
      camera.position.copy(eye);
      camera.near = away < 40 && c === 0 ? 0.05 : 0.5;
      camera.far = 9500;
      camera.lookAt(aim);
      lens(camera, fov);
    },
    dispose() {
      endings.dispose();
      scene.clear();
    },
  };
};
