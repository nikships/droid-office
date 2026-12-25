import * as THREE from 'three';
import type { EmoteId } from '../../../shared/emotes';
import type { HandsOn } from '../hand-grips';
import { look, type Act, type Grip, type Given, type Host, type MakeAct } from './act';
import { Body, STILL, type Input } from './body';
import { CROSSES, lobby } from './lobby';
import { readyDroid } from './crowd/droid';
import { bearing, newOwner, watch, type Owner } from './owner';
import { Post } from './post';
import { drained, rehearsal } from './rehearsal';
import { ramp, type Cue, type Score } from './score';
import { depth, enclosed, flip, framed, link, lower, newGate, opening, outside, shape, type Arrival, type Link, type Seam } from './seam';
import { buildSelf } from './self';
import { company, Squad, type Casting } from './squad';
import { buildFigures } from './squad/figures';
import { inFlight, RELEASE, toss, whereabouts, type Throwable } from './thrown';
import { breathe } from './turns';

/**
 * `from` is the bar the owner's body arrives on. The seam into a place runs from `lead` beats before that bar to `tail`
 * beats after it. Without a `title` a place belongs to the last one that has one.
 */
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

export type ShowOptions = {
  soft: boolean;
  signal?: AbortSignal;
  onProgress?(done: number, of: number): void;
  /** The place being built or rehearsed is not necessarily the one at the song clock. */
  onFailure?(place: string, time: number): void;
  /** Only build these acts. The preview stage uses it to iterate quickly. */
  only?: readonly string[];
};

export type Production<K> = {
  order: readonly Slot<K>[];
  score: Pick<Score, 'cueAt' | 'timeOfBar' | 'timeOfBeat' | 'beatAt'>;
  /** The bar the recording ends on. */
  end: number;
  /** Seconds the last place goes on after the recording, when it is the live office and gives the room back by itself. */
  after?: number;
  /** Some act casts real shadows. Set for all of them, or the first one that does recompiles what the others share. */
  shadows?: boolean;
  /** Whatever the acts share. The director owns it and disposes of it. */
  kit(host: Host, soft: boolean): Promise<K & { dispose(): void }>;
  throwable(soft: boolean): Throwable;
  /** How the owner's friends are dressed for it. `trim` is whatever is orange on an office droid. */
  squad?: Casting & { trim?: THREE.ColorRepresentation };
  /** Puts what the acts share back as it was built. Runs before every act poses, so none inherits another's state. */
  reset?(kit: K): void;
  /** Warms up what several acts paint off screen while they are built. An act warms up its own. */
  paints?(kit: K): Promise<void>;
};
export type Show = Awaited<ReturnType<typeof direct>>;
type Place<K> = {
  slot: Slot<K>;
  act: Act;
  owner: Owner;
};
/** The place on stage, or the two either side of a seam, and which of them has the owner's body. */
type Scene<K> = { from: Place<K>; to: Place<K> | null; home: Place<K>; progress: number; seam: Seam };
/** Where the owner stands and how they look at it. */
export type Pose = { at: THREE.Vector3; yaw: number };

const UP = new THREE.Vector3(0, 1, 0);
const SWINGS = { pose: 'hang' } as const;
/** Two throws closer than this take turns between the hands. */
const QUICK = 0.5;
/** Off the ground for longer than any jump, a body is falling, and its arms know. */
const FALLING = 0.85;
/** A step back in the song this long is somebody choosing to go back, and not the clock settling. */
const BACK = 0.25;
/** Beats between the lights going down in the office and the first note. */
const COUNT = 8;
/** Seconds either side of the first note in which the office gives way to the first place. */
const OPENS = [1, 0.7] as const;
/** Seconds the way home takes. The body crosses in the middle of it. */
const HOMEWARD = 2.3;
/** Seconds in which the eyes settle from however tall the owner is in the office to how tall they are in a show. */
const SETTLES = 0.8;
/** Seconds between two poses of a rehearsal, the first time through and the second, and between the two it stops looking for a change of light in. */
const STRIDES = [0.2, 0.5];
const BLINK = 1 / 60;

