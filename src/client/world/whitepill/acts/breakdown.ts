import * as THREE from 'three';
import type { Handle } from '../../concert/act';
import type { Owner } from '../../concert/owner';
import type { Solid, Venue } from '../../concert/venue';
import { look, release, type MakeAct } from '../act';
import { buildCards } from '../paper/cards';
import { CIPHER, PLAIN } from '../paper/enigma';
import { lettering } from '../paper/glyphs';
import { buildGround } from '../paper/ground';
import { paperLight, skyChunk } from '../paper/light';
import { DAY, days, FOLDS, type FormName, gone, LANDINGS, Page, toWorld, type Anchor } from '../paper/page';
import { buildRotor, ROTOR, turned } from '../paper/rotor';
import { washi } from '../paper/washi';
import { TICK, TICKS, W } from '../paper/when';
import { beatAt, ramp, type Cue } from '../score';
import { clamp01, mix } from '../stage/kit';

const TONES = { cream: new THREE.Color('#efe2c6'), red: new THREE.Color('#a8121a'), blue: new THREE.Color('#17336a'), gold: new THREE.Color('#d99a35'), sky: new THREE.Color('#5fa9bd'), ink: new THREE.Color('#16121a') };

/** The page that falls on them: metres wide and tall, and how far in front of them it is hinged. The middle letter is a door. */
const LEAF = { wide: 27, tall: 17, away: 8.7, letters: [11, 5, 11] } as const;
const WORD = 'KID';
/** Panels round the rotor. */
const PANELS = { count: 26, radius: 21, wide: 4.1, tall: 6.4 };
/** Pixels of a forty-two, and how far ahead it is. */
const PIXELS = ['1010111', '1010001', '1110111', '0010100', '0010111'];
const SCREEN = { across: 11, down: 7, away: 30, size: 2.5 };
/** Metres from the middle of the basket to its sides, and how high they are. */
const BASKET = { half: 1.7, high: 1.02 };

/** How high the basket is over where it was folded. */
export function risen(time: number, soft: boolean) {
  const t = Math.max(0, time - W.work - 0.15);
  return (soft ? 6 : 15) * (t - 0.9 * (1 - Math.exp(-t / 0.9)));
}
/** Where one fold begins and the next has it. */
const during = (time: number, form: FormName, lead = 0, tail = 0) => {
  const i = FOLDS.findIndex((fold) => fold.form === form);
  return time >= FOLDS[i].at - lead && time < (FOLDS[i + 1]?.at ?? 1e9) + tail;
};
const foldOf = (form: FormName) => FOLDS.findIndex((fold) => fold.form === form);

