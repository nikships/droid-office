import type * as THREE from 'three';
import type { OutlineEffect } from '../outline-effect';
import type { Upscaler } from '../world/upscaler';
import { Remaster } from '../world/remaster';
import { bakeBudget, bakeKey, loadRemaster, type RemasterSettings, resolveRemaster, saveRemaster } from '../remaster-settings';
import { bakeCache } from '../gi-cache';
import { SCENE_HASH } from '../scene-hash';
import { reportHdr } from '../native-bridge';
import type { Settings } from '../state';

export interface RemasterPipelineHost {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  ambient: THREE.AmbientLight;
  effect: OutlineEffect;
  upscaler: Upscaler;
  settings: Settings;
  readonly upTop: boolean;
  readonly hasWelcome: boolean;
  refreshMs(): number;
  hideWhileBaking(): THREE.Object3D[];
  renderWake(): void;
  sceneChanged(): void;
}

/** Owns Remastered settings, HDR output and the bounce-light bake for the active floor. */
export function createRemasterPipeline(host: RemasterPipelineHost) {
  const { renderer, scene, camera, sun, hemi, ambient, effect, upscaler, settings, renderWake, sceneChanged } = host;
  let outlineKey = '1.8|1';
  let remasterSettings: RemasterSettings = loadRemaster();
  let remasterParams = resolveRemaster(remasterSettings);
  const remaster = new Remaster(
    renderer,
    scene,
    { sun, hemi, ambient },
    remasterParams,
    () => {
      reportHdr(remaster.hdr.active);
      window.dispatchEvent(new Event('office:hdr'));
      renderWake();
    },
    bakeCache,
  );

  remaster.gi.hideWhileBaking = host.hideWhileBaking;

  let remasterSavedAt = 0;
  let remasterSaveTimer = 0;
  function applyRemaster() {
    const s = (remasterParams = resolveRemaster(remasterSettings));
    remaster.configure(s);
    const key = s.enabled ? `${s.outlineThickness}|${s.outlineOpacity}` : '1.8|1';
    if (key !== outlineKey) {
      outlineKey = key;
      effect.setDefaults((s.enabled ? s.outlineThickness : 1.8) / 1000, s.enabled ? s.outlineOpacity : 1);
    }
    effect.enabled = !s.enabled || s.outlines;
    // The classic upscaler stands aside while the Remastered pipeline draws.
    if (s.enabled) upscaler.reset();
    // A setting changing is the scene changing: back to full rate, so what it costs shows straight away.
    sceneChanged();
  }
  /** Applies and saves whether Remastered is on, and whether HDR is on. The picture itself does not change. */
  function changeRemaster(s: RemasterSettings) {
    remasterSettings = s;
    applyRemaster();
    window.clearTimeout(remasterSaveTimer);
    const now = performance.now();
    if (now - remasterSavedAt > 400) {
      remasterSavedAt = now;
      saveRemaster(s);
    } else remasterSaveTimer = window.setTimeout(() => saveRemaster(remasterSettings), 400);
  }

  let lastBakeParams: typeof remasterParams | null = null;
  let lastBakeOverhead = Number.NaN;
  let lastBakeHash = '\0';
  let cachedBakeKey = '';

  function drawScene() {
    if (remaster.active) {
      remaster.gi.paused = host.upTop;
      remaster.gi.overhead = settings.graphics.overhead;
      remaster.gi.budgetMs = bakeBudget(settings.graphics.fpsCap, host.refreshMs());
      // The welcome paints the floor's palette (`paintFloor`): a bake started before it would save the default room's colours.
      const bakedHash = host.hasWelcome ? SCENE_HASH : '';
      if (remasterParams !== lastBakeParams || settings.graphics.overhead !== lastBakeOverhead || bakedHash !== lastBakeHash) {
        lastBakeParams = remasterParams;
        lastBakeOverhead = settings.graphics.overhead;
        lastBakeHash = bakedHash;
        cachedBakeKey = bakeKey(remasterParams, settings.graphics.overhead, bakedHash);
      }
      remaster.gi.setKey(cachedBakeKey);
      remaster.draw(() => effect.render(scene, camera));
    } else upscaler.draw(camera, () => effect.render(scene, camera));
  }

  const rendererSettings = {
    remastered: () => remasterSettings.enabled,
    set: (on: boolean) => changeRemaster({ ...remasterSettings, enabled: on }),
    hdr: () => remasterSettings.hdr,
    setHdr: (on: boolean) => changeRemaster({ ...remasterSettings, hdr: on }),
    hdrNote: () => {
      if (!remasterSettings.enabled || !remasterSettings.hdr) return '';
      const h = remaster.hdr;
      if (h.state === 'starting') return 'Starting HDR output…';
      if (h.state === 'unsupported') return `HDR is off: ${h.reason}.`;
      return h.reason ? `HDR is on, but ${h.reason}.` : '';
    },
  };

  return {
    remaster,
    rendererSettings,
    applyRemaster,
    drawScene,
    get resolution() {
      return remasterParams.resolution;
    },
    get baking() {
      return remaster.active && remaster.gi.baking && !remaster.gi.paused;
    },
  };
}
