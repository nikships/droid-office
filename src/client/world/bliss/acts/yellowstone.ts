import * as THREE from 'three';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import { photograph } from '../../concert/focus';
import { lens, look, release, type MakeAct } from '../act';
import { loadParts } from '../desk/kit';
import { buildSpring, GLASS_FACE, GRID, PICTURE } from '../desk/spring';
import { noiseTexture } from '../performer/globe';
import { ramp, sung, timeOfBar, timeOfBeat } from '../score';

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const { lerp, clamp } = THREE.MathUtils;

/** The monitor is bigger than its audience and stands on the floor with its foot in the dark. */
const SIZE = 0.62;
const GLASS = { z: -0.86, y: 1.55, wide: 5.2 * SIZE, high: 3.9 * SIZE };
/** Two pixels of the picture make one cube of the hand. */
const CUBE = (GLASS.wide / GRID[0]) * 2;

const START = timeOfBar(61);
const NAME = sung('The first time', 'Yellowstone');
const CANT = sung("I can't touch", "can't");
const TOUCH = sung("I can't touch", 'touch');
const TURN = timeOfBar(67);
const YOU = sung("I can't touch", 'You');
const CAN = sung("I can't touch", 'can.');

/** How much of the picture has arrived. It comes in strips, one a beat, as it did over a telephone. */
const STRIPS = 14;
const FIRST = Math.round(((NAME - START) / (timeOfBar(62) - START)) * 4) - STRIPS;
function arrived(time: number) {
  const from = timeOfBeat((61 - 1) * 4 + FIRST);
  const beat = (timeOfBar(62) - START) / 4;
  const strip = clamp((time - from) / beat, 0, STRIPS);
  const whole = Math.floor(strip);
  const rows = (whole + ramp(strip - whole, 0.1, 0.72)) / STRIPS;
  return time >= NAME ? 1 : Math.floor(rows * 90) / 90;
}

