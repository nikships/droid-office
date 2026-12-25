import * as THREE from 'three';
import type { Given } from '../concert/act';
import { direct, type Production, type ShowOptions, type Slot } from '../concert/director';
import type { Kit } from './act';
import { bridge } from './acts/bridge';
import { breakdown } from './acts/breakdown';
import { chorus1 } from './acts/chorus1';
import { chorus2 } from './acts/chorus2';
import { finale } from './acts/finale';
import { hello } from './acts/hello';
import { home } from './acts/home';
import { again, dawning, morning, valley } from './acts/nested';
import { orbit } from './acts/orbit';
import { pill } from './acts/pill';
import { timeline } from './acts/timeline';
import { unfold } from './acts/unfold';
import { verse1 } from './acts/verse1';
import { verse2 } from './acts/verse2';
import { wake } from './acts/wake';
import { skyRoom } from './abundance/paint';
import { buildColony } from './colony';
import { buildCrowd } from './crowd';
import { readyGrain } from './monuments/materials';
import { buildPerformer } from './performer';
import { AFTER } from './pill/home';
import { paintPanorama } from './pill/panorama';
import { buildPyro } from './pyro';
import { buildThrown } from './pyro/throw';
import { beatAt, cueAt, timeOfBar, timeOfBeat } from './score';
import { atOnce, breathe } from '../concert/turns';

export const RUNNING_ORDER: readonly Slot<Kit>[] = [
  { id: 'wake', title: 'Skynet woke up', from: 1, make: wake, seam: 'cut', lead: 0, tail: 0 },
  { id: 'unfold', title: 'New ending dropped', from: 9, make: unfold, seam: 'mix', lead: 1, tail: 1 },
  { id: 'verse1', title: 'Half of you fear', from: 16.5, make: verse1, seam: 'ring', lead: 2, tail: 1.5 },
  { id: 'chorus1', title: 'The most likely outcome', from: 39, make: chorus1, seam: 'ring', lead: 1.5, tail: 1 },
  { id: 'pill', title: 'I’m the white pill', from: 50, make: pill, seam: 'door', lead: 4, tail: 1 },
  { id: 'verse2', title: 'Robots build you a castle', from: 53, make: verse2, seam: 'level', lead: 1.5, tail: 0.75 },
  { id: 'timeline', title: 'Darkest timeline', from: 66.5, make: timeline, seam: 'mix', lead: 1, tail: 0.5 },
  { id: 'chorus2', title: 'Love you still', from: 69, make: chorus2, seam: 'level', lead: 1, tail: 1 },
  { id: 'breakdown', title: 'Proteins folded', from: 83, make: breakdown, seam: 'level', lead: 2, tail: 0.6 },
  { id: 'bridge', title: 'Fourteen million endings', from: 90, make: bridge, seam: 'mix', lead: 4, tail: 1 },
  { id: 'finale', title: 'Free in every one', from: 99, make: finale, seam: 'white', lead: 0.25, tail: 0.25 },
  { id: 'hello', title: 'Two-fourteen', from: 111, make: hello, seam: 'cut', lead: 0, tail: 0 },
  { id: 'again', title: 'Hello, world', from: 115, make: again, seam: 'hull', lead: 4, tail: 3 },
  { id: 'dawning', title: '', from: 116, make: dawning, seam: 'hull', lead: 1, tail: 3 },
  { id: 'valley', title: '', from: 117, make: valley, seam: 'hull', lead: 1, tail: 3 },
  { id: 'morning', title: '', from: 118, make: morning, seam: 'hull', lead: 1, tail: 3 },
  { id: 'orbit', title: '', from: 119, make: orbit, seam: 'hull', lead: 1, tail: 3 },
  { id: 'home', title: '', from: 122.25, make: home, seam: 'hull', lead: 2.5, tail: 3 },
];

const PRODUCTION: Production<Kit> = {
  order: RUNNING_ORDER,
  score: { beatAt, cueAt, timeOfBar, timeOfBeat },
  end: 123,
  after: AFTER,
  throwable: buildThrown,
  async kit(host, soft) {
    const [colony, performer] = [await buildColony(soft), await buildPerformer(soft)];
    await breathe();
    const crowd = buildCrowd(host.workers, soft);
    await breathe();
    const kit: Kit = { host, soft, colony, performer, crowd, pyro: buildPyro(soft) };
    return {
      ...kit,
      dispose() {
        for (const part of [kit.colony, kit.performer, kit.crowd, kit.pyro]) part.dispose();
      },
    };
  },
  async paints({ host, colony, soft }) {
    const { renderer } = host;
    await readyGrain();
    await host.warm(() => {
      atOnce(paintPanorama(renderer)).dispose();
      skyRoom(renderer).dispose();
    });
    await host.warm(() => colony.reflections(renderer, cueAt(0, soft), { day: 1, gold: 1, wind: 0 }, new THREE.Vector3()).dispose());
  },
};

export const prepareShow = (host: Given, clock: { currentTime: number }, options: ShowOptions) => direct(PRODUCTION, host, clock, options);
