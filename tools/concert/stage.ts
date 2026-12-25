import * as THREE from 'three';
import { GpuTimer } from '../../src/client/gpu-timer';
import { ConcertFrames } from '../../src/client/runtime/concert-frames';
import { REMASTER_DEFAULTS, resolveRemaster } from '../../src/client/remaster-settings';
import { Hands } from '../../src/client/world/hands';
import { setWorkerModel } from '../../src/client/world/character/worker-model';
import type { Grip } from '../../src/client/world/concert/act';
import type { Input } from '../../src/client/world/concert/body';
import type { Show } from '../../src/client/world/concert/director';
import { promptText } from '../../src/client/world/concert/prompt';
import { inView, LENS } from '../../src/client/world/concert/squad';
import { loadPropManifest, preloadProps, propScene } from '../../src/client/world/props';
import { Remaster } from '../../src/client/world/remaster';
import { bot, type Bot } from './bots';

// Runs the show without an office around it, with a made-up owner walking through it. A copy of the office stands in
// for the live one.
const q = new URLSearchParams(location.search);
const load = async () =>
  q.get('show') === 'yard'
    ? import('./yard')
    : q.get('show') === 'bliss'
      ? { ...(await import('../../src/client/world/bliss/show')), ...(await import('../../src/client/world/bliss/score')) }
      : { ...(await import('../../src/client/world/whitepill/show')), ...(await import('../../src/client/world/whitepill/score')) };
const canvas = document.querySelector('canvas')!;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: true });
renderer.setPixelRatio(Number(q.get('dpr') ?? 1));
const camera = new THREE.PerspectiveCamera(50, 1, 0.05, 1000);
const hands = new Hands('#35c6e6', '#e8b48c');
const resize = () => {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  hands.setAspect(camera.aspect);
};
resize();
const lights = { sun: new THREE.DirectionalLight(), hemi: new THREE.HemisphereLight(), ambient: new THREE.AmbientLight() };
const settings = resolveRemaster(REMASTER_DEFAULTS);
const remaster = new Remaster(renderer, new THREE.Scene(), lights, settings, () => undefined, null);
remaster.configure(settings);
remaster.resized(1, innerHeight);
addEventListener('resize', () => void (resize(), remaster.resized(1, innerHeight)));

const clock = { currentTime: Number(q.get('t') ?? 0) };
const only = q.get('act')?.split(',');
const names = ['Nibble', 'Bolt', 'Cosmo', 'Pixel', 'Widget', 'Echo', 'Dot', 'Gizmo'];
const colors = ['#ee6018', '#35c6e6', '#a673ff', '#ff6399', '#9fd65a', '#ffc861', '#e8e4da', '#4d7cff'];
/** Seconds between two steps of the made-up owner, so a take is the same every time. */
const STEP = 1 / 60;

/** Seconds a friend may be close up in the view, while the owner turns round or walks up to them. */
const IN_THE_WAY = 0.35;
/** Owner sizes a second that come and go within one frame before it counts as a jump. */
const SPIKE = 20;

type Stats = { calls: number; triangles: number; textures: number; geometries: number; programs: number | undefined };
declare global {
  interface Window {
    stage: {
      ready: boolean;
      error?: string;
      duration: number;
      /** Hands the owner to a bot: `stand`, `roam`, `follow`, `spin`, `jump`, or keys such as `W@0-2.5,Space@1`. */
      bot(name: string): void;
      /** Drops the owner into the song at a time, `lead` seconds early, and lets them live up to it. */
      seek(time: number, lead?: number): void;
      /** Goes on from where they are. */
      play(to: number): void;
      /** Draws where they are now, looking `yaw` and `pitch` degrees away from where they look. */
      draw(yaw?: number, pitch?: number): void;
      where(): object;
      stats(): Stats | object;
      bench(from: number, to: number, frames?: number): Promise<object>;
      /** Lets every kind of owner loose between two times and lists what went wrong. */
      check(from: number, to: number, roamers?: number): Promise<{ bot: string; time: number; what: string }[]>;
      /** Draws every frame between two times, and lists the shaders that were only linked then. Each is a dropped frame. */
      links(from: number, to: number): Promise<{ time: number; place: string; what: string }[]>;
      show?: Show;
    };
  }
}
window.stage = {
  ready: false,
  duration: 0,
  bot: () => undefined,
  seek: () => undefined,
  play: () => undefined,
  draw: () => undefined,
  where: () => ({}),
  stats: () => ({}),
  bench: async () => ({}),
  check: async () => [],
  links: async () => [],
};

