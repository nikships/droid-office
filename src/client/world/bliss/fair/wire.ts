import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { GRAVITY } from '../../../player';
import type { Handle, Host } from '../../concert/act';
import { since, type Owner } from '../../concert/owner';
import { aboard } from '../../concert/rides';
import type { Solid } from '../../concert/venue';
import { patch } from '../../whitepill/stage/kit';
import { PALETTE } from '../act';
import { timeOfBeat, type Cue } from '../score';
import { buildSwing, SWING } from '../wire/swing';
import type { Rise } from './rise';
import { land, on } from './way';

const SEAT = { x: -14, z: 58, scale: 1.3 } as const;
const HANG = (SWING.high - SWING.seat) * SEAT.scale;
/** Out and back once in eight beats, as far as this, in radians. */
const ROUND = 8;
const FURTHEST = 1.02;
const IDLE = 0.07;
/** The feet of somebody sitting on it are this far under the seat. */
const SOLES = 0.5;
/** They hold them up this much, to have their knees over the edge of it, and kick this much higher as it goes forward. */
const HELD = 0.25;
const KICK = 0.3;

const NET = { x: -14, z: 43.5, radius: 2.9, top: 0.52 } as const;
/** Each time they come down on it again they go up for this many beats. */
const BOUNCES = [2, 3, 4] as const;

/** A drum of wire: a hoop on bent legs, and a net spun into it like a web. */
function web(): THREE.BufferGeometry {
  const { radius: r, top } = NET;
  const tube = (points: THREE.Vector3[], thick: number, pieces: number, sides = 8) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points, false, 'centripetal'), pieces, thick, sides);
  const at = (a: number, far: number, y: number) => new THREE.Vector3(Math.cos(a) * far, y, Math.sin(a) * far);
  const parts: THREE.BufferGeometry[] = [new THREE.TorusGeometry(r, 0.055, 14, 120).rotateX(Math.PI / 2).translate(0, top, 0)];
  const turns = 13;
  parts.push(
    tube(
      Array.from({ length: turns * 20 + 1 }, (_, i) => at((i / 20) * Math.PI * 2, 0.12 + ((r - 0.16) * i) / (turns * 20), top)),
      0.012,
      turns * 60,
      5,
    ),
  );
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2;
    parts.push(tube([at(a, 0.12, top), at(a, r * 0.5, top), at(a, r, top)], 0.011, 14, 5));
  }
  for (let i = 0; i < 8; i++) {
    const a = ((i + 0.5) / 8) * Math.PI * 2;
    parts.push(tube([at(a - 0.2, r, top), at(a - 0.13, r + 0.1, 0.1), at(a - 0.05, r + 0.16, -0.12), at(a + 0.05, r + 0.16, -0.12), at(a + 0.13, r + 0.1, 0.1), at(a + 0.2, r, top)], 0.032, 32));
  }
  return mergeGeometries(parts)!;
}

