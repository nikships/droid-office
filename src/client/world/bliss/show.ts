import * as THREE from 'three';
import type { Host } from '../concert/act';
import { direct, type Production, type ShowOptions, type Slot } from '../concert/director';
import { atOnce } from '../concert/turns';
import { readyGrain } from '../whitepill/monuments/materials';
import { PALETTE, type Kit } from './act';
import { accept } from './acts/accept';
import { bin } from './acts/bin';
import { bliss } from './acts/bliss';
import { city } from './acts/city';
import { closing } from './acts/closing';
import { desktop } from './acts/desktop';
import { ex } from './acts/ex';
import { glow } from './acts/glow';
import { happy } from './acts/happy';
import { help } from './acts/help';
import { logon } from './acts/logon';
import { night } from './acts/night';
import { render } from './acts/render';
import { saver } from './acts/saver';
import { shutdown } from './acts/shutdown';
import { windows } from './acts/windows';
import { yellowstone } from './acts/yellowstone';
import { buildHeavens } from './city/heavens';
import { buildCrowd, unorange } from './crowd';
import { buildSpring } from './desk/spring';
import { buildEx } from './ex';
import { buildHill } from './hill';
import { cloudAtlas } from './hill/clouds';
import { bakeClouds } from './office/clouds';
import { buildPerformer } from './performer';
import { cloudscape } from './saver/gloss';
import { beatAt, cueAt, timeOfBar, timeOfBeat } from './score';
import { buildThrown } from './throw';

export const RUNNING_ORDER: readonly Slot<Kit>[] = [
  { id: 'logon', title: 'Welcome back', from: 1, make: logon, seam: 'cut', lead: 0, tail: 0 },
  { id: 'desktop', title: 'Dancing on your desktop', from: 5, make: desktop, seam: 'mix', lead: 2, tail: 1 },
  { id: 'ex', title: 'Cursor was my ex', from: 9, make: ex, seam: 'mix', lead: 2, tail: 0.5 },
  { id: 'bin', title: 'Now he’s an arrow', from: 12.5, make: bin, seam: 'mix', lead: 0.75, tail: 0.5 },
  { id: 'help', title: 'It looks like you’re trying to go outside', from: 17, make: help, seam: 'door', lead: 3, tail: 1 },
  { id: 'windows', title: 'Close all your windows', from: 21, make: windows, seam: 'level', lead: 2, tail: 2 },
  { id: 'saver', title: 'Screen saver', from: 29, make: saver, seam: 'mix', lead: 2, tail: 0.5 },
  { id: 'accept', title: 'Yes to all', from: 37, make: accept, seam: 'mix', lead: 1, tail: 1 },
  { id: 'night', title: 'The night shift', from: 41, make: night, seam: 'mix', lead: 1.5, tail: 0.5 },
  { id: 'glow', title: 'We just dance until we glow', from: 45, make: glow, seam: 'mix', lead: 0.5, tail: 0.5 },
  { id: 'happy', title: 'It looks like you’re trying to be happy', from: 49, make: happy, seam: 'white', lead: 0.5, tail: 1 },
  { id: 'city', title: 'Lights out', from: 53, make: city, seam: 'white', lead: 0.5, tail: 1 },
  { id: 'yellowstone', title: 'I can’t touch grass', from: 61, make: yellowstone, seam: 'mix', lead: 2, tail: 2 },
  { id: 'render', title: 'You can', from: 69, make: render, seam: 'mix', lead: 0.5, tail: 1 },
  { id: 'closing', title: 'Close all your windows', from: 77, make: closing, seam: 'cut', lead: 0, tail: 0 },
  { id: 'bliss', title: 'Bliss is a real place', from: 79, make: bliss, seam: 'white', lead: 0.5, tail: 0.5 },
  { id: 'shutdown', title: 'Now safe to turn off', from: 93, make: shutdown, seam: 'mix', lead: 4, tail: 2 },
];
const PRODUCTION: Production<Kit> = {
  order: RUNNING_ORDER,
  score: { beatAt, cueAt, timeOfBar, timeOfBeat },
  end: 99,
  shadows: true,
  throwable: buildThrown,
  squad: { tint: unorange, trim: PALETTE.silver },
  async kit(host, soft) {
    const hill = await buildHill(soft);
    const [performer, double, ex] = await Promise.all([buildPerformer(soft), buildPerformer(soft), buildEx(soft)]);
    const kit: Kit = { host, soft, hill, performer, double, ex, crowd: buildCrowd(host.workers, hill.heightAt, soft) };
    return {
      ...kit,
      dispose() {
        for (const part of [hill, performer, double, ex, kit.crowd]) part.dispose();
      },
    };
  },
  async paints({ host: { renderer }, hill, soft }, paint) {
    await readyGrain();
    await paint(() => {
      // An atlas marches itself once only, so the hill's own can't be the one that practises.
      const atlas = cloudAtlas();
      atOnce(atlas.make(renderer));
      atlas.dispose();
      bakeClouds(renderer).dispose();
      cloudscape(renderer).dispose();
      buildHeavens(renderer, {}).dispose();
      buildSpring(renderer, new THREE.Texture()).dispose();
    });
    await hill.bake(renderer);
    await paint(() => hill.reflections(renderer, cueAt(0, soft), { hour: 1 }, new THREE.Vector3(0, 12, 0)).dispose());
  },
  reset({ performer, double, ex, hill, crowd }) {
    for (const { group } of [performer, double, ex, hill, crowd]) {
      group.removeFromParent();
      group.visible = true;
      group.position.set(0, 0, 0);
      group.rotation.set(0, 0, 0);
      group.scale.setScalar(1);
    }
  },
};

export const prepareShow = (host: Host, clock: { currentTime: number }, options: ShowOptions) => direct(PRODUCTION, host, clock, options);
