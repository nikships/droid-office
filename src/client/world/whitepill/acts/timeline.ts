import * as THREE from 'three';
import { leadOf } from '../../../sound/concert/kinds';
import { bearing, type Owner } from '../../concert/owner';
import type { Spot } from '../../concert/act';
import type { Venue } from '../../concert/venue';
import { look, release, type MakeAct } from '../act';
import { envelope, ramp, timeOfBar, type Cue } from '../score';
import { mix, reflected } from '../stage/kit';
import { dip, frame, frameAt, GAP, GAPS, height, HOP, hopping, leaning, LENGTH, OFF, lit, metres, outward, T } from '../timeline/rail';
import { buildSparks, type Burst } from '../timeline/sparks';
import { buildTree } from '../timeline/tree';

/** How long a stumble at the end of a gap can be put right by hopping a little late. */
const CLOSE = 0.75;
/** How much of the seam out of here is over when the night comes down past their eyes. */
const SURFACES = 0.42;

/** The tree of every bad ending, and the one branch of it that turns to gold under their boots and has to be ridden to the end. */
export const timeline: MakeAct = async (kit) => {
  const { soft, host } = kit;
  const scene = new THREE.Scene();
  const tree = await buildTree(soft);
  const sparks = buildSparks(soft);
  const env = await reflected(host, { sky: '#160c1c', horizon: '#5a1c10', ground: '#c2410c', key: '#ffc070', strength: 0.5 });
  scene.environment = env.texture;
  const glow = new THREE.PointLight('#ffb050', 0, 30, 1.6);
  const embers = new THREE.HemisphereLight('#2a1c3c', '#a83210', 1.1);
  scene.add(tree.group, sparks.mesh, glow, embers);
  const giant = kit.performer.group;
  const night = timeOfBar(69);
  const grade = look({ bloom: 0.75, bloomThreshold: 0.95, saturation: 1.1, vignette: 0.34 });

  const f = frame();
  const g = frame();
  const to = new THREE.Vector3();
  const venue: Venue = { ground: () => -Infinity, edge: 'fall', gravity: 0.8, near: 0.08, far: 420 };
  const lean = ({ deeds }: Owner, time: number) => leaning(deeds.all('lean'), time);
  const hop = ({ deeds }: Owner, time: number) => hopping(time, deeds.all('hop').findLast((deed) => deed.time <= time)?.time, soft);
  const start = () => ({ at: frameAt(metres(T.start, soft), f).at.clone(), yaw: 0 });
  const seats: (Spot & { at: THREE.Vector3 })[] = Array.from({ length: 4 }, () => ({ at: new THREE.Vector3(), yaw: 0 }));
  /** Metres from the owner to each friend on the same line. */
  const PLACES = [7.5, 10.5, -4, -7];

  return {
    id: 'timeline',
    scene,
    look: grade,
    spawn: (cue) => ({ at: frameAt(metres(cue.time, soft), f).at.clone(), yaw: 0 }),
    arrive: start,
    focus: ({ time }, out) => frameAt(Math.min(LENGTH, metres(time, soft) + 16), g) && out.copy(g.at).setY(g.at.y + 1.6),
    venue(cue) {
      const riding = cue.time < T.off;
      venue.mode = riding ? 'walk' : 'fall';
      venue.tip = soft ? 0 : 0.24;
      venue.lens = mix(62, soft ? 64 : 76, ramp(cue.time, T.light, T.light + 0.8));
      return venue;
    },
    play(cue, owner, dt) {
      const { time } = cue;
      const { body, deeds } = owner;
      const was = time - dt;
      if (time >= T.off && !soft) {
        if (was < T.off) {
          host.sound('launch', 1);
          deeds.note('burst', time, owner.at, owner.velocity);
        }
        return;
      }
      const s = metres(time, soft);
      const turn = Math.sign(body.wish.right);
      if (turn !== (deeds.last('lean')?.strength ?? 0)) deeds.note('lean', time, owner.at, owner.ahead, turn);
      const last = deeds.last('hop');
      if (body.wish.jump && (!last || time - last.time > HOP + 0.04)) {
        deeds.note('hop', time, owner.at);
        host.sound('jump', 1);
      }
      frameAt(s, f);
      const l = lean(owner, time);
      to.copy(f.at).addScaledVector(f.side, outward(l));
      to.y += height(s, hop(owner, time)) - 0.2 * l * l;
      body.hold(to);

      const land = (strength: number) => {
        body.shake(0.55 * strength);
        host.sound('land', strength);
        host.sound('spark', strength);
        deeds.note('burst', time, f.at, f.ahead);
      };
      if (last && was < last.time + HOP && time >= last.time + HOP && dip(s) === 0) {
        land(0.8);
        if (GAPS.some((gap) => metres(last.time, soft) < gap && gap < s)) host.sound('chime', 0.6);
      }
      // Whoever did not hop runs into the far end of the gap, and is thrown back up onto it.
      for (const gap of GAPS) if (metres(was, soft) < gap + GAP && s >= gap + GAP && (!last || time - last.time > CLOSE)) land(1);
      const comes = T.light - leadOf('lightspeed');
      if (was < comes && time >= comes) host.sound('lightspeed', 1);
      if (was < T.light && time >= T.light) {
        host.sound('spark', 1);
        body.shake(0.8);
        deeds.note('burst', time, f.at, f.ahead);
      }
      const reached = metres(was, soft);
      for (const [i, leaf] of tree.leaves.entries()) {
        if (!leaf.touch || leaf.s < reached - 1 || leaf.s > s + 1 || l * leaf.touch < 0.55 || deeds.all('leaf').some((deed) => deed.strength === i)) continue;
        deeds.note('leaf', time, leaf.at, f.ahead, i);
        host.sound('chime', 0.8);
        host.sound('pop', 0.4);
      }
    },
    leaves({ time }, { at, velocity }) {
      if (soft) return to.copy(frameAt(metres(night, soft), f).at);
      // The end of the line is steeper and slower than wherever they are on it when the night asks.
      const off = time < T.off;
      const left = Math.max(0, night - Math.max(time, T.off));
      if (off) frameAt(LENGTH, f);
      return to
        .copy(off ? f.at : at)
        .addScaledVector(off ? f.ahead.multiplyScalar(OFF) : velocity, left)
        .setY(to.y - 9 * venue.gravity! * left * left);
    },
    /** They come up out of the crown of the tree, and the night is all there is above it. */
    gate(_cue, { eye }, progress, gate) {
      gate.normal.set(0, -1, 0);
      gate.at.copy(eye).y -= 7 * Math.tan(Math.PI * (THREE.MathUtils.clamp((0.5 * progress) / SURFACES, 0.0001, 0.9999) - 0.5));
      gate.glow.setRGB(1, 0.62, 0.25).multiplyScalar(0.8 * (1 - progress));
      gate.width = 0.5;
    },
    /** Two ahead and two behind, on the same line and over the same gaps. */
    squad(cue, owner) {
      const s = metres(cue.time, soft);
      return seats.map((seat, i) => {
        const on = s + PLACES[i];
        frameAt(THREE.MathUtils.clamp(on, 0.5, LENGTH), g);
        const sway = 0.5 * Math.sin(cue.beat * Math.PI * 0.5 + i * 1.9);
        const u = GAPS.map((gap) => Math.abs(on - gap) / (GAP + 5)).find((away) => away < 1);
        seat.at.copy(g.at).addScaledVector(g.side, 0.3 * sway);
        // There is no line yet behind where the owner sets off, and in front of them is no place to wait.
        seat.at.addScaledVector(g.ahead, Math.min(0, on - 0.5));
        seat.at.y += u === undefined ? 0 : (soft ? 0.7 : 1.9) * (1 - u * u);
        // Off the end before the owner is, and out of the way: one to each side.
        const off = Math.max(0, on - LENGTH);
        if (off) seat.at.addScaledVector(g.ahead, off * 1.6).addScaledVector(g.side, (i % 2 ? 1 : -1) * off * 0.7);
        seat.yaw = i < 2 && cue.time < T.light ? bearing(seat.at, owner.at) : Math.atan2(-g.ahead.x, -g.ahead.z) + 0.5 * sway;
        seat.pose = off ? 'fly' : 'stand';
        return seat;
      });
    },
    prompt(cue, { deeds }) {
      if (cue.time < T.light + 0.25 || cue.time > T.baby) return null;
      if (!deeds.last('hop')) return 'Space to hop the gaps';
      return deeds.last('lean') ? null : 'A and D to lean';
    },
    update(cue: Cue, owner) {
      const { time } = cue;
      scene.add(giant);
      const s = metres(time, soft);
      const [from, front] = lit(time, soft);
      const alight = ramp(time, T.light, T.light + 0.25);
      const all = soft ? 0.5 * ramp(time, T.off, T.end) : ramp(time, T.off - 0.1, T.off + 0.55);
      const { uniforms } = tree;
      uniforms.uTime.value = time;
      uniforms.uKick.value = soft ? 0.3 * cue.kick : cue.kick;
      uniforms.uLit.value.set(from, front, all, alight);
      uniforms.uRider.value.copy(owner.at).setY(owner.at.y + 0.5);
      uniforms.uFlare.value = alight;
      frameAt(Math.min(s, LENGTH), f);
      uniforms.uRush.value.copy(f.ahead).multiplyScalar(soft ? 0.05 : ((metres(time + 0.02, soft) - s) / 0.02) * 0.02);
      tree.pose(new Map(owner.deeds.all('leaf').map((deed) => [deed.strength, deed.time])));

      const bursts: Burst[] = [...owner.deeds.all('burst'), ...owner.deeds.all('leaf')].sort((a, b) => a.time - b.time);
      sparks.update(
        time,
        (at) => hop(owner, at),
        (at) => lean(owner, at),
        PLACES.slice(0, 2),
        bursts,
      );

      // It waits on the dark end of the bough, puts a hand to it, and then flies ahead of them backwards all the way, so as not to miss a thing.
      const away = ramp(time, T.light - 0.1, T.light + 0.7);
      const on = Math.min(LENGTH + 4, s + mix(8.5, 6.6, away));
      frameAt(on, g);
      const swing = Math.sin(cue.beat * Math.PI * 0.25);
      giant.scale.setScalar(1.7);
      giant.position
        .copy(g.at)
        .addScaledVector(g.side, mix(-1.7, -3 + 0.6 * swing, away))
        .addScaledVector(g.up, mix(0, 0.9 + 0.4 * Math.sin(cue.beat * Math.PI * 0.5), away));
      if (on >= LENGTH) giant.position.addScaledVector(g.ahead, on - LENGTH);
      giant.rotation.set(mix(0, 0.3, away), bearing(giant.position, owner.at) + Math.PI, mix(0, 0.16 * swing, away), 'YXZ');
      kit.performer.update(cue, { move: 'float', was: time < T.light + 0.4 ? 'reach' : 'present', blend: envelope(time, T.light, T.light + 0.5, T.off - 0.2, T.end), energy: 0.8, sing: true, gaze: owner.eye });

      glow.position.copy(owner.at).setY(owner.at.y + 0.4);
      glow.intensity = alight * (38 + 20 * cue.kick);
      grade.hands.setRGB(mix(0.34, 1.25, alight), mix(0.2, 0.86, alight), mix(0.24, 0.46, alight));
      grade.split = soft ? 0 : 4 * envelope(time, T.light - 0.02, T.light, T.light + 0.05, T.light + 0.4);
      grade.exposure = 1 + 0.18 * envelope(time, T.light - 0.02, T.light + 0.02, T.light + 0.05, T.light + 0.5);
    },
    dispose() {
      giant.removeFromParent();
      env.dispose();
      release(scene);
    },
  };
};
