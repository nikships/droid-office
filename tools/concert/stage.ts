import * as THREE from 'three';
import { REMASTER_DEFAULTS, resolveRemaster } from '../../src/client/remaster-settings';
import { setWorkerModel } from '../../src/client/world/character/worker-model';
import { loadPropManifest, preloadProps, propScene } from '../../src/client/world/props';
import { Remaster } from '../../src/client/world/remaster';
import type { Show } from '../../src/client/world/concert/director';

// Runs the show without an office around it. Acts that need the live office are checked on a clone.
const q = new URLSearchParams(location.search);
const load = async () =>
  q.get('show') === 'bliss'
    ? { ...(await import('../../src/client/world/bliss/show')), ...(await import('../../src/client/world/bliss/score')) }
    : { ...(await import('../../src/client/world/whitepill/show')), ...(await import('../../src/client/world/whitepill/score')) };
const canvas = document.querySelector('canvas')!;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: true });
renderer.setPixelRatio(Number(q.get('dpr') ?? 1));
const camera = new THREE.PerspectiveCamera(50, 1, 0.05, 1000);
const resize = () => {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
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

declare global {
  interface Window {
    stage: { ready: boolean; error?: string; duration: number; seek(time: number, dt?: number): void; stats(): object; bench(from: number, to: number, frames?: number): Promise<object>; show?: Show };
  }
}
window.stage = { ready: false, duration: 0, seek: () => undefined, stats: () => ({}), bench: async () => ({}) };
(async () => {
  const { prepareShow, DURATION } = await load();
  await loadPropManifest();
  await preloadProps(['droid-worker']);
  const worker = propScene('droid-worker');
  if (worker) setWorkerModel(worker);
  const show = await prepareShow({ renderer, remaster, office: null, camera, workers: names.map((name, i) => ({ name, color: colors[i] })) }, clock, { soft: q.has('soft'), only });
  let lyrics: { el: HTMLElement; update(time: number): void } | undefined;
  if (q.has('lyrics')) {
    await import('../../src/client/style.css');
    const soft = q.has('soft');
    lyrics = q.get('show') === 'bliss' ? (await import('../../src/client/ui/bliss-lyrics')).blissLyrics(soft) : (await import('../../src/client/ui/whitepill-lyrics')).whitepillLyrics(soft);
    const over = document.createElement('div');
    over.className = `concert concert-${q.get('show') ?? 'whitepill'}`;
    over.append(lyrics.el);
    document.body.append(over);
  }
  const seek = (time: number, dt = 1 / 60) => {
    lyrics?.update(time);
    clock.currentTime = time;
    renderer.info.reset();
    show.draw(dt);
  };
  renderer.info.autoReset = false;
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const pixel = new Uint8Array(4);
  Object.assign(window.stage, {
    show,
    duration: DURATION,
    seek,
    stats: () => ({ calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, textures: renderer.info.memory.textures, geometries: renderer.info.memory.geometries, programs: renderer.info.programs?.length }),
    // Reading a pixel back waits for the GPU, so this is whole-frame cost and not just submission.
    async bench(from: number, to: number, frames = 90) {
      const times: number[] = [];
      const slow: [number, number][] = [];
      for (let i = 0; i < frames; i++) {
        const start = performance.now();
        seek(from + ((to - from) * i) / frames);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        const took = performance.now() - start;
        times.push(took);
        slow.push([+(from + ((to - from) * i) / frames).toFixed(2), +took.toFixed(1)]);
        if (i % 10 === 0) await new Promise(requestAnimationFrame);
      }
      times.sort((a, b) => a - b);
      return { median: times[frames >> 1], p95: times[Math.floor(frames * 0.95)], max: times[frames - 1], slow: slow.sort((a, b) => b[1] - a[1]).slice(0, 12) };
    },
    ready: true,
  });
  seek(clock.currentTime);
  if (q.has('play')) {
    const began = performance.now() - clock.currentTime * 1000;
    const loop = () => void (seek(((performance.now() - began) / 1000) % DURATION), requestAnimationFrame(loop));
    loop();
  }
})().catch((error: Error) => void (console.error(error), (window.stage.error = String(error.stack ?? error))));
