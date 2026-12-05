import * as THREE from 'three';
import { FLOOR, STREET_Y } from '../../shared/layout';
import type { SkyState, Weather } from '../../shared/protocol';
import { guessPlace } from '../../shared/sun';
import type { NightParts } from './outside';
import { indoorLampColorSlots, indoorLampSlots, lampColorSlots, lampSlots, MAX_INDOOR_LAMPS, MAX_LAMPS, MAX_SCREENS, SCREEN_POWER, SCREEN_REACH, screenColorSlots, screenDirSlots, screenSlots, skyUniforms } from './sky/shaders';
import { buildCelestialDome, buildLampHalos, clamp01, CLEAR_NIGHT, DEG, describeSky, ease, FULL_DAY, INDOOR_HANDS, lerp, MOON_AT, NIGHT, shelteredBounds, SKY_COLORS, skyward, withBaselineOfficeFill } from './sky/atmosphere';
import { createPrecipitation, type LightningState, type PrecipitationParts, stepLightning, stepPrecipitation } from './sky/weather';

/*
 * The night city and the weather outside the windows. It is always night: the server says what the
 * weather is doing (server/sky.ts), and every frame this sets the sky's color, the fog, the moon,
 * the lamps, and the rain or snow.
 *
 * The office has no roof, so the moon and the sky light everything, inside and out. Shaders in
 * sky/shaders.ts give light back where there are lamps: the office and the garage get a faint neon
 * fill, the laptops' screens throw pools of light over the desks, and each street lamp, the
 * balcony's string lights and the lamp over the exit throw a pool of light around them.
 */

export { HAZE_MAX, remasterUniforms } from './sky/shaders';
export { CLEAR_NIGHT, describeSky, withBaselineOfficeFill };

const _lampColor = new THREE.Color();
const _screenOrder: number[] = [];
const _screenDist: number[] = [];
let _appliedLampsOwner: Sky | null = null;
let _appliedLampsSeq = -1;
let _appliedLampsOn = Number.NaN;
let _appliedOverhead = Number.NaN;
let _appliedRoof: boolean | null = null;
let _appliedBulbs = -1;
let _appliedWindows = -1;
let _appliedHalos = -1;

/** A laptop screen as a light: where it is, which way it faces, how lit it is (0–1). */
export interface ScreenGlow {
  pos: THREE.Vector3;
  dir: THREE.Vector3;
  power: number;
}

export interface SkyLights {
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  ambient: THREE.AmbientLight;
}

export class Sky {
  private preview: { weather?: Weather; intensity?: number } = {};
  /** Lightning struck; its thunder should follow `delay` seconds later. */
  onThunder: ((delay: number, loud: number) => void) | null = null;

  /** How hard it's raining (storms too) and snowing right now, 0–1, easing from one spell to the next. */
  rain = 0;
  snow = 0;
  /** How far the lamps are on, 0–1: always all the way, it is always night. */
  readonly lampsOn = 1;
  /** The office's ceiling lights, 0–1 (Settings → Display): their glow, and the fill light they give the room. */
  private overhead = 1;
  /** Up on the roof: out in the open, over the whole city (see setRoof). */
  private roof = false;
  /** Where the street is from up there (the roof is at 0), for the haze. */
  private roofStreet = 0;

  private state: SkyState;
  private heard = false;
  private snap = true;
  private cover = 0;
  private fog = 0;
  private storm = 0;
  private wet = 0;
  private lying = 0;
  private readonly stormState: LightningState = { flash: 0, flashes: [], nextFlash: 0 };
  /** How much light the moon and the sky give (1 on a clear day), for your hands. */
  private level = 1;
  private readonly dir = new THREE.Vector3();
  private readonly camPos = new THREE.Vector3();

