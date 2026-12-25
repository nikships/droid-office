import * as THREE from 'three';
import type { Owner } from '../../concert/owner';
import { patch } from '../../whitepill/stage/kit';
import type { Cue } from '../score';
import { land, POND } from './way';

const RINGS = 14;
/** Seconds a ring on the water lasts. */
const LASTS = 2.6;

/** Whether somebody at x, z is over the water. */
export const overWater = (x: number, z: number) => Math.hypot(x - POND.at.x, z - POND.at.z) < POND.radius && land(x, z) < POND.level;

/** Still water that carries anybody fast enough, like a flat stone. */
export function buildPond() {
  const rings = { value: Array.from({ length: RINGS }, () => new THREE.Vector4(0, 0, 99, 0)) };
  const clock = { value: 0 };
  const mesh = new THREE.Mesh(
    new THREE.CircleGeometry(POND.radius - 0.4, 96).rotateX(-Math.PI / 2),
    patch(
      new THREE.MeshPhysicalMaterial({ color: '#0f5a86', roughness: 0.035, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.02, envMapIntensity: 1.9, transparent: true, opacity: 0.93 }),
      'bliss-pond',
      { rings, clock },
      {
        head: 'varying vec3 vWater;',
        vertex: { begin_vertex: 'vWater = (modelMatrix * vec4(position, 1.0)).xyz;' },
        fragmentHead: /* glsl */ `varying vec3 vWater;
uniform vec4 rings[${RINGS}];
uniform float clock;
float crest;
/** Which way the water leans. */
vec2 leanOf(vec2 p) {
  vec2 lean = vec2(0.0);
  for (int i = 0; i < 5; i++) {
    float f = float(i);
    vec2 way = vec2(cos(f * 1.9 + 0.4), sin(f * 1.9 + 0.4));
    float k = 1.7 * pow(1.55, f);
    lean += way * cos(dot(p, way) * k + clock * sqrt(9.8 * k) * 0.6 + f * 2.1) * 0.014;
  }
  crest = 0.0;
  for (int i = 0; i < ${RINGS}; i++) {
    float age = rings[i].z;
    if (age > ${LASTS.toFixed(1)}) continue;
    vec2 to = p - rings[i].xy;
    float d = max(length(to), 1e-3), front = 0.25 + 2.7 * age;
    float in_ = exp(-pow((d - front) * 1.6, 2.0)) * exp(-1.3 * age) * rings[i].w;
    lean += to / d * cos((d - front) * 8.0) * in_ * 0.55;
    crest += in_ * max(0.0, sin((d - front) * 8.0));
  }
  return lean;
}`,
        fragment: {
          normal_fragment_maps: /* glsl */ `{
    vec2 lean = leanOf(vWater.xz);
    normal = normalize((viewMatrix * vec4(-lean.x, 1.0, -lean.y, 0.0)).xyz);
  }`,
          clearcoat_normal_fragment_maps: 'clearcoatNormal = normal;',
          emissivemap_fragment: 'totalEmissiveRadiance += vec3(0.75, 0.9, 1.0) * smoothstep(0.35, 0.9, crest) * 0.55;',
        },
      },
    ),
  );
  mesh.position.set(POND.at.x, POND.level, POND.at.z);
  mesh.receiveShadow = true;
  return {
    mesh,
    /** Notes every touch, so that it leaves a ring. Call it from `play`, before the body moves. */
    play(cue: Cue, owner: Owner) {
      const { x, z } = owner.at;
      if (!overWater(x, z)) return;
      for (const { kind, strength } of owner.body.cues) if (kind === 'bounce' || kind === 'land' || kind === 'step') owner.deeds.note('ripple', cue.time, owner.at, undefined, kind === 'step' ? 0.35 : Math.min(1.4, 0.4 + strength * 0.09));
    },
    update(cue: Cue, owner: Owner) {
      clock.value = cue.time;
      const seen = owner.deeds.all('ripple').slice(-RINGS);
      rings.value.forEach((ring, i) => {
        const deed = seen[i];
        if (deed) ring.set(deed.at.x, deed.at.z, cue.time - deed.time, deed.strength);
        else ring.z = 99;
      });
    },
    dispose() {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    },
  };
}
