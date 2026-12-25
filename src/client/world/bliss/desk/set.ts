import * as THREE from 'three';
import { noiseTexture } from '../performer/globe';
import { buildCord, type Parts } from './kit';
import { buildMonitor } from './monitor';
import { moulded } from './shell';

/** The desk ends here on the right. Everything on the act's timeline runs towards it. */
const EDGE = 10.4;
const FRONT = 8.6;
const LAMP = new THREE.Vector3(7.4, 0, -2.6);
export const BULB = LAMP.clone().add(new THREE.Vector3(-2.2, 6.4, 1.05));

/** Red light through frosted gel: a hot spot under the nose that dies away towards the heel. */
function ember() {
  const material = new THREE.MeshBasicMaterial({ color: '#ff1a10' });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vAt;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvAt = position;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vAt;').replace(
      '#include <color_fragment>',
      /* glsl */ `
      vec2 d = (vAt.xz - vec2(0.0, 0.42)) * vec2(1.5, 0.85);
      float heat = exp(-dot(d, d) * 3.2);
      diffuseColor.rgb = diffuseColor.rgb * (0.05 + 0.75 * heat) + diffuseColor.r * vec3(0.1, 0.22, 0.12) * pow(heat, 9.0);`,
    );
  };
  material.customProgramCacheKey = () => 'bliss-ember';
  return material;
}

const seeded = (seed: number) => () => {
  seed = (seed * 16807) % 2147483647;
  return (seed - 1) / 2147483646;
};

function handwriting(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#ffd23e';
  g.fillRect(0, 0, 512, 512);
  g.fillStyle = g.strokeStyle = '#1b3f9e';
  g.lineCap = 'round';
  g.textAlign = 'center';
  g.translate(256, 190);
  g.rotate(-0.06);
  g.font = 'italic 600 124px "Bradley Hand", "Segoe Print", "Comic Neue", cursive';
  g.fillText('go', -20, 0);
  g.fillText('outside', 0, 122);
  g.lineWidth = 9;
  for (const y of [160, 182]) {
    g.beginPath();
    g.moveTo(-190, y);
    g.bezierCurveTo(-60, y - 16, 60, y + 14, 195, y - 8);
    g.stroke();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.flipY = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** Everything that stands on a desk, and what it is made of. `prop` adds one more of a part to the group. */
export function fittings(parts: Parts) {
  const group = new THREE.Group();
  const grain = noiseTexture();
  const note = handwriting();
  const monitor = buildMonitor();
  const paint = { vertexColors: true } as const;
  const gel = new THREE.MeshPhysicalMaterial({ ...paint, roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.05 });
  gel.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      /* glsl */ `float edge = 1.0 - abs(dot(normal, normalize(vViewPosition)));
      totalEmissiveRadiance += diffuseColor.rgb * vec3(0.4, 0.8, 1.6) * (0.08 + 0.5 * edge * edge);`,
    );
  };
  gel.customProgramCacheKey = () => 'bliss-gel';
  const screen = new THREE.MeshBasicMaterial({ map: monitor.texture, color: new THREE.Color().setScalar(0.72) });
  screen.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      /* glsl */ `#include <map_fragment>
      // Red, green and blue in rows, as on any tube, for whoever is close enough to see them. Further off they add up to the same picture.
      vec2 dots = vMapUv * vec2(160.0, 120.0);
      dots.y += 0.5 * mod(floor(dots.x), 2.0);
      vec3 across = abs(fract(dots.x - vec3(1.0, 3.0, 5.0) / 6.0 + 0.5) - 0.5) * 6.0;
      vec3 lamp = smoothstep(1.25, 0.55, across) * smoothstep(0.5, 0.36, abs(fract(dots.y) - 0.5));
      diffuseColor.rgb *= mix(vec3(1.0), 0.46 + 1.95 * lamp, 0.8 * smoothstep(0.085, 0.03, max(fwidth(vMapUv.x) * 160.0, fwidth(vMapUv.y) * 120.0)));`,
    );
  };
  screen.customProgramCacheKey = () => 'bliss-tube';
  const material = {
    gel,
    pearl: moulded(new THREE.MeshPhysicalMaterial({ ...paint, color: '#bcc2ce', roughness: 0.24, clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 0.85 }), grain),
    dark: new THREE.MeshStandardMaterial({ ...paint, roughness: 0.55 }),
    rubber: new THREE.MeshStandardMaterial({ ...paint, roughness: 0.8, envMapIntensity: 0.5 }),
    glaze: new THREE.MeshPhysicalMaterial({ ...paint, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.03 }),
    coffee: new THREE.MeshPhysicalMaterial({ color: '#1c0b04', roughness: 0.06 }),
    lacquer: new THREE.MeshPhysicalMaterial({ ...paint, roughness: 0.3, clearcoat: 0.8, clearcoatRoughness: 0.1 }),
    paper: new THREE.MeshStandardMaterial({ ...paint, roughness: 0.92, envMapIntensity: 0.4 }),
    note: new THREE.MeshStandardMaterial({ map: note, roughness: 0.9, side: THREE.FrontSide, envMapIntensity: 0.4 }),
    enamel: new THREE.MeshPhysicalMaterial({ ...paint, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.05, side: THREE.DoubleSide }),
    metal: new THREE.MeshStandardMaterial({ ...paint, roughness: 0.28, metalness: 1 }),
    bulb: new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffdca0').multiplyScalar(9) }),
    lamp: new THREE.MeshBasicMaterial({ color: new THREE.Color('#8dff7a').multiplyScalar(3) }),
    led: ember(),
    screen,
  };
  type Finish = keyof typeof material;
  const prop = (name: string, finishes: readonly Finish[], place: (at: THREE.Object3D) => void) => {
    const holder = new THREE.Group();
    for (const finish of finishes) {
      const mesh = new THREE.Mesh(parts(name, finish), material[finish]);
      const glows = finish === 'bulb' || finish === 'lamp' || finish === 'led' || finish === 'screen';
      mesh.castShadow = mesh.receiveShadow = !glows;
      holder.add(mesh);
    }
    place(holder);
    group.add(holder);
    return holder;
  };
  return { group, material, prop, monitor, grain };
}
export type Fittings = ReturnType<typeof fittings>;