  private readonly dome: THREE.Group;
  private readonly stars: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  private readonly moonDisc: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
  private readonly halos: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>[];
  /** The halos down by the street, which go down with it. */
  private readonly groundHalos = new THREE.Group();
  /** Where the street was when the lamps were last put in place (see NightParts.street). */
  private street = NaN;
  private outdoorLamps: NightParts['lamps'] = [];
  private indoorLamps: NightParts['lamps'] = [];
  private readonly precip: PrecipitationParts;
  private lampsSeq = 0;

  constructor(
    private scene: THREE.Scene,
    private lights: SkyLights,
    private night: NightParts,
  ) {
    const here = guessPlace();
    this.state = { ...here, utcOffset: -new Date().getTimezoneOffset(), weather: 'clear', intensity: 0 };
    scene.fog ??= new THREE.Fog(SKY_COLORS.night, 40, 90);
    if (!(scene.background instanceof THREE.Color)) scene.background = new THREE.Color(SKY_COLORS.night);
    this.setOverhead(this.overhead);
    skyUniforms.skyGarage.value.copy(SKY_COLORS.garage).multiplyScalar(NIGHT.garage);

    this.placeLamps();

    const celestial = buildCelestialDome();
    this.dome = celestial.dome;
    this.stars = celestial.stars;
    this.moonDisc = celestial.moonDisc;
    scene.add(this.dome);

    this.halos = buildLampHalos(night, scene, this.groundHalos);
    scene.add(this.groundHalos);

    this.precip = createPrecipitation(scene);
  }

  /** The server's word on the sky. The weather eases from one spell to the next; a new place lands at once. */
  set(state: SkyState) {
    if (!this.heard || state.lat !== this.state.lat || state.lon !== this.state.lon) this.snap = true;
    this.state = state;
    this.heard = true;
  }

  /** For quick checks from the console: show this weather right away. */
  show(preview: { weather?: Weather; intensity?: number }) {
    this.preview = preview;
    this.snap = true;
  }

  /**
   * The lamps' pools of light, and the box around all of them. The ones down by the street are as
   * far down as the street is from the floor you're on.
   */
  private placeLamps() {
    this.lampsSeq++;
    this.street = this.night.street;
    const drop = STREET_Y - this.street;
    skyUniforms.skyDrop.value = drop;
    this.groundHalos.position.y = -drop;
    const lo = skyUniforms.skyLampMin.value.set(Infinity, Infinity, Infinity);
    const hi = skyUniforms.skyLampMax.value.set(-Infinity, -Infinity, -Infinity);
    const indoorLo = skyUniforms.skyIndoorLampMin.value.set(Infinity, Infinity, Infinity);
    const indoorHi = skyUniforms.skyIndoorLampMax.value.set(-Infinity, -Infinity, -Infinity);
    this.outdoorLamps = this.night.lamps.filter((l) => !l.indoor).slice(0, MAX_LAMPS);
    this.indoorLamps = this.night.lamps.filter((l) => l.indoor).slice(0, MAX_INDOOR_LAMPS);
    for (let i = 0; i < this.outdoorLamps.length; i++) {
      const l = this.outdoorLamps[i];
      const y = l.ground ? l.y - drop : l.y;
      lampSlots.set(i, l.x, y, l.z, l.reach);
      lo.x = Math.min(lo.x, l.x - l.reach);
      lo.y = Math.min(lo.y, y - l.reach);
      lo.z = Math.min(lo.z, l.z - l.reach);
      hi.x = Math.max(hi.x, l.x + l.reach);
      hi.y = Math.max(hi.y, y + l.reach);
      hi.z = Math.max(hi.z, l.z + l.reach);
    }
    for (let i = 0; i < this.indoorLamps.length; i++) {
      const l = this.indoorLamps[i];
      indoorLampSlots.set(i, l.x, l.y, l.z, l.reach);
      indoorLo.x = Math.min(indoorLo.x, l.x - l.reach);
      indoorLo.y = Math.min(indoorLo.y, l.y - l.reach);
      indoorLo.z = Math.min(indoorLo.z, l.z - l.reach);
      indoorHi.x = Math.max(indoorHi.x, l.x + l.reach);
      indoorHi.y = Math.max(indoorHi.y, l.y + l.reach);
      indoorHi.z = Math.max(indoorHi.z, l.z + l.reach);
    }
  }

