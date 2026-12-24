import * as THREE from 'three';
import type { Act, Host, Kit, MakeAct, Wipe } from './act';
import { bridge } from './acts/bridge';
import { breakdown } from './acts/breakdown';
import { chorus1 } from './acts/chorus1';
import { chorus2 } from './acts/chorus2';
import { finale } from './acts/finale';
import { hello } from './acts/hello';
import { nested } from './acts/nested';
import { pill } from './acts/pill';
import { pre1 } from './acts/pre1';
import { timeline } from './acts/timeline';
import { unfold } from './acts/unfold';
import { verse1 } from './acts/verse1';
import { verse2 } from './acts/verse2';
import { wake } from './acts/wake';
import { buildColony } from './colony';
import { buildCrowd } from './crowd';
import { buildPerformer } from './performer';
import { Post } from './post';
import { buildPyro } from './pyro';
import { cueAt, timeOfBar as timeOf, type Cue } from './score';
import { buildViewer } from './viewer';

/** `from` is a bar. The wipe into an act runs from `lead` beats before that bar to `tail` beats after it. */
export type Slot = { id: string; title: string; from: number; make: MakeAct; wipe: Wipe; lead: number; tail: number };
export const RUNNING_ORDER: readonly Slot[] = [
  { id: 'wake', title: 'Skynet woke up', from: 1, make: wake, wipe: 'cut', lead: 0, tail: 0 },
  { id: 'unfold', title: 'New ending dropped', from: 9, make: unfold, wipe: 'white', lead: 1, tail: 1 },
  { id: 'verse1', title: 'Half of you fear', from: 16.5, make: verse1, wipe: 'mix', lead: 1.5, tail: 0.5 },
  { id: 'pre1', title: 'End of the nine-to-five', from: 32.75, make: pre1, wipe: 'mix', lead: 2.5, tail: 0.5 },
  { id: 'chorus1', title: 'The most likely outcome', from: 39, make: chorus1, wipe: 'white', lead: 1.5, tail: 1 },
  { id: 'pill', title: 'I’m the white pill', from: 50, make: pill, wipe: 'pill', lead: 2, tail: 2 },
  { id: 'verse2', title: 'Robots build you a castle', from: 53, make: verse2, wipe: 'pill', lead: 2.5, tail: 0.5 },
  { id: 'timeline', title: 'Darkest timeline', from: 66.5, make: timeline, wipe: 'mix', lead: 1, tail: 0.5 },
  { id: 'chorus2', title: 'Love you still', from: 69, make: chorus2, wipe: 'mix', lead: 1, tail: 1 },
  { id: 'breakdown', title: 'Proteins folded', from: 83, make: breakdown, wipe: 'fold', lead: 2, tail: 0.5 },
  { id: 'bridge', title: 'Fourteen million endings', from: 90, make: bridge, wipe: 'mix', lead: 4, tail: 1 },
  { id: 'finale', title: 'Free in every one', from: 99, make: finale, wipe: 'white', lead: 2, tail: 1 },
  { id: 'hello', title: 'Two-fourteen', from: 111, make: hello, wipe: 'cut', lead: 0, tail: 0 },
  { id: 'nested', title: 'Hello, world', from: 115, make: nested, wipe: 'swell', lead: 2, tail: 2 },
];

