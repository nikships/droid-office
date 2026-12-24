import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { lens, look, type MakeAct } from '../act';
import type { Performer } from '../performer';
import { cueAt, type Cue, envelope, ramp, sung, timeOfBar } from '../score';
import { buildLight } from '../wire/light';

const DANCE = 'When two of us get talking';
const PLACE = "That's my happy place";
const T = {
  from: timeOfBar(44.5),
  get: sung(DANCE, 'get'),
  talking: sung(DANCE, 'talking'),
  dance: sung(DANCE, 'dance'),
  until: sung(DANCE, 'until'),
  glow: sung(DANCE, 'glow'),
  mine: sung(PLACE, "That's"),
  place: sung(PLACE, 'place'),
  yours: sung(PLACE, 'Yours'),
  out: sung(PLACE, 'out'),
  go: sung(PLACE, 'Go'),
  end: timeOfBar(49),
} as const;
const DOOR = { z: -50, wide: 15, high: 28 } as const;
const { lerp } = THREE.MathUtils;

const meeting = new THREE.Vector3();
/** Side by side for the camera, so neither ever hides the other. They come together, touch hands on "talking" and spin apart on "dance". */
function partner(performer: Performer, side: 1 | -1, cue: Cue) {
  const { time } = cue;
  const near = envelope(time, T.from, T.talking, T.dance, T.until + 0.2);
  const turn = 0.42 * Math.sin((time - T.from) * 1.25 - 0.9) + (side > 0 ? 0 : Math.PI);
  const apart = lerp(1.18, 0.52, near);
  const spin = side * Math.PI * 2 * ramp(time, T.dance - 0.12, T.until + 0.3);
  const { group } = performer;
  group.position.set(Math.cos(turn) * apart, 0, Math.sin(turn) * apart);
  group.rotation.set(0, -turn - Math.PI / 2 + spin, 0);
  group.scale.setScalar(1);
  performer.update(cue, {
    move: 'groove',
    energy: 1,
    night: 1,
    sing: side > 0,
    room: 0.12,
    glow: 0.12 + 0.5 * ramp(time, T.talking, T.glow) + 0.12 * cue.kick,
    touch: { hand: side > 0 ? 'left' : 'right', at: meeting.set(side * 0.03, 1.4 + 0.04 * Math.sin(time * 5), 0.1), amount: envelope(time, T.get - 0.1, T.talking + 0.08, T.dance - 0.16, T.dance + 0.06) },
  });
}

type Key = { at: number; eye: readonly [number, number, number]; to: readonly [number, number, number]; fov: number };
const KEYS: readonly Key[] = [
  { at: T.from, eye: [0.5, 1.15, 5.9], to: [0, 0.8, 0], fov: 36 },
  { at: T.until + 0.1, eye: [-0.5, 0.9, 4.9], to: [0, 0.84, 0], fov: 39 },
  { at: T.glow + 0.25, eye: [-1.6, 0.7, 9.5], to: [0, 2.0, 0], fov: 51 },
  { at: T.mine + 0.35, eye: [-9, 3.4, 58], to: [-1, 13.2, 0], fov: 56 },
  { at: T.yours, eye: [-2, 3.6, 56], to: [-0.5, 13.4, 0], fov: 56 },
  { at: T.go, eye: [3, 4.2, 29], to: [0, 13, -30], fov: 54 },
  { at: T.end + 0.05, eye: [0, 9, DOOR.z + 8], to: [0, 11.5, DOOR.z - 10], fov: 66 },
];

