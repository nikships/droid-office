import * as THREE from 'three';
import { DESK, buildCopies } from '../performer';
import { look, release, type MakeAct } from '../act';
import { droidsReady } from '../../concert/office/droids';
import { ride, type Key } from '../../concert/office/rail';
import { laptopShell } from '../../concert/office/screens';
import { Bedding, hardHat } from '../office/bedding';
import { bakeClouds, Puffs } from '../office/clouds';
import { Homeward } from '../office/homeward';
import { Macrohard } from '../office/macrohard';
import { CITY, DESK_LAMP, GRID, waxed } from '../office/nightfloor';
import { type Cue, ramp, sung, timeOfBar, timeOfBeat } from '../score';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { roundedBox } from '../../toon';
import { mix, reflections } from '../../whitepill/stage/kit';
import { breathe } from '../../concert/turns';

const FLOORED = 'Somebody built a Macrohard';
const SHIFT = "I'll take the night shift";
const T = {
  in: timeOfBar(41) - 1.5,
  macrohard: sung(FLOORED, 'Macrohard'),
  sleeps: sung(FLOORED, 'sleeps'),
  floor: sung(FLOORED, 'floor'),
  take: sung(SHIFT, 'take'),
  bar43: timeOfBar(43),
  shift: sung(SHIFT, 'shift'),
  you: sung(SHIFT, 'You'),
  anymore: sung(SHIFT, 'anymore'),
  bar45: timeOfBar(45),
} as const;

const WINDOW = 7.9;
/** The street runs higher than the office, so whoever passes is seen over the desks. */
const KERB = 0.62;
const BED = new THREE.Vector3(0, 0, 2.7);
/** Behind the sleeper, facing the lens. */
const KEEPER = new THREE.Vector3(0.28, 0, 2.04);
const FAVOURITE = new THREE.Vector3(-GRID.files[0], 0, GRID.near);
/** The part of the hat's brim that gets held. */
const BRIM = new THREE.Vector3(0.18, 0.004, 0.16);

// Eye to eye with the power button, straight down the face of the tower to the floor, a held breath, then backwards down the aisle.
const TRACK: Key[] = [
  [T.in, 2.9, 28.2, 6.6, 0.1, 28.9, -1.2, 46],
  [timeOfBar(41) + 0.05, 2.4, 27.8, 6.9, 0.1, 28.6, -1.2, 47],
  [timeOfBar(41) + 0.72, 1.7, 15.5, 8.6, 0.2, 8.6, 0, 56],
  [T.macrohard + 0.12, 1.1, 3.0, 8.3, 0.25, 1.15, 1.4, 46],
  [T.sleeps - 0.05, 0.75, 1.08, 6.1, 0.35, 0.64, 2.5, 35],
  [T.bar43 - 0.1, 0.55, 1.0, 5.6, 0.35, 0.68, 2.4, 35],
  [T.shift + 0.2, 0.2, 1.5, 9.5, 0.4, 1.5, 0, 40],
  [T.you + 0.7, -0.2, 2.55, 20, 1.0, 2.2, 2, 47],
  [T.anymore + 0.3, -1.1, 1.95, 28.9, 0.6, 1.6, 14, 46],
  [T.bar45 + 1, -1.25, 1.75, 29.1, 0.4, 1.58, 14, 45],
];
const HOLDS = [T.in, T.sleeps - 0.1, T.bar43 + 0.1, T.anymore - 0.2] as const;
const HELD: Key[] = [
  [0, 2.6, 28.2, 6.8, 0.1, 29.8, -1.2, 45],
  [0, 0.6, 1.0, 5.7, 0.35, 0.67, 2.4, 35],
  [0, -0.6, 2.4, 19, 0.9, 2.2, 2, 46],
  [0, -1.2, 1.8, 29, 0.5, 1.6, 14, 46],
];

const FILES = [...GRID.files]
  .reverse()
  .map((x) => -x)
  .concat(GRID.files);
/** From here on the one by the bed is too far away to be worth the real model. */
const FAR = 15;

