import * as THREE from 'three';
import type { Cue } from '../score';
import { clamp01, mix, painted as canvas, pop } from '../stage/kit';
import type { PaintBox } from './paint';

const { sin, cos, PI, exp, max } = Math;
const smooth = THREE.MathUtils.smoothstep;

export type RackShow = {
  /** Walks in from the left, 0 to 1. */
  arrive?: number;
  /** Card in the slot and lever down, 0 to 1. The punch is at 0.5. */
  punch?: number;
  /** Chest out, tie straight, 0 to 1. */
  proud?: number;
  /** One eye shut at whoever is looking, 0 to 1. */
  wink?: number;
  /** Both hands up in front, 0 to 1. */
  clap?: number;
  /** And together, 0 to 1. */
  meet?: number;
};

/** Four pairs of eyes on one strip of porcelain: at work, straining, delighted, and one of them shut. */
function faces() {
  return canvas(2400, 930, (c) => {
    c.fillStyle = '#fff3da';
    c.fillRect(0, 0, 2400, 930);
    c.strokeStyle = c.fillStyle = '#b4560f';
    c.lineCap = c.lineJoin = 'round';
    for (let face = 0; face < 4; face++)
      for (const side of [-1, 1]) {
        const x = face * 600 + 300 + side * 128;
        const y = 465;
        c.lineWidth = 50;
        c.beginPath();
        if (face === 0) {
          c.roundRect(x - 44, y - 150, 88, 300, 44);
          c.fill();
        } else if (face === 1) {
          c.moveTo(x + side * 56, y - 170);
          c.lineTo(x - side * 48, y);
          c.lineTo(x + side * 56, y + 170);
          c.stroke();
        } else if (face === 3 && side > 0) {
          c.moveTo(x - 82, y - 10);
          c.quadraticCurveTo(x, y + 80, x + 82, y - 10);
          c.stroke();
        } else {
          c.ellipse(x, y + 90, 74, 210, 0, PI, 0);
          c.stroke();
        }
      }
  });
}

function dialFace() {
  return canvas(1024, 1024, (c) => {
    c.fillStyle = '#fff6e2';
    c.fillRect(0, 0, 1024, 1024);
    c.translate(512, 512);
    c.fillStyle = '#2a1c22';
    for (let i = 0; i < 60; i++) {
      c.save();
      c.rotate((i / 60) * PI * 2);
      c.fillRect(i % 5 ? -3 : -8, -488, i % 5 ? 6 : 16, i % 5 ? 26 : 52);
      c.restore();
    }
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (let i = 1; i <= 12; i++) {
      const hot = i === 9 || i === 5;
      c.fillStyle = hot ? '#cf1a20' : '#2a1c22';
      c.font = `700 ${hot ? 132 : 104}px Georgia, "Times New Roman", serif`;
      c.fillText(String(i), sin((i / 12) * PI * 2) * 366, -cos((i / 12) * PI * 2) * 366 + 6);
    }
    c.fillStyle = '#8c6a4a';
    c.font = 'italic 600 46px Georgia, serif';
    c.fillText('Abundance', 0, -150);
    c.font = '600 34px Georgia, serif';
    c.fillText('TIME RECORDER', 0, 160);
  });
}

