import * as THREE from 'three';
import type { Hands } from '../world/hands';
import { hasNativePresenter } from '../native-bridge';
import type { RenderScale } from '../graphics';
import { cacheSlotUniforms } from '../world/sky/shaders';
export function createScenePresentation(canvas: HTMLCanvasElement) {
  const native = hasNativePresenter();
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: native, antialias: true, powerPreference: 'high-performance' });
  let percent: RenderScale = 100;
  let preference: RenderScale = 100;
  let showing = false;
  let concert = false;
  let updateViewport: (() => void) | undefined;
  function setRenderScale(scale: RenderScale) {
    preference = scale;
    if (!showing) request(scale, false);
  }
  function setConcertScale(on: boolean) {
    showing = on;
    request(preference, on);
  }
  function request(scale: RenderScale, packed: boolean) {
    if (!native || (concert === packed && document.documentElement.dataset.renderScale === String(scale))) return;
    const first = !document.documentElement.dataset.renderScale;
    percent = scale;
    concert = packed;
    document.documentElement.dataset.renderScale = String(scale);
    document.documentElement.dataset.concertScale = packed ? 'on' : 'off';
    window.dispatchEvent(new Event('office:render-scale'));
    // A reload can inherit an already packed surface. Live switches must wait for
    // the host's resize, otherwise the old surface is briefly split at the new ratio.
    if (first && scale !== 100) updateViewport?.();
  }
  cacheSlotUniforms(renderer.getContext() as WebGL2RenderingContext);
  void (renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2)), (renderer.outputColorSpace = THREE.SRGBColorSpace));
  renderer.info.autoReset = false;
  const hiddenMatrixHooked = new WeakSet<THREE.Object3D>();
  function skipHiddenMatrixWorld(root: THREE.Object3D) {
    if (hiddenMatrixHooked.has(root)) return;
    void (hiddenMatrixHooked.add(root), root.updateMatrixWorld(true));
    let wasHidden = !root.visible;
    root.updateMatrixWorld = function (force?: boolean) {
      if (!this.visible) {
        wasHidden = true;
        return;
      }
      void (THREE.Object3D.prototype.updateMatrixWorld.call(this, force || wasHidden), (wasHidden = false));
    };
  }
  function mountViewport(camera: THREE.PerspectiveCamera, hands: Hands, resized: (percent: RenderScale, height: number, concert: boolean) => void, renderWake: () => void) {
    function resize() {
      const w = window.innerWidth;
      const packed = native ? (window.visualViewport?.height ?? window.innerHeight) : window.innerHeight;
      const split = concert || percent !== 100;
      const hgt = split ? Math.floor(((packed - Number(concert)) * 100) / (100 + percent)) : packed;
      if (native) {
        const root = document.documentElement;
        root.classList.toggle('metalfx', split);
        root.style.setProperty('--office-height', `${hgt}px`);
        root.style.setProperty('--surface-height', `${packed}px`);
      }
      void (renderer.setSize(w, packed, false), (camera.aspect = w / hgt), camera.updateProjectionMatrix(), hands.setAspect(w / hgt), resized(percent, hgt, concert));
    }
    updateViewport = resize;
    if (native) window.addEventListener('office:concert-scale-failed', () => showing && request(100, false));
    void (window.addEventListener('resize', () => void (resize(), renderWake())), resize());
  }
  return { renderer, skipHiddenMatrixWorld, mountViewport, setRenderScale, setConcertScale };
}