  /** Dims the office's ceiling lights, 0 (off) to 1 (as built): the fixtures' glow and the room's fill light. */
  setOverhead(k: number) {
    this.overhead = clamp01(k);
    skyUniforms.skyOffice.value.copy(SKY_COLORS.officeNight).multiplyScalar(NIGHT.office * this.overhead);
  }

  /**
   * Up on the roof, `drop` over the street (or back down on a floor). Up there it's all outdoors: no
   * lamplight from the office under your feet, no pools of light from the street lamps far below, and
   * rain everywhere. The haze thins out with height over the street far below (see HAZE).
   */
  setRoof(on: boolean, drop = 0) {
    this.roof = on;
    this.roofStreet = -drop;
    skyUniforms.skyInside.value = skyUniforms.skyClearRooms.value = on ? 0 : 1;
  }

  /**
   * The laptops' screens light the room: the `count` glows in `glows`, of which the nearest to `eye`
   * shine (the shader has room for MAX_SCREENS). `power` is how open each lid is, 0–1.
   */
  setScreens(glows: readonly ScreenGlow[], count: number, eye: THREE.Vector3) {
    const n = Math.min(count, glows.length);
    _screenOrder.length = n;
    for (let i = 0; i < n; i++) {
      _screenOrder[i] = i;
      _screenDist[i] = glows[i].pos.distanceToSquared(eye);
    }
    if (n > 1) _screenOrder.sort((a, b) => _screenDist[a] - _screenDist[b]);
    const shown = Math.min(n, MAX_SCREENS);
    const lo = skyUniforms.skyScreenMin.value.set(Infinity, Infinity, Infinity);
    const hi = skyUniforms.skyScreenMax.value.set(-Infinity, -Infinity, -Infinity);
    for (let i = 0; i < shown; i++) {
      const g = glows[_screenOrder[i]];
      screenSlots.set(i, g.pos.x, g.pos.y, g.pos.z, SCREEN_REACH);
      screenDirSlots.set(i, g.dir.x, g.dir.y, g.dir.z);
      screenColorSlots.setColor(i, SKY_COLORS.screen, SCREEN_POWER * g.power);
      lo.x = Math.min(lo.x, g.pos.x - SCREEN_REACH);
      lo.y = Math.min(lo.y, g.pos.y - SCREEN_REACH);
      lo.z = Math.min(lo.z, g.pos.z - SCREEN_REACH);
      hi.x = Math.max(hi.x, g.pos.x + SCREEN_REACH);
      hi.y = Math.max(hi.y, g.pos.y + SCREEN_REACH);
      hi.z = Math.max(hi.z, g.pos.z + SCREEN_REACH);
    }
    skyUniforms.skyScreenCount.value = this.roof ? 0 : shown;
  }

  /** Under a roof, out of the rain: the building, unless you're up on top of it. */
  private sheltered(x: number, z: number): boolean {
    return !this.roof && shelteredBounds(x, z);
  }

  /** Whether the lamps' light (and wet and snow) apply: off while your hands are drawn. */
  shading(on: boolean) {
    skyUniforms.skyOn.value = on ? 1 : 0;
  }

  /** How lit it is at `p`, 0–1 (1 is a clear day), for your hands: dim indoors and out on the street at night. */
  lightAt(p: THREE.Vector3): number {
    const inside = !this.roof && ((p.x > FLOOR.minX && p.x < FLOOR.maxX && p.z > FLOOR.minZ && p.z < FLOOR.maxZ) || (shelteredBounds(p.x, p.z) && p.y < 0));
    if (inside) return INDOOR_HANDS;
    let lamp = 0;
    if (!this.roof) {
      const drop = STREET_Y - this.street;
      for (const l of this.night.lamps) lamp = Math.max(lamp, 1 - Math.hypot(l.x - p.x, (l.ground ? l.y - drop : l.y) - p.y, l.z - p.z) / l.reach);
    }
    return Math.min(1, Math.max(this.level, lamp * this.lampsOn));
  }

