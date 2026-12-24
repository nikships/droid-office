import * as THREE from 'three';
import type { FilmedAct } from '../../concert/act';
import { Body } from '../../concert/body';
import { newOwner } from '../../concert/owner';
import { lens, look, type MakeAct, release } from '../act';
import { buildKeyboard } from '../desk/keyboard';
import { loadParts, reflections } from '../desk/kit';
import { buildMouse } from '../desk/mouse';
import { buildSet } from '../desk/set';
import { buildPanes } from '../panes';
import stillsUrl from '../panes/stills.webp?url';
import { type Cue, ramp, sung, timeOfBar, timeOfBeat } from '../score';
import { render } from './render';

const FIRST = (77 - 1) * 4;
const LINE = 'Close all your windows';
const T = {
  cut: timeOfBar(77),
  comes: sung(LINE, 'all', 4),
  /** The click is on the word, and the window has gone by the bar line after it. */
  click: sung(LINE, 'windows', 4),
  shuts: timeOfBar(78) - 0.08,
  line: timeOfBar(78) + 0.3,
  dot: timeOfBeat(FIRST + 5.2),
  out: timeOfBeat(FIRST + 6.3),
} as const;

/** The middle of the monitor's glass. */
const GLASS = new THREE.Vector3(-0.9, 3.15, -5.34);
const SIZE = { width: 4.5, height: 3.35 } as const;
/** Inside it, latest in front: a moment from each act so far, in the order `tools/bliss/stills.py` packs them. */
const ACTS = 16;
const TINY = { width: 1.02, height: 0.76 } as const;
const { lerp } = THREE.MathUtils;

