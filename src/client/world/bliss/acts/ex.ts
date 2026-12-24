import * as THREE from 'three';
import { lens, look, type MakeAct, release } from '../act';
import { buildCity, buildNight } from '../ex/night';
import { buildRocket } from '../ex/rocket';
import { buildRoof, SEAT } from '../ex/roof';
import { buildSmoke } from '../ex/smoke';
import { reflections } from '../ex/solids';
import { type Cue, ramp, sung, timeOfBar, timeOfBeat } from '../score';

const ROCKET = 'Then a rocket';
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const { lerp, clamp } = THREE.MathUtils;

const PAIR = { him: v(-0.5, 0, 0.06), ex: v(0.44, 1.66, 0.0), scale: 1.9 } as const;
const PAD = v(4.1, 0, -0.9);
const HEART = { at: v(13, 25, -52), size: 13 } as const;

export const ex: MakeAct = ({ host, performer, ex: arrow }) => {
  const scene = new THREE.Scene();
  const night = buildNight();
  const city = buildCity(night);
  const roof = buildRoof(night);
  const rocket = buildRocket();
  rocket.group.position.copy(PAD);
  rocket.group.rotation.y = -0.62;
  const smoke = buildSmoke(night, { pad: PAD, heart: HEART.at, size: HEART.size, facing: v(-0.2, -0.28, 1).normalize() });
  const environment = reflections(host.renderer, {
    sky: '#16307c',
    ground: '#0a1433',
    lamps: [
      { colour: '#bfe0ff', power: 3.2, at: [-9, 9, 5], size: 7 },
      { colour: '#ffdf9a', power: 1.6, at: [10, -1, -8], size: 6 },
      { colour: '#9fd0ff', power: 2, at: [6, 12, -6], size: 5 },
    ],
  });
  scene.environment = environment.texture;
  const moon = new THREE.DirectionalLight('#a9c6ff', 2.1);
  moon.position.set(-7, 9, 3);
  const fill = new THREE.HemisphereLight('#3f66cf', '#101c48', 0.85);
  const jetLight = new THREE.PointLight('#ffe3c0', 0, 60, 1.6);
  scene.add(night.dome, city.mesh, roof.group, rocket.group, smoke.mesh, moon, fill, jetLight);
  const grade = look({ bloom: 0.75, bloomThreshold: 0.8, vignette: 0.34, saturation: 1.12, exposure: 1.12 });

  const bars = [9, 10, 11, 12].map(timeOfBar);
  const beat = (bar: number, count: number) => timeOfBeat((bar - 1) * 4 + count);
  const land = beat(11, 1);
  const boards = sung(ROCKET, 'took');
  const lift = sung(ROCKET, 'him') + 0.16;
  const heartOn = bars[3];
  const heartOff = beat(12, 1);
  const bow = sung(ROCKET, 'alright') - 0.04;

  const jet = v(0, 0, 0);
  const eye = v(0, 0, 0);
  const aim = v(0, 0, 0);
  const door = v(0, 0, 0);
  const gaze = v(0, 0, 0);
  const arm = Array.from({ length: 5 }, () => v(0, 0, 0));
  const shotOf = (time: number) => (time < bars[1] ? 0 : time < bars[2] ? 1 : time < bars[3] ? 2 : 3);

  /** Metres above the roof, and the speed there. */
  function flight(time: number) {
    if (time < land) {
      const s = Math.max(0, (land - time) / 1.15);
      return { height: 46 * s ** 2.2, speed: -88 * s ** 1.2, thrust: ramp(time, land - 1.3, land - 0.9) * (1 - ramp(time, land - 0.02, land + 0.12)) };
    }
    if (time < lift) return { height: 0, speed: 0, thrust: 0 };
    const s = time - lift;
    return { height: 92 * s ** 2.1, speed: 190 * s, thrust: ramp(time, lift - 0.05, lift + 0.08) };
  }

  /** Off the seat, one bounce on the roof, up and in through the door. */
  function hop(time: number, target: THREE.Vector3) {
    const start = land + 0.1;
    const k = clamp((time - start) / (boards + 0.12 - start), 0, 1);
    rocket.doorway(door);
    door.y += 0.55;
    target.copy(PAIR.ex).lerp(door, k);
    const f = (k * 2) % 1;
    target.y += k > 0 && k < 1 ? Math.sin(Math.PI * f) * (k < 0.5 ? 0.8 : 1.15) : 0;
    return { k, stretch: k > 0 && k < 1 ? 1 + 0.26 * Math.cos(f * Math.PI * 2 + Math.PI) * -1 : 1, inside: ramp(time, boards + 0.02, boards + 0.16) };
  }

  return {
    id: 'ex',
    scene,
    look: grade,
    update(cue: Cue) {
      const { time, soft } = cue;
      scene.add(performer.group, arrow.group);
      const shot = shotOf(time);
      const { height, speed, thrust } = flight(time);
      const near = clamp(1 - height / 46, 0, 1);

      const scroll = Math.floor(cue.beat * 2) + ramp(cue.beat * 2 - Math.floor(cue.beat * 2), 0, 0.45);
      night.uniforms.uScroll.value = soft ? cue.beat : scroll;
      night.uniforms.uSkyGain.value = 1.5 + 0.25 * cue.mid;
      city.uniforms.uBeat.value = Math.floor(cue.beat);
      city.uniforms.uKick.value = soft ? 0.4 : Math.max(cue.kick, 0.12);
      roof.screen.uType.value = (cue.beat * 0.5) % 1;
      roof.glow.intensity = 1.25 + 0.15 * cue.kick;

      rocket.update({
        height,
        speed,
        door: ramp(time, land + 0.14, land + 0.34) * (1 - ramp(time, boards + 0.16, boards + 0.32)),
        thrust,
        squash: 1 - (soft ? 0.04 : 0.15) * Math.exp(-(time - land) * 7) * Math.cos((time - land) * 17) * Number(time >= land),
        time,
      });
      rocket.group.visible = height < 400;
      jet.set(PAD.x, height + 0.2, PAD.z);
      const flash = thrust * (time < land ? near : Math.exp(-(time - lift) * 1.3));
      night.uniforms.uFlash.value.setRGB(0.1, 0.12, 0.2).multiplyScalar(flash * 0.5);
      city.uniforms.uFlash.value.setRGB(1, 0.86, 0.72).multiplyScalar(flash * 0.7);
      jetLight.position.copy(jet).setY(Math.max(1.4, height));
      jetLight.intensity = thrust * (90 + 2 * Math.min(height, 40) ** 1.7);
      moon.color.set(shot === 2 ? '#eef3ff' : '#a9c6ff');
      moon.intensity = shot === 2 ? 3 : 2;
      roof.wet.uJet.value.set(jet.x, Math.max(0.6, height), jet.z, thrust * 0.6);

      const alone = ramp(time, bars[2] - 0.05, bars[2]);
      performer.group.scale.setScalar(1);
      performer.group.position.copy(PAIR.him).setY(SEAT * alone);
      performer.group.rotation.set(0, shot < 2 ? Math.PI : shot === 2 ? 1.9 : -0.12, 0);
      if (shot === 1 && time > sung(ROCKET, 'Then') - 0.1) gaze.set(2.5, 9, -4);
      else if (shot === 2) gaze.copy(time < lift ? door.set(PAD.x, 2.4, PAD.z) : jet);
      else if (shot === 3) gaze.set(0.3, lerp(0.2, 1.5, ramp(time, bow - 0.1, bow + 0.3)), 4);
      else gaze.set(0, shot === 1 ? 1.75 : 0.8, shot === 1 ? -2.6 : -1);
      const rain = ramp(time, sung(ROCKET, 'And'), heartOn + 0.1) * (1 - ramp(time, bow, bow + 0.3));
      performer.update(cue, {
        move: shot < 2 ? 'type' : 'sit',
        was: 'type',
        blend: alone,
        energy: shot < 2 ? 0.6 : 0.3,
        sing: shot < 2,
        gaze,
        night: 1 - 0.85 * ramp(time, bow, bow + 0.25),
        storm: rain,
        rainbow: ramp(time, bow - 0.12, bow + 0.04),
        sun: ramp(time, bow, bow + 0.25),
        room: shot === 1 ? 0.75 : shot === 2 ? 0.5 : 0.34,
        glow: shot === 1 ? 0.5 : 0.16,
      });

      const { k, stretch, inside } = hop(time, arrow.group.position);
      const looks = shot === 1 ? ramp(time, sung(ROCKET, 'Then') - 0.04, sung(ROCKET, 'rocket')) : 0;
      arrow.group.visible = inside < 1;
      arrow.group.scale.setScalar(PAIR.scale * (1 - 0.8 * inside));
      arrow.group.rotation.set(0, 0, lerp(lerp(-0.92, -0.45, looks), -0.8, k));
      const { center } = performer.globe;
      const reach = [v(0.5, -0.72, 0.2), v(0.25, -0.52, 0.27), v(-0.08, -0.45, 0.27), v(-0.3, -0.46, 0.12), v(-0.32, -0.62, -0.08)];
      arm.forEach((p, i) => p.copy(center).add(reach[i]));
      const held = 1 - looks;
      arrow.update(cue, {
        mood: k > 0 || looks > 0.5 ? 'hover' : 'swoon',
        was: 'swoon',
        blend: k > 0 ? 1 : looks,
        energy: 0.55,
        press: shot < 2 ? 0.3 * cue.clap : 0,
        arm: k > 0 || held <= 0 ? undefined : { through: arm, hold: held },
        bend: { stretch, arch: k > 0 ? 0 : -0.1 * (1 - looks) },
      });
      arrow.studio.sky.set('#3b63d8');
      arrow.studio.ground.set('#0e1c4c');
      arrow.studio.key.set('#cfe6ff').multiplyScalar(0.9);
      arrow.studio.toward.set(-0.5, 0.6, -0.62).normalize();
      arrow.studio.glow.set('#3f66cf').multiplyScalar(0.35);

      const blob = roof.wet.uShade.value;
      blob[0].set(PAIR.him.x, PAIR.him.z - 0.3, 0.55, 1);
      blob[1].set(0.12, 0.05, 1.5, 0.6);
      blob[2].set(PAD.x, PAD.z, 2, near ** 6);

      if (time < land + 0.6) smoke.update({ age: Math.max(0, time - land + 0.12) * 0.7, heart: 0, loose: 0, jet: v(PAD.x, 0.6, PAD.z), power: thrust, camera: eye, time });
      else smoke.update({ age: time - lift, heart: ramp(time, heartOn - 0.36, heartOn), loose: Math.max(0, time - heartOff), jet, power: thrust * Math.exp(-(time - lift) * 0.4), camera: eye, time });
      grade.tint.setRGB(1, 1, 1);
    },
    camera(cue, camera) {
      const { time, soft } = cue;
      const shot = shotOf(time);
      const s = soft ? 0.5 : clamp((time - bars[shot]) / (bars[1] - bars[0]), 0, 1);
      const settle = 1 - (1 - s) ** 2;
      let fov = 34;
      if (shot === 0) {
        eye.set(lerp(0.7, 0.2, settle), lerp(1.05, 1.15, s), lerp(5.1, 4.0, settle));
        aim.set(0.02, lerp(1.5, 1.28, settle), 0);
        fov = 38;
      } else if (shot === 1) {
        eye.set(lerp(-0.62, -0.25, s), lerp(1.42, 1.36, s), lerp(-3.2, -2.75, s));
        aim.set(-0.02, 0.9, 0);
        fov = 36;
      } else if (shot === 2) {
        eye.set(lerp(-1.6, -1.0, s), 1.1, lerp(11.2, 10.6, s));
        aim.set(1.7, 3.1 + (soft ? 0 : 1.2 * ramp(time, lift, bars[3])), 0);
        fov = 42;
      } else {
        const { center } = performer.globe;
        eye.set(center.x + 0.54, center.y - 0.16, center.z + lerp(1.62, 1.48, s));
        aim.copy(eye).add(door.set(-0.02, 0.24, -1));
        fov = 52;
      }
      camera.position.copy(eye);
      camera.near = 0.08;
      camera.far = 3000;
      camera.lookAt(aim);
      lens(camera, fov);
    },
    standing: () => null,
    dispose() {
      performer.group.removeFromParent();
      arrow.group.removeFromParent();
      release(scene);
      environment.dispose();
    },
  };
};
