import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import type { Host } from '../../concert/act';
import { footprint, lately, type Owner, wrap } from '../../concert/owner';
import { buildPanes } from '../panes';
import { ramp, type Cue } from '../score';
import { FOLD } from './course';
import { ONE } from './field';
import { awayAt, DARK, LAYERS, RATIO } from './recede';

/** How far off the picture hangs that takes the place of the world, in metres. Beyond their own feet, if that is where they look. */
const NEAR = 2.3;
/** Trim as a share of a window's height. */
const TRIM = 0.026;
const { lerp } = THREE.MathUtils;

const over = /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const flat = /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

export type Fold = {
  group: THREE.Group;
  /** Hangs everything there was before the eye, one window in another. `draw` draws the world as it was at a layer, from wherever the camera is put. */
  show(cue: Cue, owner: Owner, camera: THREE.PerspectiveCamera, renderer: THREE.WebGLRenderer, draw: (layer: number, camera: THREE.PerspectiveCamera) => void): void;
  /** The world is about to go on: the next pictures have to be new ones. */
  forget(): void;
  dispose(): void;
};

/**
 * The end of the world as somebody outside it sees it: a picture of what they were looking at, in a window, in the same
 * picture half as fine, in a window. The pictures are taken on the word, one a frame, so there is nothing kept in a file
 * and it works from wherever they stood and whichever way they looked.
 */
