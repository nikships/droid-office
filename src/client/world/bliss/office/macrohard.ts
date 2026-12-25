import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { roundedBox } from '../../toon';
import { MONO } from '../../../fonts';
import { painted, patch, seeded } from '../../whitepill/stage/kit';

/** Width, depth, foot and top of each setback, in metres. The front of the lowest one is z = 0. */
const TIERS = [
  { w: 7.8, d: 5.6, y0: 0, y1: 15 },
  { w: 5.85, d: 4.2, y0: 15, y1: 25.5 },
  { w: 3.9, d: 2.8, y0: 25.5, y1: 33 },
] as const;
const BAY = 1.3;
const FLOOR = 0.75;
const DEEP = 2.8;
type Kind = 'drive' | 'vent' | 'slot' | 'blank';

function bay(kind: Kind) {
  const parts: THREE.BufferGeometry[] = [];
  const put = (geo: THREE.BufferGeometry, x: number, y: number, z: number) => {
    const plain = geo.index ? geo.toNonIndexed() : geo;
    for (const name of Object.keys(plain.attributes)) if (name !== 'position' && name !== 'normal') plain.deleteAttribute(name);
    parts.push(plain.translate(x, y, z));
  };
  if (kind === 'vent') {
    for (let i = 0; i < 7; i++) put(new THREE.BoxGeometry(BAY - 0.14, 0.022, 0.13).rotateX(0.5), 0, -0.27 + i * 0.09, 0.03);
    for (const x of [-1, 1]) put(new THREE.BoxGeometry(0.05, FLOOR - 0.06, 0.12), x * (BAY / 2 - 0.045), 0, 0.03);
  } else {
    put(roundedBox(BAY - 0.05, FLOOR - 0.05, 0.12, 0.03), 0, 0, 0);
    if (kind === 'drive') {
      put(roundedBox(BAY - 0.22, 0.3, 0.05, 0.02), 0, 0.08, 0.075);
      put(new THREE.CylinderGeometry(0.035, 0.035, 0.05, 16).rotateX(Math.PI / 2), 0.42, -0.2, 0.08);
    }
    if (kind === 'slot') {
      put(roundedBox(0.78, 0.07, 0.05, 0.02), -0.08, 0.1, 0.07);
      put(roundedBox(0.2, 0.1, 0.07, 0.02), 0.44, -0.12, 0.08);
    }
  }
  const merged = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  return merged;
}

/** Hot air bends whatever is behind it: the whole face of the tower swims a little, more the higher it goes. */
const HAZE = { vertex: { project_vertex: 'gl_Position.x += gl_Position.w * 0.0011 * smoothstep(2.0, 12.0, hot.y) * (sin(hot.y * 5.0 - clock * 6.0) + 0.6 * sin(hot.y * 11.0 - clock * 9.0 + hot.x * 3.0));', worldpos_vertex: '' } };
export function hazed<M extends THREE.Material>(material: M, clock: THREE.IUniform<number>, key: string, within?: Record<string, THREE.IUniform>) {
  return patch(
    material,
    `bliss-haze-${key}`,
    { clock, ...within },
    {
      head: `uniform float clock;\nvec3 hot;${within ? '\nvarying vec3 vHot;' : ''}`,
      vertex: { begin_vertex: `hot = transformed;\n#ifdef USE_INSTANCING\nhot = (instanceMatrix * vec4(hot, 1.0)).xyz;\n#endif${within ? '\nvHot = hot;' : ''}`, ...HAZE.vertex },
      ...(within && { fragmentHead: `varying vec3 vHot;\n${WITHIN}`, fragment: { emissivemap_fragment: 'totalEmissiveRadiance += within(vHot);' } }),
    },
  );
}
/** What is running inside: seen through every louvre and between the drives, up to where it has started, and brightest right there. */
const WITHIN = /* glsl */ `
uniform float uFront, uBreath;
vec3 within(vec3 p) {
  float on = smoothstep(uFront + 0.4, uFront - 1.6, p.y);
  float edge = exp(-pow((p.y - uFront) / 0.9, 2.0)) * step(0.0, uFront);
  float shaft = 0.55 + 0.45 * sin(p.y * 0.55 - uBreath * 1.4 + p.x * 0.35);
  return (vec3(0.02, 0.17, 0.62) * (0.35 + 1.1 * uBreath) * shaft + vec3(0.02, 0.05, 0.1)) * on + vec3(0.35, 0.85, 1.6) * edge * 1.6;
}`;

