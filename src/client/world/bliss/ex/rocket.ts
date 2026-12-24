import * as THREE from 'three';
import { enamel, lathe, tube, workshop } from './solids';

const TAU = Math.PI * 2;
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
/** A storybook rocket: the body's radius at each height, feet at 0. */
const PROFILE: readonly (readonly [r: number, y: number])[] = [
  [0.5, 0.92],
  [0.78, 1.0],
  [0.98, 1.4],
  [1.14, 2.0],
  [1.22, 2.7],
  [1.2, 3.4],
  [1.08, 4.2],
  [0.88, 5.0],
  [0.62, 5.7],
  [0.34, 6.24],
  [0.1, 6.52],
  [0, 6.56],
];
const spline = new THREE.SplineCurve(PROFILE.map(([r, y]) => new THREE.Vector2(r, y)));
const outline = spline.getPoints(72);
export const ROCKET = { height: 7.1, door: new THREE.Vector3(0, 2.62, 1.2) } as const;

function radiusAt(y: number) {
  for (let i = 1; i < outline.length; i++)
    if (outline[i].y >= y) {
      const k = (y - outline[i - 1].y) / Math.max(1e-5, outline[i].y - outline[i - 1].y);
      return outline[i - 1].x + (outline[i].x - outline[i - 1].x) * k;
    }
  return 0;
}
/** A point on the skin: `a` turns from the door toward +x. */
const onSkin = (a: number, y: number, out = 0) => v(Math.sin(a) * (radiusAt(y) + out), y, Math.cos(a) * (radiusAt(y) + out));

function hull() {
  const { add, done } = workshop();
  const [white, silver, blue] = ['#f3f5fb', '#cfd8e6', '#2459d6'];
  const paint = (from: number, to: number, colour: string, metal = 0, out = 0) => {
    const part = outline.filter((p) => p.y >= from && p.y <= to).map((p) => [p.x + out, p.y] as const);
    add(lathe([[radiusAt(from) + out, from], ...part, [radiusAt(to) + out, to]], 72), colour, metal);
  };
  paint(0.92, 1.5, blue);
  paint(1.5, 5.3, white);
  paint(5.3, 6.56, silver, 1);
  for (const [y, r] of [
    [1.5, 0.035],
    [5.3, 0.03],
  ] as const)
    add(new THREE.TorusGeometry(radiusAt(y) + 0.008, r, 10, 72).rotateX(Math.PI / 2).translate(0, y, 0), silver, 1);
  add(new THREE.SphereGeometry(0.12, 24, 16).translate(0, 6.62, 0), silver, 1);
  add(new THREE.CylinderGeometry(0.018, 0.04, 0.42, 12).translate(0, 6.86, 0), silver, 1);
  // Rivets in rows, seen as glints.
  const rivet = new THREE.SphereGeometry(0.017, 6, 4);
  for (const y of [1.64, 4.55, 5.18]) for (let i = 0; i < 44; i++) add(rivet.clone().translate(...onSkin((i / 44) * TAU, y).toArray()), silver, 1);
  rivet.dispose();
  // Portholes up the front, above the door.
  for (const [a, y, r] of [
    [0, 4.28, 0.27],
    [0, 4.95, 0.16],
    [Math.PI / 2, 3.2, 0.24],
    [-Math.PI / 2, 3.2, 0.24],
  ] as const) {
    const ring = new THREE.TorusGeometry(r, 0.05, 12, 40);
    const tilt = Math.atan2(radiusAt(y - 0.1) - radiusAt(y + 0.1), 0.2);
    add(
      ring
        .rotateX(-tilt)
        .rotateY(a)
        .translate(...onSkin(a, y, 0.01).toArray()),
      silver,
      1,
    );
  }
  // Four fins that sweep down into feet.
  const fin = new THREE.Shape();
  fin.moveTo(0.86, 2.5);
  fin.bezierCurveTo(1.5, 2.2, 1.98, 1.4, 2.06, 0.16);
  fin.quadraticCurveTo(2.06, 0.02, 1.93, 0.02);
  fin.quadraticCurveTo(1.8, 0.02, 1.76, 0.16);
  fin.bezierCurveTo(1.62, 0.72, 1.3, 1.0, 0.66, 1.1);
  fin.closePath();
  const edge = new THREE.CubicBezierCurve(new THREE.Vector2(0.98, 2.44), new THREE.Vector2(1.52, 2.18), new THREE.Vector2(1.98, 1.4), new THREE.Vector2(2.06, 0.16)).getPoints(18);
  for (let i = 0; i < 4; i++) {
    const turn = new THREE.Matrix4().makeRotationY((i / 4) * TAU + Math.PI / 4);
    add(new THREE.ExtrudeGeometry(fin, { depth: 0.1, bevelEnabled: true, bevelThickness: 0.045, bevelSize: 0.04, bevelSegments: 4, curveSegments: 20 }).translate(0, 0, -0.05).applyMatrix4(turn), blue);
    add(
      tube(
        edge.map((p) => v(p.x + 0.035, p.y, 0)),
        0.045,
        28,
        10,
      ).applyMatrix4(turn),
      silver,
      1,
    );
    add(new THREE.SphereGeometry(0.13, 20, 12).scale(1.3, 0.62, 1.3).translate(1.93, 0.08, 0).applyMatrix4(turn), silver, 1);
  }
  add(
    lathe(
      [
        [0.3, 1.04],
        [0.4, 0.86],
        [0.56, 0.56],
        [0.6, 0.5],
        [0.55, 0.5],
        [0.36, 0.84],
        [0.1, 1.0],
      ],
      40,
    ),
    '#8895ad',
    1,
  );
  // The frame round the door.
  const frame: THREE.Vector3[] = [];
  for (let i = 0; i <= 48; i++) {
    const a = (i / 48) * TAU;
    const [x, y] = [Math.sign(Math.cos(a)) * Math.abs(Math.cos(a)) ** 0.62 * 0.56, Math.sign(Math.sin(a)) * Math.abs(Math.sin(a)) ** 0.62 * 0.86];
    frame.push(onSkin(x / 1.2, 2.62 + y, 0.012));
  }
  add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(frame.slice(0, -1), true), 96, 0.055, 10, true), silver, 1);
  return done();
}

