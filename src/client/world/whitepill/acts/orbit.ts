import * as THREE from 'three';
import type { Spot } from '../../concert/act';
import { flare } from '../../concert/office/light';
import { breathe } from '../../concert/turns';
import type { Venue } from '../../concert/venue';
import { look, type MakeAct, release } from '../act';
import { borrowPanorama } from '../pill/glass';
import { LEADS } from '../pill/growing';
import { openHome } from '../pill/home';
import { EARTH, ENDS, EYES, feetAt, GROWN, Orbit, sunBehind } from '../pill/orbit';
import { Porcelain, spun } from '../pill/stand';
import { SHUTS, WALLS } from '../pill/nesting';
import { SPACE } from '../pill/places';
import { type Cue, ramp } from '../score';
import { mix } from '../stage/kit';

const { clamp } = THREE.MathUtils;
const N = 5;
/** Bars. They grow away from the Earth, the song stops, and what comes up over the edge of it is not the sun. */
const B = { grow: WALLS[4] + 0.42, ball: 120.92, light: 120.97, hangs: 121.5 } as const;
/** How far from where they are carried they may drift, in their own sizes. */
const DRIFT = { aside: 0.7, near: -0.35, far: 0.5, down: -0.2, up: 0.4, pace: 1.3 } as const;
/** The headliner beside the ball, in their own sizes from the soles of their feet. */
const BESIDE = { at: new THREE.Vector3(-1.75, 0.05, -2.7), size: 0.95 } as const;
/** Their friends round it, the same way. */
const ROUND = [
  [1.3, 0.1, -2.35],
  [-1.15, -0.35, -1.05],
  [2.5, 0.7, -2.9],
  [1.75, -0.4, -1.1],
  [-2.7, 0.55, -1.9],
  [0.5, -0.1, 1.9],
] as const;

/** Where the ground meets the sky as they come out. */
const HORIZON = new THREE.Vector3(0, 0.6, -30);

const smooth = (k: number) => k * k * k * (k * (k * 6 - 15) + 10);
const sizeAt = (bar: number) => GROWN ** smooth(clamp((bar - B.grow) / (B.ball - B.grow), 0, 1));

