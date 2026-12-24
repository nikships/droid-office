import * as THREE from 'three';
import { REMASTER_DEFAULTS, resolveRemaster } from '../../src/client/remaster-settings';
import { setWorkerModel } from '../../src/client/world/character/worker-model';
import { loadPropManifest, preloadProps, propScene } from '../../src/client/world/props';
import { Remaster } from '../../src/client/world/remaster';
import { DURATION } from '../../src/client/world/whitepill/score';
import { prepareShow } from '../../src/client/world/whitepill/show';

// Runs the show without an office around it. Acts that need the live office are checked on a clone.
const q = new URLSearchParams(location.search);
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
    stage: { ready: boolean; error?: string; duration: number; seek(time: number, dt?: number): void; stats(): object; bench(from: number, to: number, frames?: number): Promise<object>; show?: Awaited<ReturnType<typeof prepareShow>> };
  }
}
window.stage = { ready: false, duration: DURATION, seek: () => undefined, stats: () => ({}), bench: async () => ({}) };
(async () => {
  await loadPropManifest();
  await preloadProps(['droid-worker']);
  const worker = propScene('droid-worker');
  if (worker) setWorkerModel(worker);
  const show = await prepareShow({ renderer, remaster, office: null, camera, workers: names.map((name, i) => ({ name, color: colors[i] })) }, clock, { soft: q.has('soft'), only });
  const seek = (time: number, dt = 1 / 60) => {
    clock.currentTime = time;
    renderer.info.reset();
    show.draw(dt);
  };
  renderer.info.autoReset = false;
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const pixel = new Uint8Array(4);
  Object.assign(window.stage, {
    show,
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