  update(dt: number, t: number, camera: THREE.Camera) {
    if (this.night.street !== this.street) this.placeLamps();
    const s = this.state;
    const weather = this.preview.weather ?? s.weather;
    const k = this.preview.intensity ?? (this.preview.weather ? 0.8 : s.intensity);
    const snap = this.snap;
    this.snap = false;
    const step = (x: number, to: number, secs: number) => (snap ? to : ease(x, to, dt, secs));

    // The weather, easing from one spell to the next.
    const wantCover = weather === 'clear' ? 0 : weather === 'cloudy' ? k : weather === 'rain' ? 0.8 + 0.2 * k : weather === 'storm' ? 1 : weather === 'snow' ? 0.85 : 0.5;
    const wantRain = weather === 'rain' ? k : weather === 'storm' ? Math.max(0.8, k) : 0;
    const wantSnow = weather === 'snow' ? k : 0;
    const wantFog = weather === 'fog' ? k : weather === 'rain' ? 0.12 * k : weather === 'snow' ? 0.3 * k : 0;
    const wantStorm = weather === 'storm' ? 1 : 0;
    this.cover = step(this.cover, wantCover, 20);
    this.rain = step(this.rain, wantRain, 12);
    this.snow = step(this.snow, wantSnow, 12);
    this.fog = step(this.fog, wantFog, 20);
    this.storm = step(this.storm, wantStorm, 10);
    // Wet ground dries off slowly; snow piles up over a few minutes and takes a while to melt.
    this.wet = snap ? (this.rain > 0.05 ? 1 : 0) : ease(this.wet, this.rain > 0.05 ? 1 : 0, dt, this.rain > 0.05 ? 30 : 400);
    this.lying = snap ? (this.snow > 0.05 ? 1 : 0) : ease(this.lying, this.snow > 0.05 ? 1 : 0, dt, this.snow > 0.05 ? 120 : 900);
    skyUniforms.skyWet.value = this.wet * (1 - this.lying);
    skyUniforms.skySnow.value = this.lying * 0.9;

    stepLightning(this.stormState, t, dt, this.storm, this.onThunder);
    const flash = this.stormState.flash;
    const moonI = NIGHT.moon * (1 - 0.75 * this.cover);
    const hemiI = NIGHT.hemi * (1 - 0.3 * this.storm);
    const ambI = NIGHT.ambient;
    const { sun, hemi, ambient } = this.lights;
    hemi.intensity = hemiI + flash * 3;
    hemi.color.copy(SKY_COLORS.hemiSkyNight);
    hemi.groundColor.copy(SKY_COLORS.hemiGroundNight);
    ambient.intensity = ambI + flash;
    ambient.color.copy(SKY_COLORS.ambientNight);
    // The moon lights things from high across the sky.
    const lightEl = 50 * DEG;
    this.dir.set(Math.cos(lightEl) * Math.sin(MOON_AT.az), Math.sin(lightEl), -Math.cos(lightEl) * Math.cos(MOON_AT.az));
    sun.position.copy(sun.target.position).addScaledVector(this.dir, 45);
    sun.intensity = moonI;
    sun.color.copy(SKY_COLORS.moon);
    this.level = clamp01((hemiI + ambI + 0.6 * moonI) / FULL_DAY);

    this.applyLampLighting();

    // The sky's color, and the fog, which fades far things into it.
    const sky = (this.scene.background as THREE.Color).copy(SKY_COLORS.night);
    sky.lerp(SKY_COLORS.greyNight, this.cover * 0.85);
    sky.lerp(SKY_COLORS.fogNight, this.fog);
    sky.lerp(SKY_COLORS.flash, flash * 0.5);
    const fog = this.scene.fog as THREE.Fog;
    fog.color.copy(sky);
    const precip = Math.max(this.rain, this.snow);
    // How far off the haze is down on the street; the higher up, the thinner it is (see HAZE), so
    // the street never goes into it from the top floors, and from the roof you see across the city.
    fog.near = lerp(40, 3, this.fog) * (1 - 0.4 * precip);
    fog.far = lerp(90, 28, this.fog) * (1 - 0.3 * precip);
    skyUniforms.skyStreet.value = this.roof ? this.roofStreet : this.night.street;
    this.night.clouds.color.copy(SKY_COLORS.white).lerp(SKY_COLORS.cloudGrey, this.cover);
    this.night.clouds.visible = this.fog < 0.6;

    // Stars and the moon ride along with you, so they look infinitely far off.
    camera.getWorldPosition(this.camPos);
    this.dome.position.copy(this.camPos);
    const clear = (1 - this.cover) * (1 - this.fog);
    this.stars.material.opacity = clear;
    this.stars.visible = this.stars.material.opacity > 0.01;
    skyward(MOON_AT.el, MOON_AT.az, this.dir);
    this.moonDisc.position.copy(this.dir).normalize().multiplyScalar(160);
    this.moonDisc.scale.setScalar(1);
    this.moonDisc.material.color.copy(SKY_COLORS.white);
    this.moonDisc.material.opacity = clear;
    this.moonDisc.visible = this.moonDisc.material.opacity > 0.01;

    // Rain and snow fall outside, lit about as much as everything else is.
    const lit = 0.3 + 0.7 * Math.max(this.level, this.lampsOn * 0.5);
    this.precip.rainLines.material.color.set('#bcd0e6').multiplyScalar(lit);
    this.precip.flakes.material.color.setScalar(lit);
    stepPrecipitation(this.precip, dt, t, this.camPos, this.street, this.storm, this.rain, this.snow, (x, z) => this.sheltered(x, z));
  }

