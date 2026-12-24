import * as THREE from 'three';
import type { EmoteId } from '../../../shared/emotes';
import type { HandsOn } from '../hand-grips';
import { look, type Act, type Grip, type FilmedAct, type Host, type MakeAct } from './act';
import { Body, STILL, type Input } from './body';
import { adapt } from './filmed';
import { bearing, newOwner, watch, type Owner } from './owner';
import { Post } from './post';
import type { Cue, Score } from './score';
import { link, newGate, shape, type Arrival, type Link, type Seam } from './seam';
import { company, Squad, type Casting } from './squad';
import { buildFigures } from './squad/figures';
import { inFlight, RELEASE, toss, type Throwable } from './thrown';

/** `from` is the bar the owner's body arrives on. The seam into a place runs from `lead` beats before that bar to `tail` beats after it. */
export type Slot<K> = { id: string; title: string; from: number; make: MakeAct<K>; seam: Seam; lead: number; tail: number };

export function billing(order: readonly Slot<never>[], cue: Cue): { on: number; next: number | null; progress: number } {
  let on = 0;
  while (on < order.length - 1 && cue.bar >= order[on + 1].from) on++;
  const beats = (bar: number) => (bar - 1) * 4;
  const upcoming = order[on + 1];
  if (upcoming?.lead && cue.beat > beats(upcoming.from) - upcoming.lead) return { on, next: on + 1, progress: (cue.beat - beats(upcoming.from) + upcoming.lead) / (upcoming.lead + upcoming.tail) };
  const current = order[on];
  if (current.tail && cue.beat < beats(current.from) + current.tail) return { on: on - 1, next: on, progress: (cue.beat - beats(current.from) + current.lead) / (current.lead + current.tail) };
  return { on, next: null, progress: 0 };
}

async function drained(gl: WebGL2RenderingContext, signal?: AbortSignal) {
  const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  if (!fence) return;
  gl.flush();
  try {
    while (gl.clientWaitSync(fence, 0, 0) === gl.TIMEOUT_EXPIRED) {
      await new Promise((resolve) => setTimeout(resolve, 8));
      signal?.throwIfAborted();
    }
  } finally {
    gl.deleteSync(fence);
  }
}

export type ShowOptions = {
  soft: boolean;
  signal?: AbortSignal;
  onProgress?(done: number, of: number): void;
  /** Only build these acts. The preview stage uses it to iterate quickly. */
  only?: readonly string[];
};

export type Production<K> = {
  order: readonly Slot<K>[];
  score: Pick<Score, 'cueAt' | 'timeOfBar' | 'timeOfBeat' | 'beatAt'>;
  /** The bar the recording ends on. */
  end: number;
  /** Some act casts real shadows. Set for all of them, or the first one that does recompiles what the others share. */
  shadows?: boolean;
  /** Whatever the acts share. The director owns it and disposes of it. */
  kit(host: Host, soft: boolean): Promise<K & { dispose(): void }>;
  throwable(soft: boolean): Throwable;
  /** How the owner's friends are dressed for it. `trim` is whatever is orange on an office droid. */
  squad?: Casting & { trim?: THREE.ColorRepresentation };
  /** Puts what the acts share back as it was built. Runs before every act poses, so none inherits another's state. */
  reset?(kit: K): void;
};
export type Show = Awaited<ReturnType<typeof direct>>;
type Place<K> = { slot: Slot<K>; act: Act; owner: Owner };

/** How long the office may wait for a frame while the show is being built around it, in milliseconds. */
const SLICE = 7;
const UP = new THREE.Vector3(0, 1, 0);
/** Two throws closer than this take turns between the hands. */
const QUICK = 0.5;
/** Off the ground for longer than any jump, a body is falling, and its arms know. */
const FALLING = 0.85;
/** A step back in the song this long is somebody choosing to go back, and not the clock settling. */
const BACK = 0.25;