/** The owner's desk at night, eighteen times life size. */
export function buildSet(parts: Parts, soft: boolean) {
  const { group, material, prop, monitor, grain } = fittings(parts);

  prop('crt', ['pearl', 'gel', 'screen', 'lamp'], (o) => o.position.set(-0.9, 0, -5.4));
  prop('mug', ['glaze', 'coffee'], (o) => {
    o.position.set(-4.5, 0, -1.5);
    o.rotation.y = 2.5;
  });
  const lamp = prop('lamp', ['enamel', 'metal', 'bulb'], (o) => o.position.copy(LAMP));
  // The shade would throw the whole desk into shadow: the light is already inside it.
  lamp.traverse((node) => (node.castShadow = false));
  prop('notes', ['paper', 'note'], (o) => {
    o.position.set(4.25, 0, -2.3);
    o.rotation.y = -0.32;
  });
  prop('pencil', ['lacquer'], (o) => {
    o.position.set(-5.4, 0, 2.05);
    o.rotation.y = 0.16;
  });
  prop('pencil', ['lacquer'], (o) => {
    o.position.set(8.6, 0, 5.1);
    o.rotation.y = -0.1;
  });
  prop('eraser', ['rubber', 'paper'], (o) => {
    o.position.set(-0.4, 0, 4.6);
    o.rotation.y = 0.5;
  });
  for (const [x, z, turn] of [
    [2.4, 4.9, 0.6],
    [8.6, 0.5, 2.6],
    [7.7, 3.95, -1.2],
  ])
    prop('pin', ['gel', 'metal'], (o) => {
      o.position.set(x, 0, z);
      o.rotation.y = turn;
    });

  // Blue linoleum, scratched and never quite dusted.
  const top = new THREE.MeshStandardMaterial({ color: '#1b4a8f', roughness: 0.42, envMapIntensity: 0.55 });
  top.onBeforeCompile = (shader) => {
    shader.uniforms.grain = { value: grain };
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vAt;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvAt = (modelMatrix * vec4(position, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vAt;\nuniform sampler2D grain;')
      .replace(
        '#include <color_fragment>',
        /* glsl */ `
        vec4 broad = texture2D(grain, vAt.xz * 0.05);
        vec4 fine = texture2D(grain, vAt.xz * 0.61);
        vec4 grit = texture2D(grain, vAt.xz * 2.3 + 0.37);
        float side = smoothstep(0.02, -0.12, vAt.y);
        diffuseColor.rgb *= 0.78 + 0.30 * broad.r + 0.34 * (fine.g - 0.5) + 0.28 * (grit.r - 0.5);
        float dust = smoothstep(0.70, 0.80, grit.b) * smoothstep(0.42, 0.66, fine.b);
        float ring = abs(length(vAt.xz - vec2(-3.1, 2.9)) - 0.66 - 0.02 * (fine.a - 0.5));
        float stain = smoothstep(0.055, 0.02, ring) * (0.35 + 0.65 * broad.a) * smoothstep(0.3, 0.6, fine.r);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.09, 0.055, 0.04), stain * 0.6);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.66, 0.72), dust * 0.42 * (1.0 - side));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.012, 0.030, 0.075), side);`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `
        vec4 swipe = texture2D(grain, vec2(vAt.x * 0.09 + vAt.z * 0.03, vAt.z * 1.6 - vAt.x * 0.4));
        float roughnessFactor = clamp(0.30 + 0.34 * swipe.r + 0.3 * dust - 0.12 * stain, 0.16, 0.95);`,
      );
  };
  top.customProgramCacheKey = () => 'bliss-desktop';
  const outline = new THREE.Shape();
  const [l, r, b, t, c] = [-15, EDGE, -FRONT, 10, 0.9];
  outline
    .moveTo(l, b)
    .lineTo(r - c, b)
    .quadraticCurveTo(r, b, r, b + c)
    .lineTo(r, t)
    .lineTo(l, t);
  const slab = new THREE.Mesh(new THREE.ExtrudeGeometry(outline, { depth: 0.52, bevelEnabled: true, bevelSize: 0.12, bevelThickness: 0.12, bevelSegments: 6, curveSegments: 16 }), top);
  slab.rotation.x = -Math.PI / 2;
  slab.position.y = -0.64;
  slab.receiveShadow = true;
  slab.renderOrder = 1;
  group.add(slab);

  // The room is only ever seen as light: standby lamps, a window across the street, dust in the beam.
  const random = seeded(2001);
  const spots = 70;
  const lights = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.2, 2), new THREE.MeshBasicMaterial(), spots);
  const matrix = new THREE.Matrix4();
  const colors = ['#ffe9c4', '#7fc4ff', '#cfe4ff', '#5cffb0', '#fff4e0', '#4f8dff'].map((hex) => new THREE.Color(hex));
  for (let i = 0; i < spots; i++) {
    const far = i % 3;
    const at = new THREE.Vector3(-34 + 74 * random(), -7 + 24 * random(), far === 2 ? -17 + 8 * random() : -19 - 9 * random());
    lights.setMatrixAt(i, matrix.makeScale(1 + random() * 1.6, 1 + random() * 1.6, 1).setPosition(at));
    lights.setColorAt(i, colors[Math.floor(random() * colors.length)].clone().multiplyScalar(0.7 + 4.5 * random() ** 3));
  }
  group.add(lights);
  const room = new THREE.Mesh(
    new THREE.SphereGeometry(70, 32, 20),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: 'varying vec3 vAt; void main() { vAt = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
      varying vec3 vAt;
      void main() {
        vec3 d = normalize(vAt);
        vec3 c = mix(vec3(0.004, 0.010, 0.035), vec3(0.018, 0.050, 0.150), smoothstep(-0.4, 0.5, d.y));
        c += vec3(0.05, 0.14, 0.42) * exp(-6.0 * dot(d - vec3(-0.35, 0.22, -0.9), d - vec3(-0.35, 0.22, -0.9)));
        c += vec3(0.30, 0.17, 0.07) * exp(-7.0 * dot(d - vec3(0.62, 0.36, -0.7), d - vec3(0.62, 0.36, -0.7)));
        gl_FragColor = vec4(c, 1.0);
      }`,
    }),
  );
  room.renderOrder = 2;
  group.add(room);

  const beam = new THREE.SpotLight('#ffcf8c', 235, 0, 0.74, 0.62, 1.85);
  beam.position.copy(BULB);
  beam.target.position.set(1.7, 0, 0.9);
  beam.castShadow = true;
  beam.shadow.mapSize.set(2048, 2048);
  beam.shadow.camera.near = 1.5;
  beam.shadow.camera.far = 18;
  beam.shadow.bias = -0.0006;
  beam.shadow.normalBias = 0.012;
  beam.shadow.radius = 5;
  const glow = new THREE.PointLight('#4f97ff', 46, 0, 1.7);
  glow.position.set(-0.9, 3.3, -3.6);
  const fill = new THREE.DirectionalLight('#ffeedd', 0.55);
  fill.position.set(-3, 3, 8);
  group.add(beam, beam.target, glow, fill, new THREE.HemisphereLight('#4a78c8', '#0a1430', 0.55));

  // Specks in the lamplight. The lens turns the near and far ones into discs.
  const motes = soft ? 90 : 260;
  const speck = new THREE.InstancedBufferGeometry();
  speck.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  speck.setIndex([0, 1, 2, 0, 2, 3]);
  speck.setAttribute('seed', new THREE.InstancedBufferAttribute(Float32Array.from({ length: motes * 4 }, random), 4));
  speck.instanceCount = motes;
  const clock = { value: 0 };
  const dust = new THREE.Mesh(
    speck,
    new THREE.ShaderMaterial({
      transparent: true,
      blending: THREE.AdditiveBlending,
      uniforms: { clock, bulb: { value: BULB } },
      vertexShader: /* glsl */ `
      attribute vec4 seed; uniform float clock; uniform vec3 bulb; varying vec2 vAt; varying float vLit;
      void main() {
        vec3 p = vec3(-7.0 + 18.0 * seed.x, 0.1 + 5.0 * seed.y, -4.0 + 11.0 * seed.z);
        float t = clock * (0.25 + 0.3 * seed.w);
        p += vec3(sin(t + seed.x * 40.0), 0.6 * sin(t * 0.7 + seed.z * 50.0), cos(t * 0.8 + seed.y * 60.0)) * 0.45;
        vec3 beam = normalize(p - bulb);
        vLit = smoothstep(0.62, 0.86, dot(beam, normalize(vec3(-3.3, -6.4, 2.45)))) * (0.35 + 0.65 * seed.w) * (0.55 + 0.45 * sin(t * 5.0 + seed.x * 90.0));
        vAt = position.xy;
        vec4 v = viewMatrix * vec4(p, 1.0);
        v.xy += position.xy * (0.007 + 0.012 * seed.w * seed.w);
        gl_Position = projectionMatrix * v;
      }`,
      fragmentShader: 'varying vec2 vAt; varying float vLit; void main() { float d = dot(vAt, vAt); if (d > 1.0 || vLit < 0.02) discard; gl_FragColor = vec4(vec3(1.0, 0.80, 0.52) * 7.0 * vLit * (1.0 - d), 1.0); }',
    }),
  );
  dust.frustumCulled = false;
  dust.renderOrder = 3;
  group.add(dust);

  const tail = buildCord(140, 0.05, material.dark);
  group.add(tail.mesh);
  return {
    group,
    monitor,
    material,
    prop,
    /** The mouse's own tail, which is also the lasso. */
    tail,
    update(time: number) {
      clock.value = time;
    },
    grain,
  };
}
