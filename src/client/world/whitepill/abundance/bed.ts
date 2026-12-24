import * as THREE from 'three';
import type { Cue } from '../score';
import { clamp01, mix, painted as canvas, pop, thud } from '../stage/kit';
import type { PaintBox } from './paint';
import { Troupe } from './troupe';

const { sin, PI, exp, max, abs } = Math;
const smooth = THREE.MathUtils.smoothstep;

export type BedShow = {
  /** The quilt is drawn up to the chin, 0 to 1. */
  tuck?: number;
  /** The crown lands on the spare pillow. */
  crown?: number;
  /** Brightness of the heartbeat. */
  vitals?: number;
};

const PULSE_VERTEX = /* glsl */ `
attribute vec2 along; varying vec2 vAlong; uniform float uBeat, uSize;
float blip(float x) { return 0.16 * exp(-pow((x + 0.16) / 0.03, 2.0)) - 0.2 * exp(-pow((x + 0.05) / 0.014, 2.0)) + exp(-pow(x / 0.018, 2.0)) - 0.34 * exp(-pow((x - 0.05) / 0.018, 2.0)) + 0.26 * exp(-pow((x - 0.2) / 0.045, 2.0)); }
float trace(float u) { return blip(fract(u * 3.0) - 0.5) * uSize; }
void main() {
  vAlong = along;
  float e = 0.0012;
  vec2 d = normalize(vec2(e * 2.0 * 5.2, trace(along.x + e) - trace(along.x - e)));
  vec3 p = position;
  p.y += trace(along.x) + d.x * along.y * 0.055;
  p.x += -d.y * along.y * 0.055;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`;
const PULSE_FRAGMENT = /* glsl */ `
varying vec2 vAlong; uniform float uBeat, uGain;
void main() {
  // One bright head sweeps the trace every two bars and leaves a warm tail.
  float head = fract(uBeat / 4.0) * 1.35;
  float behind = head - vAlong.x;
  float tail = behind > 0.0 ? exp(-behind * 2.6) : 0.0;
  float hot = exp(-abs(behind) * 60.0);
  float core = smoothstep(1.0, 0.15, abs(vAlong.y));
  float ends = smoothstep(0.0, 0.06, vAlong.x) * smoothstep(1.0, 0.94, vAlong.x);
  float a = core * ends * uGain;
  gl_FragColor = vec4(mix(vec3(0.95, 0.16, 0.08), vec3(1.0, 0.86, 0.6), min(1.0, tail * 0.75 + hot)) * (0.9 + 0.5 * tail + 1.3 * hot) * a, a);
}`;

/** Patchwork, sewn on the same diamonds the quilt is puffed along: 0.3 m apart across a cover 3.44 by 2.13 m. */
function patchwork(): THREE.CanvasTexture {
  const wide = 2048;
  const high = 1268;
  const colors = ['#c93a28', '#ead4a6', '#24589c', '#dc9a34', '#efe0c0', '#a8131e', '#7fb89e', '#e6cfa2'];
  const map = canvas(wide, high, (c) => {
    const point = (s: number, t: number): [number, number] => [((s + t) / 2 / 3.44 + 0.5) * wide, (1 - ((s - t) / 2 + 1.47) / 2.13) * high];
    const trace = (a: number, b: number, inset: number) => {
      c.beginPath();
      for (const [i, j] of [
        [inset, inset],
        [1 - inset, inset],
        [1 - inset, 1 - inset],
        [inset, 1 - inset],
      ])
        c.lineTo(...point((a + i) * 0.3, (b + j) * 0.3));
      c.closePath();
    };
    for (let a = -14; a < 14; a++)
      for (let b = -14; b < 14; b++) {
        const kind = (((a * 3 + b * 5) % 8) + 8) % 8;
        const pattern = (((a * 2 + b * 3) % 5) + 5) % 5;
        trace(a, b, 0);
        c.fillStyle = colors[kind];
        c.fill();
        c.save();
        c.clip();
        c.fillStyle = c.strokeStyle = colors[(kind + 3) % 8];
        c.globalAlpha = 0.75;
        c.lineWidth = 5;
        for (let i = 0; i < 6; i++) {
          if (pattern === 1) {
            c.beginPath();
            c.moveTo(...point((a + i / 6) * 0.3, b * 0.3));
            c.lineTo(...point((a + i / 6) * 0.3, (b + 1) * 0.3));
            c.stroke();
          } else if (pattern === 3)
            for (let j = 0; j < 6; j++) {
              c.beginPath();
              c.arc(...point((a + (i + 0.5) / 6) * 0.3, (b + (j + 0.5) / 6) * 0.3), 5.5, 0, PI * 2);
              c.fill();
            }
        }
        c.restore();
        c.strokeStyle = 'rgba(60, 24, 30, 0.45)';
        c.lineWidth = 4;
        trace(a, b, 0);
        c.stroke();
        c.strokeStyle = 'rgba(255, 244, 218, 0.8)';
        c.lineWidth = 3;
        c.setLineDash([11, 8]);
        trace(a, b, 0.07);
        c.stroke();
        c.setLineDash([]);
      }
  });
  map.flipY = false;
  map.anisotropy = 8;
  return map;
}

