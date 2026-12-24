import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Owner } from '../../../concert/owner';
import { FINISHES, painted, type Model, type PaintBox, type Patch } from '../../abundance/paint';
import { buildRack } from '../../abundance/rack';
import { flurry } from '../../monuments/flurry';
import { ease } from '../../monuments/motion';
import type { Cue } from '../../score';
import { clamp01, mix, painted as canvas, pop, seeded } from '../../stage/kit';
import { facing, TAU, type People, type Person } from '../people';
import { CLOCK, ON } from '../times';
import { buildHead, NICHES } from './head';
import { BED, bounceAt, depth, mattress, quilt, tumble, WAVE, type Bounce } from './shape';

const { sin, cos, PI, max, min, exp, hypot, abs } = Math;
const lift = new THREE.Vector3();
/** How far the quilt goes on as hills once it is no longer the bed. */
const LAND = 78;
/** Up from the edge of the mattress in folds, and low where the slide comes in. */
export function hills(x: number, z: number): number {
  const [dx, dz] = [abs(x - BED.x) - BED.half, abs(z - BED.z) - BED.half];
  const out = max(0, hypot(max(0, dx), max(0, dz)));
  if (out <= 0) return 0;
  const angle = Math.atan2(x - BED.x, z - BED.z);
  const open = 1 - 0.94 * exp(-((angle / 0.62) ** 4));
  const swell = 1 - Math.cos(PI * min(1, out / 30));
  const fold = 1 + 0.34 * sin(angle * 5 + out * 0.09) + 0.2 * sin(angle * 11 + 1.3);
  return open * (7.4 * swell * fold + 1.6 * sin(out * 0.42 + 2 * sin(angle * 3)) * min(1, out / 9)) * (1 - ease(out, LAND - 20, 20)) - 3.4 * ease(out, LAND - 26, 26) - 2.9 * (1 - open) * ease(out, 0.5, 5);
}

const CLOTHS = ['#f6e2b8', '#ef6a57', '#4e9fd6', '#f7efe0', '#f4b53c', '#7fcfae', '#f7efe0', '#e88b9c', '#2f6fae', '#f6e2b8'];
/** The prints on the patches: stripes, dots, gingham, pills. Four by four of them. */
function prints(): THREE.Texture {
  const cell = 256;
  const sharp = 2;
  const random = seeded(12);
  const texture = canvas(cell * 4 * sharp, cell * 4 * sharp, (c) => {
    c.scale(sharp, sharp);
    for (let n = 0; n < 16; n++) {
      c.save();
      c.translate((n % 4) * cell, Math.floor(n / 4) * cell);
      c.beginPath();
      c.rect(0, 0, cell, cell);
      c.clip();
      const base = CLOTHS[n % CLOTHS.length];
      c.fillStyle = base;
      c.fillRect(0, 0, cell, cell);
      const light = ['#f6e2b8', '#f7efe0', '#f4b53c'].includes(base);
      c.fillStyle = c.strokeStyle = light ? ['#ef6a57', '#4e9fd6', '#59b596'][n % 3] : '#fff6e4';
      const kind = n % 5;
      if (kind === 0) for (let x = 16; x < cell; x += 32) c.fillRect(x, 0, 9, cell);
      else if (kind === 1)
        for (let y = 0; y < 6; y++)
          for (let x = 0; x < 6; x++) {
            c.beginPath();
            c.arc(x * 43 + 21 + (y % 2) * 21, y * 43 + 21, 8, 0, 7);
            c.fill();
          }
      else if (kind === 2) {
        c.globalAlpha = 0.38;
        for (let x = 0; x < cell; x += 64) c.fillRect(x, 0, 32, cell);
        for (let y = 0; y < cell; y += 64) c.fillRect(0, y, cell, 32);
      } else if (kind === 3)
        for (let i = 0; i < 9; i++) {
          c.save();
          c.translate((i % 3) * 85 + 43, Math.floor(i / 3) * 85 + 43);
          c.rotate(i * 1.3);
          c.beginPath();
          c.roundRect(-22, -10, 44, 20, 10);
          c.fill();
          c.fillStyle = base;
          c.fillRect(-1.5, -10, 3, 20);
          c.restore();
        }
      c.globalAlpha = 1;
      // The thicker threads.
      for (let i = 0; i < 1100; i++) {
        c.fillStyle = `rgba(${random() < 0.5 ? '255,255,255' : '80,40,40'},0.07)`;
        const [long, across] = [12 + 40 * random(), random() < 0.5];
        c.fillRect(random() * cell, random() * cell, across ? long : 0.8, across ? 0.8 : long);
      }
      // Stitches, just inside the seam.
      c.strokeStyle = 'rgba(255,250,235,0.95)';
      c.lineWidth = 3.5;
      c.setLineDash([13, 9]);
      c.strokeRect(13, 13, cell - 26, cell - 26);
      c.restore();
    }
  });
  texture.generateMipmaps = true;
  return texture;
}