export const yellowstone: MakeAct = async ({ host, performer }) => {
  // Every call makes its tables again and drops the old ones without freeing them.
  if (!('LTC_FLOAT_1' in THREE.UniformsLib)) RectAreaLightUniformsLib.init();
  const world = new THREE.Scene();
  world.background = new THREE.Color('#010205');
  const grain = noiseTexture();
  const parts = await loadParts();
  const spring = buildSpring(host.renderer, grain);
  const { uniforms } = spring;
  const camera = photograph(host, world);
  const grade = look({ bloom: 0.42, bloomThreshold: 1.05, saturation: 1.08, vignette: 0.42, exposure: 1, grain: 0.05 });
  const plane = { glass: { value: new THREE.Vector4(GLASS.wide, GLASS.high, GLASS.y, GLASS.z) } };
  const ONTO = /* glsl */ `
  uniform vec4 glass;
  /** Where a ray from p along d meets the glass, as a place in the picture and the distance to it. */
  vec3 onto(vec3 p, vec3 d) { float t = (glass.w - p.z) / d.z; vec3 q = p + d * t; return vec3(q.x / glass.x + 0.5, (q.y - glass.z) / glass.y + 0.5, t); }`;

  const monitor = new THREE.Group();
  // The lip round the glass is the only part of the monitor the picture can light.
  const casing = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35 });
  casing.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, plane);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vAt;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvAt = (modelMatrix * vec4(position, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vAt;\n${ONTO}\n${PICTURE}`).replace(
      '#include <emissivemap_fragment>',
      /* glsl */ `
      vec2 uv = vec2(vAt.x / glass.x, (vAt.y - glass.z) / glass.y) + 0.5;
      vec2 near = clamp(uv, 0.03, 0.97);
      float away = length((uv - near) * glass.xy);
      vec3 n = inverseTransformDirection(normal, viewMatrix);
      vec3 inward = normalize(vec3((near - uv) * glass.xy, 0.05));
      totalEmissiveRadiance += diffuseColor.rgb * picture(near, 6.0) * 1.5 * max(0.0, dot(n, inward)) * exp(-away * 5.0) * smoothstep(-0.12, 0.02, vAt.z - glass.w);`,
    );
  };
  casing.customProgramCacheKey = () => 'bliss-casing';
  const face = new THREE.ShaderMaterial({ vertexShader: 'varying vec2 vUv; void main() { vUv = vec2(uv.x, 1.0 - uv.y); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }', fragmentShader: GLASS_FACE, uniforms });
  for (const [name, material] of [
    ['pearl', casing],
    ['gel', casing],
    ['screen', face],
  ] as const)
    monitor.add(new THREE.Mesh(parts('crt', name), material));
  monitor.scale.setScalar(SIZE);
  monitor.position.set(0, GLASS.y - 3.15 * SIZE, GLASS.z);
  world.add(monitor);

  // A black floor, polished enough to hold the picture and to lose it round whoever sits in front.
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(60, 60),
    new THREE.ShaderMaterial({
      uniforms: { ...uniforms, ...plane, globe: { value: performer.globe.center }, body: { value: v(0, 0, 0) }, facing: { value: 1 } },
      vertexShader: 'varying vec3 vAt; void main() { vec4 p = modelMatrix * vec4(position, 1.0); vAt = p.xyz; gl_Position = projectionMatrix * viewMatrix * p; }',
      fragmentShader: /* glsl */ `
      varying vec3 vAt;
      uniform vec3 globe, body;
      uniform float facing;
      ${ONTO}
      ${PICTURE}
      float past(vec3 p, vec3 d, vec3 c, vec3 r, float soft) {
        vec3 a = (p - c) / r, b = d / r;
        float t = max(0.0, -dot(a, b) / dot(b, b));
        return smoothstep(1.0 - soft, 1.0 + soft, length(a + b * t));
      }
      float open(vec3 p, vec3 d, float soft) { return past(p, d, globe, vec3(0.27), soft) * past(p, d, body, vec3(0.27, 0.42, 0.30), soft); }
      void main() {
        vec3 eye = normalize(vAt - cameraPosition);
        float worn = texture2D(grain, vAt.xz * 0.31).r;
        float swirl = texture2D(grain, vec2(vAt.x * 0.7 + vAt.z * 0.2, vAt.z * 0.09)).g;
        vec3 n = normalize(vec3((texture2D(grain, vAt.xz * 0.83).rg - 0.5) * 0.02, 1.0)).xzy;
        vec3 d = reflect(eye, n);
        vec3 c = vec3(0.0);
        if (d.z < -0.001 && facing > 0.5) {
          vec3 hit = onto(vAt, d);
          float fresnel = 0.035 + 0.75 * pow(1.0 - max(0.0, -eye.y), 5.0);
          c += picture(hit.xy, clamp(2.5 + 1.6 * hit.z, 0.0, 7.0)) * fresnel * open(vAt, d, 0.12) * (0.55 + 0.6 * worn);
        }
        // What the floor scatters: the picture taken as nine lamps.
        for (int i = 0; i < 9; i++) {
          vec2 uv = (vec2(float(i % 3), float(i / 3)) + 0.5) / 3.0;
          vec3 to = vec3((uv.x - 0.5) * glass.x, glass.z + (uv.y - 0.5) * glass.y, glass.w) - vAt;
          float l = length(to);
          to /= l;
          c += picture(uv, 8.0) * max(0.0, to.y) * max(0.0, -to.z) / (0.35 + l * l) * open(vAt, to, 0.25) * 0.11 * (0.5 + swirl);
        }
        gl_FragColor = vec4(c, 1.0);
      }`,
    }),
  );
  floor.rotation.x = -Math.PI / 2;
  world.add(floor);
  const floorUniforms = (floor.material as THREE.ShaderMaterial).uniforms;

  // The picture is the only lamp there is. Two halves, because its middle is blue and its edge is fire.
  const glow = [0, 1].map((i) => {
    const light = new THREE.RectAreaLight('#ffffff', 1, GLASS.wide, GLASS.high / 2);
    light.position.set(0, GLASS.y + (i ? -0.25 : 0.25) * GLASS.high, GLASS.z + 0.02);
    light.lookAt(0, light.position.y, 10);
    world.add(light);
    return light;
  });
  const cool = new THREE.Color('#6fc4ff');
  const warm = new THREE.Color('#ffc27a');

  // The same picture again, bent round the globe.
  const lensing = new THREE.Mesh(
    new THREE.SphereGeometry(1, 64, 40),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { ...uniforms, ...plane },
      vertexShader: 'varying vec3 vAt, vN; void main() { vec4 p = modelMatrix * vec4(position, 1.0); vAt = p.xyz; vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * viewMatrix * p; }',
      fragmentShader: /* glsl */ `
      varying vec3 vAt, vN;
      ${ONTO}
      ${PICTURE}
      void main() {
        vec3 eye = normalize(vAt - cameraPosition);
        vec3 n = normalize(vN);
        vec3 d = reflect(eye, n);
        float fresnel = 0.20 + 0.8 * pow(1.0 - max(0.0, -dot(eye, n)), 4.0);
        vec3 hit = onto(vAt, d);
        vec2 rim = smoothstep(vec2(0.5), vec2(0.46), abs(hit.xy - 0.5));
        vec3 c = d.z < -0.001 ? picture(hit.xy, 1.5) * rim.x * rim.y * fresnel * 1.6 : vec3(0.0);
        gl_FragColor = vec4(c, 1.0);
      }`,
    }),
  );
  lensing.renderOrder = 6;
  world.add(lensing);

  const at = { hand: v(0, 0, 0), gaze: v(0, 0, 0), toward: v(0, 0, 0) };
  const eye = v(0, 0, 0);
  const target = v(0, 0, 0);
  /** From across the room to over its shoulder, in one breath. */
  function approach(time: number, view: THREE.PerspectiveCamera) {
    const k = THREE.MathUtils.smootherstep(time, START - 0.9, TOUCH + 0.4);
    const near = k ** 1.35;
    // Halving what is left is what looks like a steady walk.
    const left = 6.6 * Math.exp(-2.7 * near) * (1 - near ** 6);
    view.position.set(lerp(0.1, 1.0, near ** 2), lerp(0.62, 0.98, near ** 1.6), 0.5 + left);
    target.set(lerp(0, 0.3, near ** 2), lerp(1.02, 0.84, near ** 3), lerp(GLASS.z, -0.5, near ** 3));
    lens(view, lerp(36, 33, near));
  }

  return {
    id: 'yellowstone',
    scene: camera.scene,
    look: grade,
    update(cue) {
      const { time } = cue;
      world.add(performer.group);
      const load = arrived(time);
      const bloom = ramp(time, NAME - 0.05, NAME + 0.9);
      uniforms.loaded.value = load;
      uniforms.live.value = ramp(time, NAME, NAME + 2.5);
      uniforms.clock.value = time;
      uniforms.power.value = 1.05 + 0.4 * bloom;
      const level = uniforms.power.value * (0.03 + 0.97 * load);
      glow[0].color.copy(cool);
      glow[1].color.copy(warm);
      glow[0].intensity = 1.7 * uniforms.power.value * (0.03 + 0.97 * Math.min(1, load * 2));
      glow[1].intensity = 1.1 * uniforms.power.value * (0.02 + 0.98 * Math.max(0, load * 2 - 1));

      const facing = time < TURN;
      monitor.visible = facing;
      floorUniforms.facing.value = facing ? 1 : 0;
      const { group } = performer;
      group.position.set(0, 0, 0);
      group.rotation.set(0, Math.PI, 0);
      group.scale.setScalar(1);

      const reach = ramp(time, CANT - 0.75, TOUCH);
      const offer = ramp(time, YOU - 0.05, CAN + 0.7);
      if (facing) {
        at.hand.set(0.46, 1.08, GLASS.z + 0.06);
        at.gaze.set(0.05, 1.45, GLASS.z).lerp(at.hand, reach);
      } else {
        at.hand.set(0.5, 0.88, -0.36).lerp(v(0.47, 0.84, -0.5), offer);
        // The hand is offered first. Only then does it look up from it.
        at.gaze.set(0.85, 0.5, -0.42).lerp(eye.set(-0.5, 1.02, -2.0), ramp(time, CAN - 0.08, CAN + 0.62));
      }
      performer.update(cue, {
        move: 'sit',
        energy: 0.15,
        gaze: at.gaze,
        room: 0.035,
        // Enough of its own warmth to stand out from the dark until the picture has come.
        glow: 0.09 * (1 - ramp(time, timeOfBar(63), NAME)),
        storm: 0.55 * ramp(time, CANT - 0.3, TOUCH) * (1 - ramp(time, YOU, CAN + 0.6)),
        sun: 0.9 * ramp(time, YOU, CAN + 0.6),
        touch: { hand: 'right', at: at.hand, amount: reach, palm: facing ? 0 : lerp(0.3, 0.55, offer) },
        pixels: { hand: 'right', amount: ramp(time, TOUCH - 0.03, TURN - 0.12), size: CUBE, toward: at.toward.set(0.3, 1.25, GLASS.z) },
      });
      floorUniforms.body.value.set(0, 0.45, 0.02);
      lensing.position.copy(performer.globe.center);
      lensing.scale.setScalar(performer.globe.radius * 1.012);
      grade.exposure = lerp(0.9, 1, level);
    },
    camera(cue, view) {
      const { time } = cue;
      if (time < TURN) {
        approach(cue.soft ? lerp(time, NAME, 0.35) : time, view);
        view.lookAt(target);
        const close = ramp(time, CANT - 0.6, TOUCH);
        const subject = target.copy(performer.globe.center).lerp(performer.hands.right, close);
        const ahead = view.getWorldDirection(eye);
        camera.focus({ distance: Math.max(0.3, subject.sub(view.position).dot(ahead)), aperture: lerp(0.35, 0.7, close), hold: lerp(0.8, 0.1, close) });
        return;
      }
      const k = cue.soft ? 0.5 : ramp(time, TURN, timeOfBar(69.5));
      view.position.set(lerp(-0.5, -0.42, k), lerp(0.86, 0.9, k), lerp(-2.2, -2.0, k));
      target.set(0.12, 0.7, 0);
      lens(view, 33);
      view.lookAt(target);
      const subject = target.copy(performer.hands.right).lerp(performer.globe.center, ramp(time, YOU - 0.2, CAN));
      camera.focus({ distance: subject.sub(view.position).dot(view.getWorldDirection(eye)), aperture: 0.55, hold: 0.12 });
    },
    dispose() {
      performer.group.removeFromParent();
      release(world);
      spring.dispose();
      grain.dispose();
      camera.dispose();
    },
  };
};