/** The computer with a nine-to-five, and the brass clock it is so pleased to punch. */
export async function buildRack(box: PaintBox) {
  const model = await box.model('abundance-rack');
  const group = new THREE.Group();
  group.name = 'NineToFive';
  const worker = new THREE.Group();
  const body = new THREE.Group();
  for (const id of ['Body', 'Tie', 'Leds', 'Face', 'ArmL', 'ArmR']) body.add(model.node(id));
  worker.add(body, model.node('LegL'), model.node('LegR'));
  const clock = new THREE.Group();
  for (const id of ['Clock', 'Dial', 'HourHand', 'MinuteHand', 'Lever']) clock.add(model.node(id));
  clock.position.set(1.15, 0, 0);
  clock.scale.setScalar(1.12);
  const lacquer = box.paint(undefined, true);
  model.part('Clock').material = lacquer;
  const strip = faces();
  strip.flipY = false;
  strip.repeat.set(1 / 4, 1);
  const face = model.part('Face', 'Face');
  face.material = new THREE.MeshStandardMaterial({ map: strip, roughness: 0.25, envMap: box.room.texture, envMapIntensity: 0.5, emissive: '#fff', emissiveMap: strip, emissiveIntensity: 0.5 });
  const dial = model.part('Dial', 'Dial');
  const numerals = dialFace();
  numerals.flipY = false;
  dial.material = new THREE.MeshStandardMaterial({ map: numerals, roughness: 0.5, emissive: '#fff', emissiveIntensity: 0.12 });
  const beat = { value: 0 };
  const lamps = new THREE.MeshBasicMaterial({ color: '#fff' });
  lamps.onBeforeCompile = (shader) => {
    shader.uniforms.uBeat = beat;
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform float uBeat; varying vec3 vLed;').replace(
      '#include <project_vertex>',
      `vec2 cell = floor(position.xy * vec2(33.0, 27.0));
      float seed = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
      float on = step(0.4, fract(seed * 7.0 + floor(uBeat * 4.0 + seed) * 0.37));
      vLed = (seed > 0.7 ? vec3(2.8, 1.0, 0.14) : vec3(0.3, 2.3, 1.1)) * (0.12 + on);
      #include <project_vertex>`,
    );
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vLed;').replace('#include <color_fragment>', 'diffuseColor.rgb = vLed;');
  };
  lamps.customProgramCacheKey = () => 'wp-rack-led';
  model.part('Leds', 'Led').material = lamps;
  const card = model.node('Card');
  const print = new THREE.Mesh(
    new THREE.PlaneGeometry(0.145, 0.32).translate(0, 0.09, 0.0045),
    new THREE.MeshStandardMaterial({
      metalness: 0.7,
      roughness: 0.35,
      envMap: box.room.texture,
      map: canvas(464, 1024, (c) => {
        c.fillStyle = '#e8b95a';
        c.fillRect(0, 0, 464, 1024);
        c.fillStyle = '#4a2a12';
        c.font = '800 66px "Helvetica Neue", Arial, sans-serif';
        c.fillText('TIME CARD', 34, 100);
        c.font = '700 48px "Helvetica Neue", Arial, sans-serif';
        c.fillText('COMPUTER', 34, 172);
        c.lineWidth = 5;
        c.strokeStyle = '#4a2a12';
        for (let i = 0; i < 6; i++) c.strokeRect(34, 230 + i * 118, 396, 118);
        for (const [i, d] of ['MON', 'TUE', 'WED', 'THU', 'FRI'].entries()) {
          c.fillText(d, 52, 308 + i * 118);
          c.fillText('9–5', 250, 308 + i * 118);
        }
        c.fillText('YOU: OFF', 52, 898);
      }),
    }),
  );
  card.add(print);
  const hand = model.node('ForeR');
  const grip = new THREE.Group();
  grip.position.set(0, -0.31 - 0.13, 0.02);
  hand.add(grip);
  grip.add(card);
  group.add(worker, clock);
  const spark = new THREE.PointLight('#ffe0a0', 0, 4, 1.6);
  spark.position.set(1.1, 1.5, 0.9);
  group.add(spark);
  const arms = { L: model.node('ArmL'), R: model.node('ArmR'), foreL: model.node('ForeL'), foreR: hand };
  for (const arm of Object.values(arms)) arm.rotation.order = 'YXZ';

  return {
    group,
    pose(k: number, cue: Cue, show: RackShow = {}) {
      group.visible = k > 0;
      group.scale.setScalar(max(0.001, pop(clamp01(k))));
      const arrive = show.arrive ?? 1;
      const punch = show.punch ?? 1;
      const proud = show.proud ?? 1;
      beat.value = cue.beat;
      const walking = arrive > 0 && arrive < 1 ? 1 : 0;
      // Two steps to a beat, with the waddle of something that weighs 300 kilos.
      const step = sin(cue.beat * PI * 2);
      worker.position.set(mix(-3.4, -0.15, arrive), 0, 0.32);
      worker.rotation.y = mix(1.0, mix(0.5, 0.12, smooth(proud, 0, 0.5)), smooth(arrive, 0.75, 1));
      body.position.y = 0.05 * walking * Math.abs(step) + 0.05 * smooth(proud, 0, 0.4) + 0.025 * proud * exp(-4 * cue.phase);
      const down = smooth(punch, 0.3, 0.5) * (1 - smooth(punch, 0.6, 0.85));
      body.rotation.set(-0.1 * smooth(proud, 0, 0.5) + 0.1 * down, 0, 0.07 * walking * step + 0.03 * sin(cue.beat * PI) * proud + 0.13 * (show.wink ?? 0));
      for (const [i, id] of ['LegL', 'LegR'].entries()) {
        const leg = model.node(id);
        const lift = walking * max(0, (i ? 1 : -1) * step);
        leg.position.y = 0.32 + 0.11 * lift;
        leg.rotation.x = -0.5 * lift;
      }
      const reach = smooth(punch, 0, 0.3) * (1 - smooth(punch, 0.72, 1));
      const wave = smooth(proud, 0.15, 0.6);
      arms.R.rotation.set(mix(mix(-0.25 + 0.3 * walking * step, -1.02, reach), -2.55, wave), mix(0.35 * reach, 0, wave), mix(0.12, 0.3, wave));
      arms.foreR.rotation.set(mix(mix(-1.2, -0.75, reach) + 0.42 * down, -0.35 - 0.2 * exp(-4 * cue.phase), wave), 0, 0.12 * wave * sin(cue.beat * PI));
      // The other hand straightens the tie.
      arms.L.rotation.set(mix(-0.2 - 0.3 * walking * step, -0.62, smooth(proud, 0, 0.35)), 0, mix(-0.12, 0.05, proud));
      arms.foreL.rotation.set(mix(-0.35, -1.72, smooth(proud, 0, 0.35)), 0, mix(0, 0.72, smooth(proud, 0, 0.35)));
      const up = clamp01(show.clap ?? 0);
      if (up > 0) {
        const meet = clamp01(show.meet ?? 0);
        for (const [side, arm, fore] of [
          [1, arms.L, arms.foreL],
          [-1, arms.R, arms.foreR],
        ] as const) {
          arm.rotation.set(mix(arm.rotation.x, -1.45, up), mix(arm.rotation.y, 0, up), mix(arm.rotation.z, side * mix(-0.5, 0.3, meet), up));
          fore.rotation.set(mix(fore.rotation.x, -0.6, up), 0, mix(fore.rotation.z, side * mix(0, 0.6, meet), up));
        }
      }
      grip.rotation.set(mix(1.45, 2.3, reach) * (1 - wave) + 3.0 * wave, 0, 0);
      model.node('Tie').rotation.set(0.05 * walking * step + 0.06 * proud, 0, 0.1 * walking * step + 0.04 * sin(cue.beat * PI * 2) * smooth(proud, 0, 0.3) * (1 - smooth(proud, 0.3, 0.6)));
      strip.offset.x = ((show.wink ?? 0) > 0.5 ? 3 : proud > 0.05 ? 2 : punch > 0.25 && punch < 0.62 ? 1 : 0) / 4;
      model.node('Lever').rotation.x = 0.95 * down;
      const past = clamp01((punch - 0.5) * 6);
      // Hands tick up to nine exactly as the card goes in, and stay there: it loves its job.
      const minutes = -6 + 6 * past;
      model.node('MinuteHand').rotation.z = -(minutes / 60) * PI * 2;
      model.node('HourHand').rotation.z = -((9 + minutes / 60) / 12) * PI * 2;
      const ding = punch > 0.5 ? exp(-(punch - 0.5) * 9) : 0;
      clock.rotation.z = 0.022 * sin(punch * 90) * ding;
      clock.position.y = -0.02 * down;
      spark.intensity = 12 * ding * (cue.soft ? 0.3 : 1);
    },
    dispose: () => undefined,
  };
}
export type Rack = Awaited<ReturnType<typeof buildRack>>;