/** The best bed in the world, the office worker asleep in it, and the droid who looks after them. */
export async function buildBed(box: PaintBox, color: string, sleeper: string) {
  const [model, castle] = await Promise.all([box.model('abundance-bed'), box.model('abundance-castle')]);
  const group = new THREE.Group();
  group.name = 'Bed';
  const bed = new THREE.Group();
  for (const id of ['Frame', 'Drapes', 'Bedding', 'Bedside', 'Quilt']) bed.add(model.node(id));
  const quilt = model.node('Quilt');
  const cover = model.part('Quilt');
  cover.material = box.paint({ key: 'quilt', uniforms: {}, declare: '', bend: '' });
  (cover.material as THREE.MeshStandardMaterial).map = patchwork();
  const dye = cover.geometry.attributes.aPaint;
  for (let i = 0; i < dye.count; i++) dye.setXYZ(i, 0.8, 0.78, 0.76);
  const nightcap = model.node('Nightcap');
  nightcap.matrixAutoUpdate = false;
  const crown = castle.node('Crown');
  crown.scale.setScalar(1.35);
  const troupe = new Troupe(box, [color, '#fff1d8', sleeper]);
  const uniforms = { uBeat: { value: 0 }, uSize: { value: 0.3 }, uGain: { value: 1 } };
  const geometry = new THREE.BufferGeometry();
  const position: number[] = [];
  const along: number[] = [];
  const index: number[] = [];
  const n = 420;
  for (let i = 0; i <= n; i++) {
    for (const side of [-1, 1]) {
      position.push((i / n - 0.5) * 2.36, 0, 0);
      along.push(i / n, side);
    }
    if (i < n) index.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 1, i * 2 + 2, i * 2 + 3);
  }
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('along', new THREE.Float32BufferAttribute(along, 2));
  geometry.setIndex(index);
  const pulse = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader: PULSE_VERTEX,
      fragmentShader: PULSE_FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      side: THREE.DoubleSide,
    }),
  );
  pulse.position.set(0, 2.24, -1.12);
  pulse.frustumCulled = false;
  const heart = new THREE.PointLight('#ffb070', 0, 5, 1.5);
  heart.position.set(-0.4, 2.0, 0.2);
  const chart = new THREE.Mesh(
    new THREE.PlaneGeometry(0.26, 0.34),
    new THREE.MeshStandardMaterial({
      roughness: 0.9,
      side: THREE.DoubleSide,
      map: canvas(520, 680, (c) => {
        c.fillStyle = '#fffaf0';
        c.fillRect(0, 0, 520, 680);
        c.fillStyle = '#cf1f26';
        c.fillRect(0, 0, 520, 96);
        c.font = '800 60px "Helvetica Neue", Arial, sans-serif';
        c.fillStyle = '#fffaf0';
        c.fillText('PATIENT: YOU', 40, 70);
        c.fillStyle = '#3a2350';
        c.font = '600 46px "Helvetica Neue", Arial, sans-serif';
        for (const [i, line] of ['Blanket       up', 'Alarm          off', 'Worries        0', 'Rent           paid'].entries()) c.fillText(line, 40, 200 + i * 92);
        c.strokeStyle = '#f0523a';
        c.lineWidth = 9;
        c.beginPath();
        for (let x = 0; x < 440; x++) c.lineTo(40 + x, 620 - 70 * exp(-((((x % 146) / 146 - 0.5) / 0.05) ** 2)));
        c.stroke();
      }),
    }),
  );
  chart.matrixAutoUpdate = false;
  group.add(bed, nightcap, crown, troupe.mesh, pulse, heart, chart);
  const m = new THREE.Matrix4();
  return {
    group,
    troupe,
    pose(k: number, cue: Cue, show: BedShow = {}) {
      group.visible = k > 0;
      group.scale.setScalar(max(0.001, pop(clamp01(k))));
      const b = cue.beat;
      const breath = 0.5 + 0.5 * sin(b * PI * 0.25);
      const tuck = show.tuck ?? 1;
      const pull = smooth(tuck, 0, 1);
      quilt.position.set(0, 0.006 * breath, 0.16 * (1 - pull));
      quilt.scale.set(1, 1 + 0.018 * breath, mix(0.93, 1, pull));
      const crowned = show.crown ?? 1;
      const drop = thud(clamp01(crowned) * 1.55);
      crown.visible = crowned > 0;
      crown.position.set(0.6, 1.25 + (1 - drop) * 3.4 - 0.03 * exp(-abs(crowned - 0.7) * 20), -0.98);
      crown.rotation.set(0.12, (1 - drop) * 4 + 0.4, 0.09);
      const fuss = sin(b * PI);
      // The nurse leans over the rail with both hands on the hem.
      troupe.pose(0, {
        at: [-1.86, 0, -0.18 + 0.22 * (1 - pull)],
        yaw: PI / 2 + 0.12,
        scale: 1.3,
        hips: 0.56,
        lean: mix(0.42, 0.62, pull) + 0.03 * fuss,
        armL: [mix(-0.75, -1.05, pull) + 0.06 * fuss, 0, -0.12],
        armR: [mix(-0.95, -1.25, pull) - 0.06 * fuss, 0, 0.1],
        elbowL: [-0.32, 0, 0],
        elbowR: [-0.32, 0, 0],
        head: [-0.12, -0.32, 0.12],
        eyes: 0.72,
        brow: 0.24,
        smile: 1.1,
        rotor: b * 0.125,
      });
      // A second keeps the chart and nods with the heartbeat.
      troupe.pose(1, {
        at: [2.05, 0, 0.1],
        yaw: -0.5,
        scale: 1.3,
        armL: [-0.95, 0, -0.1],
        elbowL: [-0.95, 0, 0.55],
        armR: [-0.7, 0, 0.12],
        elbowR: [-1.2 + 0.14 * fuss, 0, -0.5],
        head: [0.24 + 0.08 * fuss, 0.1, 0],
        eyes: 0.6,
        smile: 1,
        rotor: b * 0.125,
      });
      chart.matrix
        .copy(troupe.hand(1, 0))
        .multiply(m.makeTranslation(0.12, -0.24, 0.1))
        .multiply(m.makeRotationX(-1.9))
        .multiply(m.makeRotationZ(PI + 0.2))
        .multiply(m.makeRotationY(PI));
      chart.matrixWorldNeedsUpdate = true;
      // Flat on its back with its head on the pillow, and not a task in the world.
      troupe.pose(2, {
        at: [-0.58, 0.98, -0.34],
        scale: 1.24,
        hips: 0.08 + 0.006 * breath,
        lean: -1.32,
        footL: [-0.12, 0.05, 0.5],
        footR: [0.12, 0.05, 0.5],
        toe: -1.2,
        armL: [0.1, 0, -0.1],
        armR: [0.1, 0, 0.1],
        head: [0.18, 0, 0.1 + 0.02 * breath],
        eyes: 0,
        brow: 0.2,
        smile: 0.8,
      });
      nightcap.matrix
        .copy(troupe.head(2))
        .multiply(m.makeTranslation(0, 0.262, -0.01))
        .multiply(m.makeRotationZ(0.05 * breath));
      nightcap.matrixWorldNeedsUpdate = true;
      const vitals = show.vitals ?? 1;
      uniforms.uBeat.value = b;
      uniforms.uGain.value = vitals;
      pulse.visible = vitals > 0;
      heart.intensity = vitals * (1.2 + 3 * exp(-3.5 * cue.phase));
    },
    dispose: () => troupe.dispose(),
  };
}
export type Bed = Awaited<ReturnType<typeof buildBed>>;