/** The same as quilt(), and the hills on top. */
const QUILT = /* glsl */ `
uniform float uDown, uNow; uniform vec3 uYou; uniform vec4 uSink[3]; uniform vec4 uWave[3];
attribute float aHill;
varying vec2 vCloth; varying float vDeep;
float quiltAt(vec2 at) {
  vec2 k = 2.0 * abs(fract((at - vec2(${BED.x.toFixed(1)}, ${BED.z.toFixed(1)})) / ${BED.patch.toFixed(2)} + 0.5) - 0.5);
  float u = k.x, v = k.y;
  float on = step(max(abs(at.x - ${BED.x.toFixed(1)}), abs(at.y - ${BED.z.toFixed(1)})), ${(BED.half + 0.5).toFixed(1)});
  float puff = (1.0 - u * u * u * u) * (1.0 - v * v * v * v);
  float y = 0.2 * puff - on * uDown * smoothstep(1.6, 2.6, distance(at, uYou.xz)) * exp(-2.2 * (u * u + v * v));
  for (int i = 0; i < 3; i++) {
    float away = distance(at, uSink[i].xy);
    y -= uSink[i].z * exp(-away * away / 5.0) * step(away, 9.0);
    float age = uWave[i].x;
    if (age > 0.0 && age < 2.6) { float w = (away - ${WAVE.speed.toFixed(1)} * age) / ${WAVE.width.toFixed(2)}; y += uWave[i].y * exp(-1.3 * age - w * w) * smoothstep(2.0, 5.0, away); }
  }
  return y;
}`;

function land(): THREE.BufferGeometry {
  // Close together on the bed, further apart on the hills.
  const line: number[] = [];
  for (let x = -BED.half; x <= BED.half + 1e-6; x += 0.45) line.push(x);
  for (let out = 1; BED.half + out < BED.half + LAND; out *= 1.14) line.push(BED.half + out, -BED.half - out);
  line.push(BED.half + LAND, -BED.half - LAND);
  line.sort((a, b) => a - b);
  const n = line.length;
  const position = new Float32Array(n * n * 3);
  const heights = new Float32Array(n * n);
  const normal = new Float32Array(n * n * 3);
  const index: number[] = [];
  const v = new THREE.Vector3();
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const o = j * n + i;
      const [x, z] = [BED.x + line[i], BED.z + line[j]];
      const y = hills(x, z);
      position.set([x, BED.top, z], o * 3);
      heights[o] = y;
      v.set(hills(x - 0.4, z) - hills(x + 0.4, z), 0.8, hills(x, z - 0.4) - hills(x, z + 0.4))
        .normalize()
        .toArray(normal, o * 3);
      if (i < n - 1 && j < n - 1) index.push(o, o + n, o + 1, o + 1, o + n, o + n + 1);
    }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  geometry.setAttribute('aHill', new THREE.BufferAttribute(heights, 1));
  geometry.setIndex(index);
  return geometry;
}

