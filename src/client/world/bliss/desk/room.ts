import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { LOFT, WALL_HEIGHT } from '../../../../shared/layout';
import { breathe } from '../../concert/turns';
import { type Kit, release } from '../act';
import { HEAVEN } from '../office/clouds';
import { clearDesk, ownDesk } from '../office/desk';
import { type Morning, openMorning } from '../office/morning';
import { type Cue, cueAt, timeOfBar } from '../score';
import { shared } from '../shared';
import { SMALL, toOffice, TOP_AT, TURNED } from './place';

const FACE = 1024;
/** Where the pictures of the room are taken from, in the metres of the desk. */
const LENS = new THREE.Vector3(0, 7, 0);
/** Which way a texel of each face of a cube looks. */
const WAYS = ['vec3(1.0, -p.y, -p.x)', 'vec3(-1.0, -p.y, p.x)', 'vec3(p.x, 1.0, p.y)', 'vec3(p.x, -1.0, -p.y)', 'vec3(p.x, -p.y, 1.0)', 'vec3(-p.x, -p.y, -1.0)'];
const AXES: readonly (readonly [number, number, number])[] = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

/** The owner's own loft, as it stands round their desk, photographed from the live office while the show is built. */
async function photograph(kit: Kit, { set, show, night, dome }: Morning) {
  const own = ownDesk(set);
  const { renderer, remaster, office, warm } = kit.host;
  const film = new THREE.WebGLRenderTarget(FACE, FACE, { type: THREE.HalfFloatType, samples: 4 });
  const cube = () => new THREE.WebGLCubeRenderTarget(FACE, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
  const plates = [cube(), cube()] as const;
  const camera = new THREE.PerspectiveCamera(90, 1, 0.04, 400);
  camera.position.copy(LENS).applyMatrix4(toOffice);
  const turned = new THREE.Matrix4().makeRotationY(TURNED);
  const print = new THREE.ShaderMaterial({
    uniforms: { film: { value: film.texture }, face: { value: 0 }, through: { value: new THREE.Matrix4() } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: /* glsl */ `
      varying vec2 vUv; uniform sampler2D film; uniform int face; uniform mat4 through;
      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        vec3 way = ${WAYS.map((way, i) => (i < 5 ? `face == ${i} ? ${way} : ` : way)).join('')};
        vec4 at = through * vec4(way, 0.0);
        gl_FragColor = clamp(texture2D(film, at.xy / at.w * 0.5 + 0.5), 0.0, 60.0);
      }`,
    depthTest: false,
    depthWrite: false,
  });
  const quad = new FullScreenQuad(print);
  const cue: Cue = cueAt(timeOfBar(5));
  const way = new THREE.Vector3();
  const from = new THREE.Vector3(12, 0, 4);
  const calm = { from, eye: camera.position, stir: () => 0 };
  for (const [i, plate] of plates.entries())
    for (const [face, [x, y, z]] of AXES.entries()) {
      camera.up.set(0, y ? 0 : 1, y ? -y : 0).transformDirection(turned);
      camera.lookAt(way.set(x, y, z).transformDirection(turned).add(camera.position));
      camera.updateMatrixWorld();
      const expose = () => {
        set.begin();
        set.guard(() => {
          if (i) night(cue.time);
          else show(cue, calm);
          clearDesk(set, own, 1);
          const { shadowMap } = renderer;
          const [shadowed, paused] = [shadowMap.enabled, remaster.gi.paused];
          remaster.gi.paused = true;
          dome.hole.value = 1;
          try {
            remaster.renderInto(film, set.scene, camera);
          } finally {
            dome.hole.value = 0;
            shadowMap.enabled = shadowed;
            remaster.gi.paused = paused;
          }
        });
        set.end();
        if (office) office.sky.shading(true);
        print.uniforms.face.value = face;
        print.uniforms.through.value.multiplyMatrices(camera.projectionMatrix, new THREE.Matrix4().extractRotation(camera.matrixWorldInverse)).multiply(turned);
        renderer.setRenderTarget(plate, face);
        quad.render(renderer);
        renderer.setRenderTarget(null);
      };
      await warm(expose);
      expose();
      await breathe();
    }
  film.dispose();
  print.dispose();
  quad.dispose();
  const generator = new THREE.PMREMGenerator(renderer);
  const mirrors = [generator.fromCubemap(plates[0].texture), generator.fromCubemap(plates[1].texture)] as const;
  generator.dispose();
  return { plates, mirrors };
}

/** Those pictures, hung on the walls they were taken of, and the sky in the holes. */
async function build(kit: Kit) {
  const morning = await openMorning(kit);
  const { plates, mirrors } = await photograph(kit, morning);
  const uniforms = {
    ...morning.dome,
    day: { value: 1 },
    time: { value: 0 },
    noon: { value: plates[0].texture },
    dark: { value: plates[1].texture },
    lens: { value: LENS },
    /** How far into the night it is, how far out of focus the walls are, and what flashes on them. */
    night: { value: 0 },
    blur: { value: 0 },
    flash: { value: new THREE.Color(0, 0, 0) },
  };
  const { min: low, max: high } = new THREE.Box3(new THREE.Vector3(LOFT.minX, LOFT.y, LOFT.minZ), new THREE.Vector3(LOFT.maxX, WALL_HEIGHT, LOFT.maxZ)).applyMatrix4(toOffice.clone().invert());
  const box = new THREE.BoxGeometry(high.x - low.x, high.y - low.y, high.z - low.z);
  // Drawn in two goes round the sky: everything solid first, so that no sky is worked out behind it, then the edges of the holes over the sky.
  const [solid, edges] = [true, false].map((first) => {
    const mesh = new THREE.Mesh(
      box,
      new THREE.ShaderMaterial({
        uniforms,
        side: THREE.BackSide,
        transparent: !first,
        depthWrite: first,
        depthFunc: first ? THREE.LessEqualDepth : THREE.LessDepth,
        vertexShader: 'varying vec3 vAt; void main() { vec4 at = modelMatrix * vec4(position, 1.0); vAt = at.xyz; gl_Position = projectionMatrix * viewMatrix * at; }',
        fragmentShader: /* glsl */ `
          varying vec3 vAt; uniform samplerCube noon, dark; uniform vec3 lens, flash; uniform float night, blur;
          void main() {
            vec3 way = vAt - lens;
            vec4 c;
            if (night <= 0.0) c = textureLod(noon, way, blur);
            else if (night >= 1.0 && flash.r <= 0.0) c = textureLod(dark, way, blur);
            else {
              vec4 a = textureLod(noon, way, blur);
              c = mix(a, textureLod(dark, way, blur), night);
              c.rgb += a.rgb * flash;
            }
            if (${first ? 'c.a < 0.985' : 'c.a < 0.004'}) discard;
            gl_FragColor = ${first ? 'vec4(c.rgb, 1.0)' : 'c'};
          }`,
      }),
    );
    mesh.position.copy(low).add(high).multiplyScalar(0.5);
    mesh.renderOrder = first ? 5 : -4;
    return mesh;
  });
  const heaven = new THREE.Mesh(
    new THREE.SphereGeometry(900, 32, 16),
    new THREE.ShaderMaterial({
      uniforms,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      vertexShader: 'varying vec3 vAt; void main() { vAt = position; vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }',
      fragmentShader: /* glsl */ `
        varying vec3 vAt; uniform float night;
        ${HEAVEN}
        void main() {
          vec3 d = normalize(vAt);
          // The office is the other way round from the desk.
          const vec3 turned = vec3(-1.0, 1.0, -1.0);
          vec3 c = heaven(vec3(${TOP_AT.toArray().map((n) => n.toFixed(3))}) + cameraPosition * turned * ${SMALL}, d * turned);
          vec3 lawn = mix(vec3(0.18, 0.46, 0.06), vec3(0.42, 0.66, 0.95), smoothstep(-0.12, 0.0, d.y));
          gl_FragColor = vec4(mix(lawn, c, smoothstep(-0.01, 0.01, d.y)), 1.0 - night);
        }`,
    }),
  );
  heaven.frustumCulled = false;
  heaven.renderOrder = -5;
  const group = new THREE.Group();
  group.add(solid, heaven, edges);
  return {
    group,
    uniforms,
    /** The sky by day. Nobody needs it at three in the morning. */
    heaven,
    /** The same two pictures as light: noon and night. */
    mirrors: [mirrors[0].texture, mirrors[1].texture] as const,
    dispose() {
      release(group);
      for (const target of [...plates, ...mirrors]) target.dispose();
      morning.dispose();
    },
  };
}
export type Room = Awaited<ReturnType<typeof build>>;
export const openRoom = shared(build);
