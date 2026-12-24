import * as THREE from 'three';
import type { Deed } from '../../concert/owner';
import { glyphGeometry } from '../../glyph3d';
import { PALETTE } from '../act';
import { seeded } from '../stage/kit';
import { sock, wool } from '../stage/laundry';

const DROPS = 210;
/** How many a big drop breaks into, and how many can be broken at once. */
const BEADS = 7;
const BROKEN = 24;
const SLIPS = 420;
const COINS = 22;
const PAIRS = 5;

/** Metres a drop that was knocked has gone, `t` seconds later: fast, then slower and slower. */
const carried = (speed: number, t: number) => (speed * (1 - Math.exp(-0.8 * t))) / 0.8;

export type Skies = { zenith: string; horizon: string; ground: string };

/** Water with nothing to fall towards. Each drop shows the whole world upside down, as drops do. */
function water(skies: Skies, sun: THREE.Vector3, soft: boolean) {
  const uniforms = {
    uTime: { value: 0 },
    uSoft: { value: soft ? 1 : 0 },
    uSun: { value: sun.clone().normalize() },
    uZenith: { value: new THREE.Color(skies.zenith) },
    uHorizon: { value: new THREE.Color(skies.horizon) },
    uGround: { value: new THREE.Color(skies.ground) },
    uNight: { value: 0 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
uniform float uTime, uSoft;
attribute vec4 aHow;
varying vec3 vNormal2, vEye;
void main() {
  // x and y: how hard it wobbles and since when; z a number of its own.
  float t = uTime * (2.2 + aHow.z) + aHow.z * 40.0;
  float w = (0.035 + aHow.x) * mix(1.0, 0.3, uSoft);
  vec3 d = position;
  float swell = w * (sin(d.x * 2.6 + t) * sin(d.y * 2.2 - t * 0.8) + 0.7 * sin(d.z * 3.1 + t * 1.2) + aHow.x * 2.0 * sin(t * 2.6) * (3.0 * d.y * d.y - 1.0));
  vec3 n = normalize(d - w * 1.6 * vec3(cos(d.x * 2.6 + t) * sin(d.y * 2.2 - t * 0.8), sin(d.x * 2.6 + t) * cos(d.y * 2.2 - t * 0.8), cos(d.z * 3.1 + t * 1.2)));
  mat3 turn = mat3(instanceMatrix);
  vec4 at = modelMatrix * instanceMatrix * vec4(d * (1.0 + swell), 1.0);
  vNormal2 = normalize(turn * n);
  vEye = at.xyz - cameraPosition;
  gl_Position = projectionMatrix * viewMatrix * at;
}`,
    fragmentShader: /* glsl */ `
uniform vec3 uSun, uZenith, uHorizon, uGround;
uniform float uNight;
varying vec3 vNormal2, vEye;
vec3 sky(vec3 d) {
  vec3 c = mix(uHorizon, uZenith, pow(smoothstep(0.0, 0.95, d.y), 0.7));
  c = mix(c, uGround, smoothstep(0.05, -0.12, d.y));
  if (uNight > 0.0) {
    // The lights of the crowd, small and upside down like everything else in a drop.
    vec2 q = vec2(atan(d.x, d.z) * 5.0, d.y * 6.5), cell = floor(q);
    float dice = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
    float lamp = smoothstep(0.34, 0.22, length(fract(q) - 0.5)) * step(0.68, dice) * smoothstep(0.35, -0.05, d.y);
    vec3 dark = vec3(0.035, 0.018, 0.06) + vec3(0.42, 0.13, 0.13) * exp(-abs(d.y) * 7.0);
    c = mix(c, dark + mix(vec3(1.0, 0.45, 0.14), vec3(1.0, 0.82, 0.5), fract(dice * 7.0)) * lamp * 0.8, uNight);
  }
  return c + vec3(1.0, 0.86, 0.62) * (pow(max(dot(d, uSun), 0.0), 350.0) * 9.0 + pow(max(dot(d, uSun), 0.0), 24.0) * 0.5);
}
void main() {
  vec3 n = normalize(vNormal2), e = normalize(vEye);
  float facing = clamp(-dot(n, e), 0.0, 1.0);
  // Through the front and out of the back: near the middle that turns the picture over.
  vec3 inside = refract(e, n, 0.752);
  vec3 back = normalize(n - 2.0 * dot(inside, n) * inside);
  vec3 through = refract(inside, back * -1.0, 1.33);
  if (dot(through, through) < 0.01) through = reflect(inside, -back);
  float f = 0.03 + 0.97 * pow(1.0 - facing, 5.0);
  vec3 c = sky(through) * mix(vec3(0.78, 0.9, 0.97), vec3(1.0), facing) * (0.55 + 0.5 * smoothstep(0.0, 0.55, facing));
  c = mix(c, sky(reflect(e, n)), f);
  vec3 h = normalize(uSun - e);
  c += vec3(1.0, 0.95, 0.85) * pow(max(dot(n, h), 0.0), 420.0) * 7.0;
  gl_FragColor = vec4(c, 1.0);
}`,
  });
  const shape = new THREE.IcosahedronGeometry(1, 5);
  const count = DROPS + BEADS * BROKEN;
  const mesh = new THREE.InstancedMesh(shape, material, count);
  const how = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4);
  shape.setAttribute('aHow', how);
  mesh.frustumCulled = false;
  return { mesh, how, uniforms };
}

/**
 * What hangs in the middle of the white pill: water, and what blew in through the door with whoever came. Drops lie in
 * loose ribbons round the way from `from` to `to`, none of them on it.
 */
export function buildAfloat(from: THREE.Vector3, to: THREE.Vector3, clear: THREE.Vector3, skies: Skies, sun: THREE.Vector3, colors: readonly string[], soft: boolean) {
  const random = seeded(50);
  const group = new THREE.Group();
  const { mesh, how, uniforms } = water(skies, sun, soft);
  const way = to.clone().sub(from);
  const side = new THREE.Vector3(-way.z, 0, way.x).normalize();
  const place = (along: number, angle: number, out: number) =>
    from
      .clone()
      .addScaledVector(way, along)
      .addScaledVector(side, Math.cos(angle) * out)
      .setY(from.y + way.y * along + Math.sin(angle) * out);
  const sight = new THREE.Line3(from.clone().setY(from.y + 1.4), clear);
  const seen = new THREE.Vector3();
  /** Leaves room round whoever is asleep in the middle of it all, and nothing between them and the way in. */
  const outside = (at: THREE.Vector3) => {
    const d = Math.max(0.1, at.distanceTo(clear));
    if (d < 3.6) at.lerp(clear, 1 - 3.6 / d);
    const off = at.distanceTo(sight.closestPointToPoint(at, true, seen));
    return off < 2.2 ? at.lerp(seen, 1 - 2.2 / Math.max(0.1, off)) : at;
  };
  const drops = Array.from({ length: DROPS }, (_, i) => {
    const ribbon = i % 3;
    const along = random() * 1.15 - 0.15;
    const near = i < 26;
    const at = near ? place(random(), random() * Math.PI * 2, 1.2 + 1.6 * random()) : place(along, ribbon * 2.1 + along * 5 + (random() - 0.5) * 0.9, 2.4 + 9 * random() ** 1.6 + ribbon);
    return { at: outside(at), radius: near ? 0.07 + 0.24 * random() ** 1.6 : 0.04 + 0.95 * random() ** 4, seed: random() };
  });

  const slipShape = new THREE.PlaneGeometry(0.075, 0.12, 1, 3);
  const bent = slipShape.attributes.position;
  for (let i = 0; i < bent.count; i++) bent.setZ(i, 3.2 * bent.getY(i) ** 2);
  slipShape.computeVertexNormals();
  const slips = new THREE.InstancedMesh(slipShape, new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.75 }), SLIPS);
  const gold = new THREE.MeshStandardMaterial({ color: '#ffc24a', metalness: 1, roughness: 0.22, envMapIntensity: 1.4 });
  const coinShape = new THREE.CylinderGeometry(0.17, 0.17, 0.03, 40);
  const coins = new THREE.InstancedMesh(coinShape, gold, COINS);
  const mark = new THREE.InstancedMesh(glyphGeometry(0.2, 0.008, 3, 0.002), gold, COINS * 2);
  const knit = wool();
  const socks = new THREE.InstancedMesh(sock(), knit.cloth, PAIRS * 2);
  socks.geometry.setAttribute(
    'aOrder',
    new THREE.InstancedBufferAttribute(
      new Float32Array(PAIRS * 2).map((_, i) => i),
      1,
    ),
  );
  const tone = new THREE.Color();
  const paper = [PALETTE.white, PALETTE.gold, PALETTE.poppy, PALETTE.orange, PALETTE.sky, PALETTE.mint];
  const loose = (count: number, nearest: number, spread: number) =>
    Array.from({ length: count }, () => ({
      at: outside(place(random() * 1.1 - 0.2, random() * Math.PI * 2, nearest + spread * random() ** 1.7)),
      axis: new THREE.Vector3(random() - 0.5, random() - 0.5, random() - 0.5).normalize(),
      spin: (0.15 + 0.6 * random()) * (random() < 0.5 ? -1 : 1),
      seed: random(),
    }));
  const bits = { slips: loose(SLIPS, 0.9, 9), coins: loose(COINS, 1.3, 5), socks: loose(PAIRS, 1.7, 3) };
  for (let i = 0; i < SLIPS; i++) slips.setColorAt(i, tone.set(paper[Math.floor(random() ** 1.5 * paper.length)]));
  for (let i = 0; i < PAIRS * 2; i++) socks.setColorAt(i, tone.set(colors[Math.floor(i / 2) % colors.length]));
  for (const item of [slips, coins, mark, socks]) item.frustumCulled = false;
  group.add(mesh, slips, coins, mark, socks);

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const at = new THREE.Vector3();
  const size = new THREE.Vector3();
  const flat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
  const over = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
  const off = new THREE.Vector3();
  const drifting = (home: THREE.Vector3, seed: number, time: number, out: THREE.Vector3) => {
    const a = time * (0.22 + 0.2 * seed) + seed * 40;
    return out
      .set(Math.sin(a), Math.sin(a * 0.8 + 2), Math.cos(a * 0.9))
      .multiplyScalar(0.28)
      .add(home);
  };
  /** Pushed gently out of the way of somebody swimming by. */
  const parted = (point: THREE.Vector3, by: THREE.Vector3, room: number) => {
    off.copy(point).sub(by);
    const d = Math.max(0.05, off.length());
    return d < room ? point.addScaledVector(off, (0.5 * (room - d) ** 2) / (room * d)) : point;
  };

  return {
    group,
    /** The first drop within reach of a body, not counting those already touched. */
    touching(body: THREE.Vector3, time: number, touched: (i: number) => boolean): { which: number; at: THREE.Vector3; radius: number } | null {
      for (const [i, drop] of drops.entries()) if (!touched(i) && drifting(drop.at, drop.seed, time, at).distanceTo(body) < drop.radius + 0.75) return { which: i, at: at.clone(), radius: drop.radius };
      return null;
    },
    /** `hits` are the drops that were touched, each deed's `strength` saying which. */
    update(time: number, by: THREE.Vector3, hits: readonly Deed[], night: number) {
      uniforms.uTime.value = time;
      uniforms.uNight.value = night;
      const struck = new Map(hits.map((hit) => [hit.strength, hit]));
      let bead = DROPS;
      drops.forEach(({ at: home, radius, seed }, i) => {
        drifting(home, seed, time, at);
        const hit = struck.get(i);
        let left = radius;
        let shaken = 0;
        if (hit) {
          const t = time - hit.time;
          shaken = 0.24 * Math.exp(-1.1 * t);
          const breaks = radius > 0.13 && bead + BEADS <= mesh.count;
          at.copy(hit.at).addScaledVector(hit.toward, carried(1.5, t));
          if (breaks) {
            left = radius * 0.72;
            // The rest comes off as beads, in a ring across the way they were going.
            for (let k = 0; k < BEADS; k++) {
              const a = (k / BEADS) * Math.PI * 2 + seed * 9;
              const big = radius * (0.2 + 0.16 * Math.sin(k * 5.1 + seed * 20) ** 2);
              off.set(hit.toward.z, 0, -hit.toward.x).normalize();
              const swing = new THREE.Vector3().crossVectors(hit.toward, off).multiplyScalar(Math.sin(a)).addScaledVector(off, Math.cos(a));
              const out = hit.at
                .clone()
                .addScaledVector(swing, radius * 0.7 + carried(0.9 + 0.8 * seed, t))
                .addScaledVector(hit.toward, carried(1.1 + 0.5 * Math.sin(k * 3.3), t));
              mesh.setMatrixAt(bead, m.makeScale(big, big, big).setPosition(out));
              how.setXYZW(bead++, shaken * 1.4, 0, seed + k * 0.13, 0);
            }
          }
        } else parted(at, by, 1.5 + radius);
        // The big ones draw back as the walls turn to glass, for there is somebody out there to see.
        parted(at, by, night * (1.5 + 7 * radius));
        q.setFromAxisAngle(size.set(seed - 0.5, 0.6, 0.4).normalize(), time * 0.3 + (hit ? carried(5, time - hit.time) : 0));
        mesh.setMatrixAt(i, m.compose(at, q, size.setScalar(left)));
        how.setXYZW(i, shaken, 0, seed, 0);
      });
      for (; bead < mesh.count; bead++) mesh.setMatrixAt(bead, m.makeScale(0, 0, 0));
      mesh.instanceMatrix.needsUpdate = how.needsUpdate = true;

      const tumble = (item: (typeof bits.slips)[number], room: number) => {
        parted(drifting(item.at, item.seed, time, at), by, room);
        return q.setFromAxisAngle(item.axis, time * item.spin + item.seed * 9);
      };
      size.setScalar(1);
      bits.slips.forEach((item, i) => void (tumble(item, 1.5), slips.setMatrixAt(i, m.compose(at, q, size))));
      bits.coins.forEach((item, i) => {
        tumble(item, 1.6);
        coins.setMatrixAt(i, m.compose(at, q, size));
        // The glyph is struck on both faces.
        for (const face of [0, 1]) {
          const turned = q.clone().multiply(flat);
          if (face) turned.multiply(over);
          mark.setMatrixAt(i * 2 + face, m.compose(off.set(0, 0, 0.012).applyQuaternion(turned).add(at), turned, size));
        }
      });
      bits.socks.forEach((item, i) => {
        tumble(item, 1.9);
        for (const foot of [0, 1]) {
          off
            .set(foot * 0.34 - 0.17, 0.3, foot * 0.2 - 0.1)
            .applyQuaternion(q)
            .add(at);
          const turned = q.clone().multiply(over.clone().slerp(flat, foot * 0.35));
          socks.setMatrixAt(i * 2 + foot, m.compose(off, turned, size.setScalar(0.42)));
        }
        size.setScalar(1);
      });
      for (const item of [slips, coins, mark, socks]) item.instanceMatrix.needsUpdate = true;
    },
  };
}
