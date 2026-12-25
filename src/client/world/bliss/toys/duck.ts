import * as THREE from 'three';
import { patch } from '../../whitepill/stage/kit';
import { inTurns } from '../../concert/turns';
import { egg, melt, skin } from './skin';

/** The top of its back over its middle, and of its head, in metres. */
export const BACK = 2.95;
export const CROWN = 6.05;
/** The middle of its head, forward of its own. */
export const HEAD = 3.05;

/** The bath duck off the account picture, ten metres long: thin glossy vinyl, blown up tight, welded down the middle. It looks along +x. */
export async function buildDuck() {
  const far = (x: number, y: number, z: number) => {
    const side = Math.abs(z);
    let d = egg(x, y + 0.05 * x, z, 4.5, 2.95, 3.35);
    // The tail goes up to a point.
    const up = x + 4.1;
    d = melt(d, egg(up * 0.8 + (y - 1.7) * 0.6, (y - 1.7) * 0.8 - up * 0.6, z, 0.95, 2.1, 1.35), 1.5);
    d = melt(d, Math.hypot(x - HEAD, y - 3.9, z) - 2.15, 1.15);
    const wing = egg((x + 0.9) * 0.96 + (y - 0.35) * 0.28, (y - 0.35) * 0.96 - (x + 0.9) * 0.28, side - 3.05, 2.35, 1.35, 0.62);
    d = melt(d, wing, 0.35);
    // It sits on a flat keel, and the weld down the middle draws the vinyl in.
    d = -melt(-d, y + 2.35, 0.7);
    return d + 0.075 * Math.exp(-((side / 0.11) ** 2));
  };
  const shape = await inTurns(skin(far, [-6.4, -3, -4.2], [6, 6.6, 4.2], 0.17));
  const vinyl = (color: string, key: string) =>
    patch(
      new THREE.MeshPhysicalMaterial({ color, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.05 }),
      `bliss-duck-${key}`,
      {},
      {
        head: 'varying vec3 vDuck;',
        vertex: { begin_vertex: 'vDuck = position;' },
        fragmentHead: 'varying vec3 vDuck;',
        fragment: {
          color_fragment: /* glsl */ `{
          float seam = abs(vDuck.z);
          diffuseColor.rgb *= 0.7 + 0.3 * smoothstep(0.006, 0.03, seam);
          diffuseColor.rgb *= 1.0 - 0.1 * smoothstep(0.03, 0.02, abs(seam - 0.13)) * step(0.5, fract((vDuck.x + vDuck.y) * 7.0));
        }`,
          // Sun comes through the far side of it.
          emissivemap_fragment: 'totalEmissiveRadiance += diffuseColor.rgb * 0.16;',
        },
      },
    );
  const yellow = vinyl('#ffc313', 'body');
  const orange = vinyl('#ff6a13', 'beak');
  const black = new THREE.MeshPhysicalMaterial({ color: '#0b0c10', roughness: 0.12, clearcoat: 1 });
  const white = new THREE.MeshBasicMaterial({ color: '#ffffff' });
  const beak = await inTurns(
    skin(
      (x, y, z) => {
        const lift = 0.16 * x * x;
        const upper = egg(x - 0.35, y - 0.22 - lift, z, 1.25, 0.3, 1.12);
        const lower = egg(x - 0.2, y + 0.3 - lift * 0.4, z, 1.02, 0.24, 0.92);
        return melt(upper, lower, 0.12);
      },
      [-1.2, -0.9, -1.4],
      [2, 1.3, 1.4],
      0.075,
    ),
  );
  const group = new THREE.Group();
  const mesh = (geometry: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0) => {
    const made = new THREE.Mesh(geometry, material);
    made.position.set(x, y, z);
    made.castShadow = true;
    group.add(made);
    return made;
  };
  mesh(shape, yellow);
  mesh(beak, orange, HEAD + 1.95, 3.55);
  const ball = new THREE.SphereGeometry(1, 40, 28);
  for (const side of [-1, 1]) {
    mesh(ball, black, HEAD + 1.22, 4.55, side * 1.42).scale.set(0.4, 0.5, 0.34);
    mesh(ball, white, HEAD + 1.42, 4.76, side * 1.7).scale.setScalar(0.11);
  }
  group.traverse((node) => void (node.frustumCulled = false));
  return {
    group,
    dispose() {
      for (const item of [shape, beak, ball, yellow, orange, black, white]) item.dispose();
    },
  };
}