/** Two pillows that are clouds, or the other way round. */
function pillows(): THREE.BufferGeometry {
  const random = seeded(5);
  const parts: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    for (let i = 0; i < 26; i++) {
      const [u, v] = [random() * 2 - 1, random() * 2 - 1];
      const size = 2.1 + 1.5 * random() * (1 - 0.5 * abs(u));
      const ball = new THREE.IcosahedronGeometry(size, 5);
      ball.scale(1.15, 0.8, 0.95).translate(side * 13.2 + u * 9.4, 2.2 + 2.3 * random() * (1 - 0.6 * abs(u)), v * 2.9);
      const at = ball.attributes.position;
      const n = ball.attributes.normal;
      for (let k = 0; k < at.count; k++) {
        const [x, y, z] = [at.getX(k), at.getY(k), at.getZ(k)];
        const soft = 0.12 * (sin(x * 1.9 + z) + sin(y * 2.3 - x) + sin(z * 2.1 + y));
        at.setXYZ(k, x + n.getX(k) * soft, y + n.getY(k) * soft, z + n.getZ(k) * soft);
      }
      const cloud = painted(ball, ['#fffaf2', 0.95, 0, 0.06, 0.1], 1);
      const shade = cloud.attributes.aShade;
      for (let k = 0; k < shade.count; k++) shade.setX(k, 0.45 + 0.55 * clamp01(cloud.attributes.position.getY(k) / 4));
      parts.push(cloud);
      ball.dispose();
    }
  }
  const all = mergeGeometries(parts)!;
  for (const part of parts) part.dispose();
  return all;
}