(async () => {
  const { prepareShow, DURATION, RUNNING_ORDER, timeOfBar } = await load();
  await loadPropManifest();
  await preloadProps(['droid-worker']);
  const worker = propScene('droid-worker');
  if (worker) setWorkerModel(worker);
  const soft = q.has('soft');
  const show = await prepareShow({ renderer, remaster, office: null, camera, workers: names.map((name, i) => ({ name, color: colors[i] })), sound: () => undefined }, clock, { soft, only });
  const { body } = show;
  const dynamic = q.get('scale') === 'auto';
  const scale = dynamic ? 100 : Number(q.get('scale') ?? 100);
  const quality = new ConcertFrames();
  const sceneTime = new GpuTimer(renderer.getContext() as WebGL2RenderingContext);
  if (!Number.isInteger(scale) || scale < 60 || scale > 100) throw new Error('Use --scale 60 to 100');
  /** Which bot, by name and number, so that every seek can start it over and what `check` finds can be played again. */
  let who: [name: string, seed?: number] = [q.get('bot') ?? 'follow', Number(q.get('seed') ?? 1)];
  let mind: Bot = bot(...who);
  let yaw = 0;
  let pitch = 0;
  const grip = q.get('grip') as Grip | null;
  /** Metres from the owner the picture is taken from instead: to the right of the way to what there is to see, up, and along it. */
  const beside = q.get('beside')?.split(',').map(Number);
  if (beside) {
    const see = body.see.bind(body);
    const [there, ahead] = [new THREE.Vector3(), new THREE.Vector3()];
    body.see = (view) => {
      see(view);
      const { act, owner } = show.here;
      act.focus(show.cue, there, owner);
      ahead.subVectors(there, owner.eye).setY(0).normalize();
      const [right, up, along] = beside;
      view.position.set(owner.at.x + ahead.x * along - ahead.z * right, owner.at.y + up, owner.at.z + ahead.z * along + ahead.x * right);
      view.lookAt(there);
    };
  }
  let lyrics: { el: HTMLElement; update(time: number): void } | undefined;
  if (q.has('lyrics')) {
    await import('../../src/client/style.css');
    lyrics = q.get('show') === 'bliss' ? (await import('../../src/client/ui/bliss-lyrics')).blissLyrics(soft) : await (await import('../../src/client/ui/whitepill-lyrics')).whitepillLyrics(soft);
    const over = document.createElement('div');
    over.className = `concert concert-${q.get('show') ?? 'whitepill'}`;
    over.append(lyrics.el);
    document.body.append(over);
  }
  function live(dt: number, input?: Input, presses?: number) {
    const own: ReturnType<Bot> = input ? { input, presses: presses ?? 0 } : mind(show, dt, { yaw, pitch });
    if (own.emote) void (show.emote(own.emote), hands.emote(own.emote));
    show.step(dt, own.input, own.presses);
    yaw = body.yaw;
    pitch = own.input.pitch;
    hands.update(dt, clock.currentTime, {
      yaw,
      pitch,
      walkPhase: body.stride,
      walking: body.moving && body.grounded,
      airborne: !body.grounded,
      jitter: 0,
      grip: null,
      running: body.running,
      still: soft,
      fidgets: false,
      resting: false,
      armBusy: false,
      show: grip ? { ...show.doing, grip, handle: null } : show.doing,
    });
  }
  function draw(turn = 0, tilt = 0, samples?: (number | null)[][]) {
    lyrics?.update(clock.currentTime);
    const { yaw: y, pitch: p } = body;
    body.yaw += THREE.MathUtils.degToRad(turn);
    body.pitch = THREE.MathUtils.clamp(p + THREE.MathUtils.degToRad(tilt), -1.45, 1.45);
    renderer.info.reset();
    show.step(0, { ahead: 0, right: 0, run: false, jump: false, down: false, yaw: body.yaw, pitch: body.pitch });
    if (dynamic) sceneTime.begin();
    const frame = dynamic ? quality.begin(show, scale, false, 1000 / 120, sceneTime.supported) : null;
    show.draw(frame?.percent ?? scale);
    body.yaw = y;
    body.pitch = p;
    if (turn || tilt || beside) return void sceneTime.end();
    hands.setTint(show.hands, show.handsOf);
    const { autoClear } = renderer;
    renderer.autoClear = false;
    renderer.render(hands.scene, hands.camera);
    if (frame && samples) {
      const sample = [clock.currentTime, 0, frame.percent, null];
      samples.push(sample);
      sceneTime.end((ms) => {
        frame.measured?.(ms);
        sample[3] = ms;
      });
    } else if (frame) sceneTime.end(frame.measured);
    renderer.autoClear = autoClear;
  }
  const play = (to: number) => {
    while (clock.currentTime < to - 1e-6) {
      const dt = Math.min(STEP, to - clock.currentTime);
      clock.currentTime += dt;
      live(dt);
    }
  };
  const seek = (time: number, lead = 4) => {
    // Never earlier than the place they are asking for, so a seek to its first second shows how it is come into.
    const slot = RUNNING_ORDER.findLast(({ from }) => timeOfBar(from) <= time + 1e-3) ?? RUNNING_ORDER[0];
    clock.currentTime = Math.max(0, lead ? Math.max(time - lead, Math.min(time, timeOfBar(slot.from) - 1.5)) : time);
    show.appear();
    mind = bot(...who);
    yaw = pitch = 0;
    live(0);
    play(time);
  };
  renderer.info.autoReset = false;
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const pixel = new Uint8Array(4);
  const small = new THREE.WebGLRenderTarget(320, 200);
  /** The share of the picture the owner's arms cover, and the sleeves alone, in percent. */
  function arms() {
    small.setSize(320, Math.round(320 / camera.aspect));
    const pixels = new Uint8Array(small.width * small.height * 4);
    const covered = () => {
      renderer.setRenderTarget(small);
      renderer.setClearColor(0, 0);
      renderer.clear();
      renderer.render(hands.scene, hands.camera);
      renderer.readRenderTargetPixels(small, 0, 0, small.width, small.height, pixels);
      renderer.setRenderTarget(null);
      let n = 0;
      for (let i = 3; i < pixels.length; i += 4) n += pixels[i] > 8 ? 1 : 0;
      return +((100 * n) / (small.width * small.height)).toFixed(1);
    };
    const all = covered();
    const shown: THREE.Object3D[] = [];
    hands.scene.traverse((node) => void (node instanceof THREE.Mesh && node.visible && node.name !== 'sleeve' && shown.push(node)));
    for (const node of shown) node.visible = false;
    const sleeves = covered();
    for (const node of shown) node.visible = true;
    return { all, sleeves };
  }
  Object.assign(window.stage, {
    show,
    duration: DURATION,
    bot: (name: string, seed?: number) => void ((who = [name, seed]), (mind = bot(name, seed))),
    seek,
    play,
    draw,
    where: () => ({
      place: show.here.slot.id,
      at: body.pos.toArray().map((n) => +n.toFixed(2)),
      yaw: +THREE.MathUtils.radToDeg(body.yaw).toFixed(),
      size: body.size,
      grounded: body.grounded,
      speed: +body.velocity.length().toFixed(1),
      prompt: promptText(show.prompt),
      arms: arms(),
      friends: show.here.owner.friends
        .filter(({ present, solid }) => present * solid > 0.1)
        .map((friend) => ({ name: friend.name, ...inView(show.here.owner, friend) }))
        .map(({ name, far, off }) => `${name} ${far.toFixed(1)} ${THREE.MathUtils.radToDeg(off).toFixed()}°`),
    }),
    stats: () => ({ calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, textures: renderer.info.memory.textures, geometries: renderer.info.memory.geometries, programs: renderer.info.programs?.length }),
    // Reading a pixel back waits for the GPU, so this is whole-frame cost and not just submission.
    async bench(from: number, to: number, frames = 90) {
      const times: number[] = [];
      const slow: [number, number][] = [];
      const samples: (number | null)[][] = [];
      let calls = 0;
      let triangles = 0;
      seek(from);
      for (let i = 0; i < frames; i++) {
        play(from + ((to - from) * i) / frames);
        const start = performance.now();
        draw(0, 0, samples);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        const took = performance.now() - start;
        calls = Math.max(calls, renderer.info.render.calls);
        triangles = Math.max(triangles, renderer.info.render.triangles);
        times.push(took);
        slow.push([+(from + ((to - from) * i) / frames).toFixed(2), +took.toFixed(1)]);
        if (dynamic) {
          samples[samples.length - 1][1] = took;
          await new Promise(requestAnimationFrame);
        } else if (i % 10 === 0) await new Promise(requestAnimationFrame);
      }
      if (dynamic) sceneTime.take();
      times.sort((a, b) => a - b);
      return { median: times[frames >> 1], p95: times[Math.floor(frames * 0.95)], max: times[frames - 1], calls, triangles, slow: slow.sort((a, b) => b[1] - a[1]).slice(0, 12), samples: dynamic ? samples : undefined };
    },
    async links(from: number, to: number) {
      const found: { time: number; place: string; what: string }[] = [];
      const { linkProgram } = gl;
      const { renderBufferDirect } = renderer;
      let what = '';
      renderer.renderBufferDirect = (camera, scene, geometry, material, object, group) => {
        const path: string[] = [];
        for (let at: THREE.Object3D | null = object; at; at = at.parent) path.push(at.name || at.type);
        what = `${material.type}${scene ? '' : ' (shadow)'} on ${path.join(' < ')}`;
        renderBufferDirect.call(renderer, camera, scene, geometry, material, object, group);
      };
      gl.linkProgram = (program) => {
        found.push({ time: +clock.currentTime.toFixed(2), place: show.here.slot.id, what });
        linkProgram.call(gl, program);
      };
      try {
        seek(from, 0);
        for (let n = 0; clock.currentTime < to - 1e-3; n++) {
          play(Math.min(to, clock.currentTime + STEP));
          draw();
          if (n % 10 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
        }
        // From the set list the owner can go anywhere from anywhere.
        for (const slot of [...RUNNING_ORDER].reverse()) {
          const time = timeOfBar(slot.from) + 0.5;
          if (time < from || time > to) continue;
          seek(time, 0);
          for (let n = 0; n < 5; n++) void (play(clock.currentTime + STEP), draw());
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
      } finally {
        gl.linkProgram = linkProgram;
        renderer.renderBufferDirect = renderBufferDirect;
      }
      return found;
    },
    async check(from: number, to: number, roamers = 6) {
      const found: { bot: string; time: number; what: string }[] = [];
      const eye = new THREE.Vector3();
      const was = new THREE.Vector3();
      const everyone: [string, number][] = [
        ['stand', 1],
        ['follow', 1],
        ['jump', 1],
        ['W@0-999,Shift@0-999', 1],
        ['S@0-999', 1],
        ['A@0-999,Space@0-999', 1],
        ['D@0-999,Shift@0-999', 1],
        ...Array.from({ length: roamers }, (_, i): [string, number] => ['roam', i + 1]),
      ];
      for (const [name, seed] of everyone) {
        who = [name, seed];
        const told = new Set<string>();
        const say = (what: string) => {
          const kind = what.replace(/[-\d.,]+/g, '');
          if (told.has(kind)) return;
          told.add(kind);
          found.push({ bot: `${name} ${seed}`, time: +clock.currentTime.toFixed(2), what });
        };
        try {
          seek(from, 0);
          let place = show.here;
          body.eye(was);
          let { rescues, cuts } = body;
          let blocked = 0;
          /** The last two speeds of the eyes, which glide over a stair that the feet take in one frame, while they were in the same place and on no ride that cut to them. */
          const pace = [new THREE.Vector3(), new THREE.Vector3()];
          const now = new THREE.Vector3();
          let steady = 0;
          for (let n = 0; clock.currentTime < to - 1e-3; n++) {
            play(Math.min(to, clock.currentTime + STEP));
            const { act, owner } = show.here;
            body.eye(eye);
            if (![...eye.toArray(), ...body.velocity.toArray(), body.yaw].every(Number.isFinite)) say(`${act.id}: the owner is nowhere`);
            if (body.rescues > rescues) say(`${act.id}: fell out of the world near ${owner.at.toArray().map((v) => v.toFixed(1))}`);
            const rescued = rescues;
            rescues = body.rescues;
            if (n > 0 && body.cuts > cuts) say(`${act.id}: cut ${eye.distanceTo(was).toFixed()} m away onto its ride`);
            steady = n > 0 && show.here === place && body.cuts === cuts && body.rescues === rescued ? steady + 1 : 0;
            // There and gone again in one frame is no launch: something put them somewhere else.
            const [first, second] = pace;
            now.subVectors(eye, was).divideScalar(STEP);
            if (steady > 2 && Math.min(second.distanceTo(first), second.distanceTo(now)) > SPIKE * body.size && first.distanceTo(now) < 0.6 * second.distanceTo(first))
              say(`${act.id}: jumped ${(second.distanceTo(first) * STEP).toFixed(2)} m aside in a frame, near ${owner.at.toArray().map((v) => v.toFixed(1))}`);
            first.copy(second);
            second.copy(now);
            cuts = body.cuts;
            // A seek puts them down by a ride, and the first frame puts them on it.
            if (n > 0 && show.here === place && eye.distanceTo(was) > body.velocity.length() * STEP * 1.6 + 0.12 * body.size) say(`${act.id}: the view jumped ${eye.distanceTo(was).toFixed(2)} m in a frame`);
            if (body.velocity.length() > 90 * body.size) say(`${act.id}: moving at ${body.velocity.length().toFixed()} m/s, ${body.velocity.toArray().map((v) => v.toFixed())}, to ${owner.at.toArray().map((v) => v.toFixed(2))}`);
            const close = owner.friends.map((friend) => ({ friend, ...inView(owner, friend) })).filter(({ friend, far, off }) => friend.present > 0.1 && friend.solid > 0.5 && far < LENS.near && off < LENS.wide);
            blocked = close.length ? blocked + STEP : 0;
            if (blocked > IN_THE_WAY) say(`${act.id}: ${close[0].friend.name} is in the view, ${close[0].far.toFixed(1)} away and ${THREE.MathUtils.radToDeg(close[0].off).toFixed()}° off`);
            place = show.here;
            was.copy(eye);
            // Everything that is drawn has to survive being asked for from wherever they got to.
            if (n % 30 === 0) {
              draw();
              await new Promise((resolve) => setTimeout(resolve, 0));
            }
          }
        } catch (error) {
          say(String((error as Error).stack ?? error).slice(0, 400));
        }
      }
      return found;
    },
    ready: true,
  });
  seek(clock.currentTime);
  // The office has always drawn its own gloves by now, whatever a place on its own puts on them.
  renderer.render(hands.scene, hands.camera);
  draw();
  if (!q.has('play')) return;

  // Somebody real at the keyboard, with the song.
  const song = new Audio(new URL(`../../src/client/audio/${q.get('show') ?? 'whitepill'}.mp3`, import.meta.url).href);
  const keys = new Set<string>();
  let presses = 0;
  addEventListener('keydown', (e) => void (keys.add(e.code), e.code === 'Space' && e.preventDefault()));
  addEventListener('keyup', (e) => void keys.delete(e.code));
  addEventListener('pointermove', (e) => {
    if (document.pointerLockElement !== canvas) return;
    yaw -= e.movementX * 0.0022;
    pitch = THREE.MathUtils.clamp(pitch - e.movementY * 0.0022, -1.45, 1.45);
  });
  canvas.addEventListener('pointerdown', () => {
    if (document.pointerLockElement === canvas) return void presses++;
    canvas.requestPointerLock();
    song.currentTime = clock.currentTime;
    void song.play();
  });
  document.addEventListener('pointerlockchange', () => document.pointerLockElement || song.pause());
  let last = performance.now();
  const on = (...codes: string[]) => Number(codes.some((code) => keys.has(code)));
  const loop = (now: number) => {
    const dt = song.paused ? 0 : Math.min(0.1, (now - last) / 1000);
    last = now;
    clock.currentTime = Math.abs(song.currentTime - clock.currentTime - dt) > 0.12 && !song.paused ? song.currentTime : clock.currentTime + dt;
    live(dt, { ahead: on('KeyW') - on('KeyS'), right: on('KeyD') - on('KeyA'), run: !!on('ShiftLeft'), jump: !!on('Space'), down: !!on('KeyC'), yaw, pitch }, presses);
    presses = 0;
    draw();
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
})().catch((error: Error) => void (console.error(error), (window.stage.error = String(error.stack ?? error))));
