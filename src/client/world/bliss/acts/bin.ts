import * as THREE from 'three';
import { lens, look, type MakeAct, release } from '../act';
import { BASKET, buildBasket } from '../ex/basket';
import { buildCage } from '../ex/cage';
import { coarse } from '../ex/coarse';
import { buildGrain } from '../ex/grain';
import { buildKey } from '../ex/keys';
import { buildPlain } from '../ex/plain';
import { reflections } from '../ex/solids';
import { buildCopies, type Move, type Touch } from '../performer';
import { type Cue, cueAt, ramp, sung, timeOfBar, timeOfBeat } from '../score';

const ARROW = "Now he's";
const UNDO = 'I hit Control';
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const { lerp, clamp } = THREE.MathUtils;

const COPIES = 100;
/** The headliner's scale here. The arrow is ten metres long. */
const TALL = 2.8;
const START = v(-13, 0, 12);
const FLAIL: Move = 'jump';
/** At most this many dancers are drawn in full. */
const CLOSE = 40;

/** The way to the bin: out across the glass, round in one swoop, up over the rim. */
const ROAD = new THREE.CatmullRomCurve3([START, v(-1, 0, 13.5), v(14, 0, 10), v(26, 0, 0), v(31, 0.3, -15), v(27, 2, -32), v(14, 6.5, -47), v(-3, 13, -57), v(-17, 18.5, -61.5), v(BASKET.at.x, 18, BASKET.at.z)], false, 'centripetal');
ROAD.arcLengthDivisions = 600;
const FALL = 0.94;

