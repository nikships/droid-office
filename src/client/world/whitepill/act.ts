import type { Host, MakeAct as Make } from '../concert/act';
import type { Colony } from './colony';
import type { Crowd } from './crowd';
import type { Performer } from './performer';
import type { Pyro } from './pyro';

export { lens, look, release, unculled, type Act, type Look, type Standing } from '../concert/act';

/** Print colours of the record sleeve: wheat, poppy, two capsules and a white pill. */
export const PALETTE = {
  white: '#fff8ea',
  cream: '#f3e3c3',
  wheat: '#e2a94b',
  straw: '#b9782a',
  poppy: '#f0523a',
  red: '#c4141c',
  blue: '#12325f',
  sky: '#63b2dc',
  mint: '#9fd6bd',
  dusk: '#3a2350',
  ink: '#120d14',
  gold: '#ffc861',
  orange: '#ee6018',
} as const;

/** Things more than one act uses. Built once; the act being drawn adds the groups it wants. */
export type Kit = {
  host: Host;
  soft: boolean;
  colony: Colony;
  performer: Performer;
  crowd: Crowd;
  pyro: Pyro;
};
export type MakeAct = Make<Kit>;
