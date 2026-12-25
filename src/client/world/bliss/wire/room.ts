import * as THREE from 'three';
import { type Page, pageChunk } from './page';
import { DOOR, ROOM } from './sketch';

const { half, high, front } = ROOM;
const long = (front - DOOR.z) / 2;
/** Each wall: the middle of its foot, the way it falls, and half its width. The door is in the first, a poster on the second, a clock on the third and a window in the last. */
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
  const time = { value: 0 };
  const paint = (size: THREE.Vector2, door: 0 | 1, art: number, mirror: 1 | -1) =>
    new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: { ...page.uniforms, uSize: { value: size }, uDoorway: { value: door }, uMirror: { value: mirror }, uArt: { value: art }, uTime: time },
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
uniform float uDoorway, uMirror, uArt, uTime;
${pageChunk}
float line(float d, float wide) { float px = fwidth(d); return smoothstep(wide + px, wide - px, abs(d)); }
float box(vec2 p, vec2 size) { vec2 d = abs(p) - size; return max(d.x, d.y); }
float stick(vec2 p, vec2 a, vec2 b) { vec2 q = p - a, d = b - a; return length(q - d * clamp(dot(q, d) / dot(d, d), 0.0, 1.0)); }
float hand(vec2 p, float turn, float reach) { return stick(p, vec2(0.0), vec2(sin(turn), cos(turn)) * reach); }
// What hangs on a wall, in one pen: a clock that has almost made it to five, a window with rain in it, and a poster of a hill.
float art(vec2 p) {
  if (uArt > 2.5) {
    p -= vec2(4.0, 7.2);
    float frame = box(p, vec2(4.4, 3.4));
    float drawn = max(line(frame, 0.14), line(frame - 0.5, 0.07));
    if (frame > 0.0) return max(drawn, max(line(stick(p, vec2(-5.4, -4.1), vec2(5.4, -4.1)), 0.14), 0.0));
    drawn = max(drawn, line(p.x, 0.1));
    vec2 rain = vec2(p.x + p.y * 0.28, p.y + uTime * 7.0);
    float lane = floor(rain.x / 0.62);
    vec2 drop = vec2(fract(rain.x / 0.62) - 0.5, fract(rain.y / 2.6 + chance2(vec2(lane, 3.0))) - 0.5) * vec2(0.62, 2.6);
    return max(drawn, line(stick(drop, vec2(0.0, -0.45), vec2(0.0, 0.45)), 0.045) * 0.8);
  }
  if (uArt > 1.5) {
    p -= vec2(5.0, 8.2);
    float r = length(p);
    float drawn = max(line(r - 2.5, 0.16), line(r - 2.1, 0.05));
    float hour = atan(p.x, p.y);
    float tick = abs(fract(hour / 0.5235988 + 0.5) - 0.5) * 0.5235988 * r;
    drawn = max(drawn, smoothstep(0.09, 0.05, tick) * step(1.65, r) * step(r, 1.95));
    // It jumps on the second, and the minute hand never gets there.
    float jump = floor(uTime * 2.1667);
    drawn = max(drawn, line(hand(p, 2.52, 1.15), 0.12));
    drawn = max(drawn, line(hand(p, -0.12 - 0.05 * mod(jump, 2.0), 1.7), 0.09));
    return max(drawn, line(hand(p, jump * 0.5235988, 1.8), 0.035));
  }
  p -= vec2(-3.4, 7.6);
  float frame = box(p, vec2(3.8, 2.9));
  float drawn = max(line(frame, 0.12), line(p.y + 0.9 - 0.9 * sin(p.x * 0.75 + 0.6), 0.09) * step(frame, 0.0));
  float sun = length(p - vec2(1.9, 1.35));
  return max(drawn, max(line(sun - 0.6, 0.07), line(length(p - vec2(0.0, 3.6)), 0.12)));
}
void main() {
  vec2 p = vAt;
  float edge;
  if (uDoorway > 0.5) edge = min(min(p.x, uSize.x - p.x), min(p.y, uSize.y - p.y));
  else edge = min(uSize.x * 0.5 - abs(p.x), min(p.y, uSize.y - p.y));
  float ink = 1.0 - smoothstep(0.2, 0.2 + fwidth(edge), edge);
  if (uDoorway < 0.5 && uArt < 0.5) {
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
  if (inner && uArt > 0.5) ink = max(ink, art(p));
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
  for (const [n, { x, z, yaw, wide }] of WALLS.entries()) {
    const holed = z === DOOR.z;
    swings.push(
      ([1, -1] as const).map((mirror) => {
        const foot = new THREE.Group();
        foot.position.set(x, 0, z);
        foot.rotation.y = yaw;
        const hinge = new THREE.Group();
        foot.add(hinge);
        (mirror > 0 ? group : mirrored).add(foot);
        add(sheet, paint(new THREE.Vector2(wide * 2, high), 0, n, mirror), hinge, mirror);
        if (holed) {
          const door = new THREE.Group();
          door.position.x = -DOOR.half;
          add(leaf, paint(new THREE.Vector2(DOOR.half * 2, DOOR.high), 1, 0, mirror), door, mirror);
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
    update(up: readonly number[], open: number, now: number) {
      time.value = now;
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