export async function buildFold(host: Host): Promise<Fold> {
  const { aspect } = host.camera;
  const spec = (layer: number) => {
    const high = 2 * RATIO ** layer;
    const unit = high * TRIM;
    return { width: high * aspect + 0.66 * unit, height: high + 2.48 * unit, unit, room: 'open' as const, named: 'nested' as const, seed: ((layer * 0.37) % 1) * 0.99 };
  };
  const panes = await buildPanes(
    LAYERS.map((_, i) => spec(i)),
    'hero',
  );
  const group = new THREE.Group();
  /** Everything that recedes, as one stiff thing. */
  const stack = new THREE.Group();
  group.add(stack);
  stack.add(panes.mesh);

  const size = () => host.remaster.sizes().render;
  const share = (layer: number) => (layer ? 0.6 : 1);
  const pictures = LAYERS.slice(0, -1).map((_, i) => {
    const { width, height } = size();
    return new THREE.WebGLRenderTarget(Math.round(width * share(i)), Math.round(height * share(i)), {
      type: THREE.HalfFloatType,
      depthBuffer: false,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
      anisotropy: 8,
    });
  });
  const copy = new THREE.ShaderMaterial({
    uniforms: { from: { value: null } },
    depthTest: false,
    depthWrite: false,
    vertexShader: over,
    fragmentShader: `varying vec2 vUv; uniform sampler2D from; void main() { gl_FragColor = vec4(clamp(texture2D(from, vUv).rgb, 0.0, 60.0), 1.0); }`,
  });
  const quad = new FullScreenQuad(copy);

  const plane = new THREE.PlaneGeometry(2, 2);
  const bright = { value: 1 };
  const faces = LAYERS.map((_, i) => {
    const face = new THREE.Mesh(
      plane,
      new THREE.ShaderMaterial({
        uniforms: { picture: { value: pictures[i]?.texture ?? null }, plain: { value: new THREE.Color(ONE) }, bright },
        defines: i < pictures.length ? { PICTURE: 1 } : {},
        vertexShader: flat,
        fragmentShader: /* glsl */ `varying vec2 vUv; uniform sampler2D picture; uniform vec3 plain; uniform float bright;
void main() {
  #ifdef PICTURE
  vec3 c = texture2D(picture, vUv).rgb;
  #else
  vec3 c = plain;
  #endif
  gl_FragColor = vec4(mix(c, vec3(0.7, 0.86, 1.0) * 3.0, bright), 1.0);
}`,
      }),
    );
    face.frustumCulled = false;
    stack.add(face);
    return face;
  });

  const spark = new THREE.Mesh(
    plane,
    new THREE.ShaderMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { reach: { value: 1 }, power: { value: 0 }, thick: { value: 0.002 } },
      vertexShader: flat,
      fragmentShader: /* glsl */ `varying vec2 vUv; uniform float reach, power, thick;
void main() {
  vec2 p = (vUv - 0.5) * 2.0;
  float far = length(vec2(max(abs(p.x) - reach, 0.0), p.y));
  float core = smoothstep(thick + fwidth(p.y), thick * 0.5, far);
  vec3 c = vec3(0.85, 0.94, 1.0) * core + vec3(0.22, 0.45, 1.0) * (0.14 * exp(-far * 40.0) + 0.012 * exp(-far * 10.0));
  gl_FragColor = vec4(c * power * smoothstep(1.0, 0.7, max(abs(p.x), abs(p.y))), 1.0);
}`,
    }),
  );
  spark.frustumCulled = false;
  spark.renderOrder = 10;
  group.add(spark);

  /** What they saw when it was taken. Everything after hangs from this. */
  const shutter = new THREE.PerspectiveCamera();
  const gaze = new THREE.Euler(0, 0, 0, 'YXZ');
  const eyes = { yaw: 0, pitch: 0 };
  let taken = 0;
  const matrix = new THREE.Matrix4();
  const turn = new THREE.Quaternion();
  const lean = new THREE.Euler();
  const spot = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1);
  const seen = footprint();

  function photograph(renderer: THREE.WebGLRenderer, layer: number, draw: (layer: number, camera: THREE.PerspectiveCamera) => void) {
    const plate = renderer.getRenderTarget();
    if (!plate) return;
    draw(layer, shutter);
    const picture = pictures[layer];
    const { width, height } = size();
    // The rehearsal draws small. The room for the real ones is there from the start.
    if (!host.rehearsing) picture.setSize(Math.round(width * share(layer)), Math.round(height * share(layer)));
    copy.uniforms.from.value = plate.texture;
    renderer.setRenderTarget(picture);
    quad.render(renderer);
    copy.uniforms.from.value = null;
    renderer.setRenderTarget(plate);
  }

  return {
    group,
    show(cue, owner, camera, renderer, draw) {
      const { time } = cue;
      const away = awayAt(time, owner);
      if (host.rehearsing) taken = 0;
      if (!taken) {
        shutter.copy(camera);
        gaze.setFromQuaternion(camera.quaternion, 'YXZ');
        eyes.yaw = owner.yaw;
        eyes.pitch = owner.pitch;
      }
      // One a frame, and at once whatever can be seen already.
      const needed = Math.min(pictures.length, Math.floor(away / Math.log(RATIO)) + 2);
      for (let next = true; taken < pictures.length && (next || taken < needed || host.rehearsing); next = false) photograph(renderer, taken++, draw);

      // It drifts after their eyes, so it goes on going away from them wherever they look.
      let [yaw, pitch] = [0, 0];
      lately(time, 0.7, (moment, weight) => {
        const step = owner.trail.seen(moment, seen) ?? owner;
        yaw += wrap(step.yaw - eyes.yaw) * weight;
        pitch += (step.pitch - eyes.pitch) * weight;
      });
      const loose = ramp(time, FOLD.close + 0.15, FOLD.close + 0.95);
      group.position.copy(camera.position);
      lean.set(gaze.x + pitch * loose, gaze.y + yaw * loose, gaze.z * (1 - loose), 'YXZ');
      group.quaternion.setFromEuler(lean);

      // A shove off centre swings the near side away.
      const swing = lean.set(0, 0, 0);
      turn.copy(group.quaternion).invert();
      for (const { kind, time: at, toward, id } of owner.deeds.log) {
        const age = time - at;
        if (kind !== 'shut' || age < 0 || age > 2.5) continue;
        spot.copy(toward).applyQuaternion(turn);
        const rock = Math.sin(Math.min(age * 9, 1.6) + Math.max(0, age - 0.178) * 5.5) * Math.exp(-2.6 * age);
        swing.y -= THREE.MathUtils.clamp(spot.x * 1.6 + (id % 2 ? 0.16 : -0.16), -0.7, 0.7) * rock;
        swing.x += THREE.MathUtils.clamp(spot.y * 1.6 + 0.05, -0.6, 0.6) * rock;
      }

      const { fov } = shutter;
      const slope = Math.tan(THREE.MathUtils.degToRad(fov / 2)) * NEAR;
      const shut = ramp(time, DARK.shuts, DARK.line);
      const far = Math.exp(away);
      stack.visible = time < DARK.line;
      stack.position.set(0, 0, -NEAR * far);
      stack.rotation.copy(swing);
      stack.scale.set(slope * lerp(1, 1.06, shut), slope * Math.max(1 - shut, 0.002), slope);
      bright.value = shut ** 2;
      LAYERS.forEach((_, i) => {
        const big = RATIO ** i;
        // Each stands a little way in front of the picture it is in.
        const back = -0.075 * (big - 1);
        const { y } = panes.opening(i);
        spot.set(0, -y, back + 0.004 * big);
        panes.place(i, matrix.compose(spot, turn.identity(), one));
        const face = faces[i];
        face.position.set(0, 0, back);
        // A hair wider than its frame, so that nothing shows between the two.
        face.scale.set(big * shutter.aspect * (i ? 1.004 : 1), big * (i ? 1.004 : 1), 1);
        face.visible = i <= taken || i === LAYERS.length - 1;
      });
      panes.light({ sun: spot.set(-0.35, 0.6, 0.72).applyQuaternion(group.quaternion), glow: 1 });
      panes.update({ ...cue, kick: 0 });

      // What is left of it on the glass: a line as wide as the last window was, then a dot, which holds its breath and is gone.
      const wide = (slope * RATIO ** (LAYERS.length - 1) * shutter.aspect) / (NEAR * far);
      const dot = ramp(time, DARK.line - 0.02, DARK.dot);
      spark.visible = time > DARK.shuts && time < DARK.out;
      spark.position.set(0, 0, -NEAR);
      spark.scale.setScalar(NEAR);
      const { reach, power, thick } = spark.material.uniforms;
      reach.value = lerp(wide, 0, dot);
      thick.value = lerp(0.0035, 0.0065, dot);
      power.value = 5 * shut ** 2 * (1 - ramp(time, DARK.out - 0.1, DARK.out));
      group.updateMatrixWorld(true);
    },
    forget() {
      taken = 0;
    },
    dispose() {
      panes.dispose();
      for (const picture of pictures) picture.dispose();
      for (const face of faces) face.material.dispose();
      spark.material.dispose();
      plane.dispose();
      copy.dispose();
      quad.dispose();
    },
  };
}