/** Builds every place, rehearses the whole show off screen, and then runs it: `step` moves the owner, `draw` shows them where they are. */
export async function direct<K>(production: Production<K>, given: Given, clock: { currentTime: number }, options: ShowOptions) {
  const practice = rehearsal(given.renderer, given.office?.scene, options.signal);
  const parts: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(part: T): T => {
    parts.push(part);
    return part;
  };
  const dispose = () => {
    while (parts.length) {
      try {
        parts.pop()!.dispose();
      } catch (error) {
        console.warn('concert: could not release a part', error);
      }
    }
  };
  try {
    return await assemble(production, given, clock, options, practice, keep, dispose);
  } catch (error) {
    dispose();
    throw error;
  } finally {
    practice.dispose();
  }
}

async function assemble<K>(production: Production<K>, given: Given, clock: { currentTime: number }, options: ShowOptions, practice: ReturnType<typeof rehearsal>, keep: <T extends { dispose(): void }>(part: T) => T, dispose: () => void) {
  const { order, end, after = 0 } = production;
  const { cueAt, timeOfBar, timeOfBeat } = production.score;
  const { soft, signal } = options;
  const { renderer, remaster } = given;
  const settle = () => drained(renderer.getContext() as WebGL2RenderingContext, signal);
  const picture = async (run: () => void) => {
    await practice.warm(run);
    run();
    await settle();
  };
  const host = { ...given, rehearsing: true, picture, warm: practice.warm, plateHeight: remaster.sizes().render.height };
  const slots = order.filter((slot) => !options.only || options.only.includes(slot.id));
  const steps = slots.length * 3 + 1;
  let done = 0;
  const told = async () => {
    options.onProgress?.(++done, steps);
    await breathe(signal);
    // What a place paints while it is built must not pile up on the card, where the office's own frames wait behind it.
    await settle();
  };
  const post = keep(new Post(remaster));
  const throwable = keep(production.throwable(soft));
  const body = new Body(soft);
  const camera = new THREE.PerspectiveCamera(60, 1, 0.05, 4000);
  const beyond = camera.clone();
  const projection = new THREE.Matrix4();
  const view = new THREE.Frustum();
  const gate = newGate();
  const hands = new THREE.Color();
  let handsOf: THREE.Material | null = null;
  const places: Place<K>[] = [];
  await readyDroid();
  const kit = keep(await production.kit(host, soft));
  await breathe();
  const squad = new Squad(company(host.workers, production.squad), production.score, soft);
  const figures = keep(buildFigures(squad.friends, squad.bones, production.squad?.trim ?? '#ee6018'));
  await breathe();
  const self = keep(buildSelf(host.shirt ?? '#35c6e6', production.squad?.trim ?? '#ee6018'));
  // Wherever the friends are drawn, so is the owner.
  figures.group.add(self.group);
  /** When the lights go down, before the recording starts. */
  const opens = host.office ? timeOfBeat(-COUNT) : 0;
  const foyer = host.office && lobby(host.office, opens);
  const office: Place<K> | null = foyer && { slot: { id: 'office', title: '', from: 0, make: () => foyer.act, seam: 'cut', lead: 0, tail: 0 }, act: foyer.act, owner: newOwner(body) };

  /** `held` is where they wait for the office to reach them, unless they are standing in it. `takes` is how long it all takes, and `lingers` that the last place goes on for as long. */
  let leaving: { from: Place<K>; gone: number; held: THREE.Vector3 | null; takes: number; lingers: boolean } | null = null;

  /** The friends keep up with the owner, wherever that is. */
  function gather({ act, owner }: Place<K>, cue: Cue) {
    const venue = act.venue(cue, owner);
    // When it ends in the owner's own room, the friends are still where the last place has them until they duck out.
    const last = leaving && !leaving.held && !leaving.lingers && foyer ? leaving.from : null;
    if (last && last !== office) {
      const { focus, wide, instant } = last.act;
      squad.follow(instant?.(cue) ?? cue, owner, last.act.venue(cue, last.owner), { focus, wide, joins: foyer!.act.joins }, last.act.squad?.(cue, last.owner));
    } else squad.follow(act.instant?.(cue) ?? cue, owner, venue, act, act.squad?.(cue, owner));
    const held = act.grip?.(cue, owner);
    self.follow(cue, owner, venue, act.self?.(cue, owner) ?? ((typeof held === 'object' ? held?.grip : held) === 'hang' ? SWINGS : null));
    for (const place of [...places, office]) if (place) place.owner.friends = place.owner === owner ? squad.friends : [];
  }
  /** They were worked out where the body is. `into` takes them to a place that is only seen through a seam. */
  function enlist({ act, owner }: Place<K>, cue: Cue, into: THREE.Matrix4 | null) {
    const { group } = figures;
    if (into) group.matrix.copy(into);
    else group.matrix.identity();
    group.updateMatrixWorld(true);
    figures.show(
      squad.figures,
      body.eye(eye),
      act.look.hands,
      bright
        .subVectors(act.focus(cue, spot, owner), owner.at)
        .setY(0)
        .normalize()
        .setY(1.1),
      cue.kick,
    );
    self.show(act.look.hands, bright, cue.kick);
    act.scene.add(group);
  }

  function shoot(place: Place<K>, cue: Cue, plate: 0 | 1, through: THREE.PerspectiveCamera, deep = false, into: THREE.Matrix4 | null = null, bounds: THREE.Vector4 | null = null) {
    const { act, owner } = place;
    const { shadowMap } = renderer;
    const shadowed = shadowMap.enabled;
    const live = act.scene === host.office?.scene;
    const paused = remaster.gi.paused;
    production.reset?.(kit);
    host.plateHeight = post.plates[plate].color.viewport.w;
    let draw: boolean;
    try {
      act.update(cue, owner);
      throwable.group.scale.setScalar(owner.size);
      throwable.show(inFlight(owner.deeds, cue), cue.time);
      act.scene.add(throwable.group);
      enlist(place, cue, into);
      // A name can need depth beyond the fold, but not if the renderer will cull it.
      if (owner.here && bounds) {
        view.setFromProjectionMatrix(projection.multiplyMatrices(through.projectionMatrix, through.matrixWorldInverse));
        figures.names.updateMatrixWorld();
      }
      const names = owner.here && figures.names.children.some((tag) => tag.visible && (!bounds || !tag.frustumCulled || tag.intersectsFrustum(view)));
      draw = !bounds || names || (bounds.x < bounds.z && bounds.y < bounds.w);
      post.plates[plate].deep(deep || names);
      remaster.gi.paused = true;
      shadowMap.enabled = production.shadows ?? shadowed;
      // The office shades its walls with sky uniforms that every toon material shares.
      if (host.office && !live) host.office.sky.shading(false);
      // Even out of sight the act still sets the grade, the light on the hands and the names over friends.
      if (draw) {
        post.plates[plate].crop(renderer, names ? null : bounds);
        const target = post.plates[plate].color;
        if (target.scissorTest && act.windowed) {
          // Cull at the jambs as well as the edges of the screen. Keep the height for the office's point sizes.
          const { x, z } = target.scissor;
          const { z: width, w: height } = target.viewport;
          projection.makeScale(width / z, 1, 1).setPosition((width - 2 * x - z) / z, 0, 0);
          through.projectionMatrix.premultiply(projection);
          through.projectionMatrixInverse.copy(through.projectionMatrix).invert();
          target.viewport.set(x, 0, z, height);
          try {
            remaster.renderInto(target, act.scene, through, live);
          } finally {
            target.viewport.set(0, 0, width, height);
            through.updateProjectionMatrix();
          }
        } else remaster.renderInto(target, act.scene, through, live);
      }
    } finally {
      shadowMap.enabled = shadowed;
      remaster.gi.paused = paused;
      throwable.group.removeFromParent();
      figures.group.removeFromParent();
      act.drawn?.();
      host.office?.sky.shading(true);
    }
    if (draw) post.glow(renderer, plate, act.look);
  }

  function clip({ act, owner }: Place<K>, cue: Cue, through: THREE.PerspectiveCamera) {
    const venue = act.venue(cue, owner);
    through.near = venue.near ?? 0.05 * owner.size;
    through.far = venue.far ?? 4000;
    through.updateProjectionMatrix();
    through.updateMatrixWorld();
  }

  const spot = new THREE.Vector3();
  const part = new THREE.Vector4();
  const reverse = new THREE.Vector4();
  function withBloom(area: THREE.Vector4, width: number, height: number) {
    if (area.x >= area.z || area.y >= area.w) return area;
    // The five levels of bloom reach outside the opening. Leave three texels per level down and two back up.
    const dx = 224 / width;
    const dy = 224 / height;
    return area.set(Math.max(0, area.x - dx), Math.max(0, area.y - dy), Math.min(1, area.z + dx), Math.min(1, area.w + dy));
  }
  const eye = new THREE.Vector3();
  const bright = new THREE.Vector3();
  const sizeIn = ({ act, owner }: Place<K>, cue: Cue) => act.venue(cue, owner).size ?? 1;
  /** Puts the body down somewhere it did not walk to. */
  function appear(place: Place<K>, cue: Cue, arrival = place.act.spawn(cue)) {
    const { act, owner } = place;
    const { at, yaw } = arrival;
    owner.deeds.clear();
    owner.trail.clear();
    body.place(at, yaw ?? bearing(at, act.focus(cue, spot, owner)), sizeIn(place, cue));
    watch(owner, body);
    owner.trail.note({ time: cue.time, at, yaw: owner.yaw, pitch: owner.pitch, size: owner.size, grounded: true, flying: (act.venue(cue, owner).mode ?? 'walk') !== 'walk' });
    gather(place, cue);
  }

  let building = 'building';
  let rehearsing = 0;
  try {
    await told();
    await host.warm(() => {
      const studio = new THREE.PMREMGenerator(renderer);
      studio.fromScene(new THREE.Scene(), 0.02).dispose();
      studio.dispose();
    });
    await production.paints?.(kit);
    for (const slot of slots) {
      building = slot.id;
      places.push({ slot, act: keep(await slot.make(kit)), owner: newOwner(body) });
      await told();
    }
    // Compile and upload every place before the clock starts. Each is posed all the way through and drawn from where the
    // owner comes in, looking at what there is to see, so nothing first appears, and stalls, in the middle of one.
    // They share a cast, and each leaves it a little different. The second time round finds everything as the show will.
    camera.aspect = 1.6;
    post.plates[0].size(64, 40);
    for (const [i, place] of [...places, ...places].entries()) {
      const { act, slot } = place;
      const stride = STRIDES[i < places.length ? 0 : 1];
      if (i === places.length) practice.again();
      const next = order[order.indexOf(slot) + 1];
      const pose = (time: number) => {
        building = slot.id;
        rehearsing = time;
        const cue = cueAt(time, soft);
        appear(place, cue);
        body.see(camera);
        clip(place, cue, camera);
        shoot(place, cue, 0, camera);
      };
      const practise = async (time: number) => {
        const mix = await practice.pose(() => pose(time));
        await breathe(signal);
        return mix;
      };
      /** Lights can change twice between two poses, and what is lit in between takes other shaders. */
      const between = async (from: number, mix: string, to: number, other: string): Promise<void> => {
        if (mix === other || to - from < BLINK) return;
        const middle = (from + to) / 2;
        const found = await practise(middle);
        await between(from, mix, middle, found);
        await between(middle, found, to, other);
      };
      // It shows through the seams at both ends as well.
      const starts = Math.max(opens, timeOfBar(slot.from) - (timeOfBeat(slot.lead) - timeOfBeat(0)));
      const ends = next ? timeOfBar(next.from) + timeOfBeat(next.tail) - timeOfBeat(0) : timeOfBar(end) + after;
      let last = starts;
      let mix = await practise(starts);
      while (last < ends) {
        const time = Math.min(ends, last + stride);
        const found = await practise(time);
        await between(last, mix, time, found);
        [last, mix] = [time, found];
      }
      await practice.shadows();
      host.rehearsing = false;
      practice.keep(act.scene, () => pose(timeOfBar(slot.from + 0.02)));
      host.rehearsing = true;
      await told();
    }
    if (office)
      await practice.pose(() => {
        building = office.slot.id;
        rehearsing = opens / 2;
        const cue = cueAt(opens / 2, soft);
        appear(office, cue, { at: host.camera.position.clone(), yaw: 0 });
        body.see(camera);
        clip(office, cue, camera);
        shoot(office, cue, 0, camera);
      });
    host.rehearsing = false;
    // The rehearsal was postage-stamp sized. Allocate the real plates now, not on the first beat.
    const { width, height } = remaster.sizes().render;
    const first = cueAt(timeOfBar(slots[0].from), soft);
    const opening = places[0];
    building = opening.slot.id;
    camera.aspect = host.camera.aspect;
    for (const plate of [0, 1] as const) {
      const preview = plate === 0 && opening.act.preview;
      const cue = preview ? cueAt(preview.time, soft) : first;
      rehearsing = cue.time;
      if (plate === 0 || opening.act.preview) {
        appear(opening, cue, preview ? { ...opening.act.spawn(cue), yaw: preview.yaw } : undefined);
        body.see(camera);
        clip(opening, cue, camera);
      }
      post.plates[plate].size(width, height);
      shoot(opening, cue, plate, camera, true);
      await settle();
    }
    post.compose(look(), null, null, 0, 1);
    await renderer.compileAsync(post.scene, post.camera);
    await renderer.compileAsync(figures.names, camera);
    // Drawing only queues work, and the song must not start with a second of it still ahead of the first frame.
    await settle();
  } catch (error) {
    options.onFailure?.(building, rehearsing);
    throw error;
  }

  let where: Place<K> | null = null;
  let joined: Link | null = null;
  /** The place that link leads into. One seam can begin in the very frame the last one ends. */
  let joins: Place<K> | null = null;
  /** The owner has come in from the office, and the first place has not closed round them yet. */
  let entering = false;
  /** From the body's eyes to the ones they came in with. */
  const lag = { at: new THREE.Vector3(), left: 0 };
  let now = cueAt(clock.currentTime, soft);
  let scene = cast(now);
  /** Throws that are still being wound up. */
  let winding: { at: number; side: 1 | -1 }[] = [];
  let pitched = { at: -Infinity, side: 1 as 1 | -1 };
  const doing: HandsOn = { grip: 'free', handle: null, did: null, speed: new THREE.Vector3(), light: new THREE.Vector3(0, 1, 0), pitch: 0, meets: Infinity, cues: body.cues, kick: 0, lens: 60 };
  const handle: NonNullable<HandsOn['handle']> = { at: new THREE.Vector3(), yaw: 0, roll: 0, apart: 0.36, upright: false, works: false, only: 0 };

  const leaning = new THREE.Vector3();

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
      doing.handle = Object.assign(handle, {
        yaw: held.yaw - body.yaw,
        roll: held.roll ?? 0,
        apart: held.apart ?? 0.36,
        upright: held.upright instanceof THREE.Vector3 ? facing(leaning.copy(held.upright).normalize()) : (held.upright ?? false),
        works: held.works ?? false,
        only: held.hand ? (held.hand === 'right' ? 1 : -1) : 0,
      });
    }
    facing(doing.speed.copy(body.velocity)).divideScalar(size);
    facing(
      doing.light
        .subVectors(act.focus(cue, spot, owner), owner.at)
        .setY(0)
        .normalize()
        .setY(1.1),
    );
    Object.assign(doing, { ready: !!act.prompt?.(cue, owner), pitch: body.pitch, kick: cue.kick, lens: camera.fov, meets: doing.speed.y < 0 ? body.over / -doing.speed.y : Infinity });
  }

  /** What the owner threw is heard as it leaves, when it hits something and when it goes off, the quieter the further away. */
  function listen({ deeds, eye: ear, size }: Owner, before: number) {
    for (const thrown of inFlight(deeds, now)) {
      const heard = (after: number) => thrown.at + after > before && thrown.at + after <= now.time;
      const near = (after: number) => 1 / (1 + whereabouts(thrown, after, spot).multiplyScalar(thrown.size).distanceTo(ear) / (7 * size));
      if (heard(0)) host.sound('whoosh', 0.45);
      for (const { after } of thrown.hits) if (heard(after)) host.sound('thud', 0.7 * near(after));
      if (heard(thrown.burst - thrown.at)) host.sound('pop', near(thrown.burst - thrown.at));
    }
  }

  function cast(cue: Cue): Scene<K> {
    if (leaving && office) {
      const { from, gone, takes, lingers } = leaving;
      if (lingers) return { from, to: null, home: from, progress: 0, seam: 'cut' };
      const progress = Math.min(1, gone / takes);
      foyer!.lights(progress);
      if (from === office) return { from, to: null, home: office, progress: 0, seam: 'cut' };
      const home = progress < CROSSES ? from : office;
      if (!leaving.held) return { from, to: office, home, progress, seam: 'mix' };
      // It closes round them, so it is the show that is inside the ring, and the office that was there all along.
      return { from: office, to: from, home, progress: 1 - progress, seam: 'ring' };
    }
    if (entering && office && cue.time < OPENS[1]) {
      const [first] = places;
      const alone = cue.time < -OPENS[0];
      return { from: office, to: alone ? null : first, home: cue.time < 0 ? office : first, progress: alone ? 0 : (cue.time + OPENS[0]) / (OPENS[0] + OPENS[1]), seam: first.act.scene === office.act.scene ? 'mix' : 'ring' };
    }
    entering = false;
    const { on, next, progress } = billing(order, cue);
    const pick = (index: number | null) => places.find((place) => place.slot === order[index ?? -1]);
    const from = pick(on);
    const to = pick(next);
    const home = next !== null && cue.bar >= order[next].from ? to : from;
    if (from && to && home) return { from, to, home, progress, seam: to.slot.seam };
    const only = from ?? to ?? places[0];
    return { from: only, to: null, home: only, progress: 0, seam: 'cut' };
  }
  /** On the way home it is the place they are in that closes up inside the ring, so they go through the seam from its far side. */
  const backwards = () => !!leaving && !!scene.to && scene.from === office;
  /** Seconds until the body crosses into a place. */
  function wait(to: Place<K>, cue: Cue) {
    if (leaving) return leaving.takes * CROSSES - leaving.gone;
    return (entering ? 0 : timeOfBar(to.slot.from)) - cue.time;
  }
  function join(from: Place<K>, to: Place<K>, cue: Cue): Link {
    joins = backwards() ? from : to;
    to.owner.deeds.clear();
    // Until the two are joined it has never seen the owner, so it gets them as if they had just appeared.
    const here = { at: body.pos.clone(), yaw: body.yaw };
    // Somebody already standing in the room it is set in stays right there.
    const stays = leaving ? !leaving.held : entering && to.act.scene === from.act.scene;
    const arrival: Arrival = stays ? { ...here, from: here } : { ...(to.act.arrive?.(cue, from.owner) ?? to.act.spawn(cue)), ...(leaving && { from: here }) };
    const step = leaving ? undefined : from.act.doorstep?.(cue, from.owner);
    if (step) arrival.from = { at: step.at.clone(), yaw: step.yaw };
    const fixed = !!arrival.from || body.riding;
    const ends = leaving ? undefined : from.act.leaves?.(cue, from.owner);
    if (ends) arrival.from ??= { at: ends.clone(), yaw: body.yaw };
    const walking = (from.act.venue(cue, from.owner).mode ?? 'walk') === 'walk';
    const destination = to.act.venue(cue, to.owner);
    const laid = link(from.owner, arrival, to.act.focus(cue, spot, to.owner), destination.size ?? 1, walking ? body.safe.y : body.pos.y, Math.max(0, wait(to, cue)));
    if (!fixed && (destination.mode ?? 'walk') === 'walk') {
      // A flyer can dive during the lead. Keep the air below their arrival, but not a descent through the ground.
      const { x, y, z } = arrival.at;
      laid.floor = walking ? y : Math.min(y, destination.ground(x, z, y));
    }
    return !backwards() ? laid : flip(laid, { at: arrival.at, yaw: arrival.yaw ?? body.yaw, size: sizeIn(to, cue) });
  }
  function see(through: THREE.PerspectiveCamera) {
    body.see(through);
    if (lag.left > 0) through.position.addScaledVector(lag.at, ramp(lag.left, 0, SETTLES));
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
    friends: squad.friends,
    /** The owner's eyes, in the metres of the place they are in. */
    camera,
    /** Light on their hands, and what those are made of if it is not the usual. */
    hands,
    get handsOf() {
      return handsOf;
    },
    /** What they are doing, for `Hands`. */
    doing: doing as Readonly<HandsOn>,
    dispose,
    see,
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
    /** Whether the place would still ask for what it asks for now in so many seconds, if they stayed as they are. */
    asksFor(seconds: number): boolean {
      if (!where || leaving) return false;
      const { slot, act, owner } = where;
      const then = cueAt(now.time + seconds, soft);
      const next = order[order.indexOf(slot) + 1];
      return !(next && then.bar >= next.from) && act.prompt?.(then, owner) === act.prompt?.(now, owner);
    },
    /** When `clock` starts for a show that opens around the owner in the live office: this long before the recording. */
    opens,
    /** Opens the show round the owner where they stand. `eyes` is where the office had their eyes. */
    enter({ at, yaw }: Pose, eyes: THREE.Vector3) {
      if (!foyer || !office) return;
      foyer.open(at, yaw);
      leaving = null;
      entering = true;
      appear(office, (now = cueAt(clock.currentTime, soft)));
      where = office;
      lag.at.copy(eyes).sub(body.eye(eye));
      lag.left = SETTLES;
    },
    /** Starts the way back to a spot in the office, or, given none, to where they are because they already stand in it. `ended` when they heard all of it. Keep stepping until `left` is 1. */
    exit(to: Pose | null, ended = false) {
      if (!foyer || (leaving && (!leaving.lingers || ended))) return;
      entering = false;
      const from = where ?? scene.home;
      const lingers = ended && !to && after > 0 && from.slot === order.at(-1);
      leaving = { from, gone: 0, held: to && body.pos.clone(), takes: lingers ? after : HOMEWARD, lingers };
      foyer.close(to?.at ?? body.pos, to?.yaw ?? body.yaw, leaving.from === office ? 'here' : to ? 'away' : 'room');
      joined = null;
    },
    /** How much of the way back to the office is behind them. */
    get left() {
      return leaving ? Math.min(1, leaving.gone / leaving.takes) : 0;
    },
    /** Whether the last place goes on although the song is over. */
    get lingers() {
      return !!leaving?.lingers;
    },
    /** The next stretch of the show with two places in every frame, and the seconds until it starts and ends. */
    get ahead(): { seam: Seam; starts: number; ends: number } | null {
      if (leaving) return { seam: scene.seam, starts: 0, ends: leaving.takes - leaving.gone };
      if (entering && office) return { seam: places[0].act.scene === office.act.scene ? 'mix' : 'ring', starts: -OPENS[0] - now.time, ends: OPENS[1] - now.time };
      for (const { from, seam, lead, tail } of order) {
        const beat = (from - 1) * 4;
        const ends = timeOfBeat(beat + tail) - now.time;
        if (seam !== 'cut' && ends > 0) return { seam, starts: timeOfBeat(beat - lead) - now.time, ends };
      }
      return null;
    },
    /** Puts the owner where the place on stage starts them, whatever they were doing. */
    appear() {
      if (leaving?.lingers) leaving = null;
      where = null;
      entering = false;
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
      if (leaving) leaving.gone += dt;
      lag.left = Math.max(0, lag.left - dt);
      now = cueAt(clock.currentTime, soft);
      scene = cast(now);
      const { from, to, home } = scene;
      let yaw = input.yaw;
      const back = now.time < before - BACK;
      if (!where || back || (home !== where && home !== from && home !== to)) {
        joined = null;
        winding = [];
        pitched.at = -Infinity;
        appear(home, now);
        yaw = body.yaw;
      } else if (home !== where) {
        const fits = home === office || where === office || (order.indexOf(home.slot) === order.indexOf(where.slot) + 1 && now.time - before < 2);
        if (fits) {
          if (!leaving && where.act.doorstep) joined = null;
          joined ??= join(where, home, now);
          lower(joined, body.pos.y);
          const { to: over, turn, scale } = backwards() ? flip(joined, joined.began) : joined;
          body.shift(over, turn, scale);
          // Nobody is thrown across the office by whatever they were riding.
          if (leaving?.held) body.place(body.pos);
          home.owner.trail.bring(where.owner.trail, over, turn, scale);
          yaw += turn;
        } else {
          joined = null;
          appear(home, now);
          yaw = body.yaw;
        }
      }
      where = home;
      if (joins !== to) joined = null;
      if (to) {
        watch(from === home ? from.owner : to.owner, body);
        // Dropped into the middle of a seam, the place already left has to be joined on backwards.
        if (!joined && home === to && !backwards()) scene = { from: to, to: null, home: to, progress: 0, seam: 'cut' };
        else {
          // The next place is behind a door that is on its way to them, and comes with it.
          if (home === from && !leaving && from.act.doorstep) joined = null;
          joined ??= backwards() && home === to ? join(to, from, now) : join(from, to, now);
        }
      }
      for (const place of places) place.owner.here = place === home;
      if (office) office.owner.here = office === home;
      const { act, owner } = home;
      owner.deeds.rewind(now.time);
      owner.trail.rewind(now.time);
      watch(owner, body);
      const waits = home === leaving?.from ? leaving.held : null;
      if (waits) body.hold(waits);
      else if (dt > 0 && (!leaving || leaving.lingers)) act.play?.(now, owner, dt);
      const venue = act.venue(now, owner);
      // A track would carry them on, and the office is coming to where they were.
      body.step(dt, { ...input, yaw }, waits ? { ...venue, keep: undefined } : venue);
      watch(owner, body);
      owner.trail.note({ time: now.time, at: owner.at, yaw: owner.yaw, pitch: owner.pitch, size: owner.size, grounded: owner.grounded, flying: body.flying, stride: body.stride, carried: body.carried });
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
      for (const { at, side } of winding) if (now.time >= at) toss(owner, now, venue, production.score, side);
      if (dt > 0) listen(owner, before);
      winding = winding.filter(({ at }) => now.time < at);
      handsOn(home, now);
      if (scene.to) {
        if (joined && scene.from === home) lower(joined, body.pos.y);
        mirror(scene.from === home ? scene.to : scene.from);
      }
    },
    draw(percent = Math.round(remaster.resolution * 100)) {
      const { from, to, home, progress } = scene;
      const seam = to && (soft && scene.seam !== 'cut' ? 'mix' : scene.seam);
      const { render, output } = remaster.sizes();
      const width = Math.max(1, Math.min(render.width, Math.round((output.width * percent) / 100)));
      const height = Math.max(1, Math.min(render.height, Math.round((output.height * percent) / 100)));
      for (const plate of post.plates) plate.size(render.width, render.height, width, height);
      camera.aspect = beyond.aspect = host.camera.aspect;
      see(camera);
      clip(home, now, camera);
      const deep = seam === 'ring' || seam === 'level' || seam === 'door' || seam === 'hull';
      if (to && joined) {
        const inward = home === from;
        see(beyond);
        beyond.position.applyMatrix4(inward ? joined.to : joined.back);
        beyond.rotation.y += inward ? joined.turn : -joined.turn;
        shape(seam!, progress, from.owner, joined, gate);
        // On the way home it is the office that shapes the seam, whatever the place they leave had in mind.
        if (!leaving || from === office) from.act.gate?.(now, from.owner, progress, gate);
        if (gate.turn) {
          // Whoever is outside sees the hull go round, and whoever is inside sees everything else go round the hull.
          spot.copy(gate.at);
          if (inward) spot.applyMatrix4(joined.to);
          const turn = inward ? gate.turn : -gate.turn;
          beyond.position.sub(spot).applyAxisAngle(UP, turn).add(spot);
          beyond.rotation.y += turn;
        }
        clip(inward ? to : from, now, beyond);
      }
      const [eyes, ahead] = home === from ? [camera, beyond] : [beyond, camera];
      const over = (place: Place<K>) => (joined && place !== home ? (home === from ? joined.to : joined.back) : null);
      const hull = seam === 'hull' && joined ? framed(gate, eyes, part) : null;
      if (hull) {
        // Nothing this side of the glass belongs to the place in it.
        eyes.near = Math.max(eyes.near, depth(gate, eyes) - 0.01 * gate.radius);
        eyes.updateProjectionMatrix();
      }
      const other = to && joined && progress > 0 && progress < 1 ? opening(seam!, gate, eyes, part) : null;
      // Only a fold through the eye divides both pictures. Otherwise the near one can cover any part of the opening.
      const fold = other === 1 && seam === 'level' && opening(seam, gate, eyes, reverse, 1) === 0;
      const room = seam === 'ring' && to && joined && progress > 0 && progress < 1 && to.act.enclosure?.(now);
      const hidden = room && joined && enclosed(gate, joined, ahead, room);
      const first = hidden ? reverse.setScalar(0) : other === 0 ? part : fold ? reverse : null;
      shoot(from, now, 0, eyes, deep, over(from), first ? withBloom(first, width, height) : hull);
      if (to) {
        // Inside the glass only the first room supplies depth. Leave both resolves on near the skin for shader precision.
        const inside = hull && outside(gate, eyes.position) < -0.001 * gate.radius;
        // Before crossing a door, only a surface on this side can cover the opening or its edge.
        const door = seam === 'door' && spot.subVectors(eyes.position, gate.at).dot(gate.normal) > 0.001;
        shoot(to, now, 1, ahead, deep && !inside && !door, over(to), other === 1 ? withBloom(part, width, height) : null);
      }
      hands.copy(from.act.look.hands);
      if (to) hands.lerp(to.act.look.hands, progress);
      ({ handsOf } = (to && progress > 0.5 ? to : from).act.look);
      post.compose(from.act.look, to?.act.look ?? null, to && joined && { seam: seam!, progress, gate, camera: eyes, next: ahead, scale: joined.scale }, now.time, remaster.settings.exposure, remaster.concert ? 0 : 1 - width / render.width);
      remaster.finish(post, percent);
      remaster.concertForeground(percent);
      figures.drawNames(renderer, camera, post.plates[home === from ? 0 : 1].color);
    },
  };
}