export async function buildBed(box: PaintBox, castle: Model, colors: readonly (readonly number[])[]) {
  const group = new THREE.Group();
  const uniforms = {
    uDown: { value: 0 },
    uNow: { value: 0 },
    uYou: { value: new THREE.Vector3() },
    uSink: { value: Array.from({ length: 3 }, () => new THREE.Vector4()) },
    uWave: { value: Array.from({ length: 3 }, () => new THREE.Vector4(-1, 0, 0, 0)) },
  };
  const cloth = new THREE.MeshStandardMaterial({ map: prints(), color: '#cdc6c0', roughness: 0.86, envMap: box.room.texture, envMapIntensity: 0.55 });
  cloth.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${QUILT}`)
      .replace(
        '#include <beginnormal_vertex>',
        `vec2 at = position.xz;
        float here = quiltAt(at);
        vec3 slope = vec3(quiltAt(at - vec2(0.12, 0.0)) - quiltAt(at + vec2(0.12, 0.0)), 0.24, quiltAt(at - vec2(0.0, 0.12)) - quiltAt(at + vec2(0.0, 0.12))) / 0.24;
        vec3 objectNormal = normalize(slope + vec3(normal.x, 0.0, normal.z) / max(0.2, normal.y));
        vCloth = at;
        vDeep = here;`,
      )
      .replace('#include <begin_vertex>', 'vec3 transformed = position + vec3(0.0, here + aHill, 0.0);');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vCloth; varying float vDeep;').replace(
      '#include <map_fragment>',
      `vec2 patchAt = (vCloth - vec2(${BED.x.toFixed(1)}, ${BED.z.toFixed(1)})) / ${BED.patch.toFixed(2)} + 0.5;
      vec2 cell = floor(patchAt), inside = fract(patchAt);
      float pick = floor(16.0 * fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453));
      vec2 tile = vec2(mod(pick, 4.0), floor(pick / 4.0));
      vec4 cloth = textureGrad(map, (tile + clamp(inside, 0.01, 0.99)) / 4.0, dFdx(patchAt) / 4.0, dFdy(patchAt) / 4.0);
      diffuseColor.rgb *= cloth.rgb;
      // Over one thread and under the next, for as long as they are wide enough to see.
      vec2 threads = vCloth * 84.0, thread = fract(threads) - 0.5;
      float seen = 1.0 - smoothstep(0.16, 0.5, max(length(dFdx(threads)), length(dFdy(threads))));
      float over = mod(floor(threads.x) + floor(threads.y), 2.0);
      float round = 1.0 - 3.2 * mix(thread.x * thread.x + 0.3 * thread.y * thread.y, thread.y * thread.y + 0.3 * thread.x * thread.x, over);
      diffuseColor.rgb *= 1.0 + seen * 0.42 * (round - 0.65);
      // The seams are deep, and so is wherever somebody lies.
      vec2 rim = min(inside, 1.0 - inside);
      diffuseColor.rgb *= mix(vec3(0.5, 0.33, 0.42), vec3(1.0), smoothstep(0.0, 0.075, min(rim.x, rim.y)));
      diffuseColor.rgb *= mix(vec3(0.62, 0.5, 0.6), vec3(1.0), smoothstep(-1.4, -0.05, vDeep));`,
    );
  };
  cloth.customProgramCacheKey = () => 'gift-quilt';
  box.shared.add(cloth);
  const quiltMesh = new THREE.Mesh(land(), cloth);
  quiltMesh.receiveShadow = true;
  quiltMesh.frustumCulled = false;
  const head = buildHead(box, castle);
  const puff: Patch = { key: 'gift-pillow', uniforms: uniforms, declare: 'uniform float uDown;', bend: 'transformed.xz *= 1.0 + 0.05 * uDown; transformed.y *= 1.0 - 0.12 * uDown;' };
  const pillow = new THREE.Mesh(pillows(), box.paint(puff));
  pillow.customDepthMaterial = box.depth(puff);
  pillow.position.set(BED.x, BED.top - 0.4, BED.z - BED.half - 3.4);
  // The hem, folded over where the slide comes in.
  const fold = new THREE.Mesh(painted(new THREE.CapsuleGeometry(0.95, 50, 10, 24).rotateZ(PI / 2).scale(1, 0.62, 1), FINISHES.Linen, 1), box.paint());
  fold.position.set(BED.x, BED.top - 0.42, BED.z + BED.half + 0.35);
  const skirt = new THREE.Mesh(painted(new THREE.BoxGeometry(54, BED.top, 0.5).translate(0, BED.top / 2, 0), ['#ef6a57', 0.9, 0, 0, 0.4], 1), box.paint());
  skirt.position.set(BED.x, -0.3, BED.z + BED.half + 0.5);
  for (const mesh of [pillow, fold, skirt]) mesh.castShadow = mesh.receiveShadow = true;

  const quarry = { keep: <M extends THREE.Material>(material: M) => (box.shared.add(material), material), sky: box.room.texture };
  const down = flurry(quarry, { shape: 'feather', count: 320, colors: ['#ffffff', '#fff6e8', '#f3ecff'], box: [46, 16, 46], size: 0.17, clear: 2.4, fall: 0.55, over: 6, loop: 9, seed: 9 });
  const burst = Array.from({ length: 3 }, (_, i) => flurry(quarry, { shape: 'feather', count: 110, colors: ['#ffffff', '#fff6e8'], box: [3.4, 0.4, 3.4], size: 0.17, clear: 2.6, throw: [8, 8], fall: 0.8, over: 0.06, seed: 30 + i }));
  down.mesh.position.set(BED.x, BED.top, BED.z);
  group.add(quiltMesh, head.group, pillow, fold, skirt, down.mesh, ...burst.map(({ mesh }) => mesh));

  // The droid with the nine-to-five, on a bedside table of its own, with the lamp.
  const rack = await buildRack(box);
  const office = new THREE.Group();
  const table = [
    painted(new THREE.CylinderGeometry(2.45, 2.45, 0.26, 56).translate(0, -0.15, 0), FINISHES.Walnut, 1),
    painted(new THREE.TorusGeometry(2.45, 0.11, 10, 60).rotateX(PI / 2).translate(0, -0.15, 0), FINISHES.Gold, 1),
    painted(new THREE.CylinderGeometry(0.5, 0.85, 26, 24).translate(0, -13.3, 0), FINISHES.Walnut, 1),
    ...[-4, -9, -14].map((y) => painted(new THREE.SphereGeometry(0.95, 24, 14).scale(1, 0.5, 1).translate(0, y, 0), FINISHES.Gold, 1)),
    painted(new THREE.CylinderGeometry(0.06, 0.07, 3.1, 14).translate(-1.35, 1.55, -0.5), FINISHES.Brass, 1),
    painted(new THREE.CylinderGeometry(0.42, 0.52, 0.14, 32).translate(-1.35, 0.07, -0.5), FINISHES.Brass, 1),
  ];
  const top = new THREE.Mesh(mergeGeometries(table)!, box.paint());
  const shade = new THREE.Mesh(
    new THREE.CylinderGeometry(0.55, 1.2, 1.05, 48, 1, true).translate(-1.35, 3.1, -0.5),
    new THREE.MeshStandardMaterial({ color: '#ffcf86', emissive: '#ffb052', emissiveIntensity: 1, side: THREE.DoubleSide, roughness: 0.9 }),
  );
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.22, 20, 14).translate(-1.35, 2.85, -0.5), new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 2.1, 1.1) }));
  const cord = new THREE.Mesh(painted(new THREE.CylinderGeometry(0.02, 0.02, 1, 6).translate(0, -0.5, 0), FINISHES.Gold, 1), box.paint());
  const pull = new THREE.Mesh(painted(new THREE.SphereGeometry(0.11, 16, 12), ['#ef4b3c', 0.3, 0, 0.2, 0], 1), box.paint());
  const lamp = new THREE.PointLight('#ffb765', 0, 26, 1.4);
  lamp.position.set(-1.2, 2.55, 0.1);
  cord.position.set(-0.52, 2.7, 0.05);
  pull.position.copy(cord.position);
  for (const part of table) part.dispose();
  for (const mesh of [top, shade]) mesh.castShadow = mesh.receiveShadow = true;
  rack.group.position.set(0.35, 0, 0.2);
  office.add(top, shade, bulb, cord, pull, lamp, rack.group);
  group.add(office);

  const random = seeded(88);
  const everyone = Array.from({ length: 210 }, () => {
    const [u, v] = [random() * 2 - 1, random() * 2 - 1];
    return {
      x: BED.x + u * (BED.half - 3),
      z: BED.z + v * (BED.half - 3),
      late: random(),
      spring: 0.3 + 0.62 * random(),
      turns: random() < 0.4 ? (random() < 0.5 ? 1 : -1) : 0,
      yaw: random() * TAU,
      size: 1.05 + 0.25 * random(),
      coat: colors[Math.floor(random() * colors.length)],
    };
  });
  const audience = Array.from({ length: 60 }, (_, i) => {
    const angle = 0.75 + (i / 60) * (TAU - 1.5) + 0.05 * random();
    const out = BED.half * 1.24 + 14 * random();
    const [x, z] = [BED.x + sin(angle) * out, BED.z + cos(angle) * out];
    return { x, z, y: BED.top + hills(x, z) + 0.15, late: random(), coat: colors[i % colors.length] };
  });
  const bounce: Bounce = { high: 0, air: 0, down: 0, n: 0 };
  const who: Person = { x: 0, y: 0, z: 0, yaw: 0, coat: [1, 1, 1] };

  return {
    group,
    show(cue: Cue, owner: Owner, people: People, soft: boolean, desk: { at: THREE.Vector3; yaw: number } | null) {
      const { time, beat } = cue;
      group.visible = time > ON.leap;
      if (!group.visible) return;
      const now = mattress(owner, time);
      uniforms.uDown.value = now.down;
      uniforms.uNow.value = time;
      uniforms.uYou.value.copy(owner.at);
      for (let i = 0; i < 3; i++) {
        const sink = now.sinks[i];
        uniforms.uSink.value[i].set(sink?.x ?? 0, sink?.z ?? 0, sink ? depth(sink, time) : 0, 0);
        uniforms.uWave.value[i].set(sink ? time - sink.time : -1, sink ? WAVE.high * min(16, sink.speed) * (sink.flop ? 1.6 : 1) : 0, 0, 0);
        const { mesh, set } = burst[i];
        if (sink) mesh.position.set(sink.x, BED.top, sink.z);
        set(sink ? time - sink.time : -1, sink ? clamp01(sink.speed / 13) : 0);
      }
      down.set(time - ON.slide, 1);
      head.show(cue, owner);

      const seen = time > ON.eject;
      if (seen) {
        for (const [i, { x, y, z }] of NICHES.entries()) {
          const wave = sin(beat * PI * 0.5 + i * 0.8);
          Object.assign(who, {
            x,
            y,
            z,
            yaw: facing(x, z, owner.at),
            size: 2.5,
            coat: colors[(i * 3 + 1) % colors.length],
            late: i * 0.05,
            star: 0,
            arms: i % 2 ? 0.5 + 0.5 * wave : 0,
            hand: i % 2 ? 0 : 1,
            sit: 0,
            tumble: 0,
            roll: 0.06 * wave,
            run: 0,
            bow: 0,
            crown: null,
          });
          people.add(who);
        }
        for (const { x, z, late, spring, turns, yaw, size, coat } of everyone) {
          bounceAt(time, 0.07 * late, spring, bounce);
          const [dx, dz] = [x - owner.at.x, z - owner.at.z];
          const d = hypot(dx, dz) || 1;
          const room = Math.sqrt(d * d + 15) / d;
          const [px, pz] = [owner.at.x + dx * room, owner.at.z + dz * room];
          if (abs(px - BED.x) > BED.half || abs(pz - BED.z) > BED.half) continue;
          const flips = turns && bounce.n >= 10 ? turns : 0;
          const { air, high } = bounce;
          const spread = sin(PI * min(1, air * 1.02));
          Object.assign(who, {
            x: px,
            y: quilt(now, px, pz) + high - 0.55 * bounce.down * 0.4,
            z: pz,
            yaw: facing(px, pz, owner.at) + (yaw - PI) * 0.35 + (flips ? 0 : 0.5 * sin(beat * 0.4 + yaw)),
            size,
            coat,
            late: late * 0.4,
            star: spread * (flips ? 0.5 : 1),
            arms: air > 0 ? 0.3 + 0.7 * spread : 0.5,
            sit: air > 0 ? 0 : 0.35 * bounce.down,
            tumble: flips ? tumble(air, turns) : 0.3 * spread * sin(yaw * 3),
            roll: 0.25 * spread * cos(yaw * 5),
            run: 0,
            bow: 0,
            hand: 0,
            crown: null,
          });
          people.add(who);
        }
        for (const { x, y, z, late, coat } of audience) {
          Object.assign(who, { x, y, z, yaw: facing(x, z, { x: BED.x, z: BED.z }), size: 1.3, coat, late: late * 0.5, star: 0, arms: 0.4 + 0.6 * max(0, sin(beat * PI * 0.5 + late * 6)), sit: 0, tumble: 0, roll: 0, run: 0, crown: null });
          people.add(who);
        }
      }

      office.visible = Boolean(desk);
      if (desk) {
        const up = pop(clamp01((time - CLOCK) / 0.7));
        office.position.copy(desk.at).add(lift.set(0, -24 * (1 - up), 0));
        office.rotation.y = desk.yaw;
        const punch = clamp01(0.5 + (time - ON.punch) / 1.5);
        rack.pose(1, cue, {
          arrive: ease(time, CLOCK + 0.2, 1.35),
          punch: time < ON.punch - 0.75 ? 0 : punch,
          proud: ease(time, ON.punch + 0.65, 0.5),
          wink: time > ON.wink && time < ON.wink + 0.62 ? 1 : 0,
          tug: ease(time, ON.cord - 0.62, 0.34) + ease(time, ON.cord - 0.16, 0.16),
        });
        const tug = ease(time, ON.cord - 0.16, 0.16) * (1 - ease(time, ON.cord, 0.25));
        const dark = time > ON.cord;
        cord.scale.y = 0.72 + 0.32 * tug;
        pull.position.y = cord.position.y - cord.scale.y;
        lamp.intensity = dark ? 0 : 46 * ease(time, ON.being, 1.5) * (soft ? 0.8 : 1);
        (shade.material as THREE.MeshStandardMaterial).emissiveIntensity = dark ? 0 : mix(0.2, 1.5, ease(time, ON.being, 1.2));
        bulb.visible = !dark;
      }
    },
    dispose: () => rack.dispose(),
  };
}