  private applyLampLighting() {
    if (
      _appliedLampsOwner === this &&
      _appliedLampsSeq === this.lampsSeq &&
      _appliedLampsOn === this.lampsOn &&
      _appliedOverhead === this.overhead &&
      _appliedRoof === this.roof &&
      _appliedBulbs === this.night.bulbs.length &&
      _appliedWindows === this.night.windows.length &&
      _appliedHalos === this.halos.length
    ) {
      return;
    }
    _appliedLampsOwner = this;
    _appliedLampsSeq = this.lampsSeq;
    _appliedLampsOn = this.lampsOn;
    _appliedOverhead = this.overhead;
    _appliedRoof = this.roof;
    _appliedBulbs = this.night.bulbs.length;
    _appliedWindows = this.night.windows.length;
    _appliedHalos = this.halos.length;
    const lamps = this.outdoorLamps.length;
    skyUniforms.skyLampCount.value = this.roof ? 0 : lamps;
    for (let i = 0; i < lamps; i++) {
      const l = this.outdoorLamps[i];
      lampColorSlots.setColor(i, _lampColor.set(l.color), l.power * this.lampsOn);
    }
    skyUniforms.skyIndoorLampCount.value = this.roof ? 0 : this.indoorLamps.length;
    for (let i = 0; i < this.indoorLamps.length; i++) {
      const l = this.indoorLamps[i];
      indoorLampColorSlots.setColor(i, _lampColor.set(l.color), l.power * this.lampsOn);
    }
    for (let i = 0; i < this.night.bulbs.length; i++) {
      const b = this.night.bulbs[i];
      b.mat.emissiveIntensity = lerp(b.day, 1, this.lampsOn) * (b.overhead ? this.overhead : 1);
    }
    for (let i = 0; i < this.night.windows.length; i++) this.night.windows[i].emissiveIntensity = this.lampsOn * 1.1;
    for (let i = 0; i < this.halos.length; i++) {
      const h = this.halos[i];
      h.material.opacity = this.lampsOn * 0.85;
      h.visible = !this.roof;
    }
  }
}
