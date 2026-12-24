import type { Host, MakeAct as Make } from '../concert/act';
import type { Crowd } from './crowd';
import type { Ex } from './ex';
import type { Hill } from './hill';
import type { Performer } from './performer';

export { lens, look, release, type Act, type Look, type Standing } from '../concert/act';

/** A new computer in 2001: glossy plastic, wet grass and a cobalt sky. */
export const PALETTE = {
  sky: '#2b74e4',
  haze: '#a9d2ff',
  cloud: '#fbfdff',
  grass: '#5cab27',
  lime: '#b4e33f',
  moss: '#1f5a1c',
  luna: '#2459d6',
  deep: '#0b2f94',
  start: '#3c9f38',
  close: '#e2452a',
  tangerine: '#ff7a1c',
  lemon: '#ffd23e',
  aqua: '#7fe3f5',
  silver: '#d9e0ea',
  ink: '#08142e',
} as const;

/** Things more than one act uses. Built once; the act being drawn adds the groups it wants. */
export type Kit = {
  host: Host;
  soft: boolean;
  performer: Performer;
  /** A second headliner, for the shots with two of them. */
  double: Performer;
  ex: Ex;
  hill: Hill;
  crowd: Crowd;
};
export type MakeAct = Make<Kit>;
