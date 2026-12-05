import * as THREE from 'three';
import { type PlayerController, isTyping } from '../player';
import { renderPace, sceneIsMoving, type RenderPace, type SceneMotion } from '../render-pace';
import { RenderLoop } from '../render-loop';
import type { Sky } from '../world/sky';
import { $, modalOpen } from '../ui/dom';
import type { Upscaler } from '../world/upscaler';
import { FrameStats, pacingText } from '../frame-stats';
import { presenterStats } from '../native-bridge';
import { GpuTimer } from '../gpu-timer';
import { gpuBusy, statsText } from '../graphics';
import { withToken } from '../token';
import { WarmupWatch, type WarmupStatus } from '../warmup';
import type { Settings } from '../state';
import type { createRemasterPipeline } from './remaster-pipeline';

export interface FrameLoopHost {
  renderer: THREE.WebGLRenderer;
  player: PlayerController;
  settings: Settings;
  sky: Sky;
  upscaler: Upscaler;
  readonly remasterPipeline: ReturnType<typeof createRemasterPipeline>;
  getSceneMotion(now: number, lookedUntil: number): SceneMotion;
  drawFrame(dt: number, t: number, frame: { at: number; paced: boolean }): void;
}

/** Owns draw scheduling, frame diagnostics and the render wake-up listeners. */
export function createFrameLoop(host: FrameLoopHost) {
  const { renderer, player, settings, sky, upscaler, drawFrame } = host;
  const fpsEl = $('fps');
  let fpsFrames = 0;
  let fpsSince = performance.now();

  // Timer queries can't nest, so the scene and the hands with the frame's finish are timed one after the other.
  const gpuScene = new GpuTimer(renderer.getContext() as WebGL2RenderingContext);
  const gpuHands = new GpuTimer(renderer.getContext() as WebGL2RenderingContext);
  const frameStats = new FrameStats();
  /** The window the overlay's pacing line covers, in ms. */
  const PACING_WINDOW_MS = 5000;
  /** GPU time per pass over the overlay's last half second, while something times it. */
  let lastGpuPass: { scene: number | null; hands: number | null } | null = null;
  const warmup = new WarmupWatch();
  const warmupEl = $('warmup');
  let warmupKey = '';
  /** The warm-up line at the bottom of the view: what is costing frame rate for now, and how far through it is. */
  function renderWarmup(s: WarmupStatus | null) {
    const pct = s?.progress == null ? null : Math.floor(s.progress * 100);
    const k = s ? `${s.say}|${pct}|${s.done}` : '';
    if (k === warmupKey) return;
    warmupKey = k;
    warmupEl.classList.toggle('on', !!s);
    warmupEl.setAttribute('aria-hidden', s ? 'false' : 'true');
    // Fading out, it keeps the last words it had.
    if (!s) return;
    warmupEl.classList.toggle('indeterminate', pct === null);
    warmupEl.classList.toggle('done', s.done);
    $('warmup-say').textContent = s.say;
    $('warmup-pct').textContent = pct === null || s.done ? '' : `${pct}%`;
    $('warmup-fill').style.width = pct === null ? '' : `${pct}%`;
    $('warmup-note').textContent = s.done ? 'Done.' : 'The frame rate is lower until this is done.';
  }
  /** The Mac's whole-GPU load from the office's server, when this page runs on the office's own Mac. */
  let systemGpu: number | null = null;
  let systemGpuPoll = 0;
  let systemGpuBusy = false;
  /** The overhead lights' brightness last applied; -1 before the first time, when the renderer isn't set up yet. */
  let appliedOverhead = -1;
  async function pollSystemGpu() {
    if (systemGpuBusy) return;
    systemGpuBusy = true;
    try {
      const res = await fetch(withToken('/api/gpu'), { credentials: 'same-origin', cache: 'no-store' });
      const body = res.ok ? ((await res.json()) as { stats?: { device?: unknown } | null }) : null;
      const device = body?.stats?.device;
      systemGpu = typeof device === 'number' && Number.isFinite(device) ? device : null;
    } catch {
      systemGpu = null;
    } finally {
      systemGpuBusy = false;
    }
  }
  /** Graphics settings to the renderer and the overlay. The counter's text still updates while hidden: recording rigs read it. */
  function applyGraphics() {
    upscaler.configure(settings.graphics);
    player.rawInput = settings.graphics.rawMouse;
    player.lookSensitivity = settings.graphics.lookSensitivity;
    const overhead = settings.graphics.overhead;
    sky.setOverhead(overhead);
    // The next frame gives the bounce light its new bake key: the old brightness stays up until it's loaded or baked.
    if (appliedOverhead >= 0 && overhead !== appliedOverhead) renderWake();
    appliedOverhead = overhead;
    fpsEl.classList.toggle('hidden', !settings.graphics.stats);
    window.clearInterval(systemGpuPoll);
    systemGpu = null;
    if (settings.graphics.stats) {
      void pollSystemGpu();
      systemGpuPoll = window.setInterval(() => document.visibilityState === 'visible' && renderLoop.mode !== 'paused' && void pollSystemGpu(), 1000);
    }
  }

  /** Frames drawn since the page loaded, so automation commands can wait for the scene to catch up. */
  let framesDrawn = 0;
  /** Pointer or keys just asked the camera to move. Keeps full rate before the player controller has caught up. */
  let lookedUntil = 0;
  /** When the scene last moved or the page last came into view. Full rate holds for IDLE_AFTER_MS after it. */
  let activeAt = performance.now();
  const renderLoop = new RenderLoop({
    pace: currentPace,
    fpsCap: () => settings.graphics.fpsCap,
    draw: drawFrame,
    animation: (callback) => renderer.setAnimationLoop(callback),
    delay: (callback, ms) => window.setTimeout(callback, ms),
    cancelDelay: (id) => window.clearTimeout(id),
    now: () => performance.now(),
    paused: () => {
      fpsEl.textContent = '';
      fpsFrames = 0;
      fpsSince = performance.now();
    },
  });

  /** WebGL's name for the GPU. Chromium gives the real one as RENDERER; others only through the debug extension. */
  function gpuRendererName(): string {
    const gl = renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return String((ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER) || '');
  }

  /** `?pace=full` on this tab's address: a recording tab that must never idle or pause (see RenderSignals). */
  const fullRate = new URLSearchParams(location.search).get('pace') === 'full';

  function currentPace(): RenderPace {
    const now = performance.now();
    const motion = host.getSceneMotion(now, lookedUntil);
    if (sceneIsMoving(motion)) activeAt = now;
    // A full GI bake runs in slices, one a frame: at the idle pace it would take minutes.
    // Render pace "full" never idles, but still stops while the window is hidden.
    if (host.remasterPipeline.baking) activeAt = now;
    // The warm-up line goes once a frame says the work is done; at the idle pace it would hang about.
    if (warmup.showing) activeAt = now;
    return renderPace({
      hidden: document.visibilityState !== 'visible',
      // Occlusion arrives as visibilityState "hidden" (see RenderSignals). hasFocus() is not used:
      // it is also false when this window is visible beside another one.
      covered: false,
      fullRate,
      motion,
      quietMs: now - activeAt,
    });
  }

  function beginFrame(frame: { at: number; paced: boolean }) {
    framesDrawn++;
    fpsFrames++;
    const fpsNow = performance.now();
    if (fpsNow - fpsSince >= 500) {
      const { remaster, resolution } = host.remasterPipeline;
      const windowMs = fpsNow - fpsSince;
      const fps = (fpsFrames * 1000) / windowMs;
      const timed = settings.graphics.stats;
      const gpuPass = timed ? { scene: gpuScene.take(), hands: gpuHands.take() } : null;
      lastGpuPass = gpuPass;
      const gpuMs = gpuPass?.scene == null || gpuPass.hands == null ? null : gpuPass.scene + gpuPass.hands;
      const { render, output } = remaster.active ? remaster.sizes() : upscaler.sizes();
      if (settings.graphics.stats) {
        fpsEl.textContent = statsText({
          fps,
          frameMs: windowMs / fpsFrames,
          fpsCap: settings.graphics.fpsCap,
          // Frames skipped while queries were in flight count at the timed frames' average.
          gpu: gpuMs === null ? null : { ms: gpuMs, busy: gpuBusy(gpuMs * fpsFrames, windowMs) },
          gpuNote: gpuScene.supported ? 'timing…' : 'timing unavailable in this browser',
          pacing: pacingText(frameStats.pacing({ fpsCap: settings.graphics.fpsCap, refreshMs: renderLoop.refreshMs, since: frame.at - PACING_WINDOW_MS })),
          system: systemGpu,
          render,
          output,
          scale: remaster.active ? resolution : settings.graphics.scale,
          taa: settings.graphics.taa,
          mode: remaster.active ? remaster.describe() : undefined,
        });
      } else fpsEl.textContent = `${Math.round(fps)} FPS`;
      fpsFrames = 0;
      fpsSince = fpsNow;
    }
  }

  function sceneChanged() {
    activeAt = performance.now();
    renderWake();
  }

  /** Draw on the next frame instead of waiting out an idle gap. Input and scene changes both call this. */
  function renderWake() {
    renderLoop.wake();
  }

  /** The camera is being driven. Full rate starts before the player controller has stepped. */
  function renderLook() {
    lookedUntil = performance.now() + 200;
    renderWake();
  }

  /** Shaders first, then the loop, so the first frame is not where they compile. */
  async function startWhenReady(shadersReady: Promise<void>) {
    await shadersReady;
    warmup.seed(renderer.info.programs?.length ?? 0);
    renderLoop.start();
  }

  function mountWakeListeners() {
    // A background tab and a fully covered window both show up as visibilityState "hidden".
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') activeAt = performance.now();
      renderWake();
    });
    window.addEventListener('pageshow', () => {
      activeAt = performance.now();
      renderWake();
    });
    // Typing in a window is the terminal's canvas, not the 3D scene.
    window.addEventListener('keydown', () => {
      if (modalOpen() || isTyping()) return;
      renderLook();
    });
    window.addEventListener('pointerdown', () => {
      if (modalOpen()) return;
      renderLook();
    });
    window.addEventListener(
      'wheel',
      () => {
        if (modalOpen()) return;
        renderLook();
      },
      { passive: true },
    );
    player.onLook = renderLook;
  }

  function updateWarmup(drawStart: number, sceneEnd: number) {
    const { remaster, baking } = host.remasterPipeline;
    const gi = remaster.gi;
    renderWarmup(
      warmup.update({
        now: performance.now(),
        programs: renderer.info.programs?.length ?? 0,
        drawMs: sceneEnd - drawStart,
        bake: baking ? gi.progress : null,
      }),
    );
  }

  function reportStats(reset: boolean) {
    const { remaster } = host.remasterPipeline;
    if (reset) frameStats.reset();
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    return {
      ...frameStats.report({ fpsCap: settings.graphics.fpsCap, refreshMs: renderLoop.refreshMs, gpu: lastGpuPass ?? undefined }),
      renderer: remaster.active ? remaster.describe() : 'Classic',
      backend: gpuRendererName(),
      pace: renderLoop.mode,
      output: { width: size.x, height: size.y },
      rawMouse: player.rawMouse,
    };
  }

  return {
    renderLoop,
    gpuScene,
    gpuHands,
    frameStats,
    beginFrame,
    updateWarmup,
    applyGraphics,
    reportStats,
    renderWake,
    sceneChanged,
    startWhenReady,
    mountWakeListeners,
    frames: () => framesDrawn,
    presenterStats: (reset: boolean, samples: boolean) => presenterStats(reset, 1000 / Math.min(settings.graphics.fpsCap, 1000 / renderLoop.refreshMs), samples),
  };
}
