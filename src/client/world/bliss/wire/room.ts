import * as THREE from 'three';
import { type Page, pageChunk } from './page';
import { DOOR, ROOM } from './sketch';

const { half, high, front } = ROOM;
const long = (front - DOOR.z) / 2;
/** Each wall: the middle of its foot, the way it falls, and half its width. The door is in the first. */
const WALLS = [
  { x: 0, z: DOOR.z, yaw: 0, wide: half },
  { x: 0, z: front, yaw: Math.PI, wide: half },
  { x: -half, z: (front + DOOR.z) / 2, yaw: Math.PI / 2, wide: long },
  { x: half, z: (front + DOOR.z) / 2, yaw: -Math.PI / 2, wide: long },
] as const;

/** Four walls of paper with their edges inked, hinged where they meet the page, and a paper door in one of them. */
export function buildRoom(page: Page) {
  const sheet = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
  const leaf = new THREE.PlaneGeometry(1, 1).translate(0.5, 0.5, 0);
  const group = new THREE.Group();
  const mirrored = new THREE.Group();
  mirrored.scale.y = -1;
  const paint = (size: THREE.Vector2, door: 0 | 1, hole: boolean, mirror: 1 | -1) =>
    new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: { ...page.uniforms, uSize: { value: size }, uDoorway: { value: door }, uMirror: { value: mirror }, uHoled: { value: hole ? 1 : 0 } },
      vertexShader: /* glsl */ `
uniform vec2 uSize;
varying vec3 vPlace;
varying vec2 vAt;
varying float vUp;
void main() {
  vAt = position.xy * uSize;
  vec4 place = modelMatrix * vec4(vAt, 0.0, 1.0);
  vPlace = place.xyz;
  vUp = abs((modelMatrix * vec4(0.0, 1.0, 0.0, 0.0)).y);
  gl_Position = projectionMatrix * viewMatrix * place;
}`,
      fragmentShader: /* glsl */ `
varying vec3 vPlace;
varying vec2 vAt;
varying float vUp;
uniform vec2 uSize, uRoom;
uniform float uDoorway, uMirror, uHoled;
${pageChunk}
float line(float d, float wide) { float px = fwidth(d); return smoothstep(wide + px, wide - px, abs(d)); }
void main() {
  vec2 p = vAt;
  float edge;
  if (uDoorway > 0.5) edge = min(min(p.x, uSize.x - p.x), min(p.y, uSize.y - p.y));
  else edge = min(uSize.x * 0.5 - abs(p.x), min(p.y, uSize.y - p.y));
  float ink = 1.0 - smoothstep(0.2, 0.2 + fwidth(edge), edge);
  if (uHoled > 0.5) {
    vec2 q = vec2(abs(p.x) - ${DOOR.half.toFixed(2)}, p.y - ${DOOR.high.toFixed(2)});
    float hole = max(q.x, q.y);
    if (hole < 0.0) discard;
    ink = max(ink, 1.0 - smoothstep(0.24, 0.24 + fwidth(hole), hole));
  }
  if (uDoorway > 0.5) {
    ink = max(ink, line(length(p - vec2(uSize.x - 0.75, 3.7)) - 0.3, 0.075));
    vec2 panel = abs(p - vec2(uSize.x * 0.5, uSize.y * 0.5)) - vec2(uSize.x * 0.5 - 0.85, uSize.y * 0.5 - 0.95);
    ink = max(ink, line(max(panel.x, panel.y), 0.05) * 0.75);
  }
  // The side the sun is on, or the shade of the room.
  bool inner = gl_FrontFacing == (uMirror > 0.0);
  float down = clamp(p.y / uSize.y, 0.0, 1.0);
  vec3 c = uPaper * (inner ? mix(vec3(0.60, 0.69, 0.92), vec3(0.76, 0.84, 1.0), down) : vec3(1.0) + uSunny * 0.4);
  c *= 0.97 + 0.06 * cloudy(p * 3.0);
  if (inner) {
    // Faint squares, as in an exercise book, and whatever comes in at the door.
    vec2 grid = abs(fract(p / 1.4) - 0.5) * 1.4;
    vec2 px = fwidth(p);
    c *= 1.0 - 0.14 * max(smoothstep(0.02 + px.x, 0.02, 0.7 - grid.x), smoothstep(0.02 + px.y, 0.02, 0.7 - grid.y)) * smoothstep(0.35, 0.05, max(px.x, px.y));
    c += uPaper * uSunny * 0.25 * uRoom.y * exp(-down * 2.0);
  }
  c = mix(paper(vPlace.xz), c, vUp);
  c = mix(c, vec3(0.035, 0.06, 0.14), ink * 0.94);
  gl_FragColor = vec4(uMirror < 0.0 ? mix(c, uPaper, smoothstep(0.0, 14.0, -vPlace.y) * 0.7) : c, 1.0);
}`,
    });
  const swings: THREE.Object3D[][] = [];
  const doors: THREE.Object3D[] = [];
  const materials: THREE.ShaderMaterial[] = [];
  const meshes: THREE.Mesh[] = [];
  const add = (geometry: THREE.BufferGeometry, material: THREE.ShaderMaterial, under: THREE.Object3D, mirror: 1 | -1) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = mirror < 0 ? -2 : 0;
    materials.push(material);
    meshes.push(mesh);
    under.add(mesh);
    return mesh;
  };
  for (const { x, z, yaw, wide } of WALLS) {
    const holed = z === DOOR.z;
    swings.push(
      ([1, -1] as const).map((mirror) => {
        const foot = new THREE.Group();
        foot.position.set(x, 0, z);
        foot.rotation.y = yaw;
        const hinge = new THREE.Group();
        foot.add(hinge);
        (mirror > 0 ? group : mirrored).add(foot);
        add(sheet, paint(new THREE.Vector2(wide * 2, high), 0, holed, mirror), hinge, mirror);
        if (holed) {
          const door = new THREE.Group();
          door.position.x = -DOOR.half;
          add(leaf, paint(new THREE.Vector2(DOOR.half * 2, DOOR.high), 1, false, mirror), door, mirror);
          hinge.add(door);
          doors.push(door);
        }
        return hinge;
      }),
    );
  }
  return {
    group,
    mirrored,
    /** `up` is 0 with every wall flat on the page and 1 with them standing, for each wall. `open` is how far round the door is, in radians. */
    update(up: readonly number[], open: number) {
      const shown = up.some((k) => k > 0);
      group.visible = mirrored.visible = shown;
      for (const [i, hinges] of swings.entries())
        for (const hinge of hinges) {
          hinge.rotation.x = -(1 - up[i]) * (Math.PI / 2 - 0.004);
          hinge.position.y = 0.03 * (1 - up[i]);
        }
      for (const door of doors) door.rotation.y = open;
    },
    dispose() {
      sheet.dispose();
      leaf.dispose();
      for (const material of materials) material.dispose();
      group.clear();
      mirrored.clear();
    },
  };
}
