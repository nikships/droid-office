import * as THREE from 'three';
import { type Cue, ramp, timeOfBar } from '../score';
import { storkGeometry } from './life';
import { seeded } from './survey';

const BOX = new THREE.Vector3(64, 26, 56);
const STREAKS = 150;
const SCRAPS = 190;
const DROPS = 420;

/** Whatever the air is full of goes by as fast as the raft does, in a box round whoever is looking. The bow is −x. */
const PAST = /* glsl */ `
  uniform vec3 eye;
  uniform float gone, time;
  const vec3 box = vec3(${BOX.x.toFixed(1)}, ${BOX.y.toFixed(1)}, ${BOX.z.toFixed(1)});
  vec3 past(vec3 seed, vec3 moved) { return mod(seed * box + moved - eye, box) - 0.5 * box + eye; }`;

const seeds = (count: number, seed: number) => {
  const random = seeded(seed);
  return new THREE.InstancedBufferAttribute(new Float32Array(Array.from({ length: count * 4 }, random)), 4);
};
const quads = (count: number, seed: number) => {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  geometry.setAttribute('seed', seeds(count, seed));
  geometry.instanceCount = count;
  return geometry;
};

/** Wind anybody can see: streaks of it, leaves and banknotes in it, storks keeping up with it. On the deck's own metres. */
export function buildRush() {
  const group = new THREE.Group();
  const uniforms = {
    eye: { value: new THREE.Vector3() },
    gone: { value: 0 },
    time: { value: 0 },
    speed: { value: 0 },
    streaks: { value: 0 },
    scraps: { value: 0 },
    soak: { value: 0 },
    sun: { value: new THREE.Color(1, 0.8, 0.5) },
  };
  const plain = { uniforms, transparent: true, depthWrite: false, side: THREE.DoubleSide } as const;
  const streaks = new THREE.Mesh(
    quads(STREAKS, 31),
    new THREE.ShaderMaterial({
      ...plain,
      vertexShader: /* glsl */ `
        attribute vec4 seed;
        uniform float speed, streaks;
        varying float vAlong, vPower;
        varying float vAcross;
        ${PAST}
        void main() {
          // The nearer the wind, the faster it seems to go, so this overtakes them twice over.
          vec3 at = past(seed.xyz, vec3(gone * 1.9, 0.0, 0.0));
          at.y += 0.5 * sin(at.x * 0.12 + seed.w * 6.28 + time);
          at.z += 0.8 * sin(at.x * 0.07 + seed.w * 9.0);
          vec3 look = normalize(at - eye);
          vec3 run = normalize(vec3(1.0, 0.06 * cos(at.x * 0.12 + seed.w * 6.28 + time), 0.056 * cos(at.x * 0.07 + seed.w * 9.0)));
          vec3 wide = normalize(cross(run, look));
          float near = distance(at, eye);
          vec3 p = at + run * position.x * (1.5 + speed * 0.1) + wide * position.y * (0.02 + near * 0.0026);
          vAlong = position.x + 0.5;
          vAcross = position.y * 2.0;
          vPower = streaks * (0.45 + 0.75 * seed.w) * smoothstep(2.0, 6.0, near) * smoothstep(0.5, 0.32, abs(at.x - eye.x) / box.x);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying float vAlong, vPower, vAcross;
        void main() {
          float a = vPower * sin(vAlong * 3.1416) * vAlong * (1.0 - vAcross * vAcross);
          gl_FragColor = vec4(1.25, 1.08, 0.78, min(a, 0.9));
        }`,
    }),
  );
  const scraps = new THREE.Mesh(
    quads(SCRAPS, 32),
    new THREE.ShaderMaterial({
      ...plain,
      transparent: false,
      depthWrite: true,
      vertexShader: /* glsl */ `
        attribute vec4 seed;
        uniform float scraps;
        varying vec2 vUv;
        varying vec3 vN;
        varying float vKind, vTone;
        ${PAST}
        void main() {
          vKind = seed.w;
          vTone = fract(seed.x * 17.0);
          float t = time * (3.0 + 5.0 * vTone) + seed.y * 40.0;
          // Leaves are thrown about more than they are carried.
          vec3 at = past(seed.xyz, vec3(gone * (0.75 + 0.3 * vTone), -time * 0.7, 0.0));
          at += vec3(0.0, 0.7 * sin(t * 0.43), 0.9 * cos(t * 0.31 + seed.z * 6.0));
          vec2 size = seed.w > 0.62 ? vec2(0.3, 0.14) : vec2(0.2, 0.13);
          float up = step(seed.z, scraps) * smoothstep(1.2, 2.6, distance(at, eye));
          vec3 a = vec3(sin(t), cos(t * 0.7), sin(t * 1.3)), b;
          a = normalize(a);
          b = normalize(cross(a, vec3(cos(t * 0.6), 0.4, sin(t * 0.9))));
          vN = cross(a, b);
          vUv = position.xy;
          float curl = seed.w > 0.62 ? 0.12 * cos(position.x * 6.0 + t) : 0.1 * position.x * position.x;
          vec3 p = at + (a * position.x * size.x + b * position.y * size.y + vN * curl * size.x) * up;
          gl_Position = up <= 0.0 ? vec4(0.0, 0.0, 9.0, 1.0) : projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 sun;
        varying vec2 vUv;
        varying vec3 vN;
        varying float vKind, vTone;
        void main() {
          vec3 c;
          if (vKind > 0.62) {
            vec2 q = abs(vUv) * 2.0;
            c = mix(vec3(0.6, 0.78, 0.4), vec3(0.16, 0.4, 0.18), max(step(0.86, max(q.x, q.y)), step(length(vUv * vec2(2.0, 1.0)), 0.22)));
          } else {
            float leaf = abs(vUv.y) * 2.0 - (1.0 - 4.0 * vUv.x * vUv.x);
            if (leaf > 0.0) discard;
            c = mix(mix(vec3(0.85, 0.3, 0.06), vec3(0.9, 0.62, 0.1), vTone), vec3(0.4, 0.5, 0.12), step(0.8, vTone));
            c *= 1.0 - 0.3 * step(abs(vUv.y), 0.03);
          }
          gl_FragColor = vec4(c * sun * (0.75 + 0.7 * abs(normalize(vN).y)), 1.0);
        }`,
    }),
  );
  const drops = new THREE.Mesh(
    quads(DROPS, 33),
    new THREE.ShaderMaterial({
      ...plain,
      vertexShader: /* glsl */ `
        attribute vec4 seed;
        uniform float soak, speed;
        varying vec2 vUv;
        ${PAST}
        void main() {
          vUv = position.xy * 2.0;
          // Up, and back: the way rain falls to somebody on their head.
          vec3 way = vec3(speed * 0.5, 15.0 + 9.0 * seed.w, 0.0);
          vec3 at = (mod(seed.xyz * vec3(22.0, 14.0, 22.0) + way * time - eye, vec3(22.0, 14.0, 22.0)) - vec3(11.0, 7.0, 11.0)) + eye;
          vec3 run = normalize(way), look = normalize(at - eye);
          vec3 p = at + run * position.y * (0.35 + 0.3 * seed.w) + normalize(cross(run, look)) * position.x * 0.03;
          float up = step(seed.w * 0.98, soak) * smoothstep(0.6, 1.6, distance(at, eye));
          gl_Position = up <= 0.0 ? vec4(0.0, 0.0, 9.0, 1.0) : projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        void main() { gl_FragColor = vec4(0.75, 0.88, 0.88, 0.75 * (1.0 - vUv.x * vUv.x) * (1.0 - vUv.y * vUv.y)); }`,
    }),
  );
  const flock = storkGeometry();
  const BIRDS = 15;
  flock.setAttribute('seed', new THREE.InstancedBufferAttribute(new Float32Array(Array.from({ length: BIRDS }, (_, i) => [i % 2 ? 1 : -1, Math.floor(i / 2), (i * 0.618) % 1, 0]).flat()), 4));
  flock.instanceCount = BIRDS;
  const storks = new THREE.Mesh(
    flock,
    new THREE.ShaderMaterial({
      uniforms: { ...uniforms, leave: { value: 0 } },
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        attribute vec4 seed;
        uniform float time, leave;
        varying vec3 vP;
        varying float vTip;
        void main() {
          float rank = seed.y, own = seed.z;
          // One line of them off each side, a little higher than the desks, trading places as they go.
          vec3 at = vec3(-13.0 + rank * 3.1 + 1.6 * sin(time * 0.4 + own * 9.0), 3.4 + 0.9 * sin(time * 0.6 + own * 7.0) + rank * 0.25, seed.x * (18.5 + rank * 1.5 + 1.2 * sin(time * 0.33 + own * 5.0)));
          at += vec3(-26.0, 15.0, seed.x * 20.0) * leave * leave;
          float beat = sin(time * 7.0 - rank * 0.6 + own * 5.0) * smoothstep(-0.3, 0.4, sin(time * 0.8 + own * 6.0));
          float reach = abs(position.x);
          vec3 p = position * 1.15;
          p.y += (beat * 0.62 + 0.14) * reach * reach * 0.62;
          p.x *= 1.0 - 0.1 * abs(beat) * reach;
          // Built nose to −z, and the bow is −x.
          vP = at + vec3(p.z, p.y, -p.x);
          vTip = max(smoothstep(0.75, 0.95, reach), smoothstep(0.5, 0.7, position.z));
          gl_Position = projectionMatrix * modelViewMatrix * vec4(vP, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 sun, eye;
        varying vec3 vP;
        varying float vTip;
        void main() {
          vec3 n = normalize(cross(dFdx(vP), dFdy(vP)));
          if (dot(n, eye - vP) < 0.0) n = -n;
          vec3 c = mix(vec3(0.9, 0.78, 0.62), vec3(0.09, 0.05, 0.08), step(0.5, vTip));
          gl_FragColor = vec4(c * (vec3(0.5, 0.44, 0.46) + sun * 0.65 * max(dot(n, vec3(-0.45, 0.8, 0.3)), 0.0)), 1.0);
        }`,
    }),
  );
  for (const mesh of [streaks, scraps, drops, storks]) mesh.frustumCulled = false;
  streaks.renderOrder = drops.renderOrder = 8;
  group.add(streaks, scraps, drops, storks);
  return {
    group,
    /** `soak` is how much of the river is going up past them. */
    update({ time, soft }: Cue, eye: THREE.Vector3, sailed: { gone: number; speed: number }, soak: number) {
      const under = ramp(time, timeOfBar(9.6), timeOfBar(10.6)) * (1 - ramp(time, timeOfBar(15), timeOfBar(15.6)));
      uniforms.eye.value.copy(eye);
      uniforms.time.value = time;
      uniforms.gone.value = sailed.gone;
      uniforms.speed.value = sailed.speed;
      uniforms.streaks.value = under * (soft ? 0.3 : 0.75);
      uniforms.scraps.value = under * (soft ? 0.5 : 1);
      uniforms.soak.value = soak * (soft ? 0.5 : 1);
      drops.visible = soak > 0.01;
      streaks.visible = scraps.visible = under > 0.01;
      const { leave } = storks.material.uniforms;
      const joins = ramp(time, timeOfBar(10.3), timeOfBar(11.2));
      leave.value = time < timeOfBar(12) ? 1 - joins : 2.2 * ramp(time, timeOfBar(12.6), timeOfBar(14));
      storks.visible = time > timeOfBar(10.3) && time < timeOfBar(14);
    },
  };
}