/** As small as a full stop, on a sheet of paper as big as a town that folds itself again on every line. */
export const breakdown: MakeAct = async (kit) => {
  const { soft, host } = kit;
  const scene = new THREE.Scene();
  const letters = await lettering();
  const page = new Page();
  const light = paperLight();
  const fibre = washi();
  const shared = { ...light.uniforms, tFibre: { value: fibre }, tGlyph: { value: letters.texture } };
  const ground = buildGround(page, shared, letters.texture);
  const cards = buildCards(shared);
  const rotor = await buildRotor(shared);
  const backdrop = new THREE.Mesh(
    new THREE.SphereGeometry(1400, 48, 24),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: shared,
      vertexShader: 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0); }',
      fragmentShader: `varying vec3 vDir;\n${skyChunk}\nvoid main() { gl_FragColor = vec4(sky(normalize(vDir)), 1.0); }`,
    }),
  );
  backdrop.renderOrder = -2;
  backdrop.frustumCulled = false;
  scene.add(backdrop, ground.mesh, cards.mesh, rotor.mesh);
  light.casters.add(ground.caster, cards.caster, rotor.caster);
  const grade = look({ bloom: 0.5, bloomThreshold: 1.1, vignette: 0.3, saturation: 1.08, grain: 0.03 });

  const anchors = Object.fromEntries((['pleats', 'linen', 'rotor', 'book', 'bits', 'week', 'field'] as const).map((form) => [form, { x: 0, z: 0, yaw: 0 }])) as Record<FormName, Anchor>;
  const from = (form: FormName, owner: Owner) => page.anchor(foldOf(form), owner, anchors[form]);
  const pose = new THREE.Matrix4();
  const spin = new THREE.Matrix4();
  const at = new THREE.Vector3();
  const to = new THREE.Vector3();
  const basket = { x: 0, y: 0, z: 0, yaw: 0 };
  const venue: Venue = { ground: page.height, lens: 66 };
  const bounds = { x: 0, z: 0, radius: 40 };
  const wheel: Solid = { x: 0, z: 0, radius: ROTOR.radius - 0.3, top: ROTOR.high, turns: 0, footing: 'floor' };

  /** Stands something up on the sheet: `u` and `v` from where it was folded, turned to face the owner. */
  const stand = (anchor: Anchor, u: number, y: number, v: number, turn = 0) => pose.makeRotationY(anchor.yaw + turn).setPosition(toWorld(anchor, u, v, at, y));

  function panels(cue: Cue, owner: Owner) {
    const { time } = cue;
    if (!during(time, 'rotor', 0, 0.6)) return;
    const anchor = from('rotor', owner);
    const up = ramp(time, W.flick + 0.8, W.rotor + 0.1) * (1 - ramp(time, W.book, W.book + 0.45));
    for (let i = 0; i < PANELS.count; i++) {
      const a = ((i + 0.5) / PANELS.count) * Math.PI * 2;
      // The twelve in front of them say something, two words to the left and one to the right.
      const place = i < 6 ? i + 6 : i >= 20 ? i - 20 : -1;
      const settled = place < 0 ? 1e9 : mix(W.codes - 0.25, W.decoded, place / 11);
      const [plain, cipher] = place < 0 ? [0, (i * 7) % 26] : [PLAIN.charCodeAt(place) - 65, CIPHER.charCodeAt(place) - 65];
      // Every tick turns each of them over by one letter, until it has found its own.
      const ticks = turned(Math.min(time, settled)) / ((Math.PI * 2) / 26);
      const last = place < 0 ? 0 : turned(settled) / ((Math.PI * 2) / 26);
      const letter = (n: number) => String.fromCharCode(65 + ((((place < 0 ? cipher + n : plain - Math.round(last) + n) % 26) + 26) % 26));
      const n = Math.floor(ticks + 1e-6);
      const [front, back] = n % 2 ? [letter(n + 1), letter(n)] : [letter(n), letter(n + 1)];
      stand(anchor, Math.sin(a) * PANELS.radius, PANELS.tall * (0.62 - 1.3 * (1 - up)), Math.cos(a) * PANELS.radius, -a + ticks * Math.PI);
      const found = place >= 0 && time > settled;
      cards.put(pose, [PANELS.wide, PANELS.tall, 0.16], found ? TONES.gold : i % 2 ? TONES.cream : TONES.sky, 'print', { front, back, tall: 5.4, color: found ? TONES.red : TONES.blue });
    }
  }
  /** How far the page has come up, and then over: 0 lying away from them, 0.5 on end, 1 on top of them. */
  const tipped = (time: number) => 0.5 * ramp(time, W.book + 0.12, W.kid + 0.15) + 0.5 * clamp01((time - W.tips) / (W.slam - W.tips)) ** 2.2;
  function leaf(cue: Cue, owner: Owner) {
    const { time } = cue;
    if (!during(time, 'book', 0, 0.3)) return;
    const anchor = from('book', owner);
    // Whatever they do, the letter that is a door comes down over them.
    const local = { u: 0, v: 0 };
    const step = time < W.slam ? owner.at : (owner.trail.seen(W.slam, feet)?.at ?? owner.at);
    const [c, s] = [Math.cos(anchor.yaw), Math.sin(anchor.yaw)];
    local.u = (step.x - anchor.x) * c - (step.z - anchor.z) * s;
    local.v = -(step.x - anchor.x) * s - (step.z - anchor.z) * c;
    const angle = tipped(time) * Math.PI;
    const sunk = ramp(time, W.number, W.number + 0.3);
    let u = local.u - LEAF.wide / 2;
    for (const [i, letter] of [...WORD].entries()) {
      const wide = LEAF.letters[i];
      const middle = u + wide / 2;
      u += wide;
      pose.makeRotationY(anchor.yaw).setPosition(toWorld(anchor, middle, local.v + LEAF.away, at, 0.1 - sunk * 0.4));
      pose.multiply(spin.makeRotationX(angle - Math.PI / 2)).multiply(spin.makeTranslation(0, LEAF.tall / 2, 0));
      cards.put(pose, [wide, LEAF.tall, 0.14], [TONES.red, TONES.gold, TONES.blue][i], 'cut', { front: letter, tall: [15, 21, 15][i] });
    }
  }
  function screen(cue: Cue, owner: Owner) {
    const { time } = cue;
    if (!during(time, 'bits', 0, 0.5)) return;
    const anchor = from('bits', owner);
    const { across, down, away, size } = SCREEN;
    const sink = ramp(time, W.week, W.week + 0.4);
    for (let j = 0; j < down; j++)
      for (let i = 0; i < across; i++) {
        const on = PIXELS[j - 1]?.[i - 2] === '1';
        const wait = 0.05 * ((i * 7 + j * 5) % 9);
        const up = ramp(time, W.number + wait * 0.5, W.number + 0.35 + wait);
        const out = on ? 4.5 * ramp(time, W.number + 0.15 + wait, W.number + 0.45 + wait) : 0.5 * (0.5 + 0.5 * Math.sin(beatAt(time) * Math.PI * 2 + i * 1.7 + j * 2.3));
        const y = 1.6 + (down - 1 - j) * size - 26 * (1 - up) - 24 * sink;
        stand(anchor, (i - (across - 1) / 2) * size, y, away - out / 2);
        cards.put(pose, [size * 0.94, size * 0.94, size + out], on ? TONES.red : TONES.cream, 'bit');
      }
  }
  function week(cue: Cue, owner: Owner) {
    const { time } = cue;
    if (!during(time, 'week', 0, 0.6)) return;
    const anchor = from('week', owner);
    const edges = days(time);
    const up = ramp(time, W.week, W.week + 0.45);
    for (let day = 0; day < 7; day++) {
      const over = gone(day, time);
      for (const side of [-1, 1]) {
        const v = (edges[day] + edges[day + 1]) / 2;
        pose.makeRotationY(anchor.yaw + side * 0.5).setPosition(toWorld(anchor, side * (DAY.wide + 0.4), v, at, 0));
        // It falls outwards as its day goes, into the valley.
        pose.multiply(spin.makeRotationX(-1.9 * over - (1 - up) * 1.5)).multiply(spin.makeTranslation(side * 2.2, 3.6 - 7 * over, 0));
        cards.put(pose, [5.2, 6.4, 0.12], day > 4 ? TONES.gold : TONES.cream, 'day', { front: 'MTWTFSS'[day], tall: 5.2, color: TONES.red });
      }
    }
  }
  const feet = { time: 0, at: new THREE.Vector3(), yaw: 0, pitch: 0, size: 1, grounded: true, flying: false, way: 0, path: 0, floor: 0, stride: 0, carried: new THREE.Vector3() };
  /** Whatever day they end on, that is the one that is folded up round them. */
  function basketAt(time: number, owner: Owner) {
    const anchor = from('field', owner);
    return Object.assign(basket, { x: anchor.x, z: anchor.z, yaw: anchor.yaw, y: 0.2 + risen(time, soft) });
  }
  function carried(cue: Cue, owner: Owner) {
    const { time } = cue;
    if (time < W.ever) return;
    const { x, y, z, yaw } = basketAt(time, owner);
    const up = ramp(time, W.ever, W.after - 0.05);
    const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
    pose.makeRotationY(yaw).setPosition(x, y - 0.08, z);
    cards.put(pose, [BASKET.half * 2, 0.16, BASKET.half * 2], TONES.cream);
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      const [u, v] = [Math.sin(a) * BASKET.half, Math.cos(a) * BASKET.half];
      pose.makeRotationY(yaw - a).setPosition(x + u * c - v * s, y, z - u * s - v * c);
      pose.multiply(spin.makeRotationX(-(1 - up) * (Math.PI / 2))).multiply(spin.makeTranslation(0, BASKET.high / 2, 0));
      cards.put(pose, [BASKET.half * 2, BASKET.high, 0.12], i % 2 ? TONES.cream : TONES.red);
    }
  }

  function update(cue: Cue, owner: Owner) {
    const { time, beat } = cue;
    page.pose(time, owner);
    ground.update(time, beat);
    cards.clear();
    panels(cue, owner);
    leaf(cue, owner);
    screen(cue, owner);
    week(cue, owner);
    carried(cue, owner);
    cards.commit();
    const middle = from('rotor', owner);
    const out = ramp(time, W.flick + 0.5, W.rotor - 0.15) * (1 - ramp(time, W.book, W.book + 0.3));
    const current = ramp(time, W.codes - 0.3, W.decoded) * (1 - ramp(time, W.book - 0.1, W.book + 0.1));
    rotor.update(middle.x, middle.z, middle.yaw, -turned(time), out, 0.15 + current, time * 0.9);
    ground.uniforms.uTick.value = 0.2 + current;
    ground.uniforms.uRun.value = time * 0.6;
    light.uniforms.uDusk.value = ramp(time, W.ever, W.over) + ramp(time, W.over - 0.2, W.end);
    light.render(host.renderer, page.now.x, page.now.z);
    grade.exposure = mix(1.02, 1.12, ramp(time, W.work, W.end));
  }

  return {
    id: 'breakdown',
    scene,
    look: grade,
    update,
    spawn: () => ({ at: new THREE.Vector3(0, 0.6, 0), yaw: 0 }),
    focus(cue, out, owner) {
      const { time } = cue;
      const anchor = page.anchor(
        Math.max(
          1,
          FOLDS.findLastIndex((fold) => time >= fold.at),
        ),
        owner,
        anchors.plain ?? { x: 0, z: 0, yaw: 0 },
      );
      if (time < W.flick) return toWorld(anchor, 0, 40, out, 12);
      if (time < W.book) return toWorld(anchor, 0, PANELS.radius, out, 4.2);
      if (time < W.slam) return toWorld(anchor, 0, LEAF.away + 3, out, 6.5 * (1 - ramp(time, W.tips, W.slam)) + 2);
      if (time < W.week) return toWorld(anchor, 0, SCREEN.away, out, 9.5);
      if (time < W.ever) return toWorld(anchor, 0, mix(20, 34, ramp(time, W.week, W.ever)), out, 2.4);
      return toWorld(anchor, 0, 60, out, 6 + risen(time, soft));
    },
    venue(cue, owner) {
      const { time } = cue;
      page.pose(time, owner);
      const { now } = page;
      Object.assign(venue, { ground: page.height, solids: undefined, slick: 0, gravity: 1, footing: 'soft', bounds });
      Object.assign(bounds, { x: now.x, z: now.z, radius: 40 });
      if (time > W.flick + 0.5 && time < W.book + 0.3) {
        const { x, z } = from('rotor', owner);
        const up = ramp(time, W.flick + 0.5, W.rotor - 0.15) * (1 - ramp(time, W.book, W.book + 0.3));
        wheel.x = x;
        wheel.z = z;
        wheel.top = ROTOR.high - (1 - up) * (ROTOR.high + 0.4);
        const tick = TICKS.find((start) => time >= start && time < start + TICK);
        const k = tick === undefined ? 0 : (time - tick) / TICK;
        wheel.turns = tick === undefined ? 0 : (-((Math.PI * 2) / 26) * 6 * k * (1 - k)) / TICK;
        venue.solids = [wheel];
      }
      if (time > W.week && time < W.ever + 0.1) venue.gravity = 1.35;
      if (time >= W.ever + 0.1) {
        const { x, y, z } = basketAt(time, owner);
        venue.ground = () => y;
        Object.assign(bounds, { x, z, radius: BASKET.half - 0.42 });
        venue.footing = 'floor';
      }
      return venue;
    },
    play(cue, owner, dt) {
      const { time } = cue;
      const { body } = owner;
      const now = (moment: number) => time >= moment && time - dt < moment;
      if (now(W.flick)) {
        const { x, z } = owner.at;
        body.lob(to.set(x, ROTOR.high, z), 1.7);
        host.sound('whoosh', 0.8);
      }
      if (now(W.start + 0.05)) host.sound('rustle', 1);
      for (const fold of FOLDS) if (fold.at > W.flick && now(fold.at)) host.sound('rustle', 0.9);
      if (TICKS.some(now)) host.sound('click', 0.8);
      if (now(W.slam)) {
        host.sound('thud', 1);
        body.shake(0.9);
      }
      for (const [i, hop] of W.hops.entries())
        if (now(hop)) {
          toWorld(from('week', owner), 0, LANDINGS[i], to, 0.2);
          body.lob(to, 0.75);
        }
      if (now(W.work)) host.sound('whoosh', 1);
    },
    prompt: () => null,
    grip: (): Handle | null => null,
    dispose() {
      letters.dispose();
      light.dispose();
      page.texture.dispose();
      release(scene);
    },
  };
};
