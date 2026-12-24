import * as THREE from 'three';
import { lens, look, type MakeAct } from '../act';
import { makeBalloons } from '../paper/balloons';
import { CIPHER, PLAIN } from '../paper/enigma';
import { CLOUDS, type FormName, WEEK } from '../paper/forms';
import { lettering } from '../paper/glyphs';
import { lightChunk, skyChunk } from '../paper/light';
import { makeSheet } from '../paper/sheet';
import { type Cue, ramp, sung, timeOfBar } from '../score';

const PROTEINS = 'Proteins folded';
const ENIGMA = 'Old Enigma';
const TUTOR = 'Every kid';
const NUMBER = 'Forty-two';
const DAYS = 'Monday, Tuesday';
const EVER = 'Ever after';

/** When each fold begins and lands. Every one lands on the word that names it. */
type Fold = { to: FormName; start: number; land: number; sweep: readonly [number, number, number]; spread: number; lift: number };
const landed = (time: number, length = 0.42) => ({ start: time - length, land: time });
const FOLDS: readonly Fold[] = [
  { to: 'protein', ...landed(sung(PROTEINS, 'folded') + 0.1, 0.72), sweep: [1, 0, 0], spread: 1.1, lift: 0.35 },
  { to: 'laundry', ...landed(sung(PROTEINS, 'folded', 0) + 1.16, 0.56), sweep: [1, 0, 0], spread: 0.5, lift: 1 },
  { to: 'rotor', ...landed(sung(ENIGMA, 'Enigma') + 0.24, 0.56), sweep: [1, 0, 0], spread: 0.5, lift: 1 },
  { to: 'shut', ...landed(sung(TUTOR, 'Every') + 0.08, 0.32), sweep: [0, 0, 1], spread: 0.4, lift: 0.8 },
  { to: 'book', start: sung(TUTOR, 'kid') - 0.12, land: sung(TUTOR, 'patient') + 0.1, sweep: [0, 0, 0], spread: 0, lift: 0 },
  { to: 'fortyTwo', ...landed(sung(NUMBER, 'Forty-two') + 0.18, 0.5), sweep: [1, 0, 0], spread: 0.5, lift: 1 },
  { to: 'week', ...landed(sung(DAYS, 'Monday') + 0.08, 0.48), sweep: [1, 0, 0], spread: 0.6, lift: 0.8 },
  { to: 'clouds', start: sung(EVER, 'Ever') - 0.02, land: sung(EVER, 'work') + 0.35, sweep: [0, 0, 1], spread: 0.35, lift: 0 },
];
/** The accordion closes from the left: Monday with Tuesday, then midweek, then into the weekend. */
const SHUTTING = [sung(DAYS, 'Tuesday') + 0.08, sung(DAYS, 'then') + 0.1, sung(DAYS, "it's") + 0.08];
/** On the last word the sun goes, and the camera climbs into the bridge's night. */
const DUSK = { from: sung(EVER, 'over') - 0.15, to: timeOfBar(90) - 0.25 } as const;
const NOTHING = sung(DAYS, 'over') + 0.12;

type Shot = { eye: readonly [number, number, number]; at: readonly [number, number, number]; fov: number };
const SHOTS: Record<FormName, Shot> = {
  chain: { eye: [0.15, 1.7, 7.4], at: [0.15, 1.35, 0], fov: 39 },
  protein: { eye: [0.45, 2.4, 7], at: [0.4, 2.02, 0], fov: 37 },
  laundry: { eye: [0.42, 4.5, 3.8], at: [0.42, 0.05, 0.16], fov: 34 },
  rotor: { eye: [1.8, 1.8, 8.9], at: [2.22, 1.2, 0], fov: 38.5 },
  shut: { eye: [0.3, 3, 5.4], at: [0.3, 0.85, 0], fov: 36 },
  book: { eye: [0.25, 2.6, 5.2], at: [0.25, 0.76, 0], fov: 36 },
  fortyTwo: { eye: [-0.2, 1.3, 6.8], at: [0.25, 1.48, 0], fov: 36 },
  week: { eye: [0.15, 1.3, 6.9], at: [0.15, 0.6, 0], fov: 38 },
  clouds: { eye: [CLOUDS.eye.x, CLOUDS.eye.y, CLOUDS.eye.z], at: [0, 1.2, -10], fov: 50 },
};
const { lerp } = THREE.MathUtils;