/** Builds every place, rehearses the whole show off screen, and then runs it: `step` moves the owner, `draw` shows them where they are. */
export async function direct<K>(production: Production<K>, host: Host, clock: { currentTime: number }, options: ShowOptions) {
  const { order, end } = production;
  const { cueAt, timeOfBar, timeOfBeat, beatAt } = production.score;
  const { soft, signal } = options;
  const { renderer, remaster } = host;
  const slots = order.filter((slot) => !options.only || options.only.includes(slot.id));
  const steps = slots.length * 2 + 1;
  let done = 0;
  let sliced = performance.now();
  const breathe = async () => {
    if (performance.now() - sliced < SLICE) return;
    await new Promise((resolve) => setTimeout(resolve, 0));
    signal?.throwIfAborted();
    sliced = performance.now();
  };
  const told = async () => {
    options.onProgress?.(++done, steps);
    sliced = 0;
    await breathe();
  };
  const post = new Post(remaster.settings.msaa);
  const throwable = production.throwable(soft);
  const body = new Body(soft);
  const camera = new THREE.PerspectiveCamera(60, 1, 0.05, 4000);
  const beyond = camera.clone();
  const gate = newGate();
  const hands = new THREE.Color();
  const places: Place<K>[] = [];
  const kit = await production.kit(host, soft);
  const squad = new Squad(company(host.workers, production.squad), production.score, soft);
  const figures = buildFigures(squad.friends, squad.bones, production.squad?.trim ?? '#ee6018');

  const dispose = () => {
    for (const { act } of places) act.dispose();
    figures.dispose();
    kit.dispose();
    throwable.dispose();
    post.dispose();
  };

  /** The friends keep up with the owner, wherever that is. */
  function gather({ act, owner }: Place<K>, cue: Cue) {
    squad.follow(cue, owner, act.venue(cue, owner), act.focus(cue, spot), act.squad?.(cue, owner));
    for (const place of places) place.owner.friends = place.owner === owner ? squad.friends : [];
  }
  /** They were worked out where the body is. `into` takes them to a place that is only seen through a seam. */
  function enlist({ act, owner }: Place<K>, cue: Cue, into: THREE.Matrix4 | null) {
    const { group } = figures;
    if (into) group.matrix.copy(into);
    else group.matrix.identity();
    group.updateMatrixWorld(true);
    figures.show(squad.figures, body.eye(eye), act.look.hands, bright.subVectors(act.focus(cue, spot), owner.at).setY(0).normalize().setY(1.1), cue.kick);
    act.scene.add(group);
  }

  function shoot(place: Place<K>, cue: Cue, plate: 0 | 1, through: THREE.PerspectiveCamera, deep = false, into: THREE.Matrix4 | null = null) {
    const { act, owner } = place;
    const { shadowMap } = renderer;
    const shadowed = shadowMap.enabled;
    const live = act.scene === host.office?.scene;
    const paused = remaster.gi.paused;
    production.reset?.(kit);
    act.update(cue, owner);
    throwable.group.scale.setScalar(owner.size);
    throwable.show(inFlight(owner.deeds, cue, act.venue(cue, owner), owner.size, beatAt, timeOfBeat), cue.time);
    act.scene.add(throwable.group);
    enlist(place, cue, into);
    post.plates[plate].deep(deep);
    remaster.gi.paused = true;
    shadowMap.enabled = production.shadows ?? shadowed;
    try {
      // The office shades its walls with sky uniforms that every toon material shares.
      if (host.office && !live) host.office.sky.shading(false);
      remaster.renderInto(post.plates[plate].color, act.scene, through);
    } finally {
      shadowMap.enabled = shadowed;
      remaster.gi.paused = paused;
      throwable.group.removeFromParent();
      figures.group.removeFromParent();
      act.drawn?.();
      host.office?.sky.shading(true);
    }
    post.glow(renderer, plate, act.look);
  }

  function clip({ act, owner }: Place<K>, cue: Cue, through: THREE.PerspectiveCamera) {
    const venue = act.venue(cue, owner);
    through.near = venue.near ?? 0.05 * owner.size;
    through.far = venue.far ?? 4000;
    through.updateProjectionMatrix();
    through.updateMatrixWorld();
  }

  const spot = new THREE.Vector3();
  const eye = new THREE.Vector3();
  const bright = new THREE.Vector3();
  const sizeIn = ({ act, owner }: Place<K>, cue: Cue) => act.venue(cue, owner).size ?? 1;
  /** Puts the body down somewhere it did not walk to. */
  function appear(place: Place<K>, cue: Cue, arrival = place.act.spawn(cue)) {
    const { act, owner } = place;
    const { at, yaw } = arrival;
    owner.deeds.clear();
    owner.trail.clear();
    body.place(at, yaw ?? bearing(at, act.focus(cue, spot)), sizeIn(place, cue));
    watch(owner, body);
    owner.trail.note({ time: cue.time, at, yaw: owner.yaw, size: owner.size, grounded: true, flying: (act.venue(cue, owner).mode ?? 'walk') !== 'walk' });
    gather(place, cue);
  }

  try {
    await told();
    for (const slot of slots) {
      places.push({ slot, act: adapt((await slot.make(kit)) as Act | FilmedAct), owner: newOwner(body) });
      await told();
    }
    // Compile and upload every place before the clock starts. Each is posed twice a bar and drawn from where the owner
    // comes in, looking at what there is to see, so nothing first appears, and stalls, in the middle of one.
    camera.aspect = 1.6;
    for (const [i, place] of places.entries()) {
      const { act, slot } = place;
      const until = order[order.indexOf(slot) + 1]?.from ?? end;
      const opening = cueAt(timeOfBar(slot.from + 0.1), soft);
      post.plates[0].size(64, 40);
      appear(place, opening);
      body.see(camera);
      clip(place, opening, camera);
      production.reset?.(kit);
      act.update(opening, place.owner);
      enlist(place, opening, null);
      renderer.setRenderTarget(post.plates[0].color);
      const ready = renderer.compileAsync(act.scene, camera);
      renderer.setRenderTarget(null);
      figures.group.removeFromParent();
      act.drawn?.();
      await ready;
      // The owner can look anywhere, so everything there is has to be on the card before they do.
      const culled: THREE.Object3D[] = [];
      for (let bar = slot.from + 0.02; bar < until + 0.5; bar += 0.5) {
        const cue = cueAt(timeOfBar(bar), soft);
        appear(place, cue);
        body.see(camera);
        clip(place, cue, camera);
        if (act.scene !== host.office?.scene)
          act.scene.traverse((item) => {
            if (item.frustumCulled) culled.push(item);
            item.frustumCulled = false;
          });
        shoot(place, cue, 0, camera);
        for (const item of culled) item.frustumCulled = true;
        culled.length = 0;
        await breathe();
      }
      if (i < places.length) await told();
    }
    // The rehearsal was postage-stamp sized. Allocate the real plates now, not on the first beat.
    const { width, height } = remaster.sizes().render;
    const first = cueAt(timeOfBar(slots[0].from), soft);
    camera.aspect = host.camera.aspect;
    appear(places[0], first);
    body.see(camera);
    clip(places[0], first, camera);
    for (const plate of [0, 1] as const) {
      post.plates[plate].size(width, height);
      shoot(places[0], first, plate, camera, true);
    }
    post.compose(look(), null, null, 0, 1);
    renderer.setRenderTarget(null);
    await renderer.compileAsync(post.scene, post.camera);
    // Drawing only queues work, and the song must not start with a second of it still ahead of the first frame.
    await drained(renderer.getContext() as WebGL2RenderingContext, signal);
  } catch (error) {
    dispose();
    throw error;
  }

  let where: Place<K> | null = null;
  let joined: Link | null = null;
  let stood: Arrival | null = null;
  let now = cueAt(clock.currentTime, soft);
  let scene = cast(now);
  /** Throws that are still being wound up. */
  let winding: { at: number; side: 1 | -1 }[] = [];
  let pitched = { at: -Infinity, side: 1 as 1 | -1 };
  const doing: HandsOn = { grip: 'free', handle: null, did: null, speed: new THREE.Vector3(), light: new THREE.Vector3(0, 1, 0), pitch: 0, meets: Infinity, cues: body.cues, kick: 0, lens: 60 };
  const handle: NonNullable<HandsOn['handle']> = { at: new THREE.Vector3(), yaw: 0, roll: 0, apart: 0.36 };

  /** Turns a direction in the place to right, up and back of the owner. */
  const facing = (v: THREE.Vector3) => v.applyAxisAngle(UP, -body.yaw);
  /** What the owner's hands are up to, for whoever draws them. */
  function handsOn({ act, owner }: Place<K>, cue: Cue) {
    const { size } = body;
    const held = act.grip?.(cue, owner);
    const falling = !body.grounded && (body.mode === 'fall' || (body.mode === 'walk' && body.air > FALLING));
    const natural: Grip = body.mode === 'fly' && body.flying ? 'fly' : falling && !body.riding ? 'fall' : 'free';
    doing.grip = typeof held === 'object' && held ? held.grip : (held ?? natural);
    doing.handle = null;
    if (typeof held === 'object' && held) {
      facing(handle.at.subVectors(held.at, body.eye(eye))).divideScalar(size);
      doing.handle = Object.assign(handle, { yaw: held.yaw - body.yaw, roll: held.roll ?? 0, apart: held.apart ?? 0.36 });
    }
    facing(doing.speed.copy(body.velocity)).divideScalar(size);
    facing(doing.light.subVectors(act.focus(cue, spot), owner.at).setY(0).normalize().setY(1.1));
    Object.assign(doing, { pitch: body.pitch, kick: cue.kick, lens: camera.fov, meets: doing.speed.y < 0 ? body.over / -doing.speed.y : Infinity });
  }

  /** The place on stage, or the two either side of a seam, and which of them has the owner's body. */
  function cast(cue: Cue) {
    const { on, next, progress } = billing(order, cue);
    const pick = (index: number | null) => places.find((place) => place.slot === order[index ?? -1]);
    const from = pick(on);
    const to = pick(next);
    const home = next !== null && cue.bar >= order[next].from ? to : from;
    if (from && to && home) return { from, to, home, progress };
    const only = from ?? to ?? places[0];
    return { from: only, to: null, home: only, progress: 0 };
  }
  function join(from: Place<K>, to: Place<K>, cue: Cue): Link {
    to.owner.deeds.clear();
    // Until the two are joined it has never seen the owner, so it gets them as if they had just appeared.
    const arrival = to.act.arrive?.(cue, from.owner) ?? to.act.spawn(cue);
    const walking = (from.act.venue(cue, from.owner).mode ?? 'walk') === 'walk';
    return link(from.owner, arrival, to.act.focus(cue, spot), sizeIn(to, cue), walking ? body.safe.y : body.pos.y, Math.max(0, timeOfBar(to.slot.from) - cue.time));
  }
  /** Shows a place the body is not in the owner as they would stand in it. */
  function mirror(place: Place<K>) {
    if (!joined || place === where) return watch(place.owner, body);
    const inward = place === scene.to;
    watch(place.owner, body, inward ? joined.to : joined.back, inward ? joined.turn : -joined.turn, inward ? joined.scale : 1 / joined.scale);
  }

  return {
    places: places as readonly { slot: { id: string; title: string; from: number }; act: Act; owner: Owner }[],
    body,
    /** The owner's eyes, in the metres of the place they are in. */
    camera,
    /** Light on their hands. */
    hands,
    /** What they are doing, for `Hands`. */
    doing: doing as Readonly<HandsOn>,
    dispose,
    /** The place their body is in. */
    get here() {
      return (where ?? scene.home) as { slot: { id: string; title: string }; act: Act; owner: Owner };
    },
    get cue() {
      return now;
    },
    get prompt() {
      return where?.act.prompt?.(now, where.owner) ?? null;
    },
    /**
     * Puts the owner where the place on stage starts them, whatever they were doing. A show that opens in the live
     * office starts them wherever they already stand in it.
     */
    appear(standing?: Arrival) {
      where = null;
      stood = standing ? { at: standing.at.clone(), yaw: standing.yaw } : null;
    },
    /** One of the office's emotes, for whoever is about to see. */
    emote(id: EmoteId) {
      if (where) where.owner.deeds.note('emote', now.time, where.owner.at, where.owner.ahead, 1, id);
    },
    /**
     * One frame of being there. A seam turns the ground under the owner, so take `body.yaw` back afterwards as the yaw
     * to steer from.
     */
    step(dt: number, input: Input = STILL, presses = 0) {
      const before = now.time;
      now = cueAt(clock.currentTime, soft);
      scene = cast(now);
      const { from, to, home } = scene;
      let yaw = input.yaw;
      const back = now.time < before - BACK;
      if (!where || back || (home !== where && home !== from && home !== to)) {
        joined = null;
        winding = [];
        pitched.at = -Infinity;
        appear(home, now, stood && home.act.scene === host.office?.scene ? stood : undefined);
        stood = null;
        yaw = body.yaw;
      } else if (home !== where) {
        const fits = order.indexOf(home.slot) === order.indexOf(where.slot) + 1 && now.time - before < 2;
        if (fits) {
          joined ??= join(where, home, now);
          body.shift(joined.to, joined.turn, joined.scale);
          home.owner.trail.bring(where.owner.trail, joined.to, joined.turn, joined.scale);
          yaw += joined.turn;
        } else {
          joined = null;
          appear(home, now);
          yaw = body.yaw;
        }
      }
      where = home;
      if (!to) joined = null;
      else {
        watch(from === home ? from.owner : to.owner, body);
        // Dropped into the middle of a seam, the place already left has to be joined on backwards.
        if (!joined && home === to) scene = { from: to, to: null, home: to, progress: 0 };
        else joined ??= join(from, to, now);
      }
      for (const place of places) place.owner.here = place === home;
      const { act, owner } = home;
      owner.deeds.rewind(now.time);
      owner.trail.rewind(now.time);
      watch(owner, body);
      if (dt > 0) act.play?.(now, owner, dt);
      body.step(dt, { ...input, yaw }, act.venue(now, owner));
      watch(owner, body);
      owner.trail.note({ time: now.time, at: owner.at, yaw: owner.yaw, size: owner.size, grounded: owner.grounded, flying: body.flying, stride: body.stride, carried: body.carried });
      gather(home, now);
      for (const { kind, strength } of body.cues) owner.deeds.note(kind, now.time, owner.at, owner.ahead, strength);
      doing.did = null;
      for (let i = 0; i < presses; i++) {
        owner.deeds.note('press', now.time, owner.at, owner.ahead);
        if (act.press?.(now, owner)) {
          doing.did ??= { kind: 'press', side: 1 };
          continue;
        }
        pitched = { at: now.time, side: now.time - pitched.at < QUICK ? (-pitched.side as 1 | -1) : 1 };
        winding.push({ at: now.time + RELEASE, side: pitched.side });
        doing.did = { kind: 'throw', side: pitched.side };
      }
      for (const { at, side } of winding) if (now.time >= at) toss(owner, now, side);
      winding = winding.filter(({ at }) => now.time < at);
      handsOn(home, now);
      if (scene.to) mirror(scene.from === home ? scene.to : scene.from);
    },
    draw() {
      const { from, to, home, progress } = scene;
      const { width, height } = remaster.sizes().render;
      for (const plate of post.plates) plate.size(width, height);
      camera.aspect = beyond.aspect = host.camera.aspect;
      body.see(camera);
      clip(home, now, camera);
      const seam = to && (soft && to.slot.seam !== 'cut' ? 'mix' : to.slot.seam);
      const deep = seam === 'ring' || seam === 'level' || seam === 'door';
      if (to && joined) {
        const inward = home === from;
        body.see(beyond);
        beyond.position.applyMatrix4(inward ? joined.to : joined.back);
        beyond.rotation.y += inward ? joined.turn : -joined.turn;
        clip(inward ? to : from, now, beyond);
        shape(seam!, progress, from.owner, joined, gate);
        from.act.gate?.(now, from.owner, progress, gate);
      }
      const [eyes, ahead] = home === from ? [camera, beyond] : [beyond, camera];
      const over = (place: Place<K>) => (joined && place !== home ? (home === from ? joined.to : joined.back) : null);
      shoot(from, now, 0, eyes, deep, over(from));
      if (to) shoot(to, now, 1, ahead, deep, over(to));
      hands.copy(from.act.look.hands);
      if (to) hands.lerp(to.act.look.hands, progress);
      post.compose(from.act.look, to?.act.look ?? null, to && joined && { seam: seam!, progress, gate, camera: eyes, next: ahead, scale: joined.scale }, now.time, remaster.settings.exposure);
      const paused = remaster.gi.paused;
      remaster.gi.paused = true;
      try {
        remaster.draw(post.scene, post.camera);
      } finally {
        remaster.gi.paused = paused;
      }
    },
  };
}
