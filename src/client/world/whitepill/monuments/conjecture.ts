import * as THREE from 'three';
import { PALETTE } from '../act';
import { sung, type Cue } from '../score';
import { clamp01, painted, seeded, thud } from '../stage/kit';
import type { Assets } from './assets';
import { dust } from './dust';
import { flurry } from './flurry';
import { newTurn, splice } from './materials';
import { after, ease, max, PI, ring, sin } from './motion';
import type { Monument } from './monument';
import { cheer, Troupe } from './troupe';

const LINE = 'Eighty-seven years';
const CHIPS = 46;

/** "Eighty-seven years, it didn't last": Keller's conjecture, one tally for every year it stood. */
export function buildConjecture({ quarry, droid, model, shape }: Assets): Monument {
  const group = new THREE.Group();
  group.name = 'conjecture';
  const turn = newTurn(22);
  turn.turn.value = 1;
  const stone = quarry.stone(turn, { scale: 1.3, light: '#d9c6a6' });
  const count = { value: 0 };
  const tally = splice(
    quarry.keep(new THREE.MeshStandardMaterial({ roughness: 0.6, envMap: quarry.sky, envMapIntensity: 0.3 })),
    'tally',
    { uCount: count },
    {
      vertexHead: 'varying vec3 vLocal;',
      vertex: 'vLocal = position;',
      head: 'varying vec3 vLocal; uniform float uCount;',
      // Which year a mark is, from where it was cut: six groups of five to a row.
      color: /* glsl */ `
      float col = floor((vLocal.x + 5.35 + 1.07) / 2.14);
      float row = floor((12.6 + 0.45 - vLocal.y) / 2.55);
      float within = clamp((vLocal.x + 5.35 - col * 2.14 + 0.9) / 1.8, 0.0, 0.99);
      float year = (row * 6.0 + col + within) * 5.0;
      float cut = vLocal.y > 14.0 ? 1.0 : smoothstep(-0.6, 0.4, uCount - year);
      diffuseColor.rgb = mix(vec3(0.42, 0.32, 0.22), vec3(0.20, 0.035, 0.012), cut);`,
      emissive: 'totalEmissiveRadiance += vec3(2.4, 0.55, 0.08) * (vLocal.y > 14.0 ? 0.0 : exp(-abs(uCount - year - 1.0) * 0.55)) * step(uCount, 86.9) * step(0.01, uCount);',
    },
  );
  const place = model('conjecture', { Stone: stone, Inlay: tally, Oak: stone });
  for (const name of ['Easel', 'Stool', 'Chip']) place.getObjectByName(name)!.removeFromParent();
  const halves = [-1, 1].map((side) => {
    const hinge = new THREE.Group();
    hinge.position.set(side * 7.4, 1.4, 0);
    const half = place.getObjectByName(side < 0 ? 'HalfL' : 'HalfR')!;
    half.position.set(-side * 7.4, 0, 0);
    hinge.add(half);
    group.add(hinge);
    return { side, hinge };
  });
  const chips = new THREE.InstancedMesh(shape('conjecture', 'Chip'), stone, CHIPS);
  chips.castShadow = true;
  chips.frustumCulled = false;
  const random = seeded(87);
  const bits = Array.from({ length: CHIPS }, () => ({ y: 2 + random() * 19, out: (random() - 0.5) * 11, up: random() * 6, near: 2 + random() * 9, spin: random() * 9, size: 0.18 + 0.6 * random() ** 2 }));
  const puff = dust(quarry, 20, 7, 46, 6);
  puff.mesh.position.y = 1.2;
  const paper = flurry(quarry, { shape: 'paper', count: 420, colors: [PALETTE.gold, PALETTE.white, PALETTE.poppy, PALETTE.white], box: [4, 14, 2], size: 0.32, throw: [8, 9], fall: 2.4, over: 0.35, seed: 87 });
  paper.mesh.position.set(0, 4, 1);
  const sister = new Troupe(1, droid, quarry);
  const sheet = new THREE.Mesh(
    new THREE.PlaneGeometry(1.5, 0.62),
    quarry.paint({
      baked: false,
      roughness: 0.8,
      side: THREE.DoubleSide,
      map: quarry.keepTexture(
        painted(1024, 424, (c) => {
          c.fillStyle = '#fbf3df';
          c.fillRect(0, 0, 1024, 424);
          c.strokeStyle = '#c4141c';
          c.lineWidth = 16;
          c.strokeRect(26, 26, 972, 372);
          c.fillStyle = '#23182a';
          c.textAlign = 'center';
          c.textBaseline = 'middle';
          c.font = '700 150px "STIX Two Math", "STIX Two Text", Georgia, serif';
          c.fillText('(1, −3/2, 13/2)', 512, 212);
        }),
      ),
    }),
  );
  sheet.matrixAutoUpdate = false;
  sheet.castShadow = true;
  const light = new THREE.Mesh(
    new THREE.PlaneGeometry(26, 30),
    quarry.keep(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: { uGlow: { value: 0 } },
        vertexShader: 'varying vec2 vAt; void main() { vAt = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: 'varying vec2 vAt; uniform float uGlow; void main() { float r = length(vAt * vec2(1.4, 1.0)); gl_FragColor = vec4(vec3(1.0, 0.74, 0.38) * uGlow * pow(max(0.0, 1.0 - r), 1.6), 1.0); }',
      }),
    ),
  );
  light.position.set(0, 11, -3);
  group.add(place, chips, puff.mesh, paper.mesh, sister.mesh, sheet, light);

  const at = { years: sung(LINE, 'Eighty'), last: sung(LINE, 'last') };
  const matrix = new THREE.Matrix4();
  const spin = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const held = new THREE.Matrix4().makeRotationX(-0.12).setPosition(0, 1.5, 0.16);

  function show(cue: Cue, years: number, split: number, since: number, joy: number) {
    count.value = years;
    for (const { side, hinge } of halves) {
      hinge.rotation.z = -side * 0.2 * split;
      hinge.position.x = side * (7.4 + 1.1 * split);
    }
    (light.material as THREE.ShaderMaterial).uniforms.uGlow.value = 0.9 * clamp01(split * 2);
    for (const [i, bit] of bits.entries()) {
      const t = max(0, since);
      const y = max(0.15, bit.y + bit.up * t - 12 * t * t);
      const slide = Math.min(t, (bit.up + Math.sqrt(bit.up ** 2 + 48 * bit.y)) / 24);
      matrix.compose(new THREE.Vector3(bit.out * slide * 0.9, y, 1.6 + bit.near * slide), spin.setFromEuler(euler.set(bit.spin * slide * 2, bit.spin, bit.spin * slide)), new THREE.Vector3().setScalar(since > 0 ? bit.size : 0));
      chips.setMatrixAt(i, matrix);
    }
    chips.instanceMatrix.needsUpdate = true;
    const pose = cheer(cue.beat, joy);
    sister.set(
      0,
      { x: 0, y: 1.4, z: -1.5 + 3.2 * joy, size: 3.1 * max(0.001, clamp01(split * 3)), color: '#ff6399' },
      { ...pose, armL: [-2.9, 0, -0.12], armR: [-2.9, 0, 0.12], forearmL: [-0.1, 0, 0], forearmR: [-0.1, 0, 0], neck: [-0.05, 0, 0.06 * sin(cue.beat * PI)] },
    );
    sheet.matrix.copy(sister.joint(0, 'body', matrix).multiply(held));
    sister.commit();
  }

  return {
    group,
    play(cue) {
      const { time } = cue;
      const since = time - at.last;
      const strain = (cue.soft ? 0 : 0.012) * sin(time * 60) * ease(time, at.last - 0.4, 0.35) * (1 - ease(time, at.last, 0.05));
      show(cue, 87 * after(time, at.years, 1.5), thud(after(time, at.last - 0.02, 0.5) * 1.6) + strain + 0.03 * ring(time, at.last + 0.4, 12, 5), since, ease(time, at.last + 0.15, 0.45));
      puff.set(since - 0.22);
      paper.set(since);
    },
    pose(k, cue) {
      show(cue, 87, thud(k * 1.6), -1, k);
      puff.set(-1);
      paper.set(-1);
    },
    dispose() {
      sister.dispose();
    },
  };
}
