import type { Owner } from '../../concert/owner';
import { hopped } from './costar';
import { CAPS, capNamed } from './place';
import type { Tale } from './tale';
import { T } from './times';

/** A foot on a key: the key, and the seconds since it came down and since it was lifted, below 0 while it still stands there. */
export type Press = { key: number; down: number; up: number; force: number };

/** Every key the owner has trodden on, by the story's clock. `play` notes a 'key' when a foot finds another, and a 'lift' when it leaves them all. */
export function presses(owner: Owner, tale: Tale): Press[] {
  const list: Press[] = [];
  let open: Press | null = null;
  let since = 0;
  for (const deed of owner.deeds.log) {
    if (deed.kind !== 'key' && deed.kind !== 'lift') continue;
    const age = tale.age(deed);
    if (age < 0) continue;
    if (open) open.up = age;
    open = deed.kind === 'key' ? { key: Number(deed.what), down: age, up: -1, force: deed.strength } : null;
    since = deed.time;
    if (open) list.push(open);
  }
  // Nobody is still standing on a key they were taken off.
  if (open && open.up < 0 && ((tale.undone && since < T.home) || tale.undoing)) open.up = tale.undone ? tale.time - T.home : 0.1;
  return list;
}

/** How far down a key is under a press: quick to the bottom, and past the top again on its spring when it is let go. */
export function sunk({ down, up }: Press): number {
  if (down < 0) return 0;
  const under = 1 - Math.exp(-34 * down);
  return up < 0 ? under : under * Math.exp(-11 * up) * Math.cos(27 * up);
}

const [BACK, ENTER, CAPSLOCK, SHIFT, SHIFT2, TAB, BAR] = ['back', 'enter', 'caps', 'shift', 'shift ', 'tab', 'space'].map(capNamed);
/** The key a friend came down on, out of the name `play` gave it. */
export const friendly = (what = '') => Number(what.slice(what.indexOf(':') + 1));
/** What everybody's feet have typed between them, as a line on a screen would have it. */
export function typed(owner: Owner, tale: Tale): { line: string; sent: number } {
  let line = '';
  let sent = 0;
  let loud = false;
  let once = false;
  // Until the owner has written something it is the headliner's note to them, and only its feet count.
  const begun = owner.deeds.log.find(({ kind, what }) => kind === 'key' && CAPS[Number(what)].label.length === 1)?.time ?? Infinity;
  const keys = owner.deeds.log.filter(({ kind, time }) => (kind === 'key' || kind === 'friend') && time >= begun).map(({ time, kind, what }) => ({ time, key: kind === 'key' ? Number(what) : friendly(what) }));
  const all = [...keys, ...hopped(tale.undone ? tale.kept : tale.t, owner)].filter((stroke) => tale.age(stroke) >= 0).sort((a, b) => a.time - b.time);
  for (const { key } of all) {
    if (key === BACK) line = line.slice(0, -1);
    else if (key === ENTER) {
      line = '';
      sent++;
    } else if (key === CAPSLOCK) loud = !loud;
    else if (key === SHIFT || key === SHIFT2) once = true;
    else if (key === BAR || key === TAB) line = line && `${line.trimEnd()} `;
    else {
      const { label } = CAPS[key];
      if (label.length > 1) continue;
      line += loud !== once ? label : label.toLowerCase();
      once = false;
    }
  }
  return { line, sent };
}
