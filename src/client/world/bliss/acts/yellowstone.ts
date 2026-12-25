import * as THREE from 'three';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import type { Handle, Spot } from '../../concert/act';
import { bearing, type Owner } from '../../concert/owner';
import type { Solid, Venue } from '../../concert/venue';
import { look, release, type MakeAct } from '../act';
import { buildStar, inHand, STAR } from '../city/star';
import { loadParts } from '../desk/kit';
import { buildSpring, GLASS_FACE, GRID, PICTURE } from '../desk/spring';
import { noiseTexture } from '../performer/globe';
import { ramp } from '../score';
import { buildBreath, buildPicture, buildSteam } from '../yellow/picture';
import { buildRoom, FURNITURE, ONTO } from '../yellow/room';
import {
  arrived,
  comesOut,
  coming,
  CUSHION,
  DOOR,
  flies,
  FLOOR,
  frame,
  type Frame,
  grown,
  hears,
  held,
  invited,
  landed,
  meets,
  MONITOR,
  PATS,
  perched,
  reach,
  reaching,
  SEAT,
  seated,
  settled,
  SHELL,
  shuffled,
  sits,
  sitting,
  SIZE,
  slack,
  SPRING,
  stirs,
  T,
  thrown,
  wet,
} from '../yellow/way';

const { lerp } = THREE.MathUtils;
/** Half a pixel of the big picture makes one cube of the hand. */
const CUBE = SPRING.wide / GRID[0] / 2;
const BLUE = new THREE.Color('#6fc4ff');
const FIRE = new THREE.Color('#ffb066');
/** Before this it is glass for the owner too. */
const OPENS = T.touch + 0.3;