export const night: MakeAct = async (kit) => {
  await droidsReady();
  const { performer, double } = kit;
  const scene = new THREE.Scene();
  const midnight = new THREE.Color().setRGB(0.006, 0.012, 0.06);
  scene.background = midnight;
  const hazy = new THREE.Color().setRGB(0.035, 0.07, 0.235);
  const fog = new THREE.Fog(midnight.clone(), 26, 74);
  const air = fog.color;
  scene.fog = fog;
  const studio = reflections(kit.host.renderer, { sky: '#23407e', horizon: '#3a5a96', ground: '#0a1020', key: '#bcd8ff', strength: 0.35 });
  const tower = new Macrohard(studio.texture);
  await breathe();
  const bed = new Bedding();
  bed.group.position.copy(BED);
  const hats = [hardHat(), hardHat()];
  // The one in the office stands in much less light.
  hats[1].material.emissiveIntensity = 2.4;
  await breathe();
  const maps = bakeClouds(kit.host.renderer);
  // It breathes out: steam off every setback.
  const steam = new Puffs(
    maps,
    Array.from({ length: 14 }, (_, i) => ({ x: ((i * 0.618) % 1) * 11 - 6, y: 9 + ((i * 0.382) % 1) * 22, z: i % 3 ? -1.2 - (i % 4) : 0.7, size: 1.3 + ((i * 0.77) % 1) * 1.9, speed: 0.05 + 0.03 * (i % 3), kind: i, flip: i % 2 > 0 })),
  );
  steam.mesh.material.uniforms.sun.value.setRGB(0.3, 0.45, 0.85);
  steam.mesh.material.uniforms.sky.value.setRGB(0.07, 0.12, 0.34);
  await breathe();
  const home = new Homeward(15, kit.host.workers.length > 3 ? kit.host.workers.map((w) => w.color) : ['#2f7fd0', '#f0b429', '#3aa676', '#d64a8a', '#7b5fd6', '#d8dee8'], WINDOW + 1.1, [-9, 34]);
  const copies = await buildCopies(GRID.rows * FILES.length, ['type', 'sit']);

  await breathe();
  const wax = waxed(studio.texture);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 80).rotateX(-Math.PI / 2).translate(0, 0, 24), wax.material);
  floor.receiveShadow = true;

  // Desks, chairs and laptops for forty.
  const desks: THREE.Vector3[] = [];
  for (let r = 0; r < GRID.rows; r++) for (const x of FILES) desks.push(new THREE.Vector3(x, 0, FAVOURITE.z - (GRID.rows - 1 - r) * GRID.pitch));
  const furniture = new THREE.Group();
  const put = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, turn = 0) => {
    const mesh = new THREE.InstancedMesh(geo, mat, desks.length);
    const m = new THREE.Matrix4();
    for (const [i, at] of desks.entries()) mesh.setMatrixAt(i, m.makeRotationY(turn).setPosition(at.x + x, y, at.z + z));
    mesh.castShadow = mesh.receiveShadow = false;
    furniture.add(mesh);
    return mesh;
  };
  const top = new THREE.MeshStandardMaterial({ color: '#8d99b0', roughness: 0.3, envMap: studio.texture, envMapIntensity: 0.4 });
  const steel = new THREE.MeshStandardMaterial({ color: '#6c7890', roughness: 0.35, metalness: 0.8, envMap: studio.texture, envMapIntensity: 0.6 });
  const wool = new THREE.MeshStandardMaterial({ color: '#2f55a8', roughness: 0.85 });
  put(roundedBox(1.5, 0.045, 0.72, 0.02), top, 0, DESK.keys.y - 0.055, DESK.keys.z + 0.16);
  for (const x of [-0.66, 0.66]) {
    put(new THREE.CylinderGeometry(0.022, 0.028, DESK.keys.y - 0.08, 12), steel, x, (DESK.keys.y - 0.08) / 2, DESK.keys.z + 0.16);
    put(roundedBox(0.07, 0.03, 0.62, 0.014), steel, x, 0.016, DESK.keys.z + 0.16);
  }
  put(roundedBox(0.46, 0.07, 0.44, 0.03), wool, 0, DESK.seat - 0.045, 0);
  put(roundedBox(0.42, 0.42, 0.06, 0.03), wool, 0, DESK.seat + 0.32, -0.24);
  put(new THREE.CylinderGeometry(0.025, 0.025, DESK.seat - 0.1, 10), steel, 0, (DESK.seat - 0.1) / 2, 0);
  put(roundedBox(0.44, 0.03, 0.07, 0.014), steel, 0, 0.02, 0);
  put(roundedBox(0.07, 0.03, 0.44, 0.014), steel, 0, 0.02, 0);
  const shell = laptopShell();
  shell.scale(0.62, 0.62, 0.62);
  put(shell, new THREE.MeshStandardMaterial({ vertexColors: true, color: '#aab6cc', roughness: 0.35, envMap: studio.texture, envMapIntensity: 0.5 }), 0, DESK.keys.y - 0.03, DESK.keys.z + 0.06, Math.PI);

  const bell = (points: [number, number][]) => new THREE.LatheGeometry(new THREE.SplineCurve(points.map(([x, y]) => new THREE.Vector2(x, y))).getPoints(10), 20);
  const stem = [
    [0, 0, 0],
    [0.02, 0.2, 0],
    [0, 0.32, 0],
    [-0.0, 0.36, -0.07],
    [0, 0.345, -0.13],
  ].map(([x, y, z]) => new THREE.Vector3(x, y, z));
  const lampParts = [
    bell([
      [0.001, 0.022],
      [0.06, 0.016],
      [0.07, 0],
    ]),
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(stem), 14, 0.008, 6),
    bell([
      [0.012, 0.045],
      [0.04, 0.035],
      [0.075, -0.03],
    ]).translate(0, 0.32, -0.15),
  ];
  const lampBody = mergeGeometries(lampParts);
  for (const part of lampParts) part.dispose();
  const enamel = new THREE.MeshStandardMaterial({ color: '#2f6d58', roughness: 0.3, side: THREE.DoubleSide, envMap: studio.texture, envMapIntensity: 0.5 });
  put(lampBody, enamel, DESK_LAMP.x, DESK_LAMP.y, DESK_LAMP.z, 0.3);

  // What the screens and the lamps throw back over the desk, and into the haze behind whoever sits there.
  const power = { value: 0 };
  const added = (body: string) =>
    new THREE.ShaderMaterial({
      uniforms: { power },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: 'varying vec2 vAt; void main() { vAt = position.xy + vec2(0.0, -position.z); gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }',
      fragmentShader: `varying vec2 vAt; uniform float power; float soft(vec2 p, float k) { return exp(-dot(p, p) * k); }\nvoid main() { vec3 c = vec3(0.0); ${body} gl_FragColor = vec4(c * power, 1.0); }`,
    });
  const over = DESK.keys.z + 0.16;
  const pool = put(
    new THREE.PlaneGeometry(1.48, 0.7).rotateX(-Math.PI / 2),
    added(/* glsl */ `
      vec2 lamp = vAt - vec2(${DESK_LAMP.x.toFixed(3)}, ${(over - DESK_LAMP.z + 0.13).toFixed(3)});
      vec2 rim = smoothstep(vec2(0.74, 0.35), vec2(0.7, 0.31), abs(vAt));
      c = (vec3(0.35, 0.6, 1.0) * 0.55 * soft(vAt - vec2(0.0, 0.08), 7.0) + vec3(1.0, 0.72, 0.4) * 1.1 * soft(lamp, 16.0)) * rim.x * rim.y;`),
    0,
    DESK.keys.y - 0.028,
    over,
  );
  const halo = put(
    new THREE.PlaneGeometry(2.6, 1.6),
    added(/* glsl */ `
      vec2 lid = max(abs(vAt - vec2(0.0, -0.05)) - vec2(0.3, 0.16), 0.0);
      float edge = smoothstep(1.3, 0.7, abs(vAt.x)) * smoothstep(0.8, 0.4, abs(vAt.y));
      c = (vec3(0.13, 0.3, 1.0) * 0.32 * soft(lid, 5.0)) * edge;`),
    0,
    DESK.keys.y + 0.27,
    -0.5,
  );
  const bulbs = put(
    new THREE.PlaneGeometry(1.1, 1.1),
    added(/* glsl */ `c = vec3(1.0, 0.68, 0.34) * (0.26 * soft(vAt, 14.0) + 1.5 * soft(vAt * vec2(1.0, 1.6), 900.0)) * smoothstep(0.55, 0.35, length(vAt));`),
    DESK_LAMP.x - 0.04,
    DESK_LAMP.y + 0.29,
    DESK_LAMP.z - 0.13,
  );
  pool.renderOrder = halo.renderOrder = bulbs.renderOrder = 2;

  // The long window, the pavement and the street lamps beyond it.
  const street = new THREE.Group();
  // Glass all round, so behind everything there is the city, and somebody still up in it.
  const outside = new THREE.Mesh(
    new THREE.CylinderGeometry(66, 66, 440, 64, 1, true).translate(0, 205, 12),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: 'varying vec3 vAt; void main() { vAt = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
        varying vec3 vAt;
        ${CITY}
        void main() {
          float a = atan(vAt.z - 12.0, vAt.x) * 66.0;
          float y = vAt.y;
          vec3 c = dusk(y);
          vec2 s = vec2(a, y) * 0.55;
          float star = h(dot(floor(s), vec2(1.0, 57.0)));
          c += vec3(0.8, 0.9, 1.0) * step(0.965, star) * smoothstep(0.16, 0.0, length(fract(s) - 0.5)) * smoothstep(18.0, 36.0, y) * 0.9;
          for (int k = 0; k < 3; k++) {
            float f = float(k), wide = 9.0 - f * 1.8, column = a / wide + f * 7.3, id = floor(column);
            float top = 6.0 + h(id + f * 31.0) * (12.0 - f * 3.4) - f * 1.0;
            vec2 cell = vec2(fract(column) * 7.0, y * 0.95);
            vec2 q = abs(fract(cell) - 0.5);
            float lit = step(0.72, h(dot(floor(cell), vec2(1.0, 17.0)) + id * 3.0)) * step(q.x, 0.24) * step(q.y, 0.3);
            vec3 house = mix(vec3(0.12, 0.17, 0.42), vec3(0.03, 0.045, 0.14), f / 2.0) + lit * vec3(1.0, 0.82, 0.5) * (0.35 + 0.18 * f);
            c = mix(c, house, step(y, top));
          }
          gl_FragColor = vec4(c, 1.0);
        }`,
    }),
  );
  const pavement = new THREE.Mesh(new THREE.PlaneGeometry(6, 70).rotateX(-Math.PI / 2).translate(WINDOW + 3.1, KERB, 20), new THREE.MeshStandardMaterial({ color: '#5a6684', roughness: 0.6 }));
  const frame = new THREE.MeshStandardMaterial({ color: '#3b4660', roughness: 0.4, metalness: 0.6, envMap: studio.texture, envMapIntensity: 0.5 });
  const posts = new THREE.InstancedMesh(roundedBox(0.16, 6.4, 0.12, 0.03).translate(0, 3.2, 0), frame, 30);
  for (let i = 0; i < 30; i++) posts.setMatrixAt(i, new THREE.Matrix4().makeTranslation(i % 2 ? WINDOW : -WINDOW, 0, -8 + (i >> 1) * 3.2));
  const rails = [0.1, 3.4, 6.4].flatMap((y) => [-WINDOW, WINDOW].map((x) => new THREE.Mesh(roundedBox(0.2, 0.14, 46, 0.04).translate(x, y, 14), frame)));
  home.group.position.y = KERB;
  street.add(outside, pavement, posts, ...rails, home.group);

  // These five light everything; no shot adds or removes one, so no shader changes mid-song.
  const lamp = new THREE.SpotLight('#ffbe78', 0, 9, 1.12, 0.75, 1.6);
  lamp.position.set(1.5, 2.5, 3.9);
  lamp.target.position.set(0.25, 0, 2.5);
  lamp.castShadow = true;
  lamp.shadow.mapSize.set(1024, 1024);
  lamp.shadow.radius = 5;
  lamp.shadow.bias = -0.0008;
  lamp.shadow.normalBias = 0.02;
  const moon = new THREE.DirectionalLight('#8fb4ff', 1);
  moon.position.set(12, 14, 16);
  const screenlight = new THREE.DirectionalLight('#a9ccff', 0);
  screenlight.position.set(-2, 1.5, 30);
  // The machine's own light washes up its face.
  const wash = new THREE.SpotLight('#5fa8ff', 0, 60, 0.6, 1, 0.9);
  wash.position.set(-3.5, 0.6, 9);
  wash.target.position.set(0, 17, 0);
  const sky = new THREE.HemisphereLight('#5f82d8', '#141a30', 0.6);
  scene.add(steam.mesh, tower.group, bed.group, ...hats, floor, furniture, copies.mesh, street, lamp, lamp.target, wash, wash.target, moon, screenlight, screenlight.target, sky);

  const grade = look({ bloom: 0.55, bloomThreshold: 1, exposure: 1.15, vignette: 0.34, saturation: 1.12, grain: 0.02 });
  const m = new THREE.Matrix4();
  const at = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3(1, 1, 1);
  const worn = { at: new THREE.Vector3(), q: new THREE.Quaternion() };
  const hem = new THREE.Vector3();
  const held = new THREE.Vector3();
  const reach = new THREE.Vector3();
  const lens = new THREE.PerspectiveCamera();
  const favourite = desks.findIndex((d) => d.distanceTo(FAVOURITE) < 0.01);

  function wear(hat: THREE.Object3D, globe: THREE.Vector3) {
    hat.position.set(globe.x, globe.y + 0.135, globe.z);
    hat.rotation.set(-0.12, 0.2, -0.13);
    hat.scale.setScalar(1.22);
  }

  function shoot(cue: Cue, camera: THREE.PerspectiveCamera) {
    if (!cue.soft) return ride(TRACK, cue.time, camera);
    let shot = 0;
    while (shot < HOLDS.length - 1 && cue.time >= HOLDS[shot + 1]) shot++;
    ride([HELD[shot], HELD[shot]], 0, camera, true);
  }

  return {
    id: 'night',
    scene,
    look: grade,
    update(cue) {
      const t = cue.time;
      shoot(cue, lens);
      scene.add(performer.group, double.group);
      // Tuck on "sleeps", hat on "floor", and the light goes down on the bar.
      const tuck = ramp(t, T.sleeps - 0.12, T.sleeps + 0.55);
      const lift = ramp(t, T.floor - 0.1, T.floor + 0.62);
      const dark = ramp(t, T.bar43 - 0.12, T.bar43 + 0.35);
      const office = ramp(t, T.bar43, T.shift + 0.3);

      bed.show({ tuck, lamp: 1 - dark * 0.94, time: t });
      lamp.intensity = mix(27, 5, dark);
      lamp.color.setRGB(1, mix(0.62, 0.5, dark), mix(0.3, 0.2, dark));
      // Nobody can see the bedside shadows from across the office.
      lamp.shadow.autoUpdate = office < 0.9;
      wash.intensity = mix(150, 60, office);
      moon.intensity = mix(0.55, 0.5, office);
      screenlight.intensity = 1.9 * office;
      sky.intensity = mix(0.5, 0.6, office);
      tower.show(t, timeOfBeat(0) < t ? cue.beat : 0, mix(1, 0.8, office));
      steam.show(t - T.in, lens.position, () => 0.8);
      home.group.visible = office > 0;
      home.show(t, cue.soft ? 1 : ramp(t, T.you, T.anymore));

      performer.group.position.copy(KEEPER);
      performer.group.rotation.set(0, 0, 0);
      performer.group.scale.setScalar(1);
      hem.set(BED.x + mix(0.02, 0.3, tuck), 0.42, BED.z - 0.06);
      bed.brow.decompose(worn.at, worn.q, at);
      worn.at.add(BED);
      const tucking = ramp(t, T.macrohard + 0.3, T.sleeps - 0.12) * (1 - ramp(t, T.sleeps + 0.55, T.sleeps + 0.8));
      const hatting = ramp(t, T.sleeps + 0.5, T.floor - 0.1) * (1 - ramp(t, T.floor + 0.62, T.floor + 0.9));
      const [hat, other] = hats;
      const seated = {
        move: 'sit',
        energy: 0.35,
        sing: true,
        gaze: office > 0.1 ? lens.position : at.set(BED.x + 0.5, 0.3, BED.z),
        night: 1,
        room: mix(0.5, 0.35, office),
        sun: 0.4,
        glow: 0.03 * office,
      } as const;
      const away = lens.position.z > FAR;
      performer.group.visible = !away;
      if (!away) {
        performer.update(cue, { ...seated, touch: { hand: 'left', at: hem, amount: tucking } });
        wear(hat, performer.globe.center);
        if (lift < 1) {
          // The hat knows where it is going, and the hand goes with it, holding on by the brim.
          hat.position.lerpVectors(worn.at, held.copy(hat.position), lift);
          hat.position.y += 0.16 * Math.sin(lift * Math.PI);
          hat.position.z += 0.24 * Math.sin(lift * Math.PI);
          hat.quaternion.slerp(worn.q, 1 - lift);
          hat.scale.setScalar(mix(1, 1.22, lift));
        }
        hat.updateMatrixWorld(true);
        if (hatting > 0) performer.update(cue, { ...seated, touch: { hand: 'left', at: hat.localToWorld(reach.copy(BRIM)), amount: Math.max(tucking, hatting), grip: 0.85 } });
      }

      // The one nearest the lens is the real headliner; the rest are its copies.
      double.group.position.copy(FAVOURITE);
      double.group.rotation.set(0, 0, 0);
      double.group.scale.setScalar(1);
      double.group.visible = office > 0;
      double.update(cue, { move: 'type', energy: 0.8, gaze: t > T.anymore - 0.35 ? lens.position : undefined, sing: true, night: 0, sun: 0.8, room: 0.5, glow: 0.05 });
      wear(other, double.globe.center);
      other.visible = office > 0;
      furniture.visible = copies.mesh.visible = office > 0;
      // The lens looks back up the aisle, so the rows it has yet to pass are behind it. They were laid from the far end.
      const ahead = desks.filter((desk) => desk.z < lens.position.z + 1.2).length;
      for (const mesh of furniture.children as THREE.InstancedMesh[]) mesh.count = ahead;
      let n = 0;
      if (away) copies.set(n++, { matrix: performer.group.matrixWorld, move: 'sit', beat: cue.beat, night: 1 });
      for (const [i, desk] of desks.slice(0, ahead).entries()) {
        if (i === favourite) continue;
        copies.set(n, { matrix: m.compose(desk, q, s), move: 'type', beat: cue.beat + ((i * 7) % 16) * 0.5, night: 0 });
        n++;
      }
      copies.commit(n, t, 0.55);
      power.value = (0.85 + 0.15 * cue.kick) * ramp(t, T.bar43, T.shift + 0.3);
      wax.uniforms.office.value = power.value;
      wax.uniforms.beat.value = cue.beat;
      air.lerpColors(midnight, hazy, office);
      fog.near = mix(26, 7, office);
      fog.far = mix(74, 62, office);
      grade.bloom = mix(0.6, 0.42, office);
    },
    camera: shoot,
    dispose() {
      performer.group.removeFromParent();
      double.group.removeFromParent();
      copies.mesh.removeFromParent();
      copies.dispose();
      studio.dispose();
      tower.dispose();
      maps.dispose();
      release(scene);
    },
  };
};
