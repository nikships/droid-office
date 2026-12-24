import * as THREE from 'three';
import { DESK } from '../performer';
import { patch } from '../../whitepill/stage/kit';

/** Where the forty desks stand: files either side of the aisle, and rows back from the nearest. */
export const GRID = { files: [2.2, 5.2], near: 26.2, pitch: 2.1, rows: 10 } as const;
/** The lamp on every desk, from the middle of the seat. */
export const DESK_LAMP = new THREE.Vector3(-0.56, DESK.keys.y - 0.03, DESK.keys.z + 0.3);

export const CITY = /* glsl */ `
float h(float n) { return fract(sin(n * 127.1) * 43758.5); }
vec3 dusk(float y) {
  vec3 c = mix(vec3(0.27, 0.33, 0.68), vec3(0.05, 0.095, 0.36), smoothstep(2.0, 20.0, y));
  return mix(c, vec3(0.006, 0.012, 0.06), smoothstep(16.0, 90.0, y));
}`;

/** A waxed floor. It mirrors the machine, the city and every lamp by working out what each ray would meet. */
export function waxed(envMap: THREE.Texture) {
  const uniforms = { office: { value: 0 }, beat: { value: 0 } };
  const material = patch(new THREE.MeshStandardMaterial({ color: '#1f2840', roughness: 0.42, envMap, envMapIntensity: 0.12 }), 'bliss-waxed', uniforms, {
    head: 'varying vec3 vFloor;',
    vertex: { begin_vertex: 'vFloor = position;' },
    fragmentHead: /* glsl */ `varying vec3 vFloor;\nuniform float office, beat;\n${CITY}`,
    fragment: {
      emissivemap_fragment: /* glsl */ `
        vec3 way = normalize(vFloor - cameraPosition);
        vec3 r = vec3(way.x, -way.y, way.z);
        // Big square tiles, each laid a hair out of true.
        vec2 tile = vFloor.xz / 1.2;
        vec2 id = floor(tile);
        r = normalize(r + vec3(h(id.x + id.y * 57.0) - 0.5, 0.0, h(id.x * 31.0 + id.y) - 0.5) * 0.012);
        vec2 seam = abs(fract(tile) - 0.5);
        float joint = smoothstep(0.5 - 0.012 - fwidth(tile.x + tile.y), 0.5, max(seam.x, seam.y));
        float fresnel = 0.05 + 0.75 * pow(1.0 - r.y, 4.0);
        float skyline = r.y / max(length(r.xz), 0.001) * 62.0;
        vec3 seen = dusk(skyline) * 0.75;
        float street = atan(r.z, r.x) * 40.0;
        seen = mix(seen, vec3(0.05, 0.07, 0.2) + vec3(1.0, 0.8, 0.5) * 0.3 * smoothstep(0.55, 1.0, h(floor(street))) * smoothstep(0.5, 0.2, abs(fract(street) - 0.5)), smoothstep(9.0, 5.0, skyline));
        if (r.z < 0.0 && vFloor.z > 0.0) {
          float reach = vFloor.z / -r.z;
          vec2 hit = (vFloor + r * reach).xy;
          float blur = 0.06 + reach * 0.012;
          float wide = hit.y < 15.0 ? 3.95 : hit.y < 25.5 ? 2.95 : 1.95;
          vec2 bay = hit / vec2(1.3, 0.75) + vec2(0.5, -0.33);
          vec2 at = abs(fract(bay) - 0.5);
          float n = h(dot(floor(bay), vec2(1.0, 43.0)));
          vec3 face = mix(vec3(0.05, 0.075, 0.13), vec3(0.1, 0.32, 0.6), smoothstep(1.0, 13.0, hit.y)) * (0.7 + 0.5 * n) * smoothstep(0.5, 0.42, max(at.x, at.y));
          float on = step(0.45, n) * step(0.4, h(n * 91.0 + floor(beat + n * 8.0)));
          face += mix(vec3(0.35, 1.0, 0.6), vec3(0.5, 0.8, 1.0), step(0.7, n)) * on * exp(-dot(at * vec2(1.0, 0.6), at * vec2(1.0, 0.6)) * 70.0) * 1.1;
          seen = mix(seen, face, smoothstep(wide + blur, wide - blur, abs(hit.x)));
        }
        vec3 glow = seen * fresnel * (1.0 - 0.6 * joint);
        float row = (${GRID.near.toFixed(2)} - vFloor.z) / ${GRID.pitch.toFixed(2)};
        float nearest = clamp(floor(row + 0.5), 0.0, ${(GRID.rows - 1).toFixed(1)});
        float file = abs(vFloor.x) < 3.7 ? ${GRID.files[0].toFixed(2)} : ${GRID.files[1].toFixed(2)};
        vec2 seat = vec2(vFloor.x - sign(vFloor.x) * file, (nearest - row) * -${GRID.pitch.toFixed(2)});
        // Lamplight falls past the edge of each desk, and the desk keeps it off what is underneath.
        vec2 fall = seat - vec2(${DESK_LAMP.x.toFixed(2)}, 1.15);
        glow += office * vec3(1.0, 0.7, 0.36) * 0.2 * exp(-dot(fall * vec2(1.0, 1.25), fall * vec2(1.0, 1.25)) * 2.4);
        vec2 toward = seat - vec2(0.0, -0.2);
        glow += office * vec3(0.22, 0.42, 1.0) * 0.14 * exp(-dot(toward, toward) * 1.5);
        totalEmissiveRadiance += glow;`,
    },
  });
  return { material, uniforms };
}
