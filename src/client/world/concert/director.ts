import * as THREE from 'three';
import type { Act, Host, MakeAct, Wipe } from './act';
import { Post } from './post';
import type { Cue, Score } from './score';
import { buildViewer, type Throwable } from './viewer';

/** `from` is a bar. The wipe into an act runs from `lead` beats before that bar to `tail` beats after it. */
export type Slot<K> = { id: string; title: string; from: number; make: MakeAct<K>; wipe: Wipe; lead: number; tail: number };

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
  score: Pick<Score, 'cueAt' | 'timeOfBar' | 'timeOfBeat'>;
  /** The bar the recording ends on. */
  end: number;
  /** Whatever the acts share. The director owns it and disposes of it. */
  kit(host: Host, soft: boolean): Promise<K & { dispose(): void }>;
  throwable(soft: boolean): Throwable;
  /** Puts what the acts share back as it was built. Runs before every act poses, so none inherits another's state. */
  reset?(kit: K): void;
};
export type Show = Awaited<ReturnType<typeof direct>>;

/** Builds every act, rehearses the whole show off screen, and then draws it at the clock's time. */
export async function direct<K>(production: Production<K>, host: Host, clock: { currentTime: number }, options: ShowOptions) {
  const { order, end } = production;
  const { cueAt, timeOfBar, timeOfBeat } = production.score;
  const { soft, signal } = options;
  const { renderer, remaster } = host;
  const slots = order.filter((slot) => !options.only || options.only.includes(slot.id));
  const steps = slots.length * 2 + 1;
  let done = 0;
  const step = async () => {
    options.onProgress?.(++done, steps);
    // Let the loading screen paint; building a dozen worlds in one task would freeze it.
    await new Promise((resolve) => setTimeout(resolve, 0));
    signal?.throwIfAborted();
  };
  const samples = remaster.settings.msaa;
  const post = new Post(samples);
  const camera = new THREE.PerspectiveCamera(40, host.camera.aspect, 0.05, 4000);
  const viewer = buildViewer(soft, production.throwable(soft), timeOfBeat);
  const acts = new Map<string, Act>();
  const kit = await production.kit(host, soft);

  const dispose = () => {
    for (const act of acts.values()) act.dispose();
    kit.dispose();
    viewer.dispose();
    post.dispose();
  };

  function shoot(act: Act, cue: Cue, plate: 0 | 1, dt: number) {
    camera.aspect = host.camera.aspect;
    camera.up.set(0, 1, 0);
    camera.near = 0.05;
    camera.far = 4000;
    production.reset?.(kit);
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
      const until = order[order.indexOf(slot) + 1]?.from ?? end;
      post.plates[0].size(64, 40);
      production.reset?.(kit);
      act.update(cueAt(timeOfBar(slot.from + 0.1), soft));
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
      for (let bar = slot.from + 0.02; bar < until + 0.5; bar += 0.5) shoot(act, cueAt(timeOfBar(bar), soft), 0, 0);
      for (const item of culled) item.frustumCulled = true;
      if (i < slots.length) await step();
    }
    // The rehearsal was postage-stamp sized. Allocate the real plates now, not on the first beat.
    const { width, height } = remaster.sizes().render;
    for (const plate of [0, 1] as const) {
      post.plates[plate].size(width, height);
      shoot(acts.get(slots[0].id)!, cueAt(timeOfBar(slots[0].from), soft), plate, 0);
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
      const { on, next, progress } = billing(order, cue);
      const pick = (index: number) => acts.get(order[index].id);
      const from = pick(on) ?? (next === null ? undefined : pick(next)) ?? [...acts.values()][0];
      const to = next === null ? undefined : pick(next);
      const { width, height } = remaster.sizes().render;
      for (const plate of post.plates) plate.size(width, height);
      const paused = remaster.gi.paused;
      remaster.gi.paused = true;
      try {
        shoot(from, cue, 0, dt);
        if (to && to !== from) shoot(to, cue, 1, dt);
        const wipe = next === null ? 'cut' : soft && order[next].wipe !== 'cut' ? 'mix' : order[next].wipe;
        post.compose(from.look, to && to !== from ? to.look : null, wipe, progress, cue.time, host.camera.aspect, remaster.settings.exposure, 0);
        remaster.draw(post.scene, post.camera);
      } finally {
        remaster.gi.paused = paused;
      }
    },
  };
}