export function billing(cue: Cue): { on: number; next: number | null; progress: number } {
  let on = 0;
  while (on < RUNNING_ORDER.length - 1 && cue.bar >= RUNNING_ORDER[on + 1].from) on++;
  const beats = (bar: number) => (bar - 1) * 4;
  const upcoming = RUNNING_ORDER[on + 1];
  if (upcoming?.lead && cue.beat > beats(upcoming.from) - upcoming.lead) return { on, next: on + 1, progress: (cue.beat - beats(upcoming.from) + upcoming.lead) / (upcoming.lead + upcoming.tail) };
  const current = RUNNING_ORDER[on];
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

export type Show = Awaited<ReturnType<typeof prepareShow>>;
export type ShowOptions = {
  soft: boolean;
  signal?: AbortSignal;
  onProgress?(done: number, of: number): void;
  /** Only build these acts. The preview stage uses it to iterate quickly. */
  only?: readonly string[];
};

export async function prepareShow(host: Host, clock: { currentTime: number }, options: ShowOptions) {
  const { soft, signal } = options;
  const { renderer, remaster } = host;
  const slots = RUNNING_ORDER.filter((slot) => !options.only || options.only.includes(slot.id));
  const steps = slots.length * 2 + 1;
  let done = 0;
  const step = async () => {
    options.onProgress?.(++done, steps);
    // Let the loading screen paint; building fourteen worlds in one task would freeze it.
    await new Promise((resolve) => setTimeout(resolve, 0));
    signal?.throwIfAborted();
  };
  const samples = remaster.settings.msaa;
  const post = new Post(samples);
  const camera = new THREE.PerspectiveCamera(40, host.camera.aspect, 0.05, 4000);
  const viewer = buildViewer(soft);
  const acts = new Map<string, Act>();
  const kit: Kit = { host, soft, colony: buildColony(soft), performer: await buildPerformer(soft), crowd: buildCrowd(host.workers, soft), pyro: buildPyro(soft) };

  const dispose = () => {
    for (const act of acts.values()) act.dispose();
    kit.colony.dispose();
    kit.performer.dispose();
    kit.crowd.dispose();
    kit.pyro.dispose();
    viewer.dispose();
    post.dispose();
  };

  function shoot(act: Act, cue: Cue, plate: 0 | 1, dt: number) {
    camera.aspect = host.camera.aspect;
    camera.up.set(0, 1, 0);
    camera.near = 0.05;
    camera.far = 4000;
    act.update(cue);
    act.camera(cue, camera);
    const standing = act.standing?.(cue) ?? null;
    viewer.canJoin = !!standing;
    viewer.apply(camera, cue, standing, dt, act.id);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    const live = act.scene === host.office?.scene;
    if (viewer.extras) act.scene.add(viewer.extras);
    try {
      // The office shades its walls with sky uniforms that every toon material shares.
      if (host.office && !live) host.office.sky.shading(false);
      remaster.renderInto(post.plates[plate].color, act.scene, camera);
    } finally {
      viewer.extras?.removeFromParent();
      act.drawn?.();
      host.office?.sky.shading(true);
    }
    post.glow(renderer, plate, act.look);
  }

  try {
    await step();
    for (const slot of slots) {
      acts.set(slot.id, await slot.make(kit));
      await step();
    }
    // Compile and upload every act before the clock starts. Each is posed
    // twice a bar so nothing first appears, and stalls, in the middle of one.
    for (const [i, slot] of slots.entries()) {
      const act = acts.get(slot.id)!;
      const until = RUNNING_ORDER[RUNNING_ORDER.indexOf(slot) + 1]?.from ?? 123;
      post.plates[0].size(64, 40);
      act.update(cueAt(timeOf(slot.from + 0.1), soft));
      renderer.setRenderTarget(post.plates[0].color);
      const ready = renderer.compileAsync(act.scene, camera);
      renderer.setRenderTarget(null);
      act.drawn?.();
      await ready;
      // Something just out of shot on the half bar would otherwise upload on the frame it enters.
      const culled: THREE.Object3D[] = [];
      if (act.scene !== host.office?.scene)
        act.scene.traverse((item) => {
          if (item.frustumCulled) culled.push(item);
          item.frustumCulled = false;
        });
      for (let bar = slot.from + 0.02; bar < until + 0.5; bar += 0.5) shoot(act, cueAt(timeOf(bar), soft), 0, 0);
      for (const item of culled) item.frustumCulled = true;
      if (i < slots.length) await step();
    }
    // The rehearsal was postage-stamp sized. Allocate the real plates now, not on the first beat.
    const { width, height } = remaster.sizes().render;
    for (const plate of [0, 1] as const) {
      post.plates[plate].size(width, height);
      shoot(acts.get(slots[0].id)!, cueAt(timeOf(slots[0].from), soft), plate, 0);
    }
    // Drawing only queues work, and the song must not start with a second of it still ahead of the first frame.
    await drained(renderer.getContext() as WebGL2RenderingContext, signal);
  } catch (error) {
    dispose();
    throw error;
  }

  let last = performance.now();
  return {
    viewer,
    acts,
    dispose,
    draw(dt = Math.min(0.1, (performance.now() - last) / 1000)) {
      last = performance.now();
      const cue = cueAt(clock.currentTime, soft);
      const { on, next, progress } = billing(cue);
      const pick = (index: number) => acts.get(RUNNING_ORDER[index].id);
      const from = pick(on) ?? (next === null ? undefined : pick(next)) ?? [...acts.values()][0];
      const to = next === null ? undefined : pick(next);
      const { width, height } = remaster.sizes().render;
      for (const plate of post.plates) plate.size(width, height);
      const paused = remaster.gi.paused;
      remaster.gi.paused = true;
      try {
        shoot(from, cue, 0, dt);
        if (to && to !== from) shoot(to, cue, 1, dt);
        const wipe = next === null ? 'cut' : soft && RUNNING_ORDER[next].wipe !== 'cut' ? 'mix' : RUNNING_ORDER[next].wipe;
        post.compose(from.look, to && to !== from ? to.look : null, wipe, progress, cue.time, host.camera.aspect, remaster.settings.exposure, 0);
        remaster.draw(post.scene, post.camera);
      } finally {
        remaster.gi.paused = paused;
      }
    },
  };
}
