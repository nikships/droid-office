import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { footprint, type Owner } from '../../concert/owner';
import type { Assets } from '../monuments/assets';
import { dust } from '../monuments/dust';
import { newTurn } from '../monuments/materials';
import { after, cos, ease, max, PI, sin } from '../monuments/motion';
import type { Cue } from '../score';
import { clamp01, painted, pop, seeded } from '../stage/kit';
import { local } from './plan';
import { BEAT, leaves, STAIR, treads, type Street } from './shape';
import { ON } from './times';

const HOURS = STAIR.days * STAIR.hours;
const LEAVING = STAIR.days * (STAIR.hours - STAIR.kept);
/** How deep the blocks go, so none shows its foot. */
const DEEP = 8;
/** Moments of the owner's way here that still glow on the treads they crossed. */
const [STEPS, FADE] = [14, 1.5];

/** Stone wants occlusion, wear and tone painted on it; a plain block has clean edges and none of the rest. */
function dressed(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const normal = geometry.getAttribute('normal');
  const color = new Float32Array(normal.count * 3);
  for (let i = 0; i < normal.count; i++) {
    const most = Math.max(Math.abs(normal.getX(i)), Math.abs(normal.getY(i)), Math.abs(normal.getZ(i)));
    color.set([1, clamp01((1 - most) * 4), 0.5], i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(color, 3));
  return geometry;
}

/** 'By twenty-thirty': five years of eight hours each, until most of the hours grow wings. */
export function buildStair({ quarry, model, shape }: Assets) {
  const group = new THREE.Group();
  const turn = newTurn(10);
  const width = STAIR.half * 2;
  const stone = quarry.stone(turn, { scale: 0.7, light: '#c9ab80', dark: '#54434f' });
  const blocks = new THREE.InstancedMesh(dressed(new RoundedBoxGeometry(width - 0.3, DEEP, STAIR.run, 3, 0.03).translate(0, -DEEP / 2 - STAIR.rise * 0.9, 0)), stone, HOURS);
  const slabs = new THREE.InstancedMesh(dressed(new RoundedBoxGeometry(width, STAIR.rise * 0.92, STAIR.run + 0.07, 4, 0.045).translate(0, (-STAIR.rise * 0.92) / 2, 0.02)), stone, HOURS);
  /** A word as wide as the flight, painted across the fronts of `count` steps: a slice each. */
  const across = (count: number, high: number, draw: (c: CanvasRenderingContext2D, high: number) => void) => {
    const map = quarry.keepTexture(
      painted(1024, high, (c) => {
        c.fillStyle = '#ffffff';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        draw(c, high);
      }),
    );
    const paint = quarry.keep(new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false }));
    paint.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>\nvMapUv.y = (vMapUv.y + float(gl_InstanceID)) / ${count}.0;`);
    };
    paint.customProgramCacheKey = () => `whitepill-steps-${count}`;
    const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(width - 0.2, STAIR.rise * 0.94).translate(0, -STAIR.rise * 0.47, STAIR.run / 2 + 0.064), paint, count);
    mesh.setColorAt(0, new THREE.Color());
    return mesh;
  };
  const lights = across(HOURS, 1280, (c, high) => {
    const tall = high / STAIR.days;
    c.font = `900 ${tall * 1.18}px Georgia, serif`;
    for (let day = 0; day < STAIR.days; day++) c.fillText(`${2026 + day}`, 512, high - (day + 0.47) * tall, 1000);
  });
  const KEPT = STAIR.days * STAIR.kept;
  const fifteen = across(KEPT, 512, (c, high) => {
    c.font = `900 ${high * 1.12}px Georgia, serif`;
    c.fillText('15', 512, high * 0.53, 1000);
  });
  const wings = new THREE.InstancedMesh(shape('years', 'Wing'), quarry.paint({ color: '#f6efe0', roughness: 0.6, side: THREE.DoubleSide }), LEAVING * 2);

  // The years stand up beside their own flight, on both sides, carved the way they were for the great stair.
  const gilt = quarry.inlay(turn, '#c4141c');
  const yard = model('years', { Stone: stone, Inlay: gilt, Feather: stone });
  const steles = Array.from({ length: STAIR.days }, (_, day) =>
    [-1, 1].map((side) => {
      const stele = new THREE.Group();
      const slab = new THREE.Mesh(dressed(new RoundedBoxGeometry(2.5, 1.3, 0.4, 4, 0.06)), stone);
      let digits: THREE.Mesh | null = null;
      yard.getObjectByName(`Y${2026 + day}`)!.traverse((node) => {
        if (node instanceof THREE.Mesh && node.material === gilt) digits = node.clone();
      });
      const year = digits!;
      year.geometry.computeBoundingBox();
      const middle = year.geometry.boundingBox!.getCenter(new THREE.Vector3());
      const cut = new THREE.Group();
      year.position.copy(middle).negate();
      year.rotation.set(0, 0, 0);
      cut.add(year);
      cut.scale.setScalar(0.42);
      cut.position.z = 0.16;
      stele.add(slab, cut);
      slab.castShadow = slab.receiveShadow = true;
      group.add(stele);
      return { side, stele };
    }),
  );
  for (const mesh of [blocks, slabs, wings]) mesh.castShadow = mesh.receiveShadow = true;
  for (const mesh of [blocks, slabs, wings, lights, fifteen]) mesh.frustumCulled = false;
  const puffs = Array.from({ length: STAIR.days }, (_, day) => {
    const puff = dust(quarry, width, STAIR.hours * STAIR.run, 24, 20 + day);
    puff.mesh.position.z = STAIR.front - (day + 0.5) * STAIR.hours * STAIR.run;
    group.add(puff.mesh);
    return puff;
  });
  group.add(blocks, slabs, lights, fifteen, wings);

  const random = seeded(31);
  const flights = Array.from({ length: HOURS }, () => ({ late: random(), side: random() - 0.5, spin: random() - 0.5 }));
  const place = new THREE.Matrix4();
  const flap = new THREE.Matrix4();
  const euler = new THREE.Euler();
  const size = new THREE.Vector3();
  const glow = new THREE.Color();
  const cold = new THREE.Color('#ff4a24');
  const warm = new THREE.Color('#ffb43c').multiplyScalar(2.1);
  const gone = new THREE.Matrix4().makeScale(0, 0, 0);
  const was = footprint();
  const feet = new THREE.Vector3();
  const lit = new Float32Array(HOURS);

  return {
    group,
    show(cue: Cue, owner: Owner, street: Street) {
      const { time } = cue;
      const site = street.find('years')!;
      const tops = treads(time);
      // Dread for the headline and daylight for the punchline.
      turn.turn.value = ease(time, ON.week, 0.7);
      turn.ember.value = 1.2 + 0.6 * cue.kick;

      lit.fill(0);
      for (let n = 0; n < STEPS; n++) {
        const age = (n / STEPS) * FADE;
        const at = n ? owner.trail.when(time - age, was)?.at : owner.at;
        if (!at) continue;
        local(site, feet.copy(at));
        const i = Math.floor((STAIR.front - feet.z) / STAIR.run);
        if (i < 0 || i >= HOURS || Math.abs(feet.x) > STAIR.half || feet.y < tops[i] - 0.5 || feet.y > tops[i] + 0.35) continue;
        lit[i] = max(lit[i], 1 - age / FADE);
      }

      let wing = 0;
      let kept = 0;
      // What is left of the week adds up to one number.
      const sum = time > ON.fifteen + 0.45;
      for (let i = 0; i < HOURS; i++) {
        const day = Math.floor(i / STAIR.hours);
        const hour = i % STAIR.hours;
        const z = STAIR.front - (i + 0.5) * STAIR.run;
        const { late, side, spin } = flights[i];
        const top = tops[i];
        const up = ease(time, ON.stair + day * BEAT - 0.12, 0.42);
        blocks.setMatrixAt(i, place.makeTranslation(0, up > 0 ? top : -1, z));
        const goes = hour >= STAIR.kept;
        const away = goes ? after(time, leaves(day, hour), 3.4) : 0;
        const flying = clamp01(away * 6);
        const beat = cos(time * 15 + late * 9);
        euler.set(spin * 0.5 * flying, spin * away * 3, side * 0.5 * flying);
        place
          .makeRotationFromEuler(euler)
          .setPosition(side * away * 30, (up > 0 ? top : -1) + away * away * 46 + away * 9 + beat * 0.18 * flying, z + (late - 0.6) * away * 30)
          .scale(size.set(1 - 0.55 * flying, 1, 1));
        slabs.setMatrixAt(i, place);
        lights.setMatrixAt(i, sum && !goes ? gone : place);
        // The kept hours run a light up the flight on every beat once the week is theirs.
        const chase = goes ? 0 : 0.7 * exp01(cue.beat - i / HOURS) * ease(time, ON.weeks, 0.4);
        glow.copy(cold).lerp(warm, clamp01(max(lit[i], chase, 0.5 * turn.turn.value)));
        lights.setColorAt(i, glow);
        if (!goes) {
          fifteen.setMatrixAt(kept, sum ? place : gone);
          fifteen.setColorAt(kept++, glow);
        }
        if (!goes) continue;
        for (const s of [0, 1]) {
          flap.makeRotationFromEuler(euler.set(0, s ? PI : 0, (beat * 0.75 + 0.15) * flying - 1.2 * (1 - flying)));
          flap.scale(size.setScalar(max(0.001, 0.62 * pop(flying)))).setPosition(s ? -STAIR.half * 0.45 : STAIR.half * 0.45, 0, 0);
          wings.setMatrixAt(wing++, flap.premultiply(place));
        }
      }
      for (const mesh of [blocks, slabs, lights, fifteen, wings]) mesh.instanceMatrix.needsUpdate = true;
      for (const mesh of [lights, fifteen]) mesh.instanceColor!.needsUpdate = true;
      wings.visible = time > ON.fifteen - 0.1;

      for (const [day, pair] of steles.entries()) {
        const middle = (day + 0.5) * STAIR.hours;
        const top = tops[Math.floor(middle)];
        const up = pop(after(time, ON.stair + day * BEAT - 0.05, 0.4));
        for (const { side, stele } of pair) {
          stele.position.set(side * (STAIR.half + 1.5), top - 2 * (1 - up) + 0.75, STAIR.front - middle * STAIR.run);
          stele.rotation.set(0, 0, 0.03 * side * sin(cue.beat * PI) * turn.turn.value);
          stele.visible = up > 0;
        }
      }
      for (const [day, puff] of puffs.entries()) puff.set(time - ON.stair - day * BEAT - 0.2);
    },
  };
}
/** 1 on the whole beat, gone a third of a beat later. */
const exp01 = (beat: number) => Math.exp(-(beat - Math.floor(beat)) * 7);