export const yellowstone: MakeAct = async ({ host, performer, soft }) => {
  // Every call makes its tables again and drops the old ones without freeing them.
  if (!('LTC_FLOAT_1' in THREE.UniformsLib)) RectAreaLightUniformsLib.init();
  const world = new THREE.Scene();
  world.background = new THREE.Color('#010205');
  const grain = noiseTexture();
  const parts = await loadParts();
  const spring = buildSpring(host.renderer, grain);
  const { uniforms } = spring;
  const glass = { value: new THREE.Vector4(MONITOR.wide, MONITOR.wide * 0.75, MONITOR.y, MONITOR.z) };
  const room = buildRoom(uniforms, glass);
  const walls = new THREE.Box3(new THREE.Vector3(SHELL.left, 0, SHELL.front), new THREE.Vector3(SHELL.right, SHELL.top, SHELL.back));
  const picture = buildPicture(uniforms, glass);
  const steam = buildSteam(uniforms, glass);
  const breath = buildBreath(grain);

  const monitor = new THREE.Group();
  const casing = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35 });
  // The lip round the glass is the only part of the monitor the picture can light.
  casing.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, { glass });
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vAt;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvAt = (modelMatrix * vec4(position, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vAt;\n${ONTO}\n${PICTURE}`).replace(
      '#include <emissivemap_fragment>',
      /* glsl */ `
      vec2 uv = vec2(vAt.x / glass.x, (vAt.y - glass.z) / glass.y) + 0.5;
      vec2 near = clamp(uv, 0.03, 0.97);
      float away = length((uv - near) * glass.xy);
      vec3 n = inverseTransformDirection(normal, viewMatrix);
      vec3 inward = normalize(vec3((near - uv) * glass.xy, 0.05));
      totalEmissiveRadiance += diffuseColor.rgb * picture(near, 6.0) * 1.5 * max(0.0, dot(n, inward)) * exp(-away * 12.0) * smoothstep(-0.12, 0.02, vAt.z - glass.w);`,
    );
  };
  casing.customProgramCacheKey = () => 'bliss-casing';
  const face = new THREE.ShaderMaterial({ vertexShader: 'varying vec2 vUv; void main() { vUv = vec2(uv.x, 1.0 - uv.y); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }', fragmentShader: GLASS_FACE, uniforms });
  for (const [name, material] of [
    ['pearl', casing],
    ['gel', casing],
    ['screen', face],
  ] as const)
    monitor.add(new THREE.Mesh(parts('crt', name), material));
  monitor.scale.setScalar(SIZE);
  monitor.position.z = MONITOR.z;

  // The picture is the only lamp there is.
  const glow = new THREE.RectAreaLight(BLUE, 1, 1, 1);
  glow.rotation.y = Math.PI;
  // What comes back off the boards on whatever stands on them.
  const bounce = new THREE.HemisphereLight('#ff8a4a', '#ffb45a', 0);
  // What it keeps in its globe, to see it by from across the dark.
  const ember = new THREE.PointLight('#ff9a4a', 0, 5, 1.8);

  // The same picture again, bent round the globe.
  const lensing = new THREE.Mesh(
    new THREE.SphereGeometry(1, 64, 40),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { ...uniforms, glass },
      vertexShader: 'varying vec3 vAt, vN; void main() { vec4 p = modelMatrix * vec4(position, 1.0); vAt = p.xyz; vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * viewMatrix * p; }',
      fragmentShader: /* glsl */ `
      varying vec3 vAt, vN;
      ${ONTO}
      ${PICTURE}
      void main() {
        vec3 eye = normalize(vAt - cameraPosition);
        vec3 n = normalize(vN);
        vec3 d = reflect(eye, n);
        float fresnel = 0.20 + 0.8 * pow(1.0 - max(0.0, -dot(eye, n)), 4.0);
        vec3 hit = onto(vAt, d);
        vec2 rim = smoothstep(vec2(0.5), vec2(0.46), abs(hit.xy - 0.5));
        vec3 c = d.z < -0.001 ? picture(hit.xy, 1.5) * rim.x * rim.y * fresnel * 1.4 : vec3(0.0);
        gl_FragColor = vec4(c, 1.0);
      }`,
    }),
  );
  lensing.renderOrder = 6;
  const star = buildStar();
  world.add(star.group, room.group, picture.group, steam.mesh, breath.mesh, monitor, lensing, ember, glow, bounce);

  const grade = look({ bloom: 0.42, bloomThreshold: 1.05, saturation: 1.08, vignette: 0.42, exposure: 1, grain: 0.018 });
  const plain = look();
  const pane: Frame = { wide: 0, high: 0, y: 0, z: 0 };
  const spot = new THREE.Vector3();
  const seat = new THREE.Vector3();
  const dip = new THREE.Vector3();
  const hand = new THREE.Vector3();
  const gaze = new THREE.Vector3();
  const toward = new THREE.Vector3();
  const cold = new THREE.Color();
  const carried: Handle = { grip: 'hold', at: new THREE.Vector3(), yaw: 0, hand: 'right', works: true };
  const handle: Handle = { grip: 'push', at: new THREE.Vector3(), yaw: 0, hand: 'right', works: true };

  const friends = FLOOR.map(([x, z]): Spot => {
    const at = new THREE.Vector3(x, 0, z);
    return { at, yaw: bearing(at, spot.set(0, 0, SPRING.z)), pose: 'floor' };
  });

  const its: Solid = { x: 0, z: 0, radius: 0.32, top: 1.1 };
  const front: Solid = { x: 0, z: 0, half: [12, 5], top: 9 };
  const venue: Venue = { ground: () => 0, solids: [its, front, ...FURNITURE], pace: 0.55, jump: 0.7, far: 60 };
  /** Seconds since it heard them, or -1. */
  const since = (time: number, owner: Owner) => {
    const heard = owner.deeds.last('heard');
    return heard ? time - heard.time : -1;
  };
  /** Where the owner's hand is: in the picture, or on its way out of it to where they can look at it. */
  function glove(time: number, owner: Owner, out: THREE.Vector3): THREE.Vector3 {
    const { into, back } = reaching(owner);
    if (!back) return meets(owner, SPRING.z, 0, out) ? out : out.copy(into!.at);
    return held(owner, out).lerp(back.at, 1 - ramp(time, back.time, back.time + 0.6));
  }
  function reachIn(time: number, owner: Owner) {
    if (!meets(owner, SPRING.z, slack(time, owner), spot)) spot.set(owner.eye.x + 0.1, 0.95, SPRING.z);
    owner.deeds.note('reach', time, spot);
    host.sound('touched', 1);
  }
  function takeOut(time: number, owner: Owner) {
    owner.deeds.note('back', time, glove(time, owner, spot));
    host.sound('splash', 0.2);
  }

  return {
    id: 'yellowstone',
    scene: world,
    look: grade,
    spawn: ({ time }) => ({ at: time < T.name ? DOOR.clone() : new THREE.Vector3(0.5, 0, 2.4), yaw: 0 }),
    arrive: () => ({ at: DOOR.clone() }),
    enclosure: ({ time }) => (time < T.lit ? walls : null),
    venue({ time }, owner) {
      its.x = shuffled(since(time, owner)).x;
      front.z = lerp(MONITOR.z + 0.12, SPRING.z + 0.02, grown(time)) - 5;
      venue.lens = lerp(60, 65, sitting(time, owner) === 'down' ? ramp(time, owner.deeds.last('sit')!.time, owner.deeds.last('sit')!.time + 1.4) : 0);
      return venue;
    },
    // Between the picture and the one watching it, once they are next to it.
    focus({ time }, out, owner) {
      out.set(-0.34 * ramp(time, T.in + 2.4, T.in + 4), lerp(MONITOR.y, 1.05, grown(time)), lerp(MONITOR.z, SPRING.z, grown(time)));
      const { into } = reaching(owner);
      return into ? out.lerp(spot.set(into.at.x + 0.1, into.at.y, SPRING.z), reach(time, owner)) : out;
    },
    play({ time }, owner, dt) {
      const { deeds, body } = owner;
      if (time >= STAR.leaves && time - dt < STAR.leaves) host.sound('whoosh', 0.7);
      if (time >= T.lit && time - dt < T.lit) {
        host.sound('spark', 1);
        host.sound('chime', 0.6);
      }
      if (hears(time, owner)) deeds.note('heard', time, owner.at);
      if (sits(time, owner, !deeds.last('sit') && Boolean(deeds.last('wants')))) {
        deeds.note('sit', time, owner.at);
        host.sound('rustle', 0.6);
      }
      if (settled(time, owner) && time < T.comes) {
        const asks = body.wish.way.length();
        const sat = deeds.last('sit')!;
        // Whoever walked onto the cushion still has the key down.
        const still = (deeds.last('still')?.id ?? 0) > sat.id;
        if (!still && asks < 0.1) deeds.note('still', time, owner.at);
        const { into, back } = reaching(owner);
        // Forwards is into the picture. Any other way is up.
        const onwards = -body.wish.way.z > 0.7 * asks;
        if (still && asks > 0.5 && onwards) {
          if (time > OPENS && !into) reachIn(time, owner);
        } else if (body.wish.hop || (still && asks > 0.5)) {
          if (into && !back) takeOut(time, owner);
          deeds.note('rise', time, owner.at);
          host.sound('rustle', 0.4);
        }
      }
      if (invited(time, owner)) reachIn(time, owner);
      if (comesOut(time, owner)) takeOut(time, owner);
      if (sitting(time, owner) !== 'no') body.hold(seated(time, owner, spot));
    },
    press({ time }, owner) {
      const { deeds } = owner;
      if (time > T.comes) return true;
      if (sits(time, owner, true)) {
        deeds.note('sit', time, owner.at);
        host.sound('rustle', 0.6);
        return true;
      }
      const { into, back } = reaching(owner);
      if (into && !back) {
        takeOut(time, owner);
        return true;
      }
      if (meets(owner, frame(time, owner.eye.z, soft, pane).z, slack(time, owner), spot)) {
        if (time > OPENS) reachIn(time, owner);
        else {
          deeds.note('knock', time, spot);
          host.sound('click', 0.3);
        }
        return true;
      }
      if (!deeds.last('heard') && time > T.in) deeds.note('heard', time, owner.at);
      if (!deeds.last('sit') && !deeds.last('wants')) deeds.note('wants', time, owner.at);
      if (time > T.lit && time < T.grows + 0.6) {
        deeds.note('stir', time, stirs(owner, spot), owner.ahead);
        host.sound('drip', 0.9, spot);
      }
      return true;
    },
    prompt({ time }, owner) {
      if (time > T.comes) return null;
      const { deeds } = owner;
      if (time > T.lit + 0.2 && !deeds.last('sit') && !deeds.last('wants')) return 'Click to sit down';
      if (time < T.name + 0.4 && settled(time, owner) && !deeds.last('stir')) return 'Click to stir the light';
      if (time > T.turn && !reaching(owner).into && meets(owner, SPRING.z, slack(time, owner), spot)) return 'Click to reach in';
      return null;
    },
    grip({ time }, owner) {
      if (time < STAR.leaves + 0.08) {
        inHand(owner, time, carried.at).y -= 0.05;
        carried.yaw = owner.yaw;
        return carried;
      }
      const { into, back } = reaching(owner);
      if (!into || time > T.end - 0.3 || time < into.time + 0.08 || (back && time > back.time + 2.2)) return null;
      glove(time, owner, handle.at).z -= 0.06 * reach(time, owner);
      handle.yaw = back ? owner.yaw : 0;
      return handle;
    },
    self: ({ time }, owner) => (sitting(time, owner) === 'no' ? null : { pose: owner.at.y < -0.005 ? 'sit' : 'free', seat: perched(time, owner, seat), dust: false }),
    // Whoever turns round finds them there, in the light of the same picture.
    squad: () => friends,
    update(cue, owner) {
      const { time } = cue;
      world.add(performer.group);
      const load = arrived(time);
      const growth = grown(time);
      const over = coming(time, soft);
      const heard = since(time, owner);
      const sat = owner.deeds.last('sit');
      const { into, back } = reaching(owner);
      const lean = reach(time, owner);
      const warm = Math.max(lean, wet(time, owner));
      frame(time, owner.eye.z, soft, pane);
      glass.value.set(pane.wide, pane.high, pane.y, pane.z);
      uniforms.loaded.value = load;
      uniforms.live.value = ramp(time, T.name, T.name + 1.6) * lerp(1, 0.3, growth);
      uniforms.clock.value = time;
      uniforms.power.value = 1.2 + 0.1 * ramp(time, T.name - 0.05, T.name + 0.7);
      picture.show(growth, over);
      // Once the last pixel is round the owner there is nothing else. Nearer than this the camera already sees past its face.
      const swallowed = over > 0 && pane.z > owner.eye.z - 0.14;
      steam.uniforms.amount.value = ramp(growth, 0.45, 1) * (1 - over);
      room.moonlight(lerp(1, 0.4, load) * (1 - ramp(growth, 0.45, 0.9)));
      room.group.visible = performer.group.visible = lensing.visible = !swallowed;
      steam.mesh.visible = growth > 0.4 && !swallowed;
      monitor.visible = growth < 0.8;

      const u = room.uniforms;
      const hit = time < T.lit ? 0 : Math.exp(-(time - T.lit) * 4);
      uniforms.power.value *= 1 + 1.6 * hit;
      thrown(time, u.wave.value, u.fresh.value);
      // A breath in: all of it goes back into the glass, and then the picture comes out.
      const inhales = ramp(time, T.name + 0.4, T.grows + 0.7);
      u.wave.value.y *= 1 - inhales;
      u.wave.value.z *= 1 - 0.9 * inhales;
      u.wave.value.w *= 1 - 0.85 * inhales;
      room.ceiling.visible = inhales < 1;
      const pulse = u.wave.value.y;
      const strewn = u.wave.value.w;
      bounce.intensity = 0.9 * strewn + 0.9 * pulse;
      star.update({ time, from: T.in - 1, until: T.lit, path: (when, out) => flies(when, owner, out), shine: 1, size: 0.5, tall: host.plateHeight });
      const flying = time < T.lit ? 1 : 0;
      u.star.value.set(...star.at.toArray(), 0.55 * flying);
      const stirred = owner.deeds.log.filter(({ kind }) => kind === 'stir' || kind === 'land').slice(-4);
      u.stirred.value.forEach((ring, i) => {
        const deed = stirred[i];
        if (deed) ring.set(deed.at.x, deed.at.y, deed.at.z, time - deed.time);
        else ring.w = -1;
      });
      const level = uniforms.power.value * (0.03 + 0.97 * load);
      // The top of the picture is there first, and it is blue. The fire comes in under it.
      glow.color
        .copy(BLUE)
        .lerp(FIRE, 0.8 * Math.max(0, load * 2 - 1))
        .lerp(u.fresh.value, 0.6 * Math.min(1, pulse) * (1 - growth));
      glow.width = Math.min(pane.wide, 5);
      glow.height = Math.min(pane.high, 3.4);
      glow.position.set(0, Math.max(glow.height / 2 + 0.05, pane.y), pane.z + 0.02);
      glow.intensity = 2.5 * lerp(1, 0.55, growth) * level + 5 * strewn + 9 * pulse;

      // Once it has been heard it watches them come, until they are down next to it.
      const settles = Math.min(sat ? landed(sat) + 0.35 : Infinity, T.name - 0.9);
      const greets = heard > 0 ? ramp(heard, 0.05, 0.6) * (1 - ramp(time, settles, settles + 0.7)) : 0;
      // And once more, when it is all there: are you seeing this?
      const shares = ramp(time, T.name + 0.7, T.name + 1.2) * (1 - ramp(time, T.cant - 1.05, T.cant - 0.4));
      const minds = Math.max(greets, shares);
      const holds = ramp(time, T.turn, T.turn + 0.5);
      const yours = ramp(time, T.you - 0.05, T.you + 0.55);
      const watched = into ? ramp(time, into.time + 0.15, into.time + 0.5) * (1 - ramp(time, into.time + 1.05, into.time + 1.5)) * (1 - 0.6 * yours) : 0;
      const { x, y } = shuffled(heard);
      const { group } = performer;
      group.position.set(x, CUSHION + y, 0);
      group.rotation.set(0, Math.PI - 1.35 * minds - lerp(0.55 * holds, 1.35, yours), 0);
      group.scale.setScalar(1);
      room.cushions.its.position.set(x, y * 0.6, 0);
      room.cushions.ours.position.set(SEAT.x, 0, SEAT.z);
      const weight = sitting(time, owner) === 'no' ? 0 : ramp(Math.hypot(owner.at.x - SEAT.x, owner.at.z - SEAT.z) + owner.at.y - SEAT.y, 0.5, 0.1);
      room.cushions.ours.scale.set(1 + 0.05 * weight, 1 - 0.42 * weight, 1 + 0.05 * weight);

      const patting = heard > 0 ? ramp(heard, PATS[0] - 0.35, PATS[0]) * (1 - ramp(heard, PATS[1] + 0.12, PATS[1] + 0.5)) : 0;
      // "Look": while the last of it comes in.
      const shows = ramp(time, T.name - 1.5, T.name - 1) * (1 - ramp(time, T.name + 0.15, T.name + 0.65));
      const reaches = ramp(time, T.cant - 0.1, T.touch);
      if (shows > 0) hand.set(x + 0.36, 0.9, -0.5);
      else if (time < T.cant - 0.2) {
        hand.set(x + 0.42, 0.15 + 0.11 * Math.abs(Math.cos(((heard - PATS[0]) / (PATS[1] - PATS[0])) * Math.PI)), 0.46);
      } else {
        // On the glass, back in front of its globe, and then held out towards the water.
        const offer = ramp(time, T.can - 0.1, T.can + 0.7);
        hand.set(x + 0.3, 0.98, SPRING.z + 0.03).lerp(spot.set(x + 0.32, 0.92, 0.08), holds);
        hand.lerp(spot.set(x + 0.42, 0.86, -0.1), offer);
      }
      gaze.set(0, lerp(MONITOR.y, 1.25, growth), pane.z);
      // It sees the star go by before it sees who brought it.
      if (time < T.lit) gaze.lerp(star.at, ramp(star.at.z, 0.9, 0.1));
      gaze.lerp(owner.eye, minds);
      gaze.lerp(hand, Math.max(reaches * (1 - holds) * 0.8, holds)).lerp(owner.eye, yours);
      if (into) glove(time, owner, dip);
      gaze.lerp(dip, watched);
      performer.update(cue, {
        move: 'sit',
        energy: 0.15,
        gaze,
        room: 0.035 + 0.07 * strewn + 0.06 * pulse,
        // Enough of its own warmth to be found by in the dark, until the picture has come.
        glow: 0.1 * (1 - ramp(load, 0.3, 0.9)),
        storm: 0.55 * ramp(time, T.cant - 0.1, T.touch + 0.2) * (1 - ramp(time, T.you, T.can + 0.6)),
        sun: 0.5 * ramp(time, T.you, T.can + 0.6) + 0.5 * lean,
        touch: { hand: 'right', at: hand, amount: time < T.cant - 0.2 ? Math.max(patting, shows) : reaches, point: shows, palm: lerp(0, 0.6, holds) },
        pixels: { hand: 'right', amount: ramp(time, T.touch - 0.03, T.turn - 0.12), size: CUBE, toward: toward.set(x + 0.3, 1.5, SPRING.z) },
      });
      const { globe } = performer;
      // As the star goes by, its globe keeps some of it.
      const kept = ramp(time, T.lit - 0.3, T.lit);
      ember.position.copy(star.at).lerp(spot.copy(globe.center).setZ(globe.center.z + 0.05), kept);
      ember.intensity = lerp(2.6, 0.9 * (1 - 0.85 * load) + 1.1 * lean, kept);
      lensing.position.copy(globe.center);
      lensing.scale.setScalar(globe.radius * 1.012);

      const knock = owner.deeds.last('knock');
      const on = picture.uniforms;
      const touching = ramp(time, T.touch - 0.06, T.touch + 0.12) * (1 - ramp(time, T.turn, T.turn + 0.5));
      if (knock && knock.time > T.touch - 1.5 && touching < 0.01) on.pane.value.set(knock.at.x, knock.at.y, Math.exp(-(time - knock.time) * 2.4));
      else on.pane.value.set(hand.x, hand.y, touching);
      const wound = back ? back.at : dip;
      on.dip.value.set(wound.x, wound.y, into ? time - into.time : 0, lean * (1 - over));
      breath.uniforms.from.value.copy(dip);
      breath.uniforms.since.value = back ? time - back.time : 0;
      breath.uniforms.amount.value = wet(time, owner) * (1 - over);

      u.globe.value.copy(globe.center);
      u.body.value.set(x, 0.45, 0.02);
      u.head.value.copy(owner.eye);
      u.trunk.value.copy(owner.eye).y -= 0.55;
      u.bright.value = lerp(3, 1.5, growth);

      const close = 1 / (1 + Math.max(0, owner.eye.z - pane.z) ** 2 * 0.12);
      grade.hands.setRGB(0.05, 0.06, 0.1).lerp(cold.setRGB(0.5, 0.62, 0.85), Math.min(1, 0.5 * level) * close * (1 - growth));
      grade.hands.add(cold.copy(u.fresh.value).multiplyScalar(0.3 * strewn + 0.5 * pulse));
      grade.hands.lerp(cold.setRGB(2, 1.2, 0.55), 1 - ramp(time, STAR.leaves, STAR.leaves + 0.3));
      grade.hands.lerp(cold.setRGB(1.25, 0.92, 0.6), growth * close).lerp(cold.setRGB(1.7, 1.25, 0.75), warm);
      const flat = Math.max(ramp(over, 0.6, 1), soft ? ramp(time, T.comes, T.end) : 0);
      grade.exposure = lerp(lerp(1.5, 1, load * 0.4 + growth * 0.6), plain.exposure, flat);
      grade.bloom = lerp(0.42, plain.bloom, flat);
      grade.vignette = lerp(0.42, plain.vignette, flat);
      grade.saturation = lerp(1.08, plain.saturation, flat);
    },
    dispose() {
      performer.group.removeFromParent();
      release(world);
      spring.dispose();
      grain.dispose();
    },
  };
};
