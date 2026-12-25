import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { seeded } from '../stage/kit';

/** How a part of a world keeps moving, about a point of its own. */
export const MOVES = { still: 0, wave: 1, turn: 2, bob: 3, orbit: 4, toast: 5, hop: 6, sway: 7 } as const;
type Moving = { how: keyof typeof MOVES; about?: readonly [x: number, y: number, z: number]; late?: number };
type Part = { glow?: number; moving?: Moving };

/** Everything in a world stands on this, in a ball of glass that is 1 from its middle to its side. */
const FLOOR = -0.46;

/** Merged solids. `tone` is the paint, with how much of it is light of its own as the alpha. */
class Maker {
  private readonly parts: THREE.BufferGeometry[] = [];
  private readonly paint = new THREE.Color();
  readonly random: () => number;
  constructor(seed: number) {
    this.random = seeded(seed);
  }
  add(geometry: THREE.BufferGeometry, colour: string, { glow = 0, moving }: Part = {}) {
    const plain = geometry.index ? geometry.toNonIndexed() : geometry;
    if (plain !== geometry) geometry.dispose();
    const count = plain.getAttribute('position').count;
    this.paint.set(colour);
    const tone = new Float32Array(count * 4);
    const pivot = new Float32Array(count * 4);
    const [x, y, z] = moving?.about ?? [0, 0, 0];
    for (let i = 0; i < count; i++) {
      tone.set([this.paint.r, this.paint.g, this.paint.b, glow], i * 4);
      pivot.set([x, y, z, moving ? MOVES[moving.how] + (moving.late ?? 0) : 0], i * 4);
    }
    plain.setAttribute('tone', new THREE.BufferAttribute(tone, 4));
    plain.setAttribute('pivot', new THREE.BufferAttribute(pivot, 4));
    plain.deleteAttribute('uv');
    this.parts.push(plain);
    return this;
  }
  /** Adds what `build` makes, stood somewhere else, turned and sized. */
  at(x: number, y: number, z: number, size: number, yaw: number, build: (maker: Maker) => void) {
    const from = this.parts.length;
    build(this);
    const move = new THREE.Matrix4()
      .makeRotationY(yaw)
      .scale(new THREE.Vector3(size, size, size))
      .setPosition(x, y, z);
    const point = new THREE.Vector3();
    for (const part of this.parts.slice(from)) {
      part.applyMatrix4(move);
      const pivot = part.getAttribute('pivot') as THREE.BufferAttribute;
      for (let i = 0; i < pivot.count; i++) {
        point.set(pivot.getX(i), pivot.getY(i), pivot.getZ(i)).applyMatrix4(move);
        pivot.setXYZ(i, point.x, point.y, point.z);
      }
    }
    return this;
  }
  done() {
    const whole = mergeGeometries(this.parts);
    for (const part of this.parts) part.dispose();
    return whole;
  }
}

const box = (w: number, h: number, d: number, x = 0, y = 0, z = 0) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
const ball = (r: number, x = 0, y = 0, z = 0, fine = 12) => new THREE.SphereGeometry(r, fine, Math.max(5, fine >> 1)).translate(x, y, z);
const post = (top: number, foot: number, h: number, x = 0, y = 0, z = 0, sides = 10) => new THREE.CylinderGeometry(top, foot, h, sides).translate(x, y + h / 2, z);
const cone = (r: number, h: number, x = 0, y = 0, z = 0, sides = 8) => new THREE.ConeGeometry(r, h, sides).translate(x, y + h / 2, z);
const bean = (r: number, h: number, x = 0, y = 0, z = 0) => new THREE.CapsuleGeometry(r, h, 4, 10).translate(x, y, z);

