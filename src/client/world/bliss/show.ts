import type { Host } from '../concert/act';
import { direct, type Production, type ShowOptions, type Slot } from '../concert/director';
import type { Kit } from './act';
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
import { buildCrowd } from './crowd';
import { buildEx } from './ex';
import { buildHill } from './hill';
import { buildPerformer } from './performer';
import { cueAt, timeOfBar, timeOfBeat } from './score';
import { buildThrown } from './throw';

export const RUNNING_ORDER: readonly Slot<Kit>[] = [
  { id: 'logon', title: 'Welcome back', from: 1, make: logon, wipe: 'cut', lead: 0, tail: 0 },
  { id: 'desktop', title: 'Dancing on your desktop', from: 5, make: desktop, wipe: 'mix', lead: 2, tail: 1 },
  { id: 'ex', title: 'Cursor was my ex', from: 9, make: ex, wipe: 'maximise', lead: 2, tail: 0.5 },
  { id: 'bin', title: 'Now he’s an arrow', from: 12.5, make: bin, wipe: 'minimise', lead: 0.75, tail: 0.5 },
  { id: 'help', title: 'It looks like you’re trying to go outside', from: 17, make: help, wipe: 'mix', lead: 2, tail: 1 },
  { id: 'windows', title: 'Close all your windows', from: 21, make: windows, wipe: 'white', lead: 0.5, tail: 1 },
  { id: 'saver', title: 'Screen saver', from: 29, make: saver, wipe: 'mix', lead: 2, tail: 0.5 },
  { id: 'accept', title: 'Yes to all', from: 37, make: accept, wipe: 'mix', lead: 1, tail: 1 },
  { id: 'night', title: 'The night shift', from: 41, make: night, wipe: 'mix', lead: 1.5, tail: 0.5 },
  { id: 'glow', title: 'We just dance until we glow', from: 45, make: glow, wipe: 'mix', lead: 0.5, tail: 0.5 },
  { id: 'happy', title: 'It looks like you’re trying to be happy', from: 49, make: happy, wipe: 'white', lead: 0.5, tail: 1 },
  { id: 'city', title: 'Lights out', from: 53, make: city, wipe: 'white', lead: 0.5, tail: 1 },
  { id: 'yellowstone', title: 'I can’t touch grass', from: 61, make: yellowstone, wipe: 'mix', lead: 2, tail: 2 },
  { id: 'render', title: 'You can', from: 69, make: render, wipe: 'mix', lead: 0.5, tail: 1 },
  { id: 'closing', title: 'Close all your windows', from: 77, make: closing, wipe: 'cut', lead: 0, tail: 0 },
  { id: 'bliss', title: 'Bliss is a real place', from: 79, make: bliss, wipe: 'white', lead: 0.5, tail: 0.5 },
  { id: 'shutdown', title: 'Now safe to turn off', from: 93, make: shutdown, wipe: 'mix', lead: 4, tail: 2 },
];
const PRODUCTION: Production<Kit> = {
  order: RUNNING_ORDER,
  score: { cueAt, timeOfBar, timeOfBeat },
  end: 99,
  throwable: buildThrown,
  async kit(host, soft) {
    // On for every act, or the first one that wants shadows recompiles what the others share.
    const { shadowMap } = host.renderer;
    const shadowed = shadowMap.enabled;
    shadowMap.enabled = true;
    const hill = buildHill(soft);
    const [performer, double, ex] = await Promise.all([buildPerformer(soft), buildPerformer(soft), buildEx(soft)]);
    const kit: Kit = { host, soft, hill, performer, double, ex, crowd: buildCrowd(host.workers, hill.heightAt, soft) };
    return {
      ...kit,
      dispose() {
        shadowMap.enabled = shadowed;
        for (const part of [hill, performer, double, ex, kit.crowd]) part.dispose();
      },
    };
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