/** A patch of the hull, for the door and for the light behind it. */
function patch(out: number) {
  const [columns, rows] = [18, 24];
  const position: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  for (let j = 0; j <= rows; j++)
    for (let i = 0; i <= columns; i++) {
      const [s, t] = [(i / columns) * 2 - 1, (j / rows) * 2 - 1];
      // Squeeze a square grid into the frame's rounded shape.
      const [x, y] = [s * Math.sqrt(1 - 0.5 * t ** 6) * 0.56, t * Math.sqrt(1 - 0.5 * s ** 6) * 0.86];
      position.push(...onSkin(x / 1.2, 2.62 + y, out).toArray());
      uv.push(i / columns, j / rows);
      if (i < columns && j < rows) {
        const at = j * (columns + 1) + i;
        index.push(at, at + 1, at + columns + 1, at + 1, at + columns + 2, at + columns + 1);
      }
    }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** White satin: a flat strip along a path on the hull. `loose` is how freely each end flies. */
function ribbon(points: readonly THREE.Vector3[], width: number, loose: (k: number) => number, face?: (p: THREE.Vector3) => THREE.Vector3) {
  const curve = new THREE.CatmullRomCurve3([...points]);
  const along = 40;
  const position: number[] = [];
  const normal: number[] = [];
  const slack: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= along; i++) {
    const p = curve.getPoint(i / along);
    const t = curve.getTangent(i / along);
    const n = (face?.(p) ?? v(p.x, 0, p.z)).normalize();
    const side = t.clone().cross(n).normalize();
    for (let k = 0; k <= 4; k++) {
      const at = p.clone().addScaledVector(side, (k / 4 - 0.5) * width);
      position.push(...at.toArray());
      normal.push(...n.toArray());
      slack.push(loose(i / along), i / along);
      if (i < along && k < 4) {
        const a = i * 5 + k;
        index.push(a, a + 5, a + 1, a + 1, a + 5, a + 6);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('slack', new THREE.Float32BufferAttribute(slack, 2));
  geometry.setIndex(index);
  return geometry;
}

function sign() {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [1024, 320];
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fbfbf6';
  ctx.fillRect(0, 0, 1024, 320);
  ctx.strokeStyle = '#2459d6';
  ctx.lineWidth = 12;
  ctx.strokeRect(26, 26, 972, 268);
  ctx.fillStyle = '#0b2f94';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'italic 700 158px "Snell Roundhand", "Brush Script MT", cursive';
  ctx.fillText('Just Shipped', 512, 168);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

function can() {
  const { add, done } = workshop();
  add(
    lathe(
      [
        [0, 0],
        [0.1, 0.005],
        [0.115, 0],
        [0.12, 0.01],
        [0.11, 0.03],
        [0.112, 0.08],
        [0.108, 0.1],
        [0.112, 0.12],
        [0.108, 0.14],
        [0.112, 0.16],
        [0.11, 0.24],
        [0.12, 0.262],
        [0.11, 0.268],
        [0.104, 0.24],
        [0, 0.236],
      ],
      24,
    ).translate(0, -0.27, 0),
    '#d5dde9',
    1,
  );
  add(new THREE.CylinderGeometry(0.1125, 0.1125, 0.09, 24, 1, true).translate(0, -0.15, 0), '#ffd23e');
  return done();
}

export type Flight = {
  /** Metres above the roof. */
  height: number;
  /** Upward speed, in metres a second: it streams the ribbons and swings the cans. */
  speed: number;
  /** 0 shut, 1 open. */
  door: number;
  thrust: number;
  /** Squash on landing: 1 is unsquashed. */
  squash: number;
  time: number;
};

export function buildRocket() {
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);
  const paint = enamel({ roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.06, side: THREE.DoubleSide });
  body.add(new THREE.Mesh(hull(), paint));

  const glass = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffe9b0').multiplyScalar(1.5) });
  for (const [a, y, r] of [
    [0, 4.28, 0.26],
    [0, 4.95, 0.15],
    [Math.PI / 2, 3.2, 0.23],
    [-Math.PI / 2, 3.2, 0.23],
  ] as const) {
    const pane = new THREE.Mesh(new THREE.SphereGeometry(r, 24, 10, 0, TAU, 0, Math.PI / 2).scale(1, 0.28, 1).rotateX(Math.PI / 2), glass);
    pane.position.copy(onSkin(a, y, -0.02));
    pane.rotation.set(-Math.atan2(radiusAt(y - 0.1) - radiusAt(y + 0.1), 0.2), a, 0, 'YXZ');
    body.add(pane);
  }
  const cabin = new THREE.Mesh(
    patch(0.006),
    new THREE.ShaderMaterial({
      uniforms: { uOpen: { value: 0 } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
      varying vec2 vUv; uniform float uOpen;
      void main() {
        vec2 p = vUv - vec2(0.5, 0.42);
        // Buttoned upholstery at the back of a lit cabin, and a bench.
        vec2 q = mat2(0.707, -0.707, 0.707, 0.707) * p * 9.0;
        vec2 f = abs(fract(q) - 0.5);
        float quilt = smoothstep(0.5, 0.28, max(f.x, f.y));
        vec3 c = mix(vec3(0.95, 0.55, 0.32), vec3(1.6, 1.28, 0.82), quilt) * (1.25 - 1.3 * length(p));
        c = mix(c, vec3(0.55, 0.35, 0.30), smoothstep(0.30, 0.27, vUv.y) * 0.8);
        gl_FragColor = vec4(c * 1.5 * uOpen, 1.0);
      }`,
    }),
  );
  const hinge = new THREE.Group();
  const pivot = onSkin(-0.56 / 1.2, 2.62, 0.02);
  hinge.position.copy(pivot);
  const door = new THREE.Mesh(patch(0.03).translate(-pivot.x, -pivot.y, -pivot.z), new THREE.MeshPhysicalMaterial({ color: '#f3f5fb', roughness: 0.28, clearcoat: 1, side: THREE.DoubleSide }));
  const knob = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.02, 10, 24), new THREE.MeshStandardMaterial({ color: '#cfd8e6', metalness: 1, roughness: 0.2 }));
  knob.position.copy(onSkin(0.36 / 1.2, 2.6, 0.07)).sub(pivot);
  hinge.add(door, knob);
  body.add(cabin, hinge);

  // The V a wedding car wears on its bonnet, a bow where it is tied, and streamers.
  const satinUniforms = { uTime: { value: 0 }, uFly: { value: 0 } };
  const satin = new THREE.MeshPhysicalMaterial({ color: '#ffffff', roughness: 0.34, sheen: 1, sheenColor: new THREE.Color('#cfe0ff'), side: THREE.DoubleSide, emissive: '#8ea6e8', emissiveIntensity: 0.32 });
  satin.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, satinUniforms);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 slack;\nuniform float uTime, uFly;').replace(
      '#include <begin_vertex>',
      /* glsl */ `#include <begin_vertex>
      float w = slack.x * slack.x;
      vec3 out3 = normalize(vec3(position.x, 0.0, position.z) + 1e-4);
      transformed += out3 * w * (0.35 + 0.22 * sin(slack.y * 9.0 - uTime * 11.0 + position.x * 4.0));
      transformed.y += w * uFly * 1.5;
      transformed += cross(out3, vec3(0.0, 1.0, 0.0)) * w * 0.24 * sin(slack.y * 7.0 - uTime * 8.0 + position.z * 3.0);`,
    );
  };
  const strips: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    strips.push(
      ribbon(
        Array.from({ length: 9 }, (_, i) => onSkin(side * (0.05 + 0.95 * (i / 8) ** 1.2), 6.3 - i * 0.6, 0.035)),
        0.17,
        () => 0,
      ),
    );
    strips.push(
      ribbon(
        Array.from({ length: 7 }, (_, i) => onSkin(side * (1.0 + i * 0.05), 1.62 - i * 0.24, 0.05 + i * 0.05)),
        0.15,
        (k) => k,
      ),
    );
    strips.push(
      ribbon(
        Array.from({ length: 8 }, (_, i) => onSkin(side * (0.12 + i * 0.06), 5.62 - i * 0.19, 0.08 + i * 0.05)),
        0.13,
        (k) => k,
      ),
    );
    // The loops of the bow, on the front of the nose.
    const c = onSkin(0, 5.62, 0.1);
    strips.push(
      ribbon(
        [v(0, 0, 0), v(0.24, 0.2, 0.1), v(0.52, 0.24, 0.12), v(0.6, 0.02, 0.06), v(0.42, -0.14, 0.05), v(0.16, -0.06, 0.03), v(0, 0, 0)].map((p) => v(p.x * side, p.y, p.z).add(c)),
        0.19,
        () => 0,
        () => v(0, 0.25, 1),
      ),
    );
  }
  for (const geometry of strips) body.add(new THREE.Mesh(geometry, satin));
  const knot = new THREE.Mesh(new THREE.SphereGeometry(0.1, 20, 12).scale(1.1, 1, 0.7), satin);
  knot.geometry.setAttribute('slack', new THREE.BufferAttribute(new Float32Array(knot.geometry.attributes.position.count * 2), 2));
  knot.position.copy(onSkin(0, 5.62, 0.13));
  body.add(knot);

  const plate = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 0.53), new THREE.MeshStandardMaterial({ map: sign(), roughness: 0.6, side: THREE.DoubleSide, emissive: '#ffffff', emissiveIntensity: 0.1 }));
  plate.position.set(0, 1.3, 1.62);
  plate.rotation.x = -0.12;
  body.add(plate);

  const tin = can();
  const cans = new THREE.InstancedMesh(tin, paint, 9);
  cans.frustumCulled = false;
  group.add(cans);
  const strings = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.008, 0.008, 1, 5).translate(0, -0.5, 0), new THREE.MeshBasicMaterial({ color: '#cbd6f2' }), 9);
  strings.frustumCulled = false;
  group.add(strings);

  // Fire: a bright core in a soft sheath, both open cones seen from any side.
  const fire = new THREE.Mesh(
    new THREE.CylinderGeometry(0.5, 0.06, 1, 32, 24, true).translate(0, -0.5, 0),
    new THREE.ShaderMaterial({
      uniforms: { uThrust: { value: 0 }, uTime: { value: 0 } },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
      varying float vK; varying vec3 vN, vE; uniform float uTime, uThrust;
      void main() {
        vK = -position.y;
        vec3 p = position;
        p.xz *= 1.0 + 0.10 * sin(vK * 26.0 - uTime * 60.0) * vK + 0.75 * sin(3.1416 * min(vK * 1.5, 1.0)) * 0.6;
        p.y *= (2.2 + 2.6 * uThrust);
        vec4 m = modelViewMatrix * vec4(p, 1.0);
        vN = normalize(normalMatrix * vec3(normal.x, 0.0, normal.z)); vE = normalize(-m.xyz);
        gl_Position = projectionMatrix * m;
      }`,
      fragmentShader: /* glsl */ `
      varying float vK; varying vec3 vN, vE; uniform float uThrust;
      void main() {
        float core = pow(abs(dot(vN, vE)), 1.6);
        vec3 c = mix(vec3(1.0, 0.62, 0.34), vec3(1.0, 0.95, 0.86), core) * (1.0 - smoothstep(0.35, 1.0, vK));
        gl_FragColor = vec4(c * 3.6 * core * uThrust, 1.0);
      }`,
    }),
  );
  fire.position.y = 0.52;
  fire.frustumCulled = false;
  body.add(fire);

  const matrix = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const down = v(0, -1, 0);
  const hang = v(0, 0, 0);
  return {
    group,
    /** Where the door is, in the world. */
    doorway: (target: THREE.Vector3) => body.localToWorld(target.copy(ROCKET.door)),
    update({ height, speed, door: open, thrust, squash, time }: Flight) {
      group.position.y = height;
      body.scale.set(squash ** -0.5, squash, squash ** -0.5);
      hinge.rotation.y = -1.9 * open;
      cabin.visible = open > 0.001;
      (cabin.material as THREE.ShaderMaterial).uniforms.uOpen.value = 0.25 + 0.75 * open;
      satinUniforms.uTime.value = time;
      satinUniforms.uFly.value = THREE.MathUtils.clamp(-speed / 14, -1.4, 1.4);
      const flame = (fire.material as THREE.ShaderMaterial).uniforms;
      flame.uThrust.value = thrust;
      flame.uTime.value = time;
      fire.visible = thrust > 0.002;
      const pull = THREE.MathUtils.clamp(speed / 12, -1, 1);
      for (let i = 0; i < 9; i++) {
        const a = ((i + 0.5) / 9) * TAU;
        const from = v(Math.sin(a) * 0.86, 1.08, Math.cos(a) * 0.86);
        const long = Math.min(0.62 + 0.14 * ((i * 5) % 4), Math.max(0.3, height + 0.72));
        const swing = 0.55 + 0.35 * Math.sin(time * 9 + i * 2.1);
        // Falling, the cans float up and out; climbing, they trail straight down.
        hang.set(Math.sin(a) * swing, pull < 0 ? -1 + 1.5 * -pull : -1 - 2 * pull, Math.cos(a) * swing).normalize();
        q.setFromUnitVectors(down, hang);
        strings.setMatrixAt(i, matrix.compose(from, q, v(1, long, 1)));
        cans.setMatrixAt(i, matrix.compose(from.clone().addScaledVector(hang, long), q, v(1.15, 1.15, 1.15)));
      }
      cans.instanceMatrix.needsUpdate = strings.instanceMatrix.needsUpdate = true;
    },
  };
}
export type Rocket = ReturnType<typeof buildRocket>;