/** A computer the size of an office block, with somebody's whole life running in it. */
export class Macrohard {
  readonly group = new THREE.Group();
  private readonly clock = { value: 0 };
  private readonly lights: THREE.ShaderMaterial;
  private readonly button: THREE.ShaderMaterial;
  private readonly within = { uFront: { value: 40 }, uBreath: { value: 0 } };
  private print?: THREE.Texture;

  /** `part` is how far its cables keep clear of the middle at its foot, to the left and to the right. */
  constructor(envMap: THREE.Texture, part: readonly [left: number, right: number]) {
    const next = seeded(1995);
    const beige = hazed(new THREE.MeshStandardMaterial({ color: '#b9b6a6', roughness: 0.55, metalness: 0.05, envMap, envMapIntensity: 0.22 }), this.clock, 'case');
    const dark = hazed(new THREE.MeshStandardMaterial({ color: '#23262b', roughness: 0.6, envMap, envMapIntensity: 0.2 }), this.clock, 'core', this.within);
    const places: Record<Kind, THREE.Matrix4[]> = { drive: [], vent: [], slot: [], blank: [] };
    const leds: { at: THREE.Matrix4; tint: THREE.Color; beat: number }[] = [];
    const spin = new THREE.Matrix4();
    const tints = ['#58e08a', '#58e08a', '#79c8ff', '#79c8ff', '#ffe27a', '#e8f4ff'].map((c) => new THREE.Color(c));
    for (const { w, d, y0, y1 } of TIERS) {
      const core = new THREE.Mesh(new THREE.BoxGeometry(w - 0.1, y1 - y0, d - 0.1).translate(0, (y0 + y1) / 2, -DEEP), dark);
      this.group.add(core);
      const rows = Math.round((y1 - y0 - 0.5) / FLOOR);
      const sides = [
        { n: Math.round(w / BAY), turn: 0, out: d / 2 },
        { n: Math.round(d / BAY), turn: Math.PI / 2, out: w / 2 },
        { n: Math.round(d / BAY), turn: -Math.PI / 2, out: w / 2 },
      ];
      for (const { n, turn, out } of sides)
        for (let r = 0; r < rows; r++)
          for (let c = 0; c < n; c++) {
            // Whole bands of louvres break up the drives, as plant floors break up an office block.
            const band = r % 9 === 8 || (y0 === 0 && r < 1);
            const roll = next();
            const kind: Kind = band ? 'vent' : roll < 0.4 ? 'drive' : roll < 0.65 ? 'slot' : roll < 0.8 ? 'blank' : 'vent';
            const x = (c - (n - 1) / 2) * (out === d / 2 ? w / n : d / n);
            const y = y0 + 0.25 + (r + 0.5) * FLOOR;
            const at = new THREE.Matrix4()
              .makeTranslation(0, 0, -DEEP)
              .multiply(spin.makeRotationY(turn))
              .multiply(new THREE.Matrix4().makeTranslation(x, y, out));
            places[kind].push(at);
            const lit = kind === 'vent' ? 0 : Math.floor(next() * 4);
            for (let i = 0; i < lit; i++) leds.push({ at: at.clone().multiply(new THREE.Matrix4().makeTranslation(-0.5 + i * 0.11, -0.22, 0.085)), tint: tints[Math.floor(next() * tints.length)], beat: next() });
          }
      const ledge = new THREE.Mesh(roundedBox(w + 0.35, 0.4, d + 0.35, 0.12).translate(0, y1 + 0.1, -DEEP), beige);
      this.group.add(ledge);
      for (const x of [-1, 1]) this.group.add(new THREE.Mesh(roundedBox(0.34, y1 - y0, 0.34, 0.1).translate(x * (w / 2 + 0.02), (y0 + y1) / 2, d / 2 - DEEP), beige));
    }
    for (const [kind, at] of Object.entries(places) as [Kind, THREE.Matrix4[]][]) {
      const mesh = new THREE.InstancedMesh(bay(kind), beige, at.length);
      at.forEach((m, i) => mesh.setMatrixAt(i, m));
      const shade = new THREE.Color();
      at.forEach((_, i) => mesh.setColorAt(i, shade.setScalar(0.72 + 0.32 * next())));
      this.group.add(mesh);
    }

    // Every little light keeps its own rhythm.
    const led = new THREE.PlaneGeometry(0.075, 0.04);
    led.setAttribute('beat', new THREE.InstancedBufferAttribute(new Float32Array(leds.map((l) => l.beat)), 1));
    this.lights = new THREE.ShaderMaterial({
      uniforms: { clock: this.clock, beat: { value: 0 }, awake: { value: 1 }, uFront: this.within.uFront },
      vertexShader: /* glsl */ `
        attribute float beat;
        varying float vBeat;
        varying vec3 vTint;
        varying float vRun;
        uniform float clock, uFront;
        void main() {
          vBeat = beat;
          vTint = instanceColor;
          vec4 at = modelMatrix * instanceMatrix * vec4(position, 1.0);
          // Far lights stay at least a pixel or two wide rather than sparkling.
          vRun = uFront - (instanceMatrix * vec4(position, 1.0)).y;
          float far = length(cameraPosition - at.xyz);
          at = modelMatrix * instanceMatrix * vec4(position * (1.0 + far * 0.05), 1.0);
          gl_Position = projectionMatrix * viewMatrix * at;
          gl_Position.x += gl_Position.w * 0.0011 * smoothstep(2.0, 12.0, at.y) * sin(at.y * 5.0 - clock * 6.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform float beat, awake;
        varying float vBeat;
        varying vec3 vTint;
        varying float vRun;
        void main() {
          float step_ = floor(beat * (vBeat > 0.5 ? 2.0 : 1.0) + vBeat * 16.0);
          float on = step(0.35, fract(sin(step_ * 12.9 + vBeat * 78.2) * 43758.5));
          float run = smoothstep(0.0, 0.5, vRun);
          gl_FragColor = vec4(vTint * (0.25 + 2.6 * max(on, exp(-vRun * 0.7))) * run * awake, 1.0);
        }`,
    });
    const lamps = new THREE.InstancedMesh(led, this.lights, leds.length);
    for (const [i, { at, tint }] of leds.entries()) {
      lamps.setMatrixAt(i, at);
      lamps.setColorAt(i, tint);
    }
    this.group.add(lamps);

    // The power button stands in for the clock on the town hall.
    const crown = TIERS[2];
    const rim = new THREE.Mesh(new THREE.TorusGeometry(1.15, 0.16, 20, 72), beige);
    this.button = new THREE.ShaderMaterial({
      uniforms: { power: { value: 1 } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
        uniform float power;
        varying vec2 vUv;
        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float r = length(p);
          float ring = smoothstep(0.055, 0.035, abs(r - 0.5)) * (1.0 - smoothstep(0.17, 0.14, abs(p.x)) * step(0.0, p.y));
          float bar = smoothstep(0.055, 0.035, abs(p.x)) * smoothstep(0.02, 0.05, p.y) * smoothstep(0.72, 0.68, p.y);
          vec3 face = mix(vec3(0.16, 0.42, 0.8), vec3(0.03, 0.12, 0.36), r);
          gl_FragColor = vec4((face + vec3(0.75, 0.93, 1.0) * max(ring, bar) * 1.7) * power, 1.0);
        }`,
    });
    const face = new THREE.Mesh(new THREE.CircleGeometry(1.1, 72), this.button);
    rim.position.set(0, 30, crown.d / 2 - DEEP + 0.14);
    face.position.copy(rim.position);
    this.group.add(rim, face, this.roots(next, part));
  }

  private roots(next: () => number, part: readonly [left: number, right: number]) {
    const tubes: THREE.BufferGeometry[] = [];
    const fittings: THREE.BufferGeometry[] = [];
    const tint = new THREE.Color();
    const colors = ['#30343c', '#30343c', '#4a5564', '#c9c6b8', '#2c56a8', '#6d7684'];
    const RINGS = 80;
    for (let i = 0; i < 34; i++) {
      const side = i % 2 ? 1 : -1;
      const x0 = side * (0.5 + next() * 3.2);
      const reach = 3 + next() * 5;
      const lean = side * (1.6 + next() * 5);
      const high = 0.9 + next() * 2.9;
      const thick = 0.045 + next() ** 2 * 0.13;
      // Out of a socket in the machine, over, down, and away under the floor.
      const points = [new THREE.Vector3(x0 * 0.94, high, -0.2), new THREE.Vector3(x0 * 0.94, high, 0.28), new THREE.Vector3(x0 * 0.98, high * 0.6, 0.72)];
      for (let k = 1; k <= 6; k++) {
        const f = k / 6;
        const wander = Math.sin(f * 7 + i * 2.1) * 0.55 * f;
        // They part around the pool of light and whoever is lying in it.
        const x = x0 + lean * f + wander;
        const z = 0.8 + reach * f;
        const clear = Math.max(0, 1 - Math.abs(z - 2.6) / 2.6) * (side > 0 ? part[1] : part[0]);
        points.push(new THREE.Vector3(Math.abs(x) < clear ? side * clear : x, 0.05 + 0.12 * (1 - f), z));
      }
      const last = points[points.length - 1];
      points.push(new THREE.Vector3(last.x + side * 0.22, -0.3, last.z + 0.24));
      const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal');
      const long = curve.getLength();
      const radius = (f: number) => thick * (0.62 + 0.75 * (1 - f) ** 2);
      const tube = new THREE.TubeGeometry(curve, RINGS, 1, 9);
      const at = tube.getAttribute('position');
      const normal = tube.getAttribute('normal');
      const uv = tube.getAttribute('uv');
      const paint = new Float32Array(at.count * 3);
      tint.set(colors[i % colors.length]);
      for (let v = 0; v < at.count; v++) {
        // Thickest where they leave the tower, and lying on the floor rather than half through it.
        const f = Math.floor(v / 10) / RINGS;
        const radial = radius(f);
        const y = at.getY(v) + normal.getY(v) * (radial - 1);
        at.setXYZ(v, at.getX(v) + normal.getX(v) * (radial - 1), y + Math.max(0, radial - 0.05) * THREE.MathUtils.smoothstep(f, 0.25, 0.5), at.getZ(v) + normal.getZ(v) * (radial - 1));
        uv.setX(v, f * long + i * 0.37);
        tint.toArray(paint, v * 3);
      }
      tube.setAttribute('color', new THREE.BufferAttribute(paint, 3));
      tubes.push(tube);

      const fit = (geo: THREE.BufferGeometry, color: string) => {
        const rgb = tint.set(color).toArray();
        const count = geo.getAttribute('position').count;
        geo.setAttribute(
          'color',
          new THREE.BufferAttribute(
            new Float32Array(count * 3).map((_, c) => rgb[c % 3]),
            3,
          ),
        );
        geo.deleteAttribute('uv');
        fittings.push(geo.index ? geo.toNonIndexed() : geo);
      };
      const wide = radius(0);
      fit(new THREE.CylinderGeometry(wide * 1.5, wide * 1.62, 0.16, 6).rotateX(Math.PI / 2).translate(x0 * 0.94, high, 0.16), '#8f97a6');
      fit(new THREE.CylinderGeometry(wide * 1.18, wide * 1.32, 0.2, 18).rotateX(Math.PI / 2).translate(x0 * 0.94, high, 0.32), '#3a4150');
      // Where it goes through the floor.
      const hole = curve.getPointAt(1 - 0.26 / long);
      fit(new THREE.TorusGeometry(radius(1) * 1.7, 0.022, 8, 24).rotateX(Math.PI / 2).translate(hole.x, 0.012, hole.z), '#8f97a6');
      const spin = new THREE.Quaternion();
      for (const f of [0.3, 0.46, 0.62]) {
        if ((i + Math.round(f * 100)) % 3 === 0) continue;
        const ring = Math.round(f * RINGS) / RINGS;
        const place = curve.getPointAt(ring);
        place.y += Math.max(0, radius(ring) - 0.05) * THREE.MathUtils.smoothstep(ring, 0.25, 0.5);
        spin.setFromUnitVectors(new THREE.Vector3(0, 1, 0), curve.getTangentAt(ring));
        fit(new THREE.CylinderGeometry(radius(ring) * 1.09, radius(ring) * 1.09, 0.05, 14).applyQuaternion(spin).translate(place.x, place.y, place.z), i % 5 ? '#10131a' : '#3f7fe0');
      }
    }
    // The maker's name for the cable, every metre and a half along it.
    const print = painted(
      1024,
      32,
      (c) => {
        c.fillStyle = '#000';
        c.fillRect(0, 0, 1024, 32);
        c.fillStyle = '#fff';
        c.font = `600 24px ${MONO}`;
        c.textBaseline = 'middle';
        c.fillText('NIGHTLINE 95   75 OHM   SOMEBODY ELSE’S WEEKEND   ►', 12, 17);
      },
      false,
    );
    print.wrapS = THREE.RepeatWrapping;
    const jacket = patch(
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4 }),
      'bliss-jacket',
      { print: { value: print } },
      {
        head: 'varying vec2 vAlong;',
        vertex: { begin_vertex: 'vAlong = uv;' },
        fragmentHead: 'varying vec2 vAlong;\nuniform sampler2D print;',
        fragment: {
          color_fragment: /* glsl */ `
          float turn = fract(vAlong.y * 2.0);
          vec2 word = vec2(vAlong.x / 1.5, (turn - 0.36) / 0.2);
          float ink = texture2D(print, word).r * step(0.36, turn) * step(turn, 0.56);
          float pale = dot(diffuseColor.rgb, vec3(0.33));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(pale > 0.3 ? 0.05 : 0.75), ink * 0.8);`,
        },
      },
    );
    this.print = print;
    const group = new THREE.Group();
    const cables = new THREE.Mesh(mergeGeometries(tubes), jacket);
    const metal = new THREE.Mesh(mergeGeometries(fittings), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.35 }));
    for (const geo of [...tubes, ...fittings]) geo.dispose();
    for (const mesh of [cables, metal]) mesh.castShadow = mesh.receiveShadow = true;
    return group.add(cables, metal);
  }

  dispose() {
    this.print?.dispose();
  }

  /** `front` is how many metres of it have started up, and `breath` how deeply it sleeps in, from 0 to 1. `struck` is the button being pressed. */
  show(time: number, beat: number, power: number, front = 40, breath = 0, struck = 0) {
    this.clock.value = time;
    this.lights.uniforms.beat.value = beat;
    this.lights.uniforms.awake.value = power;
    this.within.uFront.value = front;
    this.within.uBreath.value = breath;
    this.button.uniforms.power.value = power * (0.7 + 0.5 * breath) + 2.4 * struck;
  }
}
