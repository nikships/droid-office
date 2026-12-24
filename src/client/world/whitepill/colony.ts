import * as THREE from 'three';
import { breathe } from '../concert/turns';
import { release } from './act';
import { airUniforms, buildLights, MAX_CLEARINGS, MAX_ROAD, setAir } from './colony/air';
import { type Heave, setHeave } from './colony/heave';
import { buildLand } from './colony/land';
import { cloudTexture, noiseTexture, paintSurvey } from './colony/paint';
import { buildScatter } from './colony/scatter';
import { bend, ground, heightAt, RADIUS as HULL, upright } from './colony/survey';
import { buildWheat } from './colony/wheat';
import type { Cue } from './score';

/** Radius of the cylinder. The land at the origin is y = 0 and its axis runs along z at y = RADIUS. */
export const RADIUS = HULL;
const FOG = 0.0009;
const STILL = new THREE.Matrix4();

/** Words or shapes cut into the wheat, over a rectangle on the valley floor. North (−z) is the top of the texture. */
export type Mown = {
  /** Red is where to cut. Green is when, from 0 first to 1 last; leave it 0 to cut everything at once. */
  mask: THREE.Texture;
  x: number;
  z: number;
  width: number;
  depth: number;
  /** 0 is standing wheat, 1 is all cut. */
  reveal: number;
};

export type ColonyLight = {
  /** 0 night, 0.35 dawn or dusk, 1 noon. */
  day: number;
  /** 0 cool dawn, 1 golden hour. */
  gold: number;
  /** Wind through the wheat, 0 to 1. */
  wind: number;
  /** How many clouds hang in the hull, 0 to 1. Default 1. Lower it when something huge must be seen whole. */
  clouds?: number;
  /** How thick the air is, 0 to 1. Default 1. Also thins `fog`. */
  haze?: number;
  /** Half width of the lane through the wheat along x = 0. Default 1.5, 0 for none. */
  path?: number;
  /** Discs without wheat, for stages and monuments. */
  clear?: readonly { x: number; z: number; radius: number }[];
  mown?: Mown;
  /** A paved street through up to ten points on the valley floor, `half` as wide. It takes in every clearing. */
  road?: { points: readonly { x: number; z: number }[]; half: number };
  /** A ring that bows the wheat outward from x, z. Drive `radius` from the beat. */
  ripple?: { x: number; z: number; radius: number; strength: number };
  /** Moves the land itself, with the wheat, the crowd and the pyro on it. Give the same one to `heaveAt` for the ground underfoot. */
  heave?: Heave;
  /** Where the colony is in the scene, for a place that sails through it and keeps its own floor still. Everything else here stays in the colony's own metres. Left out, the two are the same. */
  afloat?: THREE.Matrix4;
  /** Cast sun shadows this many metres either side of `x`, `z`, and `y` for something in the air. Call `useShadows` while building the act. */
  shadow?: { x: number; z: number; reach: number; y?: number };
};

export type Colony = {
  group: THREE.Group;
  /** The key light, for monuments that want its direction (`sun.position − sun.target.position`). */
  sun: THREE.DirectionalLight;
  /** Set as `scene.fog` so an act's own models sink into the same air. */
  fog: THREE.FogExp2;
  update(cue: Cue, light: ColonyLight): void;
  /** Height of the land under a point in the world. Hand it to `venue` as the ground, and walk anywhere. */
  height(x: number, z: number): number;
  /** Stand something on the land: `around` metres round the hull from the origin, `along` its axis. Its +y points at the axis. */
  stand(object: THREE.Object3D, around: number, along: number, height?: number): void;
  /** Turn on shadow maps in the renderer. Meshes still need `castShadow`; the land and wheat receive by themselves. */
  useShadows(renderer: THREE.WebGLRenderer): void;
  /** Photograph the colony from a point, for glossy things to reflect. Use its texture as `scene.environment` and dispose it with the act. */
  reflections(renderer: THREE.WebGLRenderer, cue: Cue, light: ColonyLight, from: THREE.Vector3): THREE.WebGLRenderTarget;
  dispose(): void;
};

export async function buildColony(soft: boolean): Promise<Colony> {
  const group = new THREE.Group();
  const survey = paintSurvey(8);
  const noise = await noiseTexture();
  const clouds = await cloudTexture();
  const u = airUniforms(noise, survey.color, survey.data);
  const lights = buildLights(group);
  const land = buildLand(u, lights.sun);
  await breathe();
  const scatter = buildScatter(u, survey, clouds);
  group.add(land, buildWheat(u, soft), scatter.group);
  const fog = new THREE.FogExp2('#fff', FOG);
  let shadowing: { renderer: THREE.WebGLRenderer; before: boolean } | null = null;
  const colony: Colony = {
    group,
    sun: lights.sun,
    fog,
    update(cue, light) {
      (light.afloat ?? STILL).decompose(group.position, group.quaternion, group.scale);
      setAir(u, light.day, light.gold);
      u.clock.value = cue.time;
      scatter.update(cue.time);
      u.wind.value = light.wind * (soft ? 0.5 : 1);
      u.cloudiness.value = light.clouds ?? 1;
      u.haze.value = light.haze ?? 1;
      u.pathHalf.value = light.path ?? 1.5;
      for (let i = 0; i < MAX_CLEARINGS; i++) {
        const disc = light.clear?.[i];
        u.clearings.value[i].set(disc?.x ?? 0, disc?.z ?? 0, disc?.radius ?? -1);
      }
      const { mown, ripple, road, shadow } = light;
      const points = road?.points.slice(0, MAX_ROAD) ?? [];
      for (const [i, { x, z }] of points.entries()) u.road.value[i].set(x, z);
      u.roadSize.value.set(road?.half ?? 0, points.length);
      setHeave(light.heave ?? null);
      u.mownReveal.value = mown?.reveal ?? 0;
      u.mownMap.value = mown?.mask ?? null;
      if (mown) u.mownRect.value.set(mown.x, mown.z, mown.width, mown.depth);
      u.ripple.value.set(ripple?.x ?? 0, ripple?.z ?? 0, ripple?.radius ?? 0, (ripple?.strength ?? 0) * (soft ? 0.3 : 1));
      lights.aim(u, shadow?.reach ?? 0, shadow?.x ?? 0, shadow?.y ?? 0, shadow?.z ?? 0);
      fog.color.copy(u.hazeColor.value);
      fog.density = FOG * u.haze.value;
    },
    height: heightAt,
    stand(object, around, along, height = 0) {
      object.position.set(...bend(around, along, ground(around, along) + height));
      object.rotation.set(0, 0, upright(around));
    },
    useShadows(renderer) {
      shadowing ??= { renderer, before: renderer.shadowMap.enabled };
      renderer.shadowMap.enabled = true;
    },
    reflections(renderer, cue, light, from) {
      const parent = group.parent;
      const studio = new THREE.Scene();
      studio.add(group);
      colony.update(cue, light);
      const generator = new THREE.PMREMGenerator(renderer);
      const target = generator.fromScene(studio, 0, 1, 3600, { position: from });
      generator.dispose();
      group.removeFromParent();
      parent?.add(group);
      return target;
    },
    dispose() {
      if (shadowing) shadowing.renderer.shadowMap.enabled = shadowing.before;
      lights.sun.shadow.map?.dispose();
      release(group);
    },
  };
  return colony;
}
