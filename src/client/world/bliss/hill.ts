import * as THREE from 'three';
import { release } from '../concert/act';
import { drained } from '../concert/rehearsal';
import { atOnce } from '../concert/turns';
import { buildGrass, thin, type Trodden } from './hill/grass';
import { buildLand, readShadow } from './hill/land';
import { buildMeadow } from './hill/meadow';
import { type Indoors, lightUniforms, MAX_FEET, MAX_SPROUTS, MAX_TOUCHES, setHour, setIndoors } from './hill/light';
import { heightAt, heightTexture, liftAt, noiseTexture, quickHeight, type Mound, type Ripple, rippleAt } from './hill/shape';
import { buildSky } from './hill/sky';
import type { Cue } from './score';

export type Touch = {
  at: THREE.Vector3;
  radius: number;
  age: number;
  /** How brightly the wave runs. 1 unless given; 3 can be read from across the valley. */
  bright?: number;
};
/** Grass pushed over along a line somebody walked, or in one place. `press` is 1 underfoot and 0 once it has come up again. */
export type Tread = { from: THREE.Vector3; to?: THREE.Vector3; radius: number; press: number };
export type Weather = {
  /** 0 sunrise, 1 noon, 2 sunset, 3 night. */
  hour: number;
  /** 0 still, 1 a strong breeze running over the grass in waves. */
  wind?: number;
  /** Cloud cover, 0 to 1. */
  clouds?: number;
  /** Where something touches the grass: it bends, and a wave of brighter green runs outward. `age` is seconds since the touch. */
  touches?: readonly Touch[];
  /** Feet in the grass, nearest first: the blades part round them and come up again behind. `treads` makes them of the owner and their friends. */
  feet?: readonly Tread[];
  /** Whoever stamps the beat: a ring of wind leaves them on every one. `beats` counts from the first stamp. */
  kick?: { from: THREE.Vector3; beats: number; strength: number };
  /** A second hill, anywhere. `heightAt` leaves it out: add `liftAt`. */
  mound?: Mound;
  /** A hollow of the same shape, `high` metres deep. `heightAt` leaves it out as well: take `liftAt` off. */
  basin?: Mound;
  /** A wave going out through the ground. Left out of `heightAt` too: add `rippleAt`. */
  ripple?: Ripple;
  /** How much of the hill has grown, 0 bare to 1 lush. */
  grown?: number;
  /** Clover, daisies, buttercups and seed heads between the blades: 1 is a meadow in June, and there are none unless given. */
  meadow?: number;
  /** Share of the blades drawn, 1 unless given. The rest grow wider to cover for them. */
  lush?: number;
  /** A crowd on the grass: the blades it hides are not drawn. */
  trodden?: Trodden;
  /** Where someone stands in the grass: the blades round their feet darken for `radius` metres. */
  stood?: { at: THREE.Vector3; radius: number };
  /** Grass that spreads over whatever `grown` leaves bare, out to `radius` metres from each spot. The last sixteen count. */
  sprouts?: readonly { at: THREE.Vector3; radius: number }[];
  /** Hides the land from the eye outwards, so a place can keep its horizon to itself. `thick` is per metre. The sky has to be covered separately. */
  mist?: { color: THREE.Color; thick: number };
  /** Takes the daylight off the land and lights it from one great window instead. */
  indoors?: Indoors;
  /** Cast sun shadows this many metres either side of a point. Call `useShadows` while building the act; meshes still need `castShadow`. */
  shadow?: { at: THREE.Vector3; reach: number };
};
/** The real place: a grassy hill under a cobalt sky, with its top near the origin and good ground for a hundred metres around. */
export type Hill = {
  group: THREE.Group;
  /** The key light. `sun.position − sun.target.position` points at the sun or the moon. */
  sun: THREE.DirectionalLight;
  /** Set as `scene.fog` so an act's own models sink into the same air. */
  fog: THREE.FogExp2;
  /** Ground height in metres. */
  heightAt(x: number, z: number): number;
  update(cue: Cue, weather: Weather, camera?: THREE.Camera): void;
  /** Turn on shadow maps in the renderer for the length of the show. */
  useShadows(renderer: THREE.WebGLRenderer): void;
  /** Paint the clouds a few at a time. Otherwise the first draw stops for all of them. */
  bake(renderer: THREE.WebGLRenderer, signal?: AbortSignal): Promise<void>;
  /** Photograph the place from a point, for glossy things to reflect. Use its texture as `scene.environment` and dispose it with the act. */
  reflections(renderer: THREE.WebGLRenderer, cue: Cue, weather: Weather, from: THREE.Vector3): THREE.WebGLRenderTarget;
  dispose(): void;
};
/** Where the famous picture is taken from. Acts that become "the wallpaper" end on this pose. */
export const WALLPAPER = { position: new THREE.Vector3(4, 6.2, 68), target: new THREE.Vector3(6, 9.4, 0), fov: 33 } as const;