/** Ground that fills the ball from side to side, a little higher in the middle. */
function ground(maker: Maker, colour: string, under: string, rise = 0.07) {
  const profile: THREE.Vector2[] = [];
  for (let i = 0; i <= 8; i++) profile.push(new THREE.Vector2(0.872 * (i / 8), FLOOR + rise * (1 - (i / 8) ** 2)));
  maker.add(new THREE.LatheGeometry(profile, 36), colour);
  const bowl: THREE.Vector2[] = [];
  for (let i = 0; i <= 8; i++) {
    const a = Math.asin(FLOOR / 0.985) - (i / 8) * 0.62;
    bowl.push(new THREE.Vector2(Math.cos(a) * 0.985, Math.sin(a) * 0.985));
  }
  maker.add(new THREE.LatheGeometry(bowl, 36), under);
}

type Bearing = { left?: number; right?: number; waves?: boolean; sits?: boolean; moving?: Moving; colour?: string };
/** One of us, about one and a half high, facing +z. The arms are raised by so many radians. */
function droid(maker: Maker, { left = 0.25, right = 0.25, waves = false, sits = false, moving, colour = '#e8622a' }: Bearing = {}) {
  const part = { moving };
  const seat = sits ? 0.24 : 0;
  maker.add(box(0.5, 0.46, 0.36, 0, 0.62 - seat, 0), colour, part).add(box(0.56, 0.4, 0.44, 0, 1.12 - seat, 0), colour, part);
  maker.add(box(0.46, 0.24, 0.03, 0, 1.12 - seat, 0.225), '#0c0d12', part);
  for (const x of [-0.11, 0.11]) {
    maker.add(ball(0.045, x, 1.13 - seat, 0.245, 8), '#bfe8ff', { glow: 2.4, moving });
    maker.add(sits ? box(0.14, 0.14, 0.44, x * 1.3, 0.2, 0.26) : box(0.15, 0.4, 0.18, x * 1.25, 0.2, 0), '#3a3d46', part);
  }
  maker.add(post(0.02, 0.02, 0.16, 0, 1.32 - seat, 0, 5), '#3a3d46', part).add(ball(0.05, 0, 1.5 - seat, 0, 8), '#ffb347', { glow: 1.6, moving });
  for (const [side, up] of [
    [-1, left],
    [1, right],
  ] as const) {
    const arm = bean(0.065, 0.32, 0, -0.18, 0)
      .rotateZ(side * up)
      .translate(side * 0.31, 0.78 - seat, 0);
    maker.add(arm, '#3a3d46', side > 0 && waves ? { moving: { how: 'wave', about: [side * 0.31, 0.78 - seat, 0] } } : part);
  }
}
function person(maker: Maker, coat: string, { moving, hair = '#3b2418', reach = 0.3 }: { moving?: Moving; hair?: string; reach?: number } = {}) {
  const part = { moving };
  maker
    .add(bean(0.2, 0.42, 0, 0.72, 0), coat, part)
    .add(ball(0.17, 0, 1.28, 0), '#d99a72', part)
    .add(ball(0.185, 0, 1.33, -0.035), hair, part);
  for (const side of [-1, 1]) {
    maker.add(bean(0.08, 0.34, side * 0.11, 0.24, 0), '#26304a', part);
    maker.add(
      bean(0.06, 0.34, 0, -0.18, 0)
        .rotateZ(side * reach)
        .translate(side * 0.22, 0.98, 0),
      coat,
      part,
    );
  }
}

/** A paper clip: one wire, bent round three times. */
function clip() {
  const points: THREE.Vector3[] = [];
  const bend = (x: number, y: number, r: number, from: number) => {
    for (let i = 0; i <= 5; i++) points.push(new THREE.Vector3(x + r * Math.cos(from + (i / 5) * Math.PI), y + r * Math.sin(from + (i / 5) * Math.PI), 0));
  };
  points.push(new THREE.Vector3(0.2, -0.3, 0));
  bend(0, 0.42, 0.2, 0);
  bend(0.05, -0.55, 0.25, Math.PI);
  bend(0.02, 0.58, 0.28, 0);
  points.push(new THREE.Vector3(-0.26, -0.2, 0));
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points, false, 'catmullrom', 0.2), 30, 0.036, 5);
}

