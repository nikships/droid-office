import * as THREE from 'three';
import { FLOOR } from '../../../../shared/layout';
import { seeded } from './survey';
import { across, LAKE, RAFT, sailed, SKIPS } from './voyage';

const DROPS = 2200;
const LASTS = 1.9;
const four = (of: (skip: (typeof SKIPS)[number]) => number) => `vec4(${SKIPS.map((skip) => of(skip).toFixed(4)).join(', ')})`;

/** Sunlight behind somebody comes back to them from falling water as a bow, 42 degrees round the shadow of their own head. */
export const RAINBOW = /* glsl */ `
vec3 rainbow(vec3 view, vec3 sunward) {
  float off = degrees(acos(clamp(dot(view, -sunward), -1.0, 1.0)));
  vec3 k = (vec3(42.4, 41.2, 40.0) - off) / vec3(1.0, 0.9, 1.0);
  return exp(-k * k);
}`;

/** Water thrown over the bow by each touch, in the deck's own metres, where the raft sails towards -x. */
const OVER = /* glsl */ `
uniform float time, power, water;
const vec4 AT = ${four(({ time }) => time)};
const vec4 HARD = ${four(({ hard }) => hard)};
// quick is 0 for what falls straight back and 1 for what goes right over. The deck springs up as fast as the water does,
// so this is counted from the deck, or nobody on board would ever see it.
vec3 thrown(float z, float quick, float hard, float s) {
  float up = quick * (6.0 + 8.5 * hard) * power;
  float aft = 1.5 + quick * (9.0 + 9.0 * hard);
  return vec3(${(FLOOR.minX - 0.4).toFixed(1)} - 1.6 * quick * exp(-3.0 * s) + aft * s, -1.1 + up * s - 4.6 * s * s, z * (1.0 + 0.16 * s));
}`;

const LIGHT = /* glsl */ `
const vec3 SUN = vec3(1.0, 0.72, 0.36);
const vec3 BODY = vec3(0.03, 0.36, 0.42);
const vec3 FOAM = vec3(0.98, 0.9, 0.74);`;