export const glow: MakeAct = (kit) => {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#000207');
  const pair = [
    { performer: kit.performer, side: 1 },
    { performer: kit.double, side: -1 },
  ] as const;
  const light = buildLight({ from: T.from, to: T.glow + 0.5 }, (time, sources) => {
    const cue = cueAt(time, kit.soft);
    for (const [i, { performer, side }] of pair.entries()) {
      performer.group.removeFromParent();
      partner(performer, side, cue);
      sources[i * 3].copy(performer.hands.left);
      sources[i * 3 + 1].copy(performer.hands.right);
      sources[i * 3 + 2].copy(performer.globe.center);
    }
  });

  const mirror = new Reflector(new THREE.CircleGeometry(400, 64), {
    textureWidth: 1280,
    textureHeight: 800,
    clipBias: 0.002,
    multisample: 0,
    shader: {
      name: 'BlackMirror',
      uniforms: { color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null }, uBeat: { value: 0 }, uPhase: { value: 0 } },
      vertexShader:
        'uniform mat4 textureMatrix; varying vec4 vUv; varying vec3 vPlace; void main() { vUv = textureMatrix * vec4(position, 1.0); vPlace = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
uniform sampler2D tDiffuse;
uniform float uBeat, uPhase;
varying vec4 vUv;
varying vec3 vPlace;
void main() {
  vec3 eye = normalize(vPlace - cameraPosition);
  // A ring goes out from their feet on every kick, as it would on still water.
  float r = length(vPlace.xz);
  float ring = (r - 0.6 - uPhase * 5.0) * 3.2;
  float wave = sin(ring * 2.4) * exp(-ring * ring * 0.35) * (1.0 - uPhase) * uBeat;
  vec2 uv = vUv.xy / vUv.w + vPlace.xz / max(r, 0.1) * wave * 0.012;
  float away = length(vPlace - cameraPosition);
  float blur = 0.0009 + 0.0012 * smoothstep(3.0, 30.0, away);
  vec3 c = texture2D(tDiffuse, uv).rgb * 0.4;
  c += texture2D(tDiffuse, uv + vec2(0.0, blur)).rgb * 0.2 + texture2D(tDiffuse, uv - vec2(0.0, blur)).rgb * 0.2;
  c += texture2D(tDiffuse, uv + vec2(blur, 0.0)).rgb * 0.1 + texture2D(tDiffuse, uv - vec2(blur, 0.0)).rgb * 0.1;
  gl_FragColor = vec4(c * mix(0.34, 0.86, pow(1.0 + min(eye.y, 0.0), 3.0)), 1.0);
}`,
    },
  });
  mirror.rotateX(-Math.PI / 2);
  const surface = (mirror.material as THREE.ShaderMaterial).uniforms;

  const door = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uOpen: { value: 0 }, uBright: { value: 1 }, uFlood: { value: 0 } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
varying vec2 vUv;
uniform float uOpen, uBright, uFlood;
void main() {
  // The plane is twenty-two doors wide and four high; the rest of it is the light spilling out.
  vec2 p = (vUv - vec2(0.5, 0.125)) * vec2(44.0, 8.0);
  vec2 d = vec2(abs(p.x) - uOpen, abs(p.y) - 1.0);
  float outside = length(max(d, 0.0));
  float inside = step(max(d.x, d.y), 0.0);
  float hill = -0.52 + 0.20 * cos(p.x * 1.5 + 0.5);
  vec3 sky = mix(vec3(0.62, 0.88, 1.1), vec3(0.08, 0.34, 1.1), smoothstep(-0.5, 0.7, p.y));
  vec3 day = mix(vec3(0.34, 0.95, 0.08), sky, smoothstep(hill - 0.015, hill + 0.015, p.y));
  day = mix(day * 1.25, vec3(3.4, 3.35, 3.2), uBright);
  vec3 spill = vec3(0.70, 0.86, 1.10) * (0.34 * exp(-outside * 3.2) + 0.10 * exp(-outside * 1.1)) * min(1.0, uOpen * 1.4);
  // Beams through the doorway, fanned by its two edges.
  float fan = atan(p.x, p.y + 1.6);
  float beams = 0.55 + 0.45 * sin(fan * 23.0) * sin(fan * 9.0 + 1.0);
  spill += vec3(0.85, 1.0, 0.95) * uFlood * beams * 0.55 * exp(-outside * 0.6);
  spill += vec3(0.42, 0.74, 1.0) * uFlood * 0.36 * exp(-outside * 0.22);
  spill *= smoothstep(22.0, 17.0, abs(p.x)) * smoothstep(7.0, 3.0, p.y);
  gl_FragColor = vec4(mix(spill, day, inside), max(inside, 0.0));
}`,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
    }),
  );
  door.scale.set(DOOR.wide * 22, DOOR.high * 4, 1);
  door.position.set(0, DOOR.high * 2, DOOR.z);
  door.renderOrder = 2;

  const lamps = [new THREE.PointLight('#8fc4ff', 0, 12, 1.6), new THREE.PointLight('#ff8a3a', 0, 12, 1.6)];
  const rim = new THREE.DirectionalLight('#7fb2ff', 1.2);
  rim.position.set(-3, 5, -6);
  scene.add(light.mesh, mirror, door, ...lamps, rim, new THREE.HemisphereLight('#29406e', '#05070d', 0.6));
  const grade = look({ bloom: 1, bloomThreshold: 0.55, vignette: 0.3, saturation: 1.12, grain: 0.03 });

  return {
    id: 'glow',
    scene,
    look: grade,
    update(cue) {
      const { time, soft } = cue;
      for (const [i, { performer, side }] of pair.entries()) {
        scene.add(performer.group);
        partner(performer, side, cue);
        if (time >= T.mine + 0.3) performer.group.removeFromParent();
        lamps[i].position.lerpVectors(performer.hands.left, performer.hands.right, 0.5).y += 0.3;
        lamps[i].intensity = (1.2 + 1.6 * ramp(time, T.talking, T.glow) + 0.8 * cue.kick) * (1 - ramp(time, T.mine, T.mine + 0.3));
      }
      const u = light.uniforms;
      u.uTime.value = time;
      for (const [i, { performer }] of pair.entries()) u.uGlobes.value[i].set(...performer.globe.center.toArray(), performer.globe.radius);
      u.uWind.value = ramp(time, T.until + 0.15, T.mine + 0.3);
      u.uLean.value = ramp(time, T.yours, T.go) * 1.2;
      const rush = Math.max(0, time - T.go + 0.12);
      u.uRush.value = rush * rush * 2.2;
      u.uBeat.value = cue.kick;
      u.uGain.value = 0.5 + 0.35 * ramp(time, T.until, T.glow) + (soft ? 0 : 0.22 * cue.kick);
      surface.uBeat.value = cue.driving && !soft ? 1 - ramp(time, T.glow, T.mine) : 0;
      surface.uPhase.value = cue.phase;
      const open = door.material.uniforms;
      // Ajar until the word, and then all at once.
      const burst = Math.max(0, time - T.go);
      const flung = burst > 0 ? 1 - Math.exp(-22 * burst) * Math.cos(16 * burst) : 0;
      const ajar = 0.02 * ramp(time, T.yours, T.out) + 0.045 * ramp(time, T.out, T.go);
      open.uOpen.value = soft ? lerp(ajar, 1, ramp(burst, 0, 0.35)) : lerp(ajar, 1, flung);
      open.uBright.value = Math.max(Math.exp(-9 * burst), ramp(time, T.go + 0.5, T.end + 0.05));
      open.uFlood.value = soft ? 0.4 * ramp(burst, 0, 0.35) : (burst > 0 ? 1 : 0) * (1.15 + 1.5 * Math.exp(-5 * burst));
      door.visible = time > T.yours;
      const day = ramp(burst, 0, 0.12);
      grade.bloom = lerp(1, 0.6, day);
      grade.bloomThreshold = lerp(0.55, 1.15, day);
      grade.exposure = 1 + (soft || !burst ? 0 : 0.9 * Math.exp(-6 * burst));
    },
    camera({ time, soft }, camera) {
      let i = 1;
      while (i < KEYS.length - 1 && time >= KEYS[i].at) i++;
      const a = KEYS[i - 1];
      const b = KEYS[i];
      const raw = Math.max(0, Math.min(1, (time - a.at) / (b.at - a.at)));
      const last = i === KEYS.length - 1;
      const k = last ? raw ** 1.5 * (soft ? 0.4 : 1) : ramp(raw, 0, 1);
      camera.position.set(lerp(a.eye[0], b.eye[0], k), lerp(a.eye[1], b.eye[1], k), lerp(a.eye[2], b.eye[2], k));
      camera.lookAt(lerp(a.to[0], b.to[0], k), lerp(a.to[1], b.to[1], k), lerp(a.to[2], b.to[2], k));
      lens(camera, lerp(a.fov, b.fov, k));
      const { height } = kit.host.remaster.sizes().render;
      light.uniforms.uPixel.value = (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / height;
    },
    dispose() {
      for (const { performer } of pair) performer.group.removeFromParent();
      light.dispose();
      mirror.geometry.dispose();
      mirror.dispose();
      door.geometry.dispose();
      door.material.dispose();
      scene.clear();
    },
  };
};