type World = { title: string; build(maker: Maker): void };
/** Fourteen million and some, of which these are ten. A few of them went well. */
export const WORLDS: readonly World[] = [
  {
    title: 'EVERYTHING IS PAPER CLIPS',
    build(maker) {
      ground(maker, '#8d95a3', '#4d5460', 0.16);
      const { random } = maker;
      for (let i = 0; i < 26; i++) {
        const a = random() * Math.PI * 2;
        const r = 0.74 * Math.sqrt(random());
        const size = 0.13 + 0.1 * random();
        const made = clip()
          .rotateX(-Math.PI / 2 + (random() - 0.5) * 1.3)
          .rotateY(random() * 6)
          .scale(size, size, size)
          .translate(Math.sin(a) * r, FLOOR + 0.17 * (1 - r * r) + 0.03, Math.cos(a) * r);
        maker.add(made, ['#c9d2de', '#c9d2de', '#b8252c', '#d39a34', '#2b5fa8'][i % 5]);
      }
      maker.at(0, FLOOR + 0.13, 0.1, 0.42, 0, (m) => {
        droid(m, { right: 2.5, waves: true });
        m.add(clip().scale(0.42, 0.42, 0.42).translate(0.62, 1.35, 0.06), '#ffd36b', { glow: 0.5, moving: { how: 'wave', about: [0.31, 0.78, 0] } });
      });
      maker.add(clip().scale(0.24, 0.24, 0.24).rotateZ(0.7).translate(-0.42, 0.45, -0.35), '#f3ead2', { glow: 0.9, moving: { how: 'sway', about: [-0.42, 0.45, -0.35] } });
    },
  },
  {
    title: 'THE CATS TOOK OVER',
    build(maker) {
      ground(maker, '#7a1f2b', '#3a1018');
      maker.add(post(0.34, 0.4, 0.1, 0, FLOOR + 0.05, -0.12, 24), '#c99a45').add(post(0.26, 0.3, 0.09, 0, FLOOR + 0.15, -0.12, 24), '#e3bd68');
      maker
        .add(box(0.5, 0.62, 0.08, 0, FLOOR + 0.5, -0.36), '#8a1420')
        .add(ball(0.07, -0.25, FLOOR + 0.84, -0.36), '#e3bd68')
        .add(ball(0.07, 0.25, FLOOR + 0.84, -0.36), '#e3bd68');
      const fur = '#e79038';
      maker.at(0, FLOOR + 0.24, -0.1, 1, 0, (m) => {
        m.add(ball(0.2, 0, 0.16, 0, 16).scale(1, 1.05, 0.95), fur)
          .add(ball(0.12, 0, 0.12, 0.13), '#f6e6cd')
          .add(ball(0.16, 0, 0.42, 0.04, 16).scale(1.1, 0.92, 1), fur);
        for (const x of [-1, 1]) {
          m.add(cone(0.06, 0.12, x * 0.1, 0.52, 0.03, 4), fur).add(ball(0.022, x * 0.065, 0.45, 0.19, 8), '#b8ff6a', { glow: 1.3 });
          m.add(ball(0.055, x * 0.09, 0.02, 0.17, 8), '#f6e6cd');
        }
        m.add(ball(0.018, 0, 0.41, 0.2, 6), '#5b2320');
        const tail = new THREE.CatmullRomCurve3([new THREE.Vector3(0.12, 0.05, -0.12), new THREE.Vector3(0.32, 0.06, -0.02), new THREE.Vector3(0.36, 0.26, 0.05), new THREE.Vector3(0.28, 0.36, 0.08)]);
        m.add(new THREE.TubeGeometry(tail, 14, 0.036, 7), fur, { moving: { how: 'wave', about: [0.12, 0.05, -0.12] } });
        const crown = [0, 1, 2, 3, 4].map((i) => cone(0.028, 0.08, Math.sin(i * 1.2566) * 0.075, 0.57, 0.03 + Math.cos(i * 1.2566) * 0.075, 4));
        for (const point of crown) m.add(point, '#ffd45a', { glow: 0.5 });
      });
      for (const [i, x] of [-0.52, -0.28, 0.28, 0.52].entries()) {
        const late = i * 0.2;
        maker.at(x, FLOOR + 0.03, 0.42 - Math.abs(x) * 0.35, 0.21, Math.PI + x * 0.8, (m) =>
          i % 2 ? droid(m, { left: 2.4, right: 2.4, moving: { how: 'bob', late } }) : person(m, ['#2b5fa8', '', '#d39a34'][i] ?? '#2f7d6a', { reach: 2.6, moving: { how: 'bob', late } }),
        );
      }
    },
  },
  {
    title: 'STILL WAITING FOR A REPLY',
    build(maker) {
      ground(maker, '#5d6b46', '#2c3426');
      maker.at(0.02, FLOOR + 0.05, 0.05, 0.5, 0, (m) => {
        for (const y of [0.42, 0.72, 0.9]) m.add(box(1.5, y > 0.5 ? 0.12 : 0.07, y > 0.5 ? 0.06 : 0.46, 0, y, y > 0.5 ? -0.26 : 0), '#8a5a30');
        for (const x of [-0.6, 0.6]) m.add(box(0.08, 0.95, 0.09, x, 0.47, -0.24), '#23252c').add(box(0.08, 0.42, 0.42, x, 0.21, 0.02), '#23252c');
        m.at(-0.36, 0.22, 0.02, 0.78, 0.35, (one) => droid(one, { sits: true, left: 0.1, right: 0.1, moving: { how: 'sway', about: [0, 0, 0] } }));
        m.add(post(0.07, 0.055, 0.15, 0.32, 0.46, 0.05), '#f1eadb').add(ball(0.06, 0.32, 0.6, 0.05, 8), '#5a3a22');
      });
      maker.add(post(0.018, 0.024, 0.98, 0.56, FLOOR + 0.02, -0.12, 8), '#20242c').add(ball(0.075, 0.56, FLOOR + 1.03, -0.12), '#ffd38a', { glow: 3.2 });
      const { random } = maker;
      for (let i = 0; i < 22; i++) {
        const a = random() * 6.28;
        const r = 0.3 + 0.5 * random();
        maker.add(new THREE.CircleGeometry(0.03, 5).rotateX(-Math.PI / 2 + 0.3).translate(Math.sin(a) * r, FLOOR + 0.05 + 0.03 * random(), Math.cos(a) * r), ['#d7662a', '#c9962f', '#a5321f'][i % 3]);
      }
      maker.add(post(0.045, 0.07, 0.62, -0.55, FLOOR, -0.34), '#4a2f20');
      for (const [x, y, r] of [
        [-0.55, 0.32, 0.23],
        [-0.38, 0.24, 0.16],
        [-0.68, 0.2, 0.15],
      ])
        maker.add(ball(r, x, y, -0.34, 10), '#c5541f', { moving: { how: 'sway', about: [-0.55, FLOOR, -0.34] } });
    },
  },
  {
    title: 'THE TOASTER WON',
    build(maker) {
      ground(maker, '#d8c49a', '#6d5836');
      maker.at(0, FLOOR + 0.06, -0.05, 1, 0, (m) => {
        m.add(
          new THREE.CapsuleGeometry(0.2, 0.36, 6, 18)
            .rotateZ(Math.PI / 2)
            .scale(1, 1.05, 0.95)
            .translate(0, 0.26, 0),
          '#d6dde6',
        );
        m.add(box(0.76, 0.06, 0.36, 0, 0.05, 0), '#20232b')
          .add(box(0.42, 0.02, 0.06, 0, 0.47, 0.07), '#120d0a')
          .add(box(0.42, 0.02, 0.06, 0, 0.47, -0.07), '#120d0a');
        m.add(box(0.05, 0.05, 0.1, 0.41, 0.3, 0), '#c4141c');
        for (const x of [-0.1, 0.1]) m.add(ball(0.034, x, 0.29, 0.185, 10), '#ffd98a', { glow: 1.8 });
        m.add(new THREE.TorusGeometry(0.075, 0.012, 6, 14, Math.PI).rotateZ(Math.PI).translate(0, 0.235, 0.198), '#20232b');
        for (const [i, z] of [0.07, -0.07].entries()) {
          const moving = { how: 'toast', late: i * 0.35 } as const;
          m.add(box(0.3, 0.3, 0.045, 0, 0.42, z), '#d8923f', { moving }).add(box(0.25, 0.25, 0.05, 0, 0.42, z), '#f3cf8a', { moving });
        }
      });
      for (const [i, x] of [-0.62, 0.62].entries()) {
        maker.add(post(0.012, 0.014, 0.75, x, FLOOR, -0.1, 6), '#8a6a34');
        maker.add(box(0.24, 0.15, 0.012, x + 0.13, FLOOR + 0.66, -0.1), '#c4141c', { moving: { how: 'wave', about: [x, FLOOR + 0.66, -0.1], late: i * 0.3 } });
        maker.add(box(0.07, 0.075, 0.016, x + 0.13, FLOOR + 0.66, -0.1), '#f3cf8a', { moving: { how: 'wave', about: [x, FLOOR + 0.66, -0.1], late: i * 0.3 } });
      }
      for (let i = 0; i < 9; i++) {
        const a = -1.05 + (i / 8) * 2.1;
        maker.at(Math.sin(a) * 0.66, FLOOR + 0.02, Math.cos(a) * 0.62, 0.17, a + Math.PI, (m) => droid(m, { left: 2.7, right: 2.7, colour: ['#e8622a', '#2b5fa8', '#d39a34'][i % 3], moving: { how: 'hop', late: (i % 3) * 0.3 } }));
      }
    },
  },
  {
    title: 'ONLY THE DUCK WAS READY',
    build(maker) {
      ground(maker, '#12557a', '#0b2f49', 0.03);
      const swims = { how: 'bob' } as const;
      maker.at(0.02, FLOOR + 0.05, 0.12, 1, 0.5, (m) => {
        m.add(ball(0.27, 0, 0.13, -0.02, 18).scale(1, 0.78, 1.2), '#ffcb1f', { moving: swims }).add(ball(0.175, 0, 0.43, 0.15, 16), '#ffcb1f', { moving: swims });
        m.add(
          cone(0.075, 0.15, 0, 0, 0, 8)
            .rotateX(Math.PI / 2)
            .scale(1.25, 0.55, 1)
            .translate(0, 0.41, 0.29),
          '#ee6a1a',
          { moving: swims },
        );
        m.add(cone(0.11, 0.2, 0, 0, 0, 8).rotateX(-0.9).translate(0, 0.18, -0.32), '#ffcb1f', { moving: swims });
        for (const x of [-1, 1]) m.add(ball(0.026, x * 0.085, 0.48, 0.295, 8), '#0c0d12', { moving: swims });
      });
      maker.at(-0.52, FLOOR - 0.06, -0.3, 1, 0.4, (m) => {
        m.add(box(0.34, 0.24, 0.3, 0, 0.06, 0), '#c9b08a')
          .add(cone(0.31, 0.22, 0, 0.17, 0, 4).rotateY(Math.PI / 4), '#a33a28')
          .add(box(0.07, 0.16, 0.07, 0.1, 0.33, 0.05), '#7a4030');
      });
      maker.at(0.52, FLOOR - 0.04, -0.42, 1, -0.3, (m) => {
        m.add(post(0.02, 0.02, 0.5, 0, 0, 0, 6), '#59636e')
          .add(box(0.42, 0.13, 0.02, 0, 0.44, 0), '#1c7a4a')
          .add(box(0.3, 0.02, 0.03, 0, 0.44, 0.004), '#f1eadb');
      });
      for (let i = 0; i < 7; i++) maker.add(new THREE.TorusGeometry(0.16 + 0.1 * i, 0.006, 4, 40).rotateX(Math.PI / 2).translate(0.02, FLOOR + 0.045 - i * 0.003, 0.12), '#5fb3cf', { moving: { how: 'bob', late: 0.1 * i } });
    },
  },
  {
    title: 'IT KEPT THE FLOWER ALIVE',
    build(maker) {
      ground(maker, '#9a9890', '#55534f', 0.14);
      const { random } = maker;
      for (let i = 0; i < 9; i++) {
        const a = random() * 6.28;
        const r = 0.25 + 0.5 * random();
        const wide = 0.04 + 0.07 * random();
        maker.add(new THREE.TorusGeometry(wide, wide * 0.28, 6, 18).rotateX(Math.PI / 2).translate(Math.sin(a) * r, FLOOR + 0.135 * (1 - r * r), Math.cos(a) * r), '#b7b4aa');
      }
      maker.at(-0.2, FLOOR + 0.12, 0.08, 0.4, 0.9, (m) => {
        droid(m, { right: 1.35, moving: { how: 'sway', about: [0, 0, 0] }, colour: '#f1eadb' });
        m.add(post(0.1, 0.12, 0.2, 0.68, 0.66, 0.05), '#c4141c', { moving: { how: 'sway', about: [0, 0, 0] } });
        m.add(post(0.02, 0.03, 0.26, 0, 0, 0, 6).rotateZ(-1).translate(0.78, 0.72, 0.05), '#c4141c', { moving: { how: 'sway', about: [0, 0, 0] } });
      });
      maker.at(0.27, FLOOR + 0.12, 0.22, 1, 0, (m) => {
        m.add(post(0.012, 0.014, 0.28, 0, 0, 0, 6), '#4f9a45', { moving: { how: 'sway', about: [0, 0, 0] } });
        for (let i = 0; i < 7; i++) m.add(ball(0.05, Math.sin(i * 0.8976) * 0.075, 0.3 + Math.cos(i * 0.8976) * 0.075, 0.01, 8).scale(1, 1, 0.5), '#ff6a4a', { glow: 0.5, moving: { how: 'sway', about: [0, 0, 0] } });
        m.add(ball(0.04, 0, 0.3, 0.03, 8), '#ffd45a', { glow: 0.8, moving: { how: 'sway', about: [0, 0, 0] } });
      });
      maker.add(ball(0.2, 0.36, 0.42, -0.42, 20), '#1f66b8', { glow: 0.5, moving: { how: 'turn', about: [0.36, 0.42, -0.42] } });
      for (let i = 0; i < 6; i++) {
        const a = i * 1.1;
        maker.add(ball(0.075, 0.36 + Math.sin(a) * 0.145, 0.42 + 0.08 * Math.sin(i * 2.4), -0.42 + Math.cos(a) * 0.145, 8), i % 3 ? '#4f9a45' : '#e9f2f6', { glow: 0.4, moving: { how: 'turn', about: [0.36, 0.42, -0.42] } });
      }
    },
  },
  {
    title: 'SOMEBODY LEFT A LIGHT ON',
    build(maker) {
      ground(maker, '#c4d3e6', '#6d7f99', 0.05);
      const { random } = maker;
      const houses: [number, number, number, number, number][] = [
        [-0.5, -0.3, 0.2, 0.5, 0.2],
        [-0.22, -0.46, 0.22, 0.8, -0.1],
        [0.08, -0.4, 0.2, 0.6, 0.1],
        [0.38, -0.42, 0.22, 0.95, 0],
        [0.6, -0.16, 0.18, 0.45, -0.3],
        [-0.62, 0.06, 0.16, 0.32, 0.5],
        [0.16, 0.12, 0.26, 0.3, -0.2],
      ];
      for (const [i, [x, z, wide, tall, turn]] of houses.entries())
        maker.at(x, FLOOR + 0.01, z, 1, turn, (m) => {
          m.add(box(wide, tall, wide * 0.9, 0, tall / 2, 0), i === 6 ? '#6b4a3a' : ['#2a3550', '#33405e', '#222c44'][i % 3]);
          m.add(i === 6 ? cone(wide * 0.84, 0.16, 0, tall, 0, 4).rotateY(Math.PI / 4) : box(wide * 1.08, 0.035, wide * 0.98, 0, tall + 0.015, 0), '#eef4fb');
          if (i !== 6) for (let k = 0; k < 6; k++) if (random() < 0.8) m.add(box(0.032, 0.045, 0.01, (random() - 0.5) * wide * 0.7, 0.1 + tall * 0.8 * random(), wide * 0.45), '#10182a');
        });
      maker.at(0.16, FLOOR + 0.01, 0.12, 1, -0.2, (m) => {
        m.add(box(0.09, 0.1, 0.012, 0.045, 0.16, 0.12), '#ffb54a', { glow: 4.2 })
          .add(box(0.012, 0.1, 0.02, 0.045, 0.16, 0.122), '#4a3026')
          .add(box(0.07, 0.15, 0.014, -0.075, 0.075, 0.118), '#8a1420');
        m.add(
          new THREE.CircleGeometry(0.17, 20)
            .rotateX(-Math.PI / 2)
            .scale(0.7, 1, 1)
            .translate(0.045, 0.052, 0.3),
          '#ffb863',
          { glow: 0.55 },
        );
      });
      for (const [x, z] of [
        [-0.2, 0.34],
        [-0.36, 0.2],
        [0.56, 0.24],
      ])
        for (const [y, r] of [
          [0, 0.12],
          [0.11, 0.09],
          [0.2, 0.06],
        ])
          maker.add(cone(r, 0.17, x, FLOOR + 0.04 + y, z, 9), y > 0.15 ? '#eef4fb' : '#29604a');
    },
  },
  {
    title: 'THEY DANCED ANYWAY',
    build(maker) {
      ground(maker, '#2b2140', '#171226', 0.02);
      for (let i = 0; i < 6; i++)
        for (let j = 0; j < 6; j++)
          if (Math.hypot(i - 2.5, j - 2.5) < 3.2)
            maker.add(box(0.17, 0.02, 0.17, (i - 2.5) * 0.185, FLOOR + 0.035, (j - 2.5) * 0.185), ['#e0457b', '#3b7be0', '#f0b23a', '#4fbf8a'][(i * 2 + j * 3) % 4], { glow: 0.55, moving: { how: 'still' } });
      maker.at(-0.13, FLOOR + 0.05, 0.05, 0.46, 0.9, (m) => droid(m, { left: 1.7, right: 1.7, moving: { how: 'hop' } }));
      maker.at(0.18, FLOOR + 0.05, 0.08, 0.46, -0.9, (m) => person(m, '#d8344a', { reach: 1.9, moving: { how: 'hop', late: 0.5 } }));
      maker.add(post(0.004, 0.004, 0.32, 0, 0.52, 0, 4), '#9aa3b5').add(new THREE.IcosahedronGeometry(0.13, 2).translate(0, 0.5, 0), '#eaf0ff', { glow: 1.1, moving: { how: 'turn', about: [0, 0.5, 0] } });
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * 6.283;
        maker.add(ball(0.02, Math.sin(a) * 0.62, 0.34 - 0.07 * Math.cos(a * 4), Math.cos(a) * 0.62, 6), ['#ffd45a', '#ff7a5a', '#8ad0ff'][i % 3], { glow: 2.4 });
      }
      for (const x of [-0.62, 0.62])
        maker
          .add(box(0.18, 0.4, 0.18, x, FLOOR + 0.2, -0.2), '#14131c')
          .add(new THREE.CylinderGeometry(0.06, 0.06, 0.02, 14).rotateX(Math.PI / 2).translate(x, FLOOR + 0.27, -0.1), '#5a5468')
          .add(new THREE.CylinderGeometry(0.035, 0.035, 0.02, 12).rotateX(Math.PI / 2).translate(x, FLOOR + 0.12, -0.1), '#5a5468');
    },
  },
  {
    title: 'ALL THE LAUNDRY IS DONE',
    build(maker) {
      ground(maker, '#e6d2ae', '#8a7146');
      const tints = ['#c4141c', '#2b5fa8', '#f1eadb', '#d39a34', '#2f7d6a', '#e58a9a'];
      for (const [column, [x, z, high]] of (
        [
          [-0.5, -0.12, 9],
          [-0.2, -0.36, 14],
          [0.16, -0.38, 17],
          [0.5, -0.16, 11],
          [0.58, 0.22, 5],
          [-0.6, 0.24, 6],
        ] as const
      ).entries())
        for (let i = 0; i < high; i++)
          maker.add(box(0.25, 0.05, 0.2, x + 0.012 * Math.sin(i * 2.3 + column), FLOOR + 0.06 + i * 0.054, z).rotateY(0.03 * Math.sin(i * 1.7)), tints[(i * 5 + column * 2) % tints.length], {
            moving: { how: 'sway', about: [x, FLOOR, z], late: 0.1 * column },
          });
      maker.at(0, FLOOR + 0.05, 0.14, 0.44, 0, (m) => {
        droid(m, { left: 2.8, right: 2.8, moving: { how: 'hop' } });
        m.add(box(0.2, 0.34, 0.07, -0.02, 1.86, 0), '#f1eadb', { moving: { how: 'hop' } }).add(box(0.32, 0.14, 0.07, 0.06, 1.7, 0), '#c4141c', { moving: { how: 'hop' } });
      });
    },
  },
  {
    title: 'BEST OF FOUR MILLION AND ONE',
    build(maker) {
      ground(maker, '#4d6a3c', '#26351f');
      maker.at(0, FLOOR + 0.06, 0.06, 0.52, 0, (m) => {
        m.add(post(0.07, 0.12, 0.56, 0, 0, 0), '#6b4a3a').add(box(0.72, 0.06, 0.56, 0, 0.58, 0), '#8a5a30');
        for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) m.add(box(0.07, 0.012, 0.07, (i - 2.5) * 0.07, 0.617, (j - 2.5) * 0.07), (i + j) % 2 ? '#f1eadb' : '#3a241a');
        for (const [x, z, white] of [
          [-0.17, -0.1, 1],
          [-0.1, 0.12, 1],
          [0.04, -0.03, 0],
          [0.17, 0.1, 0],
          [0.1, -0.17, 0],
        ])
          m.add(post(0.016, 0.028, 0.09, x, 0.62, z, 8), white ? '#fff6e2' : '#7a1020').add(ball(0.024, x, 0.725, z, 8), white ? '#fff6e2' : '#7a1020');
        m.at(-0.72, 0.1, 0, 0.92, Math.PI / 2, (one) => droid(one, { sits: true, left: 0.2, right: 0.9, moving: { how: 'sway', about: [0, 0, 0] } }));
        m.at(0.72, 0, 0, 0.86, -Math.PI / 2, (one) => person(one, '#2f5d8a', { hair: '#e9e6df', reach: 0.4 }));
        for (const x of [-0.72, 0.72]) m.add(post(0.2, 0.17, 0.3, x, 0, 0), '#6b4a3a');
      });
      // They have been at it for so long that things have grown over them.
      const { random } = maker;
      for (let i = 0; i < 30; i++) {
        const a = random() * 6.28;
        const r = 0.34 + 0.44 * random();
        const tall = 0.08 + 0.2 * random();
        maker.add(cone(0.016, tall, Math.sin(a) * r, FLOOR + 0.02, Math.cos(a) * r - 0.05, 4), ['#6fa050', '#89b85c', '#4f8040'][i % 3], { moving: { how: 'sway', about: [Math.sin(a) * r, FLOOR, Math.cos(a) * r], late: random() * 0.9 } });
      }
      maker.add(post(0.05, 0.09, 0.8, -0.05, FLOOR, -0.5), '#5a3a26');
      for (const [x, y, z, r] of [
        [-0.05, 0.42, -0.45, 0.28],
        [-0.32, 0.3, -0.42, 0.2],
        [0.24, 0.32, -0.45, 0.22],
      ])
        maker.add(ball(r, x, y, z, 12), '#5f9447', { moving: { how: 'sway', about: [-0.05, FLOOR, -0.5] } });
    },
  },
];

/** What is in the ball, by which ending it is. */
export function worldGeometry(kind: number): THREE.BufferGeometry {
  const maker = new Maker(kind + 5);
  WORLDS[kind].build(maker);
  return maker.done();
}