export const breakdown: MakeAct = async (kit) => {
  const scene = new THREE.Scene();
  const letters = await lettering();
  const sheet = await makeSheet(letters);
  const { uniforms } = sheet;
  const balloons = makeBalloons(uniforms.uOpen, uniforms.uNight);
  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(60, 48).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      vertexShader: 'varying vec3 vWorld; void main() { vWorld = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
varying vec3 vWorld;
${lightChunk}
${skyChunk}
void main() {
  vec3 dir = normalize(vWorld - cameraPosition);
  vec2 sun = sunlight(vWorld, vec3(0, 1, 0));
  float open = openSky(vWorld, vec3(0, 1, 0));
  float pool = exp(-dot(vWorld.xz - vec2(-1.0, 0.5), vWorld.xz - vec2(-1.0, 0.5)) * 0.018);
  vec3 lit = vec3(0.250, 0.520, 0.640);
  vec3 shade = vec3(0.080, 0.130, 0.270);
  vec3 horizon = sky(normalize(vec3(dir.x, 0.0, dir.z)));
  lit = mix(horizon, lit, pool);
  vec3 c = mix(shade, lit, sun.x) * mix(0.42, 1.0, open);
  gl_FragColor = vec4(c, 1.0 - uOpen);
}`,
    }),
  );
  const backdrop = new THREE.Mesh(
    new THREE.SphereGeometry(3500, 32, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms,
      vertexShader: 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0); }',
      fragmentShader: `varying vec3 vDir;\n${skyChunk}\nvoid main() { gl_FragColor = vec4(sky(normalize(vDir)), 1.0); }`,
    }),
  );
  backdrop.renderOrder = -2;
  ground.renderOrder = -1;
  for (const mesh of [ground, backdrop]) mesh.frustumCulled = false;
  scene.add(backdrop, ground, sheet.mesh, balloons.mesh);

  const pose = new THREE.Matrix4();
  const spin = new THREE.Matrix4();
  const shift = new THREE.Matrix4();
  const grade = look({ bloom: 0.45, bloomThreshold: 1.05, vignette: 0.32, saturation: 1.06, grain: 0.03 });

  /** Which fold is under way or last landed. */
  const current = (time: number) => {
    let i = 0;
    while (i < FOLDS.length - 1 && time >= FOLDS[i + 1].start) i++;
    const fold = FOLDS[i];
    return { i, fold, from: i ? FOLDS[i - 1].to : ('chain' as const), k: THREE.MathUtils.clamp((time - fold.start) / (fold.land - fold.start), 0, 1) };
  };
  const shutting = (time: number) => SHUTTING.map((at) => ramp(time, at - 0.13, at + 0.13));

  function hangWeek(time: number) {
    const shut = shutting(time);
    // The last cell never moves; the others are hung from it, right to left.
    let x = (WEEK.wide * 7) / 2;
    let z = 0;
    let heading = 0;
    const pivot = x - WEEK.wide;
    for (let day = 6; day >= 0; day--) {
      if (day < 6) {
        const f = shut[Math.floor(day / 2)];
        const sway = 0.2 * (1 - f);
        heading = day % 2 ? lerp(sway, Math.PI * 0.99, f) : lerp(-sway, 0, f);
      }
      x -= Math.cos(heading) * WEEK.wide;
      z -= Math.sin(heading) * WEEK.wide;
      pose.makeRotationY(-heading).setPosition(x, 0.02, z - (6 - day) * 0.004);
      const left = 1 - ramp(time, NOTHING - 0.1, NOTHING + 0.16);
      if (left < 1)
        pose
          .premultiply(shift.makeTranslation(-pivot, 0, 0))
          .premultiply(spin.makeScale(Math.max(0.02, left), 1, 1))
          .premultiply(shift.makeTranslation(pivot, 0, 0));
      sheet.hang('week', day, pose);
    }
  }

  function dress(cue: Cue) {
    const { time, soft } = cue;
    const lamps = ramp(time, sung(ENIGMA, 'Enigma') + 0.2, sung(ENIGMA, 'decoded'));
    uniforms.uLamps.value = Math.floor(lamps * 26.99);
    const solve = sung(ENIGMA, 'codes') - 0.05;
    for (let n = 0; n < PLAIN.length; n++) {
      const settled = lerp(solve, sung(ENIGMA, 'decoded') + 0.06, (n + 1) / PLAIN.length);
      const k = ramp(time, settled - 0.34, settled);
      const from = CIPHER.charCodeAt(n) - 65;
      const to = PLAIN.charCodeAt(n) - 65;
      const steps = ((to - from + 26) % 26) + (soft ? 0 : 26);
      uniforms.uTape.value[n] = k >= 1 ? to : from + steps * k;
      uniforms.uGlow.value[n] = 0.55 * ramp(time, settled - 0.05, settled + 0.08);
    }
    uniforms.uBars.value = ramp(time, sung(NUMBER, 'from'), sung(NUMBER, 'computer') + 0.15);
  }

  return {
    id: 'breakdown',
    scene,
    look: grade,
    update(cue) {
      const { time, soft } = cue;
      const { i, fold, from, k } = current(time);
      sheet.turn(from, fold.to, k);
      uniforms.uSweep.value.fromArray(fold.sweep);
      uniforms.uSpread.value = fold.spread;
      uniforms.uLift.value = soft ? fold.lift * 0.4 : fold.lift;
      const toSky = fold.to === 'clouds' ? k : 0;
      uniforms.uOpen.value = ramp(toSky, 0.05, 0.7);
      uniforms.uNight.value = ramp(time, DUSK.from, DUSK.to);
      uniforms.uCloud.value = ramp(toSky, 0.1, 0.75);
      uniforms.uShade.value = 1 - ramp(toSky, 0, 0.3);
      uniforms.uDent.value = fold.to === 'clouds' || fold.to === 'book' ? 0 : cue.clap * 0.035;
      uniforms.uCrease.value = 0.16 + 0.02 * i + 0.9 * cue.clap;
      if (i <= 1) {
        const about = soft ? 0 : (time - FOLDS[0].land) * 0.42;
        sheet.hang('protein', 0, pose.makeRotationY(about));
      }
      hangWeek(time);
      dress(cue);
      balloons.update(ramp(time, sung(EVER, 'after') - 0.1, timeOfBar(90) - 0.4), time - sung(EVER, 'Ever'), soft);
      backdrop.position.set(0, 0, 0);
      if (uniforms.uShade.value > 0) sheet.castShadows(kit.host.renderer);
    },
    camera(cue, camera) {
      const { time, soft } = cue;
      const { fold, from, k } = current(time);
      const [a, b] = [SHOTS[from], SHOTS[fold.to]];
      const t = fold.to === 'clouds' ? ramp(k, 0, 0.9) : 1 - (1 - k) ** 3;
      const mix = (key: 'eye' | 'at', axis: 0 | 1 | 2) => lerp(a[key][axis], b[key][axis], t);
      const push = soft ? 0 : (time - fold.start) * 0.1;
      camera.position.set(mix('eye', 0), mix('eye', 1), mix('eye', 2) - (fold.to === 'clouds' ? push * 9 : push));
      let x = mix('at', 0);
      if (fold.to === 'week' || from === 'week') {
        const gone = shutting(time).reduce((sum, f) => sum + f, 0) * WEEK.wide * (fold.to === 'clouds' ? 1 - t : 1);
        x += gone;
        camera.position.x += gone;
        camera.position.z -= gone * 1.35;
      }
      const climb = soft ? 0 : ramp(time, DUSK.from, DUSK.to + 0.7);
      camera.position.y += climb * 11;
      camera.lookAt(x, mix('at', 1) + climb * 16.5, mix('at', 2) - (fold.to === 'clouds' ? push * 9 : 0));
      lens(camera, lerp(a.fov, b.fov, t));
    },
    dispose() {
      sheet.dispose();
      balloons.dispose();
      letters.dispose();
      for (const mesh of [ground, backdrop]) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
      scene.clear();
    },
  };
};
