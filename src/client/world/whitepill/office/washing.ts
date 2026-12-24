import * as THREE from 'three';
import { type Beam, LIGHT, SHEETS, type Sheet } from './beam';
import type { Stand } from './places';

export const SHEET = { width: 2.3, drop: 1.95, line: 2.25 } as const;
const across = (yaw: number) => new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));

const VERTEX = /* glsl */ `
uniform float time, air;
varying vec2 vUv;
varying vec3 vWorld;
void main() {
  vUv = uv;
  vec3 p = position;
  float low = -p.y;
  vec3 home = modelMatrix[3].xyz;
  float own = home.x * 1.7 + home.z * 2.9;
  // Pegged at the top, so it can only swing further down, and gathers into folds as it goes.
  p.z += low * (0.05 * sin(p.x * 9.0 + own) + 0.025 * sin(p.x * 23.0 - own) + air * (0.09 * sin(time * 2.3 + own + p.x * 2.0) + 0.05 * sin(time * 3.7 - p.y * 4.0 + own)));
  p.y -= 0.035 * (1.0 - low * 0.5) * (0.5 - 0.5 * cos((uv.x * 4.0) * 6.2832));
  vec4 at = modelMatrix * vec4(p, 1.0);
  vWorld = at.xyz;
  gl_Position = projectionMatrix * viewMatrix * at;
}`;

const FRAGMENT = /* glsl */ `
varying vec3 vWorld;
uniform vec3 room, day, dayAt;
uniform float glow;
${LIGHT}
void main() {
  vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
  float hem = smoothstep(0.012, 0.02, min(min(vUv.x, 1.0 - vUv.x) * 1.15, min(vUv.y, 1.0 - vUv.y)));
  float stripe = smoothstep(0.02, 0.0, abs(abs(vUv.y - 0.5) - 0.43)) * 0.7;
  float weave = 0.95 + 0.05 * sin(vUv.x * 900.0) * sin(vUv.y * 800.0) * smoothstep(3.0, 0.6, distance(vWorld, cameraPosition));
  vec3 cloth = mix(vec3(0.84, 0.79, 0.70), vec3(0.72, 0.24, 0.13), stripe) * mix(0.7, 1.0, hem) * weave;
  vec3 c = cloth * (room + day * (0.3 + 0.7 * abs(dot(n, dayAt))));
  if (power > 0.0) {
    // Lit from either side: a sheet with a lamp behind it glows, and shows the shape of whatever is in between.
    vec3 way = vWorld - at;
    float far = length(way);
    vec3 lit = shape(way / far) * seen(vWorld, 0.12) * past(vWorld) * friends_(way) / (1.0 + far * far * fade);
    vec3 through = cloth * lit * glow * (0.25 + 0.75 * abs(dot(n, way / far))) * (0.55 + 0.45 * sin(vUv.x * 31.0 + sin(vUv.y * 5.0) * 1.4)) * mix(0.35, 1.0, hem);
    // Cloth never gets as bright as the lamp behind it.
    c += through / (1.0 + 1.5 * max(through.r, through.g));
  }
  gl_FragColor = vec4(c, 1.0);
}`;

/** Sheets on lines, to stand behind while something is looking for you. */
export class Washing {
  readonly group = new THREE.Group();
  /** Where they hang now, for the beam to cast and the owner to hide behind. */
  readonly sheets: Sheet[] = [];
  private readonly hung: THREE.Mesh[] = [];
  private readonly ropes: THREE.InstancedMesh;
  private readonly uniforms = { air: { value: 1 }, room: { value: new THREE.Color(0, 0, 0) }, day: { value: new THREE.Color(0, 0, 0) }, dayAt: { value: new THREE.Vector3(1, 0, 0) }, glow: { value: 5 } };

  constructor(beam: Beam) {
    const cloth = new THREE.PlaneGeometry(SHEET.width, SHEET.drop, 48, 24).translate(0, -SHEET.drop / 2, 0);
    const material = new THREE.ShaderMaterial({ uniforms: { ...beam.uniforms, ...this.uniforms }, vertexShader: VERTEX, fragmentShader: FRAGMENT, side: THREE.DoubleSide });
    for (let i = 0; i < SHEETS; i++) {
      const mesh = new THREE.Mesh(cloth, material);
      mesh.frustumCulled = false;
      this.hung.push(mesh);
      this.sheets.push({ at: new THREE.Vector3(), along: new THREE.Vector3(1, 0, 0), half: SHEET.width / 2, drop: SHEET.drop });
    }
    this.ropes = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.008, 0.008, 1, 5).rotateZ(Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#1a1512' }), SHEETS);
    this.ropes.frustumCulled = false;
    this.group.add(...this.hung, this.ropes);
  }

  private readonly m = new THREE.Matrix4();
  /** `down` for each: 0 is up out of sight and 1 hanging. `yaw` is the way its face looks. */
  show(spots: readonly Stand[], down: (i: number) => number, light: { room: THREE.Color; day: THREE.Color; from: THREE.Vector3; glow: number }, soft: boolean) {
    const u = this.uniforms;
    u.air.value = soft ? 0.25 : 1;
    u.room.value.copy(light.room);
    u.day.value.copy(light.day);
    u.dayAt.value.copy(light.from).normalize();
    u.glow.value = light.glow;
    let ropes = 0;
    for (const [i, mesh] of this.hung.entries()) {
      const spot = spots[i];
      const k = spot ? down(i) : 0;
      const sheet = this.sheets[i];
      mesh.visible = k > 0.001;
      sheet.at.set(spot?.x ?? 0, SHEET.line + (1 - k) * 4.6, spot?.z ?? 0);
      sheet.drop = mesh.visible ? SHEET.drop : 0;
      if (!spot || !mesh.visible) continue;
      sheet.along.copy(across(spot.yaw));
      mesh.position.copy(sheet.at);
      mesh.rotation.y = spot.yaw;
      this.m
        .makeRotationY(spot.yaw)
        .scale(new THREE.Vector3(SHEET.width + 1.6, 1, 1))
        .setPosition(sheet.at);
      this.ropes.setMatrixAt(ropes++, this.m);
    }
    this.ropes.count = ropes;
    this.ropes.instanceMatrix.needsUpdate = true;
  }
}

/** Whether something at `eye` cannot see the chest and head of somebody standing at `feet`. */
export function hidden(sheets: readonly Sheet[], eye: THREE.Vector3, feet: THREE.Vector3): boolean {
  return [0.9, 1.6].every((up) =>
    sheets.some(({ at, along, half, drop }) => {
      if (drop <= 0) return false;
      const [wx, wy, wz] = [feet.x - eye.x, feet.y + up - eye.y, feet.z - eye.z];
      const [fx, fz] = [along.z, -along.x];
      const over = wx * fx + wz * fz;
      if (Math.abs(over) < 1e-5) return false;
      const k = ((at.x - eye.x) * fx + (at.z - eye.z) * fz) / over;
      if (k <= 0 || k >= 1) return false;
      const side = (eye.x + wx * k - at.x) * along.x + (eye.z + wz * k - at.z) * along.z;
      const y = eye.y + wy * k;
      return Math.abs(side) < half && y < at.y && y > at.y - drop;
    }),
  );
}