/** Bars 77 and 78: no music and one voice. The whole show is in a window, on a screen, on the owner's own desk, and somebody closes it gently. */
export const closing: MakeAct = async (kit) => {
  const { host, ex: arrow, soft } = kit;
  const scene = new THREE.Scene();
  const before = (await render(kit)) as FilmedAct;
  const [parts, sheet] = await Promise.all([loadParts(), new THREE.TextureLoader().loadAsync(stillsUrl)]);
  sheet.colorSpace = THREE.SRGBColorSpace;
  sheet.anisotropy = 8;
  const set = buildSet(parts, soft);
  const keyboard = buildKeyboard(parts);
  const mouse = buildMouse(set);
  mouse.pose({ at: new THREE.Vector3(6.2, 0, 1.6), yaw: -0.2, fury: 0 });
  set.tail.through([mouse.nose, new THREE.Vector3(6, 0.06, -1.2), new THREE.Vector3(4.2, 0.06, -3), new THREE.Vector3(1.4, 0.06, -4.6)]);
  scene.add(set.group, keyboard.group);
  const light = reflections(host.renderer, { lamp: 0.05, screen: 1.5 });
  scene.environment = light.texture;

  const glass = new THREE.MeshBasicMaterial({ color: '#010206' });
  scene.background = new THREE.Color('#02040b');
  // Somebody has turned the lamp off. Only the windows light the desk.
  const lamps: THREE.Light[] = [];
  let screen: THREE.Mesh | undefined;
  set.group.traverse((node) => {
    if (node instanceof THREE.Light) lamps.push(node);
    if (!(node instanceof THREE.Mesh)) return;
    // With the lamp off there is no beam for dust to hang in, and no glow on the walls.
    const unlit = node.geometry instanceof THREE.InstancedBufferGeometry || node.geometry instanceof THREE.SphereGeometry;
    if (node.material === set.material.bulb || unlit) node.visible = false;
    if (node instanceof THREE.InstancedMesh && node.material instanceof THREE.MeshBasicMaterial) node.visible = false;
    if (node.material === set.material.screen) {
      node.material = glass;
      screen = node;
    }
  });
  for (const lamp of lamps) lamp.removeFromParent();
  const face = new THREE.PointLight('#6fa8ff', 0, 0, 1.6);
  face.position.set(GLASS.x, GLASS.y, GLASS.z + 1.6);
  const fill = new THREE.HemisphereLight('#3a62b0', '#060a1c', 0.3);
  scene.add(face, fill);

  // The act before stops dead on its last beat. The window has that very picture in it, so the cut into this act can't be seen.
  const view = new THREE.PerspectiveCamera();
  let taken = 0;
  const picture = new THREE.WebGLRenderTarget(soft ? 1280 : 1920, soft ? 903 : 1354, { type: THREE.HalfFloatType, samples: 4 });
  const front = await buildPanes([{ ...SIZE, room: 'picture', named: 'nested', seed: 0.4, way: 'slam' }], 'hero', { picture: picture.texture });
  const acts = await buildPanes(
    Array.from({ length: ACTS }, (_, i) => ({ ...TINY, room: 'picture' as const, tile: i, named: null, seed: (i * 0.618) % 1, way: 'slam' as const, glow: 1.2 })),
    'mid',
    { picture: sheet },
  );
  const opening = front.opening(0);
  const middle = GLASS.clone().add(new THREE.Vector3(0.03, 0, 0.26));
  scene.add(front.mesh, acts.mesh);

  const veil = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: { dark: { value: 0 } },
      vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: 'uniform float dark; void main() { gl_FragColor = vec4(0.0, 0.0, 0.0, dark); }',
    }),
  );
  veil.frustumCulled = false;
  veil.renderOrder = 100;
  // Lit on the curved glass itself, so that it meets the case all the way round from any side.
  const tube = new THREE.Mesh(
    screen!.geometry,
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -4,
      blending: THREE.AdditiveBlending,
      uniforms: { half2: { value: new THREE.Vector2(1, 1) }, power: { value: 1 }, idle: { value: 1 } },
      vertexShader: 'varying vec2 vAt; void main() { vAt = position.xy - vec2(0.0, 3.15); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
varying vec2 vAt;
uniform vec2 half2;
uniform float power, idle;
void main() {
  float bend = min(0.3, min(half2.x, half2.y) * 0.9);
  vec2 d = max(abs(vAt) - half2 + bend, 0.0);
  float edge = fwidth(vAt.x) * 1.2;
  float far = max(length(d) - bend, 0.0), core = smoothstep(edge, 0.0, far);
  float halo = exp(-far * 9.0) * 0.05 + exp(-far * 2.4) * 0.012;
  // With nothing on it but the window, the screen is a plain dusk blue.
  vec3 desk = mix(vec3(0.010, 0.045, 0.20), vec3(0.030, 0.14, 0.46), smoothstep(-1.9, 1.9, vAt.y)) * core;
  gl_FragColor = vec4(mix((vec3(0.80, 0.92, 1.0) * core + vec3(0.25, 0.5, 1.0) * halo) * power, desk, idle), 1.0);
}`,
    }),
  );
  tube.renderOrder = 101;
  scene.add(veil);
  screen!.add(tube);

  const grade = look({ saturation: 1.1 });
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const at = new THREE.Vector3();
  const aim = new THREE.Vector3();
  const size = new THREE.Vector3();
  const button = front.button(0, new THREE.Vector3()).add(middle);

  /** How much of the opening's height the first shot sees: just inside it on whichever axis is tighter. */
  const seen = (aspect: number) => Math.min(opening.height, opening.width / aspect) * 0.985;
  const slope = (fov: number) => Math.tan(THREE.MathUtils.degToRad(fov / 2));

  const nobody = newOwner(new Body(soft));
  /** It never moves again, so one photograph does until the shape of the screen changes. */
  function photograph(cue: Cue) {
    const { aspect } = host.camera;
    if (taken === aspect) return;
    taken = host.rehearsing ? 0 : aspect;
    view.clearViewOffset();
    view.aspect = aspect;
    const last = { ...cue, time: T.cut, beat: FIRST, bar: 77, kick: 0 };
    before.update(last, nobody);
    before.camera(last, view);
    // The window is bigger than the frame, so the photograph runs on past its edges. The lens stays as it was: the crowd picks its detail by it.
    const high = opening.height / seen(aspect);
    const wide = (high * opening.width) / opening.height;
    view.setViewOffset(aspect, 1, (aspect - wide) / 2, (1 - high) / 2, wide, high);
    view.updateMatrixWorld(true);
    const target = host.renderer.getRenderTarget();
    host.renderer.setRenderTarget(picture);
    host.renderer.render(before.scene, view);
    host.renderer.setRenderTarget(target);
    before.drawn?.();
  }

  return {
    id: 'closing',
    scene,
    look: grade,
    update(cue) {
      const { time } = cue;
      photograph(cue);
      front.mesh.visible = time < T.line;
      const press = ramp(time, T.click - 0.16, T.click) * (1 - ramp(time, T.click + 0.14, T.click + 0.4));
      front.place(0, m.makeTranslation(middle));
      front.close(0, ramp(time, T.shuts, T.line), press);
      for (let i = 0; i < ACTS; i++) {
        // The first act is at the back. One ripple runs through them, front to back, before the window itself goes.
        const back = ACTS - 1 - i;
        const come = ramp(time, T.cut + 0.3 + back * 0.028, T.cut + 0.75 + back * 0.028);
        const gone = ramp(time, T.click + 0.04 + i * 0.017, T.click + 0.24 + i * 0.017);
        const k = come * (1 - gone);
        at.set(middle.x + lerp(-1.4, 1.4, back / (ACTS - 1)), middle.y + opening.y + lerp(0.72, -0.72, back / (ACTS - 1)) - 0.1 * gone, middle.z + 0.06 + 0.018 * back);
        acts.place(i, m.compose(at, q, size.setScalar(Math.max(k, 1e-4))));
      }
      acts.mesh.visible = time > T.cut + 0.3 && time < T.click + 0.5;
      for (const panes of [front, acts]) panes.update(cue);

      const on = 1 - ramp(time, T.shuts, T.line + 0.1);
      face.intensity = 2 + 15 * on;
      fill.intensity = 0.04 + 0.05 * on;
      scene.environmentIntensity = 0.04 + 0.1 * on;
      set.update(time);

      // An old tube going off: the picture falls to a line, the line to a point, and the point holds its breath.
      const mine = ramp(time, T.cut, T.cut + 0.7);
      const theirs = before.look;
      grade.bloom = lerp(theirs.bloom, 0.55, mine);
      grade.bloomThreshold = lerp(theirs.bloomThreshold, 1.05, mine);
      grade.vignette = lerp(theirs.vignette, 0.3, mine);
      grade.grain = lerp(theirs.grain, 0.035, mine) * (1 - ramp(time, T.line, T.out));
      const line = ramp(time, T.line, T.line + 0.16);
      const dot = ramp(time, T.line + 0.14, T.dot);
      const { uniforms } = tube.material;
      uniforms.half2.value.set(lerp(line > 0 ? 2.5 : 3, 0.012, dot), lerp(line > 0 ? 1.95 : 3, 0.012, Math.sqrt(line)));
      uniforms.idle.value = 1 - line;
      uniforms.power.value = lerp(2.6 * line ** 3, 5, dot) * (1 - ramp(time, T.out - 0.08, T.out));
      tube.visible = time < T.out;
      veil.material.uniforms.dark.value = ramp(time, T.line, T.dot + 0.1);
      veil.visible = time > T.line;

      arrow.group.visible = time > T.comes - 0.3 && time < T.dot + 0.1;
      if (arrow.group.parent !== scene) scene.add(arrow.group);
      const come = ramp(time, T.comes - 0.3, T.click - 0.2);
      arrow.group.position.set(button.x + 2.9 * (1 - come), button.y - 2.6 * (1 - come) ** 1.4, button.z + 0.1 + 1.1 * (1 - come));
      arrow.group.rotation.set(0, 0, 0);
      arrow.group.scale.setScalar(1.05);
      arrow.studio.sky.set('#dbe8ff').multiplyScalar(0.3 + 0.7 * on);
      arrow.studio.ground.set('#4a68b8').multiplyScalar(0.3 + 0.7 * on);
      arrow.studio.key.set('#dcebff').multiplyScalar(0.3 + 1.3 * on);
      arrow.studio.toward.set(-0.5, 0.55, 0.65).normalize();
      arrow.studio.glow.set('#4f7be0').multiplyScalar(0.5 * on);
      arrow.update(cue, { mood: 'wait', was: 'grab', blend: ramp(time, T.click + 0.2, T.click + 0.6), energy: 0.25, press });
    },
    camera(cue, camera) {
      const { time } = cue;
      lens(camera, 40);
      const away = seen(camera.aspect) / 2 / slope(camera.fov);
      // One slow step back from the glass, and then a lean towards the last of the light.
      const out = soft ? (time < T.cut + 0.3 ? 0 : 1) : ramp(time, T.cut, T.click + 0.1);
      const creep = soft ? 0 : ramp(time, T.click, T.out);
      camera.position.set(middle.x, middle.y + opening.y, middle.z + away);
      at.set(GLASS.x + 1.5, GLASS.y + 0.75, GLASS.z + 9.6 - 2 * creep);
      camera.position.lerp(at, out);
      aim.set(middle.x, middle.y + opening.y, middle.z).lerp(at.set(GLASS.x + 0.2, GLASS.y - 0.75 + 0.55 * creep, GLASS.z), out);
      camera.lookAt(aim);
    },
    dispose() {
      scene.remove(arrow.group);
      before.dispose();
      keyboard.dispose();
      front.dispose();
      acts.dispose();
      picture.dispose();
      sheet.dispose();
      light.dispose();
      release(scene);
      set.grain.dispose();
      scene.clear();
    },
  };
};