export const orbit: MakeAct = async (kit) => {
  const { host, performer } = kit;
  const { panorama, close } = await borrowPanorama(kit);
  const { set, pill: last, ways } = await openHome(kit);
  await breathe();
  const scene = new THREE.Scene();
  const orbit = new Orbit(panorama.clouds, SPACE.stand.pill);
  await breathe();
  const pill = new Porcelain();
  pill.mesh.position.copy(SPACE.stand.pill);
  const shine = flare('#fff3dc');
  const burst = flare('#ffd9a0');
  // It would be cut off along the Earth.
  burst.mesh.material.depthTest = false;
  scene.add(orbit.group, pill.mesh, last, shine.mesh, burst.mesh);

  const hangs = ways.hung(N);
  last.rotation.set(0, 0, Math.PI / 2);
  last.scale.setScalar(GROWN);
  const behind = sunBehind(0.9, new THREE.Vector3())
    .multiplyScalar(3.3 * GROWN)
    .add(EYES);

  const grade = look({ film: 0, bloom: 0.6, exposure: 1, vignette: 0.2, saturation: 1.06, grain: 0.02 });
  const venue: Venue = { ground: () => -Infinity, mode: 'fly', far: 6000 };
  const rest = ({ bar }: Cue) => Object.assign(venue, { size: sizeAt(bar), lens: mix(62, 55, ramp(bar, 120.6, 121.4)) });
  const parts = ways.through(N, host, rest);

  const feet = new THREE.Vector3();
  const off = new THREE.Vector3();
  const sun = new THREE.Vector3();
  const gaze = new THREE.Vector3();
  const to = new THREE.Vector3();
  const blow = new THREE.Vector3();
  const buffer = new THREE.Vector2();
  const spots = ROUND.map((): Spot => ({ at: new THREE.Vector3(), yaw: 0, settled: 0, pose: 'fly' }));
  let held = -Infinity;

  const aims = (at: THREE.Vector3, wide: number, { eye, ahead }: { eye: THREE.Vector3; ahead: THREE.Vector3 }) => {
    const away = to.subVectors(at, eye).length();
    return to.dot(ahead) > Math.cos(Math.min(1.3, Math.atan(wide / away) + 0.12)) * away;
  };
  const near = ({ bar }: Cue) => sizeAt(bar) < 1.6;
  /** While the offices round them are still of a size to be hit. */
  const inTheRing = ({ bar }: Cue) => ways.rests(N, bar) && sizeAt(bar) < 9;
  const reachable = ({ bar }: Cue) => bar > B.hangs - 0.3 && bar < WALLS[N];
  const facing = Math.atan2(-BESIDE.at.x, -BESIDE.at.z);

  return {
    ...parts,
    id: 'orbit',
    scene,
    look: grade,
    spawn(cue) {
      return ways.rests(N, cue.bar) ? { at: feetAt(sizeAt(cue.bar), new THREE.Vector3()), yaw: 0 } : parts.spawn(cue);
    },
    focus: ({ bar }, out) => (bar < B.light ? out.copy(HORIZON).lerp(EARTH.at, ramp(bar, 119.9, 120.7)) : out.copy(last.position)),
    play(cue, owner, dt) {
      parts.play(cue, owner, dt);
      if (!ways.rests(N, cue.bar)) return;
      const { body } = owner;
      const size = sizeAt(cue.bar);
      feetAt(size, feet);
      if (cue.time < held || cue.time > held + 0.2) off.subVectors(body.pos, feet).divideScalar(size);
      held = cue.time;
      off.addScaledVector(body.wish.way, DRIFT.pace * dt);
      // Whoever comes in from further out is drawn in, not put there.
      const back = Math.min(1, 4 * dt);
      off.x += (clamp(off.x, -DRIFT.aside, DRIFT.aside) - off.x) * back;
      off.z += (clamp(off.z, DRIFT.near, DRIFT.far) - off.z) * back;
      // They have to be level again when the office takes them, or they would come to rest above its floor.
      const free = 1 - ramp(cue.bar, 120.9, 121.4);
      off.y += (clamp(off.y, DRIFT.down, DRIFT.up) - off.y) * back;
      if (free < 1) off.y = clamp(off.y, DRIFT.down * 2 * free, DRIFT.up * 2 * free);
      body.hold(feet.addScaledVector(off, size));
    },
    press(cue, owner) {
      if (near(cue) && parts.press(cue, owner)) return true;
      if (reachable(cue) && aims(last.position, 0.12 * GROWN, owner)) {
        owner.deeds.note('reach', cue.time, last.position);
        host.sound('chime', 0.8);
        return true;
      }
      const office = inTheRing(cue) ? orbit.aimed(owner) : -1;
      if (office >= 0) {
        orbit.office(office, to);
        owner.deeds.note('bat', cue.time, to, blow.subVectors(to, owner.eye).normalize(), owner.size, String(office));
        host.sound('bump', 0.8);
        host.sound('chime', 0.4);
        return true;
      }
      if (near(cue) || !aims(EARTH.at, EARTH.radius, owner)) return false;
      const side = to.subVectors(EARTH.at, owner.eye).x * Math.cos(owner.yaw) - to.z * Math.sin(owner.yaw);
      // Where they look at it, or the nearest of it to that.
      const across = to.dot(owner.ahead);
      const deep = Math.sqrt(Math.max(0, EARTH.radius ** 2 - (to.lengthSq() - across ** 2)));
      to.copy(owner.eye).addScaledVector(owner.ahead, across - deep);
      owner.deeds.note('world', cue.time, to, undefined, side > 0 ? -1 : 1);
      host.sound('whoosh', 0.7);
      host.sound('rustle', 0.4);
      return true;
    },
    prompt(cue, owner) {
      const spins = near(cue) && parts.prompt(cue, owner);
      if (spins) return spins;
      if (inTheRing(cue) && !owner.deeds.last('bat') && orbit.aimed(owner) >= 0) return 'Click to bat it away';
      if (near(cue)) return null;
      if (reachable(cue)) return !owner.deeds.last('reach') && aims(last.position, 0.12 * GROWN, owner) ? 'Click to reach for it' : null;
      return cue.bar < B.light && !owner.deeds.last('world') && aims(EARTH.at, EARTH.radius, owner) ? 'Click to spin the Earth' : null;
    },
    squad({ bar }, owner) {
      const settled = ramp(bar, WALLS[4] + 0.45, WALLS[4] + 0.8);
      if (!settled) return 'away';
      const size = sizeAt(bar);
      feetAt(size, feet);
      return owner.friends.map((_, i) => {
        const spot = spots[i % spots.length];
        const [x, y, z] = ROUND[i % ROUND.length];
        spot.at
          .set(x, y + 0.05 * Math.sin(bar * 5 + i * 1.7), z)
          .multiplyScalar(size)
          .add(feet);
        spot.yaw = Math.atan2(x, z + 2.2 + (z < -2.2 ? 1.6 : 0));
        spot.settled = settled;
        return spot;
      });
    },
    update(cue, owner) {
      const { bar, time } = cue;
      const { deeds, eye } = owner;
      scene.add(performer.group);
      const turned = time * 0.045 + 0.4 * spun(deeds.all('world'), time);
      // It is up over the edge as they come out, and goes down behind the ball as the song stops.
      sunBehind(mix(2.5, 0.88, smooth(clamp((bar - 120.15) / 0.8, 0, 1))), sun);
      const reached = deeds.last('reach');
      const since = reached ? time - reached.time : Infinity;
      const rings = Math.exp(-2.6 * since) * ramp(since, 0, 0.08);
      const world = deeds.last('world');
      orbit.show(time, { turned, sun, touched: world ? { at: world.at, ago: time - world.time } : null, flash: rings, batted: deeds.all('bat'), height: host.renderer.getDrawingBufferSize(buffer).y });

      const blow = deeds.last('bat');
      const struck = blow ? time - blow.time : Infinity;
      burst.mesh.visible = struck < 0.6;
      if (blow && burst.mesh.visible) {
        burst.mesh.position.copy(blow.at);
        burst.uniforms.power.value = 5 * Math.exp(-8 * struck);
        burst.uniforms.size.value.setScalar(blow.strength * mix(0.9, 2.6, 1 - Math.exp(-9 * struck)));
        burst.uniforms.streak.value = 0.6;
      }

      const { group } = performer;
      group.scale.setScalar(BESIDE.size * GROWN);
      group.position.copy(BESIDE.at).multiplyScalar(GROWN).add(ENDS);
      group.rotation.y = facing;
      gaze.copy(eye).lerp(last.position, ramp(bar, B.light + 0.05, B.light + 0.3));
      performer.update(cue, { move: 'float', energy: 0.35, sing: false, gaze });

      pill.mesh.rotation.y = ways.turned(N, cue, deeds.all('flick'));
      pill.mesh.visible = bar > WALLS[N - 1] + SHUTS;
      pill.show(0.95);

      const up = ramp(bar, B.light, B.hangs);
      last.visible = shine.mesh.visible = bar > B.light;
      last.position.lerpVectors(behind, hangs, 1 - (1 - up) ** 2.4);
      // Once round, end over end, and it lies as it did.
      last.rotation.y = reached ? Math.PI * 2 * (1 - Math.exp(-3.4 * since)) : 0;
      shine.mesh.position.copy(last.position);
      shine.uniforms.power.value = (mix(3.2, 0.5, up) + 4 * rings) * ramp(bar, B.light, B.light + 0.06) * (1 - ramp(bar, WALLS[N] - LEADS[N] / 4 - 0.06, WALLS[N] - LEADS[N] / 4 + 0.02));
      shine.uniforms.size.value.setScalar((mix(1.5, 0.55, up) + 0.9 * rings) * GROWN);
      shine.uniforms.streak.value = mix(1.4, 0.15, up) + rings;
    },
    dispose() {
      scene.remove(performer.group);
      release(scene, new Set([panorama.clouds]));
      set.dispose();
      close();
    },
  };
};
