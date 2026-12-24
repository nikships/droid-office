import * as THREE from 'three';
import type { Standing } from './act';
import type { Cue } from './score';

/** How many thrown things can be in the air or still bursting at once. */
export const HANDFUL = 24;
export type Thrown = { from: THREE.Vector3; velocity: THREE.Vector3; gravity: number; floor: number; at: number; burst: number };
/** What a click throws. `burst` is always on a beat. */
export type Throwable = { group: THREE.Group; show(thrown: readonly Thrown[], time: number): void; dispose(): void };

export type View = 'director' | 'crowd';

/**
 * What the owner's own hands do during the show: glance around the director's shot, or stand in the crowd.
 * In the crowd: drag, or click to capture the pointer, to look; WASD walks; Shift jumps. A click throws something in either view.
 */
export type Viewer = {
  view: View;
  /** Whether the act on stage has somewhere to stand. */
  canJoin: boolean;
  /** Listen on the show's element. Returns a function that stops listening. */
  attach(el: HTMLElement): () => void;
  /** Adjust the act's camera for this frame. `act` tells two acts apart while a wipe draws both. */
  apply(camera: THREE.PerspectiveCamera, cue: Cue, standing: Standing | null, dt: number, act?: string): void;
  /** Anything thrown by the viewer, drawn on top of every act. */
  extras: THREE.Group | null;
  dispose(): void;
};

export const EYE = 1.65;
const WALK = 3.4;
/** How high Shift jumps on Earth. Less gravity takes the same push further. */
const JUMP = 0.75;
const LEAN = { yaw: THREE.MathUtils.degToRad(4.5), pitch: THREE.MathUtils.degToRad(2.8) };
const PITCH = 1.45;
const THROW = 15;
const { clamp } = THREE.MathUtils;

/** The share of the way to a target covered in `dt`, the same at any frame rate. */
export const ease = (dt: number, rate: number) => 1 - Math.exp(-rate * dt);

/** Keep a step inside the circle, sliding along its edge. */
export function within(x: number, z: number, radius: number): [number, number] {
  const away = Math.hypot(x, z);
  const k = away > radius ? radius / away : 1;
  return [x * k, z * k];
}

export type Leap = { height: number; speed: number; landed: number };
export const takeOff = (): number => Math.sqrt(2 * 9.8 * JUMP);
/** Exact under constant gravity, so a slow frame can't change how high a jump goes. */
export function fall(leap: Leap, gravity: number, dt: number): Leap {
  if (leap.height <= 0 && leap.speed <= 0) return { height: 0, speed: 0, landed: 0 };
  const height = leap.height + leap.speed * dt - 0.5 * gravity * dt * dt;
  const speed = leap.speed - gravity * dt;
  if (height > 0 || speed > 0) return { height: Math.max(0, height), speed, landed: 0 };
  return { height: 0, speed: 0, landed: Math.sqrt(leap.speed * leap.speed + 2 * gravity * leap.height) };
}

/** The beat a thrown pill bursts on: the next one, unless it would go off in the owner's face. */
export function burstBeat(beat: number, least = 0.6): number {
  return Math.ceil(beat + least - 1e-6);
}

/** Yaw and pitch from the owner's eyes to a point, with -z as straight ahead. */
export function toward(eye: THREE.Vector3, point: THREE.Vector3): { yaw: number; pitch: number } {
  const x = point.x - eye.x;
  const z = point.z - eye.z;
  return { yaw: Math.atan2(-x, -z), pitch: clamp(Math.atan2(point.y - eye.y, Math.hypot(x, z)), -PITCH, PITCH) };
}

type Body = { x: number; z: number; walkX: number; walkZ: number; leap: Leap; sink: number; yaw: number; pitch: number; blend: number; standing: Standing; seen: number };
type Shot = { act: string; position: THREE.Vector3; quaternion: THREE.Quaternion; tan: number; aspect: number; gravity: number; floor: number };

const WALKING: Record<string, readonly [number, number]> = { KeyW: [0, 1], KeyS: [0, -1], KeyA: [-1, 0], KeyD: [1, 0] };
const aimedElsewhere = (target: EventTarget | null) => target instanceof Element && !!target.closest('button, input, select, textarea, a, [role="slider"], [contenteditable]');

