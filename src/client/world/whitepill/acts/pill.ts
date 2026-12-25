import * as THREE from 'three';
import type { Spot } from '../../concert/act';
import { bearing, type Owner } from '../../concert/owner';
import type { Venue } from '../../concert/venue';
import { breathe } from '../../concert/turns';
import { look, PALETTE, release, type MakeAct } from '../act';
import { buildAfloat } from '../pill/afloat';
import { buildGlass, HALF, NEST, nextPill } from '../pill/glass';
import { WEATHER } from '../pill/weather';
import { envelope, ramp, sung, timeOfBar, type Cue } from '../score';
import { mix, reflected } from '../stage/kit';

/** Metres from the middle of the white pill to its wall. The sky painted on it goes on for miles. */
const RADIUS = 64;
const WORLDS = [WEATHER.peach, WEATHER.noon, WEATHER.amber, WEATHER.cream];
const TILTS = [0, -0.3, 0.24, -0.2];
const CORE = NEST * RADIUS;

/** Where they come in, the headliner on the way, and the next pill in the middle at the end of it. */
const IN = new THREE.Vector3(0, -1.6, 27);
const ASLEEP = new THREE.Vector3(-1.5, 0.2, 20.5);
const SUN = new THREE.Vector3(-0.45, 0.42, -0.79).multiplyScalar(34);
const NEAREST = 1.1;

const T = {
  start: timeOfBar(50),
  love: sung('Smarter', 'love', 0),
  glass: timeOfBar(51.5),
  clear: timeOfBar(52.15),
  end: timeOfBar(53),
};

/** How much of the way too far out a swimmer still is a step later: the wall is a cushion of air, and nobody hits it. */
const GIVE = 0.985;

/** Keeps a swimmer inside the wall and outside the pill in the middle. True if they ran into that one. */
export function hemmed(at: THREE.Vector3, nearest = NEAREST): boolean {
  const x = THREE.MathUtils.clamp(at.x, -HALF * RADIUS, HALF * RADIUS);
  const out = Math.hypot(at.x - x, at.y, at.z);
  const most = RADIUS * 0.66;
  if (out > most) {
    const less = (most + (out - most) * GIVE) / out;
    at.x = x + (at.x - x) * less;
    at.y *= less;
    at.z *= less;
  }
  const roll = TILTS[1];
  const gap = nextPill(at, RADIUS, roll) - nearest;
  if (gap > -1e-6) return false;
  // Straight out from the nearest point of its spine.
  const along = THREE.MathUtils.clamp(Math.cos(roll) * at.x - Math.sin(roll) * at.y, -HALF * CORE, HALF * CORE);
  const spine = new THREE.Vector3(Math.cos(roll) * along, -Math.sin(roll) * along, 0);
  const away = at.clone().sub(spine);
  if (away.lengthSq() < 1e-6) away.set(0, 0, 1);
  at.copy(spine).addScaledVector(away.normalize(), CORE + nearest);
  return true;
}