/** How far the wave of a touch has run after `age` seconds: a walking pace at first, then as fast as the wind. */
export const waveReach = (age: number) => 2.2 * age + 7.5 * age * age;

export async function buildHill(soft: boolean): Promise<Hill> {
  const group = new THREE.Group();
  const height = await heightTexture();
  const noise = await noiseTexture();
  const u = lightUniforms(noise, height);
  const sun = new THREE.DirectionalLight('#fff', 1);
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.04;
  const fill = new THREE.HemisphereLight('#fff', '#fff', 1);
  const land = await buildLand(u);
  const sky = buildSky(u);
  const flat = quickHeight(height);
  let raised: Mound | undefined;
  let dug: Mound | undefined;
  let rolling: Ripple | undefined;
  const lifted = (x: number, z: number) => flat(x, z) + liftAt(raised, x, z) - liftAt(dug, x, z) + rippleAt(rolling, x, z);
  const { group: grass, tread } = buildGrass(u, lifted);
  const meadow = await buildMeadow(u, lifted);
  // Whichever of these is drawn first finds the shadow map ready for the rest.
  const ready = (renderer: THREE.WebGLRenderer) => {
    atOnce(sky.bake(renderer));
    readShadow(u, sun);
  };
  for (const mesh of [...land.children, ...grass.children, ...meadow.group.children]) {
    const before = mesh.onBeforeRender;
    mesh.onBeforeRender = (renderer, ...rest) => {
      ready(renderer);
      before.call(mesh, renderer, ...rest);
    };
  }
  group.add(land, grass, sky.group, meadow.group, sun, sun.target, fill);
  const fog = new THREE.FogExp2('#fff', 0.0007);
  let shadowing: { renderer: THREE.WebGLRenderer; before: boolean } | null = null;
  const pale = new THREE.Color();
  const turf = new THREE.Color('#7d9166');

  const hill: Hill = {
    group,
    sun,
    fog,
    heightAt,
    update(cue, weather) {
      setHour(u, weather.hour);
      u.clock.value = cue.time;
      u.wind.value = (weather.wind ?? 0.55) * (soft ? 0.5 : 1);
      u.cloudiness.value = weather.clouds ?? 0.6;
      u.grown.value = weather.grown ?? 1;
      thin(grass, weather.lush ?? 1);
      tread(weather.trodden);
      meadow.sow(weather.meadow ?? 0);
      const { mist, shadow, stood, feet = [], kick, mound, basin, ripple } = weather;
      raised = mound;
      dug = basin;
      rolling = ripple;
      u.ripple.value.set(ripple?.at.x ?? 0, ripple?.at.z ?? 0, ripple?.radius ?? 0, ripple?.high ?? 0);
      u.rippleWide.value = ripple?.wide ?? 1;
      u.basin.value.set(basin?.at.x ?? 0, basin?.at.z ?? 0, basin?.radius ?? 1, basin?.high ?? 0);
      u.mound.value.set(mound?.at.x ?? 0, mound?.at.z ?? 0, mound?.radius ?? 1, mound?.high ?? 0);
      u.kick.value.set(kick?.from.x ?? 0, kick?.from.z ?? 0, kick?.beats ?? 0, kick?.strength ?? 0);
      const pressed = feet.filter(({ press }) => press > 0.02).slice(0, MAX_FEET);
      u.standing.value = pressed.length;
      const middle = pressed[0]?.from;
      let far = 0;
      pressed.forEach(({ from, to = from, radius, press }, i) => {
        u.feet.value[i].set(from.x, from.z, to.x, to.z);
        u.trodden.value[i].set(radius, press);
        for (const end of [from, to]) far = Math.max(far, Math.hypot(end.x - middle.x, end.z - middle.z) + radius * 2.6);
      });
      if (middle) u.trampled.value.set(middle.x, middle.z, far);
      u.mist.value.set(mist?.color.r ?? 0, mist?.color.g ?? 0, mist?.color.b ?? 0, mist?.thick ?? 0);
      setIndoors(u, weather.indoors);
      const day = 1 - 0.94 * (weather.indoors?.dark ?? 0);
      u.stood.value.set(stood?.at.x ?? 0, stood?.at.z ?? 0, stood?.radius ?? 1, stood ? 0.8 : 0);
      const sprouts = (weather.sprouts ?? []).slice(-MAX_SPROUTS);
      u.sprouting.value = sprouts.length;
      sprouts.forEach(({ at, radius }, i) => void u.sprouts.value[i].set(at.x, at.z, radius));
      const touches = (weather.touches ?? []).filter((t) => t.age >= 0).slice(-MAX_TOUCHES);
      u.touches.value = touches.length;
      touches.forEach(({ at, radius, age, bright = 1 }, i) => {
        const pressed = Math.min(1, age / 0.12) * Math.exp(-Math.max(0, age - 0.6) * 0.45);
        u.touchAt.value[i].set(at.x, at.z, radius, pressed);
        const reach = waveReach(age);
        const calm = soft ? 0.5 : 1;
        u.touchWave.value[i].set(radius * 0.6 + reach, 0.45 + reach * 0.11, Math.min(1, age / 0.15) * Math.exp(-age * 0.07) * calm * bright, Math.exp(-age * 0.16) * 0.9 * calm);
      });

      const at = shadow?.at;
      sun.target.position.set(at?.x ?? 0, at?.y ?? 0, at?.z ?? 0);
      sun.position.copy(u.sunDir.value).multiplyScalar(300).add(sun.target.position);
      const strong = Math.max(u.sunColor.value.r, u.sunColor.value.g, u.sunColor.value.b, 0.001);
      sun.color.copy(u.sunColor.value).multiplyScalar(1 / strong);
      sun.intensity = strong * 1.25 * day;
      fill.color.copy(u.fillColor.value);
      fill.groundColor.copy(turf).multiply(pale.copy(u.sunColor.value).multiplyScalar(0.4).add(u.fillColor.value));
      fill.intensity = 2.6 * (0.1 + 0.9 * day);
      const on = !!shadow && !!shadowing;
      if (sun.castShadow !== on) sun.castShadow = on;
      const camera = sun.shadow.camera;
      if (on && camera.right !== shadow.reach) {
        camera.left = camera.bottom = -shadow.reach;
        camera.right = camera.top = shadow.reach;
        camera.near = 60;
        camera.far = 560;
        camera.updateProjectionMatrix();
      }
      u.shadowOn.value = 0;
      fog.color.copy(u.horizonColor.value).lerp(u.middleColor.value, 0.25).multiplyScalar(0.9);
    },
    useShadows(renderer) {
      shadowing ??= { renderer, before: renderer.shadowMap.enabled };
      renderer.shadowMap.enabled = true;
    },
    async bake(renderer, signal) {
      for (const _ of sky.bake(renderer)) await drained(renderer.getContext() as WebGL2RenderingContext, signal);
    },
    reflections(renderer, cue, weather, from) {
      const parent = group.parent;
      const studio = new THREE.Scene();
      studio.add(group);
      hill.update(cue, weather);
      atOnce(sky.bake(renderer));
      grass.visible = meadow.group.visible = false;
      const generator = new THREE.PMREMGenerator(renderer);
      const target = generator.fromScene(studio, 0, 0.1, 4000, { position: from });
      generator.dispose();
      grass.visible = true;
      group.removeFromParent();
      parent?.add(group);
      return target;
    },
    dispose() {
      if (shadowing) shadowing.renderer.shadowMap.enabled = shadowing.before;
      sun.shadow.map?.dispose();
      sky.dispose();
      release(group);
    },
  };
  return hill;
}