export function buildViewer(soft: boolean, thrown: Throwable, timeOfBeat: (beat: number) => number): Viewer {
  const held = new Set<string>();
  const bodies = new Map<string, Body>();
  const pills: { act: string; pill: Thrown }[] = [];
  let drawn = new Set<string>();
  let before = new Set<string>();
  const pointer = { x: 0, y: 0 };
  const lean = { x: 0, y: 0 };
  const turned = { yaw: 0, pitch: 0 };
  const turn = { yaw: 0, pitch: 0 };
  const wanted: { x: number; y: number }[] = [];
  let hop = false;
  let hopping = false;
  let element: HTMLElement | null = null;
  let frame = 0;
  let throws = 0;
  let last: Cue | null = null;
  let shot: Shot | null = null;
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  const looking = new THREE.Quaternion();
  const eye = new THREE.Vector3();

  const captured = () => !!element && document.pointerLockElement === element;

  // Both acts of a wipe are posed with the same cue. What the owner did since
  // the last frame is taken once, and given to each.
  function newFrame(cue: Cue, dt: number) {
    if (last && cue.time < last.time - 0.02) pills.length = 0;
    last = cue;
    frame++;
    Object.assign(turn, turned);
    turned.yaw = turned.pitch = 0;
    hopping = hop;
    hop = false;
    lean.x += (pointer.x - lean.x) * ease(dt, 4);
    lean.y += (pointer.y - lean.y) * ease(dt, 4);
    for (const [act, body] of bodies) if (body.seen < frame - 1) bodies.delete(act);
    for (let i = pills.length - 1; i >= 0; i--) if (cue.time > pills[i].pill.burst + 4 || (dt > 0 && !drawn.has(pills[i].act))) pills.splice(i, 1);
    [before, drawn] = [drawn, before];
    drawn.clear();
  }

  function walk(body: Body, standing: Standing, cue: Cue, dt: number) {
    body.yaw -= turn.yaw;
    body.pitch = clamp(body.pitch - turn.pitch, -PITCH, PITCH);
    let right = 0;
    let ahead = 0;
    for (const code of held) {
      right += WALKING[code]?.[0] ?? 0;
      ahead += WALKING[code]?.[1] ?? 0;
    }
    const pace = right || ahead ? WALK / Math.hypot(right, ahead) : 0;
    const s = Math.sin(body.yaw);
    const c = Math.cos(body.yaw);
    const airborne = body.leap.height > 0;
    const grip = ease(dt, airborne ? 2 : 10);
    body.walkX += ((right * c - ahead * s) * pace - body.walkX) * grip;
    body.walkZ += ((-right * s - ahead * c) * pace - body.walkZ) * grip;
    [body.x, body.z] = within(body.x + body.walkX * dt, body.z + body.walkZ * dt, standing.radius);
    if (hopping && !airborne) body.leap = { height: 1e-6, speed: takeOff(), landed: 0 };
    body.leap = fall(body.leap, standing.gravity, dt);
    if (body.leap.landed) body.sink = Math.min(0.28, body.leap.landed * 0.055);
    body.sink *= 1 - ease(dt, 7);
    const bounce = cue.soft || airborne ? 0 : 0.028 * Math.cos(cue.phase * 2 * Math.PI) * (cue.driving ? 1 : 0.35);
    return standing.position.y + EYE + body.leap.height - body.sink * (cue.soft ? 0.3 : 1) + bounce;
  }

  function release(cue: Cue) {
    const from = shot;
    if (!from) return;
    for (const { x, y } of wanted) {
      const aim = new THREE.Vector3(x * from.tan * from.aspect, y * from.tan, -1).normalize().applyQuaternion(from.quaternion);
      const down = new THREE.Vector3(0, -1, 0).applyQuaternion(from.quaternion);
      const at = cue.time;
      if (pills.length >= HANDFUL) pills.shift();
      // No two throws are quite alike, so a quick handful fans out.
      const loose = new THREE.Vector3(Math.sin(++throws * 2.4), Math.cos(throws * 3.7), 0).multiplyScalar(1.5).applyQuaternion(from.quaternion);
      pills.push({
        act: from.act,
        pill: {
          from: from.position.clone().addScaledVector(aim, 0.7).addScaledVector(down, 0.22),
          velocity: aim
            .multiplyScalar(THROW)
            .add(loose)
            .add(new THREE.Vector3(0, 2.2, 0)),
          gravity: from.gravity,
          floor: from.floor,
          at,
          burst: timeOfBeat(burstBeat(cue.beat)),
        },
      });
    }
    wanted.length = 0;
  }

  const viewer: Viewer = {
    view: 'director',
    canJoin: false,
    extras: thrown.group,
    attach(el) {
      element = el;
      let press: { id: number; x: number; y: number; moved: number } | null = null;
      const place = (event: PointerEvent) => {
        const box = el.getBoundingClientRect();
        pointer.x = clamp(((event.clientX - box.left) / box.width) * 2 - 1, -1, 1);
        pointer.y = clamp(1 - ((event.clientY - box.top) / box.height) * 2, -1, 1);
      };
      const look = (event: PointerEvent, rate: number) => {
        turned.yaw += event.movementX * rate;
        turned.pitch += event.movementY * rate;
      };
      const down = (event: PointerEvent) => {
        if (event.button !== 0 || aimedElsewhere(event.target)) return;
        place(event);
        press = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: 0 };
        if (!captured()) el.setPointerCapture(event.pointerId);
      };
      const move = (event: PointerEvent) => {
        if (captured()) return look(event, 0.0022);
        place(event);
        if (!press || press.id !== event.pointerId) return;
        press.moved = Math.max(press.moved, Math.hypot(event.clientX - press.x, event.clientY - press.y));
        if (viewer.view === 'crowd') look(event, 0.0042);
      };
      const up = (event: PointerEvent) => {
        if (press?.id !== event.pointerId) return;
        const clicked = press.moved < 6;
        press = null;
        if (!clicked && !captured()) return;
        wanted.push(captured() ? { x: 0, y: 0 } : { x: pointer.x, y: pointer.y });
        // The browser gives the pointer back on Esc by itself, and that press never reaches the page:
        // the first Esc frees the pointer, the next one leaves the show.
        if (viewer.view === 'crowd' && viewer.canJoin && !captured() && event.pointerType === 'mouse') void Promise.resolve(el.requestPointerLock()).catch(() => undefined);
      };
      const cancel = () => void (press = null);
      const leave = () => {
        if (!press) pointer.x = pointer.y = 0;
      };
      const keydown = (event: KeyboardEvent) => {
        if (event.metaKey || event.ctrlKey || event.altKey || aimedElsewhere(event.target)) return;
        if (event.code in WALKING) held.add(event.code);
        else if (event.code === 'KeyV' && !event.repeat) viewer.view = viewer.view === 'crowd' ? 'director' : 'crowd';
        else if (event.key === 'Shift' && !event.repeat && viewer.view === 'crowd') hop = true;
        else return;
        event.preventDefault();
      };
      const keyup = (event: KeyboardEvent) => void held.delete(event.code);
      const letGo = () => void (held.clear(), cancel());
      const listeners = new AbortController();
      const { signal } = listeners;
      el.addEventListener('pointerdown', down, { signal });
      el.addEventListener('pointermove', move, { signal });
      el.addEventListener('pointerup', up, { signal });
      el.addEventListener('pointercancel', cancel, { signal });
      el.addEventListener('pointerleave', leave, { signal });
      window.addEventListener('keydown', keydown, { signal });
      window.addEventListener('keyup', keyup, { signal });
      window.addEventListener('blur', letGo, { signal });
      return () => {
        listeners.abort();
        letGo();
        if (captured()) document.exitPointerLock();
        element = null;
      };
    },
    apply(camera, cue, standing, dt, act = '') {
      if (cue !== last) newFrame(cue, dt);
      drawn.add(act);
      if (viewer.view === 'director' && captured()) document.exitPointerLock();
      let body = bodies.get(act);
      if (!body && standing) {
        eye.copy(standing.position).y += EYE;
        const start = toward(eye, standing.facing);
        // An act that begins while the owner is already in the crowd opens there.
        body = { x: 0, z: 0, walkX: 0, walkZ: 0, leap: { height: 0, speed: 0, landed: 0 }, sink: 0, ...start, blend: viewer.view === 'crowd' && !before.has(act) ? 1 : 0, standing, seen: frame };
        bodies.set(act, body);
      }
      const joined = body?.blend ?? 0;
      euler.set(lean.y * LEAN.pitch * (soft ? 0.5 : 1), -lean.x * LEAN.yaw * (soft ? 0.5 : 1), 0);
      camera.quaternion.multiply(looking.setFromEuler(euler));
      let gravity = 9.8;
      let floor = -1e6;
      if (body) {
        body.seen = frame;
        if (standing) body.standing = standing;
        const joining = viewer.view === 'crowd' && !!standing;
        // Someone who walked off and came back starts from the act's spot again.
        if (!joining && joined < 0.002) bodies.delete(act);
        body.blend = clamp(joined + (joining ? dt : -dt) / 1.1, 0, 1);
        const { position } = body.standing;
        const height = walk(body, body.standing, cue, dt);
        const k = body.blend * body.blend * (3 - 2 * body.blend);
        if (k > 0) {
          eye.set(position.x + body.x, height, position.z + body.z);
          camera.position.lerp(eye, k);
          camera.quaternion.slerp(looking.setFromEuler(euler.set(body.pitch, body.yaw, 0)), k);
          const wide = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(66 / 2)) * Math.max(1, 1.2 / camera.aspect));
          camera.fov += (THREE.MathUtils.radToDeg(wide) - camera.fov) * k;
        }
        if (standing) {
          gravity = standing.gravity;
          floor = position.y;
        }
      }
      shot = { act, position: camera.position.clone(), quaternion: camera.quaternion.clone(), tan: Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)), aspect: camera.aspect, gravity, floor };
      if (dt > 0) release(cue);
      thrown.show(
        pills.filter((p) => p.act === act).map((p) => p.pill),
        cue.time,
      );
    },
    dispose: () => thrown.dispose(),
  };
  return viewer;
}