/** The bass is gone, and the ground, and everybody. They swim through the sky inside the white pill to the pill inside it. */
export const pill: MakeAct = async (kit) => {
  const { soft, host } = kit;
  const glass = await buildGlass(kit, (level) => TILTS[level % TILTS.length]);
  await breathe();
  const { scene, uniforms } = glass;
  uniforms.rib.value = 1;
  const env = await reflected(host, { sky: '#f2a184', horizon: '#ffe6c4', ground: '#c98a3c', key: '#fff3dc' });
  scene.environment = env.texture;
  const colors = host.workers.length ? host.workers.map((w) => w.color) : [PALETTE.poppy, PALETTE.sky, PALETTE.wheat, PALETTE.mint];
  const eye = new THREE.Vector3(0, 0, 0);
  const afloat = buildAfloat(IN, new THREE.Vector3(0, 0, CORE), ASLEEP, { zenith: '#ee8f70', horizon: '#ffdcb8', ground: '#c98a3c' }, SUN, colors, soft);

  await breathe();

  // A sun small enough to swim round.
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(1.1, 48, 32), new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffe2a8').multiplyScalar(5) }));
  const halo = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uBright: { value: 1 } },
      vertexShader: 'varying vec2 vAt; void main() { vAt = position.xy; vec4 at = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0); at.xy += position.xy * 9.0; gl_Position = projectionMatrix * at; }',
      fragmentShader: 'uniform float uBright; varying vec2 vAt; void main() { float d = 1.0 - length(vAt); if (d <= 0.0) discard; gl_FragColor = vec4(vec3(1.0, 0.8, 0.5) * (pow(d, 5.0) * 1.1 + d * d * 0.12) * uBright, 1.0); }',
    }),
  );
  halo.frustumCulled = false;
  lamp.position.copy(SUN);
  halo.position.copy(SUN);
  const key = new THREE.DirectionalLight('#ffe9cc', 2.4);
  key.position.copy(SUN);
  // Everything else the porcelain sends back.
  const bowl = new THREE.HemisphereLight('#ffd9c0', '#c99a58', 1.5);
  scene.add(lamp, halo, key, key.target, bowl, afloat.group);

  const giant = kit.performer.group;
  const act = look({ bloom: 0.5, bloomThreshold: 1.05, vignette: 0.18, saturation: 1.1, exposure: 1 });
  const drift = new THREE.Vector3();
  const spot = new THREE.Vector3();
  let nearest = NEAREST;
  const venue: Venue = {
    ground: () => -Infinity,
    mode: 'fly',
    pace: 0.62,
    drift,
    keep: (at) => void hemmed(at, nearest),
    lens: 64,
  };
  /** Seconds since they first came close to it, or none. */
  const woken = (cue: Cue, { deeds }: Owner) => {
    const met = deeds.last('met');
    return Math.max(ramp(cue.time, T.glass, T.clear), met ? ramp(cue.time, met.time, met.time + 0.7) : 0);
  };

  const seats: (Spot & { at: THREE.Vector3 })[] = Array.from({ length: 4 }, () => ({ at: new THREE.Vector3(), yaw: 0 }));

  return {
    id: 'pill',
    scene,
    look: act,
    spawn: () => ({ at: IN.clone(), yaw: 0 }),
    arrive: () => ({ at: IN.clone() }),
    focus: ({ time }, out) => (time < T.start + 1.6 ? out.copy(ASLEEP) : out.set(0, time < T.glass ? 0 : 10, 0)),
    wide: ({ time }) => (time < T.glass ? 5 : 16),
    venue(cue, owner) {
      // Everything here falls very slowly towards the middle, until the pill there breathes out and lets them see who is behind it.
      const out = ramp(cue.time, T.glass, T.clear + 0.3);
      nearest = mix(NEAREST, soft ? 6 : 12, out);
      venue.muffled = 0.6 * (1 - out);
      drift
        .copy(owner.at)
        .negate()
        .normalize()
        .multiplyScalar(1.1 * (1 - out));
      return venue;
    },
    grip: () => 'fly',
    play(cue, owner) {
      const { at, deeds, body, velocity } = owner;
      eye.copy(at).setY(at.y + 0.9);
      const touched = deeds.all('drop');
      const wet = afloat.touching(eye, cue.time, (i) => touched.some(({ strength }) => strength === i));
      if (wet) {
        spot.copy(velocity).addScaledVector(owner.ahead, 0.6).normalize();
        deeds.note('drop', cue.time, wet.at, spot, wet.which);
        host.sound('drip', Math.min(1, 0.3 + 1.5 * wet.radius));
      }
      if (cue.time >= T.glass && !deeds.last('glass')) {
        deeds.note('glass', cue.time, at, owner.ahead);
        host.sound('cleared', 1);
      }
      if (!deeds.last('met') && eye.distanceTo(ASLEEP) < 6.5) {
        deeds.note('met', cue.time, at);
        host.sound('chime', 0.25);
      }
      // Glass to push off: whoever swims into the pill in the middle floats back the way they came.
      if (hemmed(spot.copy(at)) && (deeds.last('touch')?.time ?? -9) < cue.time - 0.5) {
        const out = spot.sub(at).normalize();
        deeds.note('touch', cue.time, at);
        host.sound('chime', 0.4);
        const into = Math.min(0, velocity.dot(out));
        body.launch(velocity.x - out.x * into * 1.6, velocity.y - out.y * into * 1.6, velocity.z - out.z * into * 1.6);
      }
    },
    // They float round the sleeper in a ring, then sit along the top of the next pill to see who is outside.
    squad(cue, owner) {
      const over = ramp(cue.time, T.glass - 0.5, T.clear);
      return seats.map((seat, i) => {
        const a = cue.time * 0.35 + (i / seats.length) * Math.PI * 2 + 0.6;
        seat.at.set(Math.cos(a) * 3.1, Math.sin(a) * 2.2 - 0.6, 0.9 * Math.sin(a * 2)).add(ASLEEP);
        const along = (i - 1.5) * 2.6;
        const roll = TILTS[1];
        spot.set(Math.cos(roll) * along + Math.sin(roll) * CORE, Math.cos(roll) * CORE - Math.sin(roll) * along, 0);
        seat.at.lerp(spot, over);
        seat.pose = over > 0.85 ? 'sit' : 'fly';
        seat.yaw = over > 0.5 ? bearing(seat.at, owner.at) : bearing(seat.at, ASLEEP);
        return seat;
      });
    },
    prompt: (cue, { deeds }) => (cue.time > T.start + 0.3 && cue.time < T.glass && !deeds.last('drop') ? 'Look and swim' : null),
    update(cue, owner) {
      const { time } = cue;
      scene.add(giant);
      const open = ramp(time, T.glass, T.clear);
      uniforms.drift.value = time * 3;
      uniforms.porcelain.value = 0;
      uniforms.caustic.value = 1;
      uniforms.open.value = open;
      uniforms.joy.value = envelope(time, T.clear - 0.1, T.clear + 0.25, T.end + 1, T.end + 2);
      const seen = owner.deeds.last('glass')?.toward;
      uniforms.whither.value = seen ? Math.atan2(-seen.x, -seen.z) : 0;
      glass.weather((level) => WORLDS[level % WORLDS.length], 0);
      glass.roam(owner.eye, RADIUS);

      const wake = woken(cue, owner);
      const slow = time * 0.21;
      giant.scale.setScalar(1.7);
      giant.rotation.set(0.5 * Math.sin(slow) - 0.15, 1.9 + 0.35 * Math.sin(slow * 0.7 + 1) - 0.9 * wake, 0.35 + 0.4 * Math.cos(slow * 0.9), 'YXZ');
      giant.position.set(0, 0.24 * Math.sin(time * 0.6), 0).add(ASLEEP);
      // Turning about its middle, not its heels.
      giant.position.sub(
        spot
          .set(0, 0.35 + 0.95 * wake, 0)
          .multiplyScalar(1.7)
          .applyEuler(giant.rotation),
      );
      kit.performer.update(cue, { move: 'float', was: 'sleep', blend: wake, energy: 0.2, sing: wake > 0.5, gaze: owner.eye });

      afloat.update(time, eye.copy(owner.at).setY(owner.at.y + 0.9), owner.deeds.all('drop'), open);
      const day = 1 - 0.75 * open;
      halo.material.uniforms.uBright.value = 0.35 + 0.65 * day;
      key.intensity = mix(1.1, 2.4, day);
      bowl.intensity = mix(0.55, 1.5, day);
      scene.environmentIntensity = mix(0.4, 0.9, day);
      act.hands.set('#ffe6cf').multiplyScalar(mix(0.55, 1, day));
      act.exposure = 1 - 0.06 * open;
    },
    dispose() {
      giant.removeFromParent();
      env.dispose();
      glass.dispose();
      release(scene);
    },
  };
};