export const bin: MakeAct = async ({ host, performer, ex: arrow }) => {
  const scene = new THREE.Scene();
  const grain = buildGrain();
  const plain = buildPlain(grain);
  const basket = buildBasket();
  const cage = buildCage();
  const keys = [buildKey('Ctrl', 19), buildKey('Z', 13)];
  const KEYS_AT = [v(4, 0, -14), v(21.4, 0, -14)];
  const copies = await buildCopies(COPIES + 1, [FLAIL, 'walk', 'groove']);
  // The dancers the lens passes. The rest are drawn with fewer triangles.
  const nearby = await buildCopies(CLOSE, ['groove']);
  // Nearest first, so that what they hide is never shaded.
  nearby.mesh.renderOrder = -3;
  copies.mesh.renderOrder = -2;
  // The same copies upside down under the glass, sharing every buffer.
  const [distant, faint] = [coarse(copies.mesh.geometry, 0.022), coarse(copies.mesh.geometry, 0.06)];
  const whole = nearby.mesh.geometry;
  nearby.mesh.geometry = coarse(whole, 0.012);
  const mirrored = new THREE.InstancedMesh(coarse(copies.mesh.geometry, 0.06), copies.mesh.material, COPIES + 1);
  mirrored.instanceMatrix.dispose();
  mirrored.instanceMatrix = copies.mesh.instanceMatrix;
  mirrored.instanceColor = copies.mesh.instanceColor;
  mirrored.scale.y = -1;
  mirrored.frustumCulled = false;
  const full = copies.mesh.geometry;
  const environment = reflections(host.renderer, {
    sky: '#2f6fe6',
    ground: '#0a1c5c',
    lamps: [
      { colour: '#ffffff', power: 5, at: [-8, 10, 7], size: 8 },
      { colour: '#bfe0ff', power: 3, at: [9, 5, -9], size: 9 },
    ],
  });
  scene.environment = environment.texture;
  scene.environmentIntensity = 0.8;
  const sun = new THREE.DirectionalLight('#ffffff', 2.6);
  sun.position.set(-20, 34, 26);
  const rim = new THREE.DirectionalLight('#8fc4ff', 2.2);
  rim.position.set(14, 12, -40);
  const depths = new THREE.PointLight('#8fb8ff', 420, 90, 1.5);
  depths.position.copy(BASKET.at).add(v(17, -1, -15));
  scene.add(plain.dome, plain.glass, basket.group, cage.group, copies.mesh, nearby.mesh, mirrored, sun, rim, depths, new THREE.HemisphereLight('#7fb0ff', '#12307c', 0.9));
  for (const [i, key] of keys.entries()) scene.add(key.group, key.mirror.translateX(KEYS_AT[i].x).translateZ(KEYS_AT[i].z));
  plain.uniforms.uHole.value.set(BASKET.at.x, BASKET.at.z, BASKET.radius - 1.4);
  const grade = look({ bloom: 0.6, bloomThreshold: 0.95, vignette: 0.3, saturation: 1.12 });

  const swoop = sung(ARROW, 'an') - 0.1;
  const lands = timeOfBar(13);
  const drawn = { from: lands + 0.3, to: sung(ARROW, 'drags') - 0.16 };
  const drag = { from: sung(ARROW, 'drags'), to: sung(ARROW, 'bin') };
  const landed = timeOfBeat(53);
  const control = sung(UNDO, 'Control');
  const z = sung(UNDO, 'Z');
  /** Undo: the clock of the story turns round here and runs back twice as fast, to before the box was drawn. */
  const undo = z + 0.1;
  const home = sung(UNDO, 'in.');
  const back = lands - 0.05;
  const furthest = back + 2 * (home - undo);
  const story = (time: number) => (time < furthest ? time : time < undo ? furthest : Math.max(back, furthest - 2 * (time - undo)));

  /** How far along the road the drag has got, 0 to 1. */
  const progress = (t: number) => {
    const k = clamp((t - drag.from) / (drag.to - drag.from), 0, 1);
    return FALL * k ** 2.4 * (1.6 - 0.6 * k);
  };
  /** He runs the other way for as long as his feet hold. */
  const struggle = (t: number) => 1 - ramp(t, drag.from + 0.28, drag.from + 0.42);
  const spot = v(0, 0, 0);
  const ahead = v(0, 0, 0);
  const turn = new THREE.Quaternion();
  const swing = new THREE.Quaternion();
  const size = v(TALL, TALL, TALL);
  /** The headliner's place and lean at a moment of the story. */
  function dragged(t: number, matrix: THREE.Matrix4) {
    const u = progress(t);
    ROAD.getPointAt(u, spot);
    ROAD.getTangentAt(Math.max(0.001, u), ahead);
    const hold = ramp(t, drag.from - 0.03, drag.from + 0.16);
    const drop = Math.max(0, t - drag.to);
    if (drop > 0) {
      const fallen = clamp(drop / (landed - drag.to), 0, 1);
      spot.lerp(BASKET.at, fallen * 0.8);
      spot.y = lerp(17.4, -11.4, fallen ** 1.8) + (t > landed ? 1.5 * Math.exp(-(t - landed) * 5) * Math.abs(Math.sin((t - landed) * 9)) : 0);
    }
    // Pulled by the scruff, it faces back the way it came with its feet trailing.
    const yaw = Math.atan2(-ahead.x, -ahead.z);
    const hopeful = lerp(0.2, -0.6, ramp(t, drawn.to - 0.2, drag.from));
    const facing = lerp(hopeful, yaw < -0.6 - Math.PI ? yaw + Math.PI * 2 : yaw, hold);
    turn.setFromEuler(new THREE.Euler(0, facing, 0));
    const tumble = drop > 0 ? 5.6 * ramp(t, drag.to, landed) : 0;
    swing.setFromEuler(new THREE.Euler(0.52 * hold + tumble, 0, 0.16 * Math.sin(u * 50) * hold));
    turn.multiply(swing);
    // Lifted off the glass a little while it is carried.
    spot.y += 0.5 * hold * (drop > 0 ? 0 : 1);
    return matrix.compose(spot, turn, size);
  }

  const places = Array.from({ length: COPIES }, (_, i) => {
    // The road first; the last few hang in the air over the bin.
    const want = i < 92 ? ((i + 0.35) / 92) * FALL : FALL;
    let [low, high] = [drag.from, drag.to];
    for (let n = 0; n < 30; n++) {
      const mid = (low + high) / 2;
      if (progress(mid) < want) low = mid;
      else high = mid;
    }
    const at = i < 92 ? high : lerp(drag.to, landed, (i - 91) / 9);
    return { at, matrix: dragged(at, new THREE.Matrix4()).clone(), beat: flailing(at) };
  });
  /** Their globes have each turned a little further than the last. */
  const turned = (i: number) => 0.55 * Math.sin(i * 2.4);
  /** It kicks four times as fast as the song while it is dragged. */
  function flailing(t: number) {
    return 16 + (t - drag.from) * 7;
  }
  const chorus = Array.from({ length: COPIES }, (_, i) => ROAD.getPointAt(lerp(0.016, 0.72, i / (COPIES - 1))).setY(0));

  /** How many of the trail are over glass. The rest are over the mouth of the bin, which reflects nothing. */
  const grounded = places.filter(({ matrix: { elements: e } }) => Math.hypot(e[12] - BASKET.at.x, e[14] - BASKET.at.z) > BASKET.radius + 1).length;

  const matrix = new THREE.Matrix4();
  const eye = v(0, 0, 0);
  const aim = v(0, 0, 0);
  const corner = v(0, 0, 0);
  const far = v(0, 0, 0);
  const tip = v(0, 0, 0);
  const box = v(2.6, 6, 2.6);
  /** The next act is drawn as well from here on, so the dancers get by on fewer triangles. */
  const leaving = timeOfBeat(62);
  const cuts = { wide: sung(ARROW, 'me'), inside: drag.to + 0.05, keys: sung(UNDO, 'hit'), dance: home };

  const heart = v(0, 0, 0);
  const lag = v(0, 0, 0);
  /** The middle of the box. It is round his body however he leans, and pulls ahead of him while he fights it. */
  function middle(t: number) {
    dragged(Math.min(t, drag.to), matrix);
    ROAD.getTangentAt(Math.max(0.001, progress(t)), lag);
    heart
      .set(0, 0.92, 0)
      .applyMatrix4(matrix)
      .addScaledVector(lag, 0.9 * struggle(t) * ramp(t, drag.from, drag.from + 0.1));
    heart.y += box.y / 2 - 0.92 * TALL + 0.12;
    return heart;
  }

  /** Where the tip of the arrow is, in the story. */
  function pointing(t: number, target: THREE.Vector3) {
    const k = ramp(t, drawn.from, drawn.to);
    corner.copy(START).add(v(box.x, 0.12, box.z));
    far.copy(START).add(v(-box.x, box.y + 0.12, -box.z));
    const arriving = ramp(t, swoop - 0.75, lands);
    target.set(lerp(corner.x + 26, corner.x, arriving), lerp(30, corner.y + 0.3, arriving ** 1.4), lerp(corner.z - 34, corner.z, arriving));
    if (k > 0) target.lerp(far, k);
    if (t > drag.from) {
      target.copy(middle(t)).add(v(-box.x, box.y / 2, -box.z).lerp(v(0.4, box.y / 2, 0), ramp(t, drag.from, drag.from + 0.3)));
    }
    const leave = ramp(t, drag.to, drag.to + 0.5);
    target.x += 5 * leave;
    target.y += 3 * leave;
    return target;
  }

  /** Points the eye and returns the lens. */
  function view(time: number, soft: boolean) {
    const through = (from: number, to: number) => (soft ? 0.5 : clamp((time - from) / (to - from), 0, 1));
    if (time < cuts.wide) {
      const s = through(timeOfBar(12.5) - 0.7, cuts.wide);
      eye.copy(START).add(v(lerp(-14.5, -13, s), 2.4, lerp(16.5, 14.5, s)));
      aim.copy(START).add(v(1.6, 3.3, -0.4));
      return 46;
    }
    if (time >= cuts.inside && time < cuts.keys) {
      const s = through(cuts.inside, cuts.keys);
      eye
        .copy(BASKET.at)
        .add(BASKET.seen)
        .add(v(lerp(-1, 0.5, s), 0, lerp(1, -1, s)));
      aim.copy(BASKET.at).add(v(3, -4.8, 0));
      return 62;
    }
    if (time < cuts.dance) {
      // One place for the drag and the undo, so that the way back is seen to be the way there.
      const s = time < cuts.inside ? through(cuts.wide, cuts.inside) : 1;
      eye.set(lerp(-25, -28, s), lerp(34, 41, s), lerp(50, 57, s));
      aim.set(-1, -2.5, -19);
      return 47;
    }
    // Along the line at the height of their chests, against the wave, and round to face the one who started it.
    const s = soft ? 1 : 1 - (1 - clamp((time - cuts.dance) / 1.3, 0, 1)) ** 2.2;
    const drift = soft ? 0.5 : clamp((time - cuts.dance) / 2.4, 0, 1);
    const [a, b, c] = [(1 - s) ** 2, 2 * s * (1 - s), s * s];
    eye.set(a * 19 - c * 18.5, 3.3 - 0.3 * s, a * 16.5 + b * 22 + c * lerp(23.6, 22.4, drift));
    aim.set(lerp(0, -8.4, s), lerp(4.3, 1.4, s), lerp(8.4, 11.5, s));
    return 46;
  }

  return {
    id: 'bin',
    scene,
    look: grade,
    update(cue: Cue) {
      const { time, soft } = cue;
      const t = story(time);
      // He stands against the brightest of the horizon until the drag, and its bloom would wash the orange out of him.
      grade.bloom = t < drag.from ? 0.22 : 0.6;
      const undone = time >= home;
      scene.add(performer.group, arrow.group);

      // Everything below that reads `t` is the same picture going there and coming back.
      const seen = cueAt(t, soft);
      const pulled = t > drag.from && !undone;
      if (undone) {
        performer.group.matrixAutoUpdate = true;
        performer.group.position.copy(START).add(v(-1.2, 0, 2.6 * ramp(time, home, timeOfBeat(62))));
        performer.group.rotation.set(0, -0.35, 0);
        performer.group.scale.setScalar(TALL);
      } else {
        dragged(t, matrix);
        matrix.decompose(performer.group.position, performer.group.quaternion, performer.group.scale);
      }
      const flail = pulled ? cueAt(timeOfBeat(flailing(Math.min(t, landed + 0.2))), soft) : seen;
      const tip0 = pointing(t, tip);
      const cage0 = ramp(t, drag.to, drag.to + 0.12);
      // Hello! It has come back for him. Then the box closes, and he pushes at the side of it that is catching him up.
      const hello = undone ? 0 : ramp(t, timeOfBar(12.5) - 0.5, timeOfBar(12.5) - 0.2) * (1 - ramp(t, drawn.from + 0.02, drawn.from + 0.24));
      const push = pulled ? struggle(t) * ramp(t, drag.from, drag.from + 0.08) : 0;
      if (push > 0) middle(t);
      const wall = heart.x - box.x + 0.1;
      const touch: Touch[] = [
        {
          hand: 'right',
          at: hello > 0 ? v(START.x - 1.75, 5.95, START.z - 1.4).add(v(0.75, 0.42, 0.66).multiplyScalar((soft ? 0.3 : 0.95) * Math.sin(seen.beat * Math.PI * 2))) : v(wall, heart.y + 0.7, heart.z - 0.75),
          amount: Math.max(hello, push),
        },
        { hand: 'left', at: v(wall, heart.y + 0.5, heart.z + 0.75), amount: push },
      ];
      performer.update(undone ? cue : { ...flail, voice: cue.voice }, {
        move: undone ? 'groove' : pulled ? FLAIL : 'idle',
        was: pulled ? 'walk' : undefined,
        blend: pulled ? 1 - struggle(t) : 1,
        touch,
        energy: 1,
        gaze: t < drag.from ? tip0 : undefined,
        storm: undone ? 0 : ramp(t, drag.from - 0.1, drag.from + 0.25),
        sun: undone ? 1 : 0,
        room: 0.9,
        glow: 0.12,
      });

      arrow.group.scale.setScalar(10);
      arrow.group.position.copy(tip0);
      const press = 0.9 * (ramp(t, drawn.from - 0.05, drawn.from) - ramp(t, drag.to - 0.03, drag.to + 0.05));
      const working = ramp(t, drawn.from - 0.1, drawn.from + 0.1) * (1 - ramp(t, drag.to, drag.to + 0.3));
      arrow.group.rotation.set(0, lerp(-0.75, -0.45, ramp(t, drag.from, drag.to)), lerp(2.0, 2.55 - 0.5 * Math.sin(progress(t) * 3.2), ramp(t, drawn.from, drawn.to)));
      arrow.update(undone ? cue : seen, { mood: undone ? 'dance' : working > 0.5 || t < drag.to ? 'grab' : 'hover', was: 'grab', blend: undone ? 1 : 1 - working, energy: 0.7, press });
      if (undone) {
        // It has let go. It is on its mark from the cut, clear of the dancers.
        arrow.group.position.set(-8.8, 13.5, -16);
        arrow.group.rotation.set(0, 0.05, 0);
      }
      arrow.studio.sky.set('#5d97ff');
      arrow.studio.ground.set('#123a9c');
      arrow.studio.key.set('#ffffff').multiplyScalar(1.4);
      arrow.studio.toward.set(-0.5, 0.65, 0.57).normalize();
      arrow.studio.glow.set('#4f86e8').multiplyScalar(0.28);

      if (pulled && t <= drag.to) {
        middle(t);
        const half = v(box.x, box.y / 2, box.z);
        cage.update(heart.clone().sub(half), heart.clone().add(half), 1, time);
      } else if (t <= drag.from) cage.update(corner.copy(START).add(v(box.x, 0.12, box.z)), t < drawn.from ? corner : tip0, Number(t >= drawn.from), time);
      else cage.update(spot, spot.clone().add(box), 1 - cage0 - 0.001, time);
      if (undone) cage.group.visible = false;

      const slam = (at: number) => (time < at - 0.34 ? 1 : time < at ? 1 - ((time - at + 0.34) / 0.34) ** 2 : 0);
      const hop = (at: number, x: number, z0: number, from: THREE.Vector3) => {
        const late = time - at - Math.hypot(x - from.x, z0 - from.z) / 62;
        return late > 0 && late < 0.34 ? 1.5 * Math.sin((late / 0.34) * Math.PI) * Math.exp(-Math.hypot(x - from.x, z0 - from.z) / 70) : 0;
      };
      for (const [i, key] of keys.entries()) {
        const at = i ? z : control;
        const beatOn = Math.floor(cue.beat) % 2 === i;
        const sunk = time > at ? 0.16 * Math.exp(-(time - at) * 6) * Math.cos((time - at) * 24) + (undone && beatOn ? 0.17 * cue.kick : 0) : 0;
        const y = slam(at) * 95;
        key.group.visible = key.mirror.visible = time > at - 0.36;
        key.group.position.copy(KEYS_AT[i]).setY(y);
        key.group.scale.set(1 + sunk * 0.25, 1 - sunk, 1 + sunk * 0.25);
        key.mirror.position.copy(KEYS_AT[i]).setY(-y);
        key.mirror.scale.set(1 + sunk * 0.25, -(1 - sunk), 1 + sunk * 0.25);
        key.plastic.emissiveIntensity = 0.1 + 0.55 * Math.exp(-Math.max(0, time - at) * 4) * Number(time >= at) + (undone && beatOn ? 0.3 * cue.kick : 0);
        plain.uniforms.uHits.value[i].set(KEYS_AT[i].x, KEYS_AT[i].z, time - at, soft ? 0.4 : 1);
      }
      plain.uniforms.uHits.value[2].set(corner.x, corner.z, t - drawn.from, t < drag.to ? 0.5 : 0);

      // Copies: solid wherever the story has already been.
      let shown = 0;
      let passing = 0;
      if (!undone) {
        for (const place of places) {
          if (place.at > t - 0.012) break;
          matrix.copy(place.matrix);
          const [x, z0] = [matrix.elements[12], matrix.elements[14]];
          if (!soft) matrix.elements[13] += hop(control, x, z0, KEYS_AT[0]) + hop(z, x, z0, KEYS_AT[1]);
          copies.set(shown, { matrix, move: place.at < drag.from + 0.35 ? 'walk' : FLAIL, beat: place.beat, turn: turned(shown++) });
        }
      } else {
        // Those the lens passes go in a set of their own, after all the others in the one the glass reflects.
        view(time, soft);
        const reach = time < leaving ? 17 : 11;
        const order = chorus.map((p, i) => ({ p, i, far: p.distanceTo(eye) })).sort((one, two) => Number(one.far < reach) - Number(two.far < reach) || one.far - two.far);
        for (const { p, i, far } of order) {
          const since = time - home + 0.06 - (Math.abs(i - 26) / COPIES) * 0.6;
          const pop = since > 0 ? 1 - Math.exp(-9 * since) * Math.cos(15 * since) : 0;
          const beat = cue.beat - i * 0.085;
          const f = beat - Math.floor(beat);
          matrix.makeRotationY(-0.35 - 0.3 * (i / COPIES)).scale(size.clone().multiplyScalar(Math.max(0.001, pop)));
          matrix.setPosition(p.x, soft ? 0 : 1.35 * Math.sin(Math.PI * f) ** 2, p.z);
          const copy = { matrix, move: 'groove', beat, turn: turned(i) } as const;
          if (far < reach && passing < CLOSE) nearby.set(passing++, copy);
          copies.set(shown++, copy);
        }
      }
      if (shown === 0) copies.set(shown++, { matrix: matrix.makeScale(0.0001, 0.0001, 0.0001), move: FLAIL, beat: 0 });
      copies.commit(shown, time, 0.9);
      nearby.commit(passing, time, 0.9);
      copies.mesh.count = shown - passing;
      mirrored.visible = time < cuts.inside || time >= cuts.keys;
      mirrored.count = undone ? shown : Math.min(shown, grounded);
      copies.mesh.geometry = time < leaving ? distant : faint;
    },
    camera(cue, camera) {
      const fov = view(cue.time, cue.soft);
      camera.position.copy(eye);
      if (!cue.soft) {
        const hit = Math.exp(-Math.max(0, cue.time - control) * 7) * Number(cue.time > control) * 0.7 + Math.exp(-Math.max(0, cue.time - z) * 7) * Number(cue.time > z);
        camera.position.y += hit * 0.5 * Math.cos((cue.time - control) * 38);
      }
      camera.near = 0.2;
      camera.far = 3000;
      camera.lookAt(aim);
      lens(camera, fov);
    },
    dispose() {
      performer.group.removeFromParent();
      arrow.group.removeFromParent();
      mirrored.removeFromParent();
      copies.mesh.removeFromParent();
      nearby.mesh.removeFromParent();
      copies.mesh.geometry = full;
      copies.dispose();
      nearby.mesh.geometry.dispose();
      nearby.mesh.geometry = whole;
      nearby.dispose();
      for (const geometry of [distant, faint, mirrored.geometry]) geometry.dispose();
      release(scene);
      environment.dispose();
    },
  };
};