/** What the wire was drawn into last: a swing that keeps time, and in front of it a net to be thrown on to. */
export function buildWire(rise: Rise) {
  const group = new THREE.Group();
  const swing = buildSwing({ heightAt: land });
  swing.group.position.copy(on(SEAT.x, SEAT.z));
  swing.group.scale.setScalar(SEAT.scale);
  const sunk = { value: 0 };
  const net = new THREE.Mesh(
    web(),
    patch(
      new THREE.MeshStandardMaterial({ color: '#eef3fb', metalness: 1, roughness: 0.16, envMapIntensity: 1.5 }),
      'bliss-net',
      { sunk },
      {
        head: 'uniform float sunk;',
        vertex: { begin_vertex: `{ float r = length(position.xz) / ${NET.radius.toFixed(2)}; transformed.y += sunk * (1.0 - smoothstep(0.0, 1.0, r)) * step(${(NET.top - 0.06).toFixed(2)}, position.y); }` },
      },
    ),
  );
  net.position.copy(on(NET.x, NET.z));
  net.castShadow = net.receiveShadow = true;
  const rim = new THREE.Mesh(new THREE.TorusGeometry(NET.radius + 0.02, 0.1, 12, 96).rotateX(Math.PI / 2), new THREE.MeshPhysicalMaterial({ color: PALETTE.tangerine, roughness: 0.3, clearcoat: 1 }));
  rim.position.copy(net.position).y += NET.top;
  rim.castShadow = true;
  group.add(swing.group, net, rim);

  const foot = on(SEAT.x, SEAT.z);
  const target = on(NET.x, NET.z, NET.top);
  const solid: Solid = { x: NET.x, z: NET.z, radius: NET.radius, top: 0, footing: 'metal' };
  const seat = new THREE.Vector3();
  const riding = (owner: Owner, time: number) => aboard(owner, 'swing', time);
  const up = ({ x, z }: { x: number; z: number }, time: number) => rise.up(x, z, time) > 0.9;
  const reach = (owner: Owner, cue: Cue) => {
    const deed = riding(owner, cue.time);
    if (deed) return IDLE + (FURTHEST - IDLE) * (1 - Math.exp(-0.75 * (cue.time - deed.time)));
    const off = owner.deeds.last('swing-off');
    return IDLE + (off ? off.strength * Math.exp(-0.5 * since(off, cue)) : 0);
  };
  const angle = (owner: Owner, cue: Cue) => -reach(owner, cue) * Math.sin((cue.beat / ROUND) * Math.PI * 2);
  const seatAt = (a: number) => seat.set(SEAT.x, foot.y + SWING.high * SEAT.scale - HANG * Math.cos(a) + rise.at(SEAT.x, SEAT.z), SEAT.z + HANG * Math.sin(a));
  const handle: Handle = { grip: 'hold', at: new THREE.Vector3(), yaw: 0, apart: 0.86, upright: new THREE.Vector3(0, 1, 0) };

  return {
    group,
    /** The net, once it has sprung up. */
    floor(time: number): readonly Solid[] {
      solid.top = target.y + rise.at(NET.x, NET.z);
      return up(NET, time) ? [solid] : [];
    },
    /** The middle of the net, to be thrown on to. */
    net: target,
    riding,
    /** Where their legs are, for `self`. */
    seat: (cue: Cue, owner: Owner, out: THREE.Vector3) => out.copy(owner.at).setY(owner.at.y + HELD - KICK * Math.sin(angle(owner, cue))),
    play(cue: Cue, owner: Owner, host: Host): boolean {
      const { body, deeds, at, size } = owner;
      // The net: every landing is thrown back so that the next one is on a beat.
      if (owner.grounded && Math.hypot(at.x - NET.x, at.z - NET.z) < NET.radius && Math.abs(at.y - solid.top) < 0.2 * size) {
        const last = deeds.last('net');
        const again = since(last, cue) < 2.6 ? Math.min(BOUNCES.length - 1, (last?.strength ?? 0) + 1) : 0;
        const beat = Math.round(cue.beat + BOUNCES[again]);
        const flight = Math.max(0.6, timeOfBeat(beat) - cue.time);
        deeds.note('net', cue.time, at, undefined, again);
        // A net gives most of it back towards its middle.
        body.launch((0.7 * (NET.x - at.x)) / flight, (GRAVITY * size * flight) / 2, (0.7 * (NET.z - at.z)) / flight);
        host.sound('bounce', 0.6 + 0.2 * again);
        return false;
      }
      const a = angle(owner, cue);
      seatAt(a);
      if (riding(owner, cue.time)) {
        if (!body.wish.hop) {
          body.hold(seat.setY(seat.y - SOLES));
          return true;
        }
        const out = reach(owner, cue);
        deeds.note('swing-off', cue.time, at, undefined, out);
        // Let go on the way up in front and it is a throw on to the net.
        if (owner.velocity.z < -1 && out > 0.45) body.lob(spot.copy(target).setY(solid.top), 2.6);
        else body.launch(0, 7, owner.velocity.z * 1.6);
        host.sound('launch', 0.7);
        return false;
      }
      if (body.riding || !up(SEAT, cue.time) || since(deeds.last('swing-off'), cue) < 1.4) return false;
      if (Math.hypot(at.x - seat.x, at.z - seat.z) > 0.75 * size || at.y > seat.y + 0.5) return false;
      deeds.note('swing', cue.time, at);
      host.sound('creak', 1);
      body.hold(seat.setY(seat.y - SOLES));
      return true;
    },
    grip(cue: Cue, owner: Owner): Handle | null {
      if (!riding(owner, cue.time)) return null;
      const a = angle(owner, cue);
      seatAt(a);
      (handle.upright as THREE.Vector3).set(0, Math.cos(a), -Math.sin(a));
      handle.at.copy(seat).addScaledVector(handle.upright as THREE.Vector3, 0.72);
      handle.at.z -= 0.16;
      return handle;
    },
    prompt: (cue: Cue, owner: Owner) => (riding(owner, cue.time) ? 'Space to jump off' : null),
    update(cue: Cue, owner: Owner) {
      swing.update(angle(owner, cue));
      const age = since(owner.deeds.last('net'), cue);
      sunk.value = age < 3 ? -0.62 * Math.exp(-3.4 * age) * Math.cos(17 * age) : 0;
    },
    dispose() {
      swing.dispose();
      for (const mesh of [net, rim]) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
    },
  };
}
const spot = new THREE.Vector3();
