import * as THREE from 'three';
import { release } from '../act';
import { shared } from '../shared';
import { lidAt } from './ground';
import { buildKeyboard } from './keyboard';
import { braid, buildCord, loadParts } from './kit';
import { buildMouse } from './mouse';
import { BOARD, DESK, LAMP, MONITOR, MUG, NOTES, PEN, RUBBER } from './place';
import { fittings } from './set';
import { buildLid } from './shell';

/** Oiled oak, a metre of it to every five centimetres: pores you could trip in, the scars of a working life, and one cup. */
function oak(grain: THREE.Texture) {
  const material = new THREE.MeshStandardMaterial({ color: '#a4632f', roughness: 0.5, envMapIntensity: 0.8 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.grain = { value: grain };
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vAt;\nvarying vec3 vUp;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvAt = position;\nvUp = normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vAt;\nvarying vec3 vUp;\nuniform sampler2D grain;\nfloat wear;')
      .replace(
        '#include <color_fragment>',
        /* glsl */ `
        vec2 p = abs(vUp.y) > 0.5 ? vAt.xz : vec2(vAt.x + vAt.z, vAt.y * 2.0);
        // Boards run the length of the desk, each cut from another part of the tree.
        float board = floor(p.y / 3.4);
        float cut = fract(sin(board * 91.7) * 4375.8);
        vec2 q = p + vec2(cut * 190.0, 0.0);
        float drift = texture2D(grain, q * vec2(0.010, 0.05)).r;
        float rings = 0.5 + 0.5 * sin((p.y * 1.9 + drift * 11.0 + cut * 6.0) * 2.6);
        float fibre = texture2D(grain, q * vec2(0.045, 1.35)).g;
        float pore = smoothstep(0.60, 0.74, texture2D(grain, q * vec2(0.16, 2.6) + 0.3).b);
        vec3 c = mix(vec3(0.225, 0.098, 0.036), vec3(0.46, 0.235, 0.094), 0.25 + 0.5 * rings * fibre + 0.35 * (drift - 0.3));
        c *= 0.84 + 0.3 * cut;
        c = mix(c, vec3(0.085, 0.034, 0.014), pore * 0.62);
        float joint = abs(fract(p.y / 3.4) - 0.5) * 3.4;
        c *= mix(0.30, 1.0, smoothstep(0.0, 0.05, 1.7 - joint));
        // Where a cup stood, and a scratch or two.
        float ring = abs(length(p - vec2(-16.0, 8.4)) - 2.2 - 0.07 * (fibre - 0.5));
        float stain = smoothstep(0.17, 0.05, ring) * (0.35 + 0.65 * drift) * step(0.5, vUp.y);
        c = mix(c, c * vec3(0.34, 0.28, 0.25), stain);
        float scratch = smoothstep(0.012, 0.0, abs(texture2D(grain, p * vec2(0.013, 0.021) + 0.1).a - 0.52)) * smoothstep(0.55, 0.7, texture2D(grain, p * 0.04).g);
        c = mix(c, vec3(0.6, 0.38, 0.2), scratch * 0.55);
        float dust = smoothstep(0.72, 0.83, texture2D(grain, p * 0.83 + 0.37).b) * smoothstep(0.5, 0.7, texture2D(grain, p * 0.21).b);
        c = mix(c, vec3(0.66, 0.62, 0.56), dust * 0.5);
        wear = 0.34 * pore + 0.2 * (1.0 - fibre) + 0.4 * dust - 0.16 * stain;
        diffuseColor.rgb = c;`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(roughness + wear, 0.18, 0.95);')
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `
        // The pores catch the light when it comes in low.
        normal = normalize(normal + vec3(dFdx(pore), dFdy(pore), 0.0) * -0.35);`,
      );
  };
  material.customProgramCacheKey = () => 'bliss-oak';
  return material;
}

function slab() {
  const [x, z] = DESK.half;
  const r = DESK.round;
  const shape = new THREE.Shape();
  shape
    .moveTo(-x + r, -z)
    .lineTo(x - r, -z)
    .quadraticCurveTo(x, -z, x, -z + r)
    .lineTo(x, z - r)
    .quadraticCurveTo(x, z, x - r, z)
    .lineTo(-x + r, z)
    .quadraticCurveTo(-x, z, -x, z - r)
    .lineTo(-x, -z + r)
    .quadraticCurveTo(-x, -z, -x + r, -z);
  const bevel = 0.22;
  return new THREE.ExtrudeGeometry(shape, { depth: DESK.thick - bevel * 2, bevelSize: bevel, bevelThickness: bevel, bevelOffset: -bevel, bevelSegments: 5, curveSegments: 6 }).rotateX(-Math.PI / 2).translate(0, -DESK.thick + bevel, 0);
}

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
/** Half as thick as the mouse's tail. */
const CORD = 0.15;

/** The machine on the owner's own desk, in the metres of somebody five centimetres to the metre: a car park with a cinema at the end of it. */
async function build() {
  const parts = await loadParts();
  const set = fittings(parts);
  const group = new THREE.Group();
  const top = new THREE.Mesh(slab(), oak(set.grain));
  top.castShadow = top.receiveShadow = true;
  const steel = new THREE.MeshStandardMaterial({ color: '#59616a', roughness: 0.55, metalness: 0.4 });
  const frame = new THREE.Group();
  for (const side of [-1, 1]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(1.6, -DESK.floor - DESK.thick, 20), steel);
    leg.position.set(side * 23, (DESK.floor - DESK.thick) / 2, 0);
    frame.add(leg);
  }
  const modesty = new THREE.Mesh(new THREE.BoxGeometry(46, 13, 1.2), steel);
  modesty.position.set(0, DESK.floor / 2, -10);
  frame.add(modesty);
  frame.traverse((node) => (node.castShadow = node.receiveShadow = true));
  group.add(top, frame);

  type Place = { x: number; z: number; scale: number; yaw?: number };
  const things: { holder: THREE.Object3D; scale: number }[] = [];
  const stand = (name: string, finishes: Parameters<typeof set.prop>[1], { x, z, scale, yaw = 0 }: Place, y = 0) => {
    const holder = set.prop(name, finishes, (o) => {
      o.position.set(x, y, z);
      o.rotation.y = yaw;
    });
    things.push({ holder, scale });
    return holder;
  };
  const screen = stand('crt', ['pearl', 'gel', 'screen', 'lamp'], MONITOR);
  const lid = buildLid((x, z) => lidAt(MONITOR.x + x * MONITOR.scale, MONITOR.z + z * MONITOR.scale) / MONITOR.scale);
  screen.add(lid.group);
  const keyboard = buildKeyboard(parts);
  keyboard.group.position.set(BOARD.x, 0, BOARD.z);
  set.group.add(keyboard.group);
  things.push({ holder: keyboard.group, scale: BOARD.scale });
  const mouse = buildMouse(set);
  // `pose` moves the mouse itself, so what makes it a van is a holder round it.
  const van = new THREE.Group();
  van.add(mouse.body);
  set.group.add(van);
  things.push({ holder: van, scale: BOARD.scale });
  const lamp = stand('lamp', ['enamel', 'metal', 'bulb'], LAMP);
  lamp.traverse((node) => (node.castShadow = false));
  stand('mug', ['glaze', 'coffee'], { ...MUG, yaw: 2.5 });
  stand('notes', ['paper', 'note'], NOTES);
  stand('eraser', ['rubber', 'paper'], RUBBER);
  stand('pencil', ['lacquer'], { x: -24.2, z: 7.8, scale: 3.1, yaw: 1.32 });
  stand('pencil', ['lacquer'], { x: 11, z: 10.6, scale: 3.1, yaw: -0.05 });
  for (const [x, z, yaw] of [
    [-20.5, 8.6, 0.6],
    [17.6, -2.6, 2.6],
    [22.6, 7.9, -1.2],
  ])
    stand('pin', ['gel', 'metal'], { x, z, scale: 2.6, yaw });
  const tail = buildCord(180, CORD, braid(CORD));
  set.group.add(tail.mesh);
  group.add(set.group);
  const skins = new Set<THREE.MeshStandardMaterial>();
  group.traverse((node) => {
    if (node instanceof THREE.Mesh && node.material instanceof THREE.MeshStandardMaterial) skins.add(node.material);
  });
  const gains = new Map([...skins].map((skin) => [skin, skin.envMapIntensity]));

  return {
    group,
    monitor: set.monitor,
    material: set.material,
    prop: set.prop,
    grain: set.grain,
    screen,
    lid,
    lamp,
    keyboard,
    mouse,
    van,
    tail,
    /** What the things on the desk mirror, whichever scene they stand in, and how far round it they stand. */
    reflect(light: THREE.Texture, gain: number, turned = 0) {
      for (const [skin, own] of gains) {
        skin.envMap = light;
        skin.envMapRotation.y = turned;
        skin.envMapIntensity = own * gain;
      }
    },
    /** How far each thing has sprung up out of the desk: the monitor first, then the keyboard, the mouse and the rest. */
    rise(read: (i: number) => number) {
      things.forEach(({ holder, scale }, i) => {
        const k = read(i);
        holder.visible = k > 0.001;
        holder.scale.set(scale * (2 - k) ** 0.5, scale * Math.max(k, 0.001), scale * (2 - k) ** 0.5);
      });
      tail.mesh.visible = read(2) > 0.5;
    },
    /** The mouse asleep in its place, its tail in a lazy loop to the back of the monitor, or as far on its way home there as `home`. */
    sleep(warmth = 1, from?: { at: THREE.Vector3; yaw: number }, home = 1) {
      const bed = v(PEN.heel, 0, PEN.z);
      if (from) bed.lerpVectors(from.at, bed, home).y += 3 * home * (1 - home);
      mouse.pose({ at: bed.divideScalar(BOARD.scale), yaw: THREE.MathUtils.lerp(from?.yaw ?? 0, -Math.PI / 2, home), fury: 0.02, warmth });
      tail.through([mouse.nose, v(9.4, 0.15, PEN.z - 0.6), v(8.2, 0.15, 0.6), v(9.6, 0.15, -1.4), v(7.4, 0.15, -4), v(5.2, 0.15, -8), v(1, 0.15, -10.6)]);
    },
    dispose() {
      keyboard.dispose();
      release(group);
      set.grain.dispose();
    },
  };
}
/** How much of the room's own light falls on the desk while somebody is being set down on it, in the office and just after. */
export const WELCOME = 2.6;
export type Stage = Awaited<ReturnType<typeof build>>;

/** One machine a show, on the desk in the office and again round the owner once they are small enough to walk on it. */
export const openStage = shared(build);