/** What the raft does to the lake each time it touches: a breaker over the bow, its drops all down the deck, and rings of foam left behind. */
export function buildSplash(noise: THREE.Texture) {
  const uniforms = { time: { value: 0 }, power: { value: 1 }, water: { value: -1.1 }, noiseMap: { value: noise }, sunward: { value: new THREE.Vector3(-1, 0.3, 0) } };
  const random = seeded(2525);

  const [wide, high] = [90, 16];
  const spots: number[] = [];
  const index: number[] = [];
  for (const skip of SKIPS.keys()) {
    const first = spots.length / 3;
    for (let i = 0; i <= wide; i++) for (let k = 0; k <= high; k++) spots.push((i / wide) * 2 - 1, k / high, skip);
    for (let i = 0; i < wide; i++)
      for (let k = 0; k < high; k++) {
        const a = first + i * (high + 1) + k;
        index.push(a, a + 1, a + high + 1, a + 1, a + high + 2, a + high + 1);
      }
  }
  const sheet = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(spots, 3));
  sheet.setIndex(index);
  const breaker = new THREE.Mesh(
    sheet,
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        uniform sampler2D noiseMap;
        ${OVER}
        varying vec3 vWorld;
        varying vec2 vAt;
        varying float vAge, vQuick;
        void main() {
          int i = int(position.z + 0.5);
          float s = time - AT[i];
          if (s < 0.0 || s > ${LASTS.toFixed(1)}) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
          float z = position.x * ${(FLOOR.maxZ + 1.5).toFixed(1)};
          vec4 n = textureLod(noiseMap, vec2(z * 0.031 + position.z * 0.37, position.z * 0.21 + 0.1), 0.0);
          vec4 m = textureLod(noiseMap, vec2(z * 0.05 + position.z * 0.19, 0.4), 0.0);
          // It is thrown up in tongues, and lowest where the headliner stands so they are never behind it.
          float tongue = 0.72 + 0.42 * smoothstep(0.36, 0.64, n.r) + 0.22 * (m.r - 0.5);
          tongue *= mix(0.7, 1.0, smoothstep(1.0, 4.0, abs(z)));
          vec3 p = thrown(z, position.y * tongue, HARD[i], s);
          // In metres of water, or it would smear as the sheet is drawn out.
          vAt = vec2(z, position.y * tongue * (6.0 + 8.5 * HARD[i]) * min(s + 0.15, 0.9));
          vAge = s;
          vQuick = position.y;
          p.y = max(p.y, water + 0.02);
          vec4 w = modelMatrix * vec4(p, 1.0);
          vWorld = w.xyz;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D noiseMap;
        uniform vec3 sunward;
        varying vec3 vWorld;
        varying vec2 vAt;
        varying float vAge, vQuick;
        ${LIGHT}
        ${RAINBOW}
        void main() {
          vec2 at = vAt * vec2(0.1, 0.075) + vec2(0.0, vAge * 0.12);
          float torn = texture2D(noiseMap, at).g * 0.6 + texture2D(noiseMap, at * 3.1 + 0.3).a * 0.4;
          // Whole as it leaves the rail, in rags over their heads.
          float gone = 0.2 + vAge * 0.2 + smoothstep(0.55, 1.0, vQuick) * 0.16;
          float a = smoothstep(gone, gone + 0.07, torn) * (1.0 - smoothstep(1.2, ${LASTS.toFixed(1)}, vAge)) * smoothstep(0.0, 0.08, vQuick);
          if (a < 0.01) discard;
          float edge = 1.0 - smoothstep(gone + 0.02, gone + 0.16, torn);
          float veins = texture2D(noiseMap, vAt * vec2(0.23, 0.12) - vec2(0.0, vAge * 0.4)).b;
          vec3 view = normalize(vWorld - cameraPosition);
          float into = pow(max(dot(view, sunward), 0.0), 4.0);
          // Held up to the light it is green, and only its torn edge and its crest are foam.
          float foam = clamp(0.9 * edge + 0.8 * smoothstep(0.7, 1.0, vQuick) + 0.7 * smoothstep(0.52, 0.72, veins), 0.0, 1.0);
          vec3 c = mix(BODY * (0.8 + 0.9 * into), FOAM * (0.92 + 0.35 * into), foam);
          c += rainbow(view, sunward) * 0.6;
          gl_FragColor = vec4(c, a * mix(0.8, 0.95, foam));
        }`,
    }),
  );
  breaker.renderOrder = 3;

  const seeds = new Float32Array(DROPS * 4);
  for (let i = 0; i < seeds.length; i++) seeds[i] = random();
  const bead = new THREE.InstancedBufferGeometry();
  const quad = new THREE.PlaneGeometry(1, 1);
  bead.setAttribute('position', quad.getAttribute('position'));
  bead.setIndex(quad.getIndex());
  bead.setAttribute('seed', new THREE.InstancedBufferAttribute(seeds, 4));
  bead.instanceCount = DROPS;
  const drops = new THREE.Mesh(
    bead,
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        ${OVER}
        attribute vec4 seed;
        varying vec2 vUv;
        varying vec3 vWorld;
        varying float vFade;
        const float[6] MAY = float[6](0.0, 0.0, 0.0, 1.0, 1.0, 3.0);
        vec3 at(float s, float hard) {
          float quick = 0.3 + 0.95 * seed.y;
          vec3 p = thrown((seed.x * 2.0 - 1.0) * ${(FLOOR.maxZ + 1).toFixed(1)}, quick, hard, s);
          return p + vec3(sin(seed.w * 40.0), 0.6 * cos(seed.w * 57.0), sin(seed.w * 91.0)) * s * 1.6;
        }
        void main() {
          int i = int(MAY[int(seed.z * 5.99)]);
          // Which of them shines, and for how long, is settled as it leaves.
          float s = time - AT[i] - seed.w * 0.12;
          vec3 p = at(s, HARD[i]);
          bool aboard = abs(p.z) < ${FLOOR.maxZ.toFixed(1)} && p.x > ${FLOOR.minX.toFixed(1)} && p.x < ${FLOOR.maxX.toFixed(1)};
          if (s < 0.0 || s > ${(LASTS + 0.7).toFixed(1)} || p.y < (aboard ? 0.0 : water)) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
          vec4 here = modelViewMatrix * vec4(p, 1.0);
          vec4 soon = modelViewMatrix * vec4(at(s + 0.012, HARD[i]), 1.0);
          vec2 way = soon.xy / max(0.1, -soon.z) - here.xy / max(0.1, -here.z);
          way = length(way) > 1e-5 ? normalize(way) : vec2(0.0, 1.0);
          float size = 0.03 + 0.11 * pow(fract(seed.w * 13.0), 3.0);
          float trail = size + min(0.3, distance(soon.xyz, here.xyz));
          vUv = position.xy;
          vWorld = (modelMatrix * vec4(p, 1.0)).xyz;
          vFade = smoothstep(0.0, 0.1, s) * smoothstep(0.25, 0.7, -here.z);
          here.xy += way * position.y * trail + vec2(way.y, -way.x) * position.x * size;
          gl_Position = projectionMatrix * here;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 sunward;
        varying vec2 vUv;
        varying vec3 vWorld;
        varying float vFade;
        ${LIGHT}
        ${RAINBOW}
        void main() {
          float r = length(vUv) * 2.0;
          float a = smoothstep(1.0, 0.5, r) * vFade;
          if (a < 0.01) discard;
          vec3 view = normalize(vWorld - cameraPosition);
          float into = pow(max(dot(view, sunward), 0.0), 3.0);
          vec3 c = mix(BODY * 1.5, SUN * (1.1 + 1.6 * into), 0.55 + 0.45 * smoothstep(0.7, 0.0, r));
          gl_FragColor = vec4(c + rainbow(view, sunward) * 1.4, a * 0.9);
        }`,
    }),
  );
  drops.renderOrder = 4;

  const aboard = new THREE.Group();
  for (const mesh of [breaker, drops]) {
    mesh.frustumCulled = false;
    aboard.add(mesh);
  }

  const [halfX, halfZ] = LAKE.half;
  const foam = new THREE.Mesh(
    new THREE.PlaneGeometry(halfX * 2, halfZ * 2).rotateX(-Math.PI / 2).translate(LAKE.x, 0.05, LAKE.z),
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
      vertexShader: /* glsl */ `
        varying vec2 vAt;
        void main() {
          vAt = position.xz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D noiseMap;
        uniform float time, power;
        varying vec2 vAt;
        const vec4 AT = ${four(({ time }) => time)};
        const vec4 HARD = ${four(({ hard }) => hard)};
        const vec4 WHERE_X = ${four(({ time }) => RAFT.x + across(time))};
        const vec4 WHERE_Z = ${four(({ time }) => RAFT.z - sailed(time).gone)};
        void main() {
          float shore = min(${halfX.toFixed(1)} - abs(vAt.x - ${LAKE.x.toFixed(1)}), ${halfZ.toFixed(1)} - abs(vAt.y - ${LAKE.z.toFixed(1)}));
          float churn = texture2D(noiseMap, vAt * 0.045 + time * 0.01).g * 0.55 + texture2D(noiseMap, vAt * 0.16 - time * 0.02).a * 0.45;
          float foam = 0.0;
          for (int i = 0; i < 4; i++) {
            float s = time - AT[i];
            if (s < 0.0) continue;
            vec2 d = abs(vAt - vec2(WHERE_X[i], WHERE_Z[i])) - vec2(${FLOOR.maxZ.toFixed(1)}, ${FLOOR.maxX.toFixed(1)});
            float off = length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) + (churn - 0.5) * 2.0;
            float ring = 21.0 * (1.0 - exp(-1.3 * s));
            float wide = 0.7 + 1.6 * s;
            foam += HARD[i] * exp(-pow((off - ring) / wide, 2.0)) * exp(-0.9 * s) * 1.1;
            foam += HARD[i] * smoothstep(ring, ring * 0.3 - 3.0, off) * exp(-0.55 * s) * 0.75;
          }
          float a = smoothstep(0.75 - foam * 0.5, 1.0 - foam * 0.35, churn + foam * 0.3) * min(foam, 1.0) * smoothstep(0.0, 3.0, shore) * power;
          gl_FragColor = vec4(mix(vec3(0.72, 0.82, 0.74), vec3(1.0, 0.86, 0.6), churn), a * 0.85);
        }`,
    }),
  );
  foam.renderOrder = 1;

  return {
    /** Goes with the deck, and stays on the lake. */
    aboard,
    foam,
    /** `ship` is where the deck is in the colony, `sunward` the way to the sun as seen on board. */
    update(time: number, ship: THREE.Matrix4, sunward: THREE.Vector3, soft: boolean) {
      const since = time - SKIPS[0].time;
      const last = time - SKIPS[SKIPS.length - 1].time;
      aboard.visible = since > 0 && last < LASTS + 0.7;
      foam.visible = since > 0;
      uniforms.time.value = time;
      uniforms.power.value = soft ? 0.5 : 1;
      uniforms.water.value = -ship.elements[13];
      uniforms.sunward.value.copy(sunward).normalize();
    },
  };
}
