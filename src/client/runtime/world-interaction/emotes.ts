import { EMOTES, EMOTE_BY_ID, EmoteBucket, type EmoteId } from '../../../shared/emotes';
import { GUN_TRICKS } from '../../world/gun-motion';
import { WAND_SPELLS } from '../../world/wand-motion';
import { $, h, toast } from '../../ui/dom';
import { EmoteWheel } from '../../ui/emotes';
import { armMoves } from './hints';
import type { WorldInteractionHost } from './types';

/** Owns the emote wheel, rate limit, emoji pop-ups, and 1–6 / G bindings. */
export function createEmoteControls(host: Pick<WorldInteractionHost, 'me' | 'hands' | 'player' | 'sidearm'>) {
  const { me, hands, player, sidearm } = host;
  const { gunTrick, wandSpell } = sidearm;

  /** One emote at a time, so mashing the keys doesn't stack animations on your character. */
  const emoteLimit = new EmoteBucket();
  let emoteWarnedAt = 0;

  /** In first person you can't see the emoji over your head, so it pops up on the screen instead. */
  function popEmoji(id: EmoteId) {
    const e = EMOTE_BY_ID.get(id)!;
    document.querySelector('.emote-pop')?.remove();
    const el = h('div.emote-pop', { style: `--secs:${e.seconds}s`, 'aria-hidden': 'true' }, e.emoji);
    el.addEventListener('animationend', () => el.remove());
    $('hud').append(el);
  }

  /** Plays an emote on your character and your hands. */
  function emote(id: EmoteId) {
    const now = performance.now();
    if (!emoteLimit.take(now)) {
      if (now - emoteWarnedAt > 3000) {
        emoteWarnedAt = now;
        toast('Easy there, one emote at a time', 'warn');
      }
      return;
    }
    me.emote(id);
    hands.emote(id);
    popEmoji(id);
  }

  /** Number `i` on the keys (0 for 1) and round the wheel: a trick with the gun out, else an emote. */
  function emoteOrTrick(i: number) {
    if (sidearm.gunOut && sidearm.drawnArm === 'wand') {
      const spell = WAND_SPELLS[i];
      if (spell) wandSpell(spell.id);
      return;
    }
    if (sidearm.gunOut) return gunTrick(GUN_TRICKS[i].id);
    emote(EMOTES[i].id);
  }

  const emoteWheel = new EmoteWheel(
    emoteOrTrick,
    (open) => (player.mouseLook = !open),
    () => (sidearm.gunOut ? { title: sidearm.drawnArm === 'wand' ? 'Spell' : 'Trick', items: [...armMoves(sidearm.drawnArm, sidearm.lumos)] } : { title: 'Emote', items: EMOTES }),
  );
  $('hud').append(emoteWheel.el);

  /**
   * G opens the emote wheel (hold it and point, or tap it and click); 1–6 play one straight away.
   * With the gun out they're its tricks instead.
   */
  function emoteKey(e: KeyboardEvent): boolean {
    if (e.code === 'KeyG') {
      if (!e.repeat) emoteWheel.press();
      return true;
    }
    if (e.code === 'Escape' && emoteWheel.isOpen) {
      emoteWheel.close();
      return true;
    }
    const n = /^(?:Digit|Numpad)([1-6])$/.exec(e.code);
    if (!n) return false;
    emoteWheel.close();
    // A held key doesn't machine-gun tricks: each press is one.
    if (!(sidearm.gunOut && e.repeat)) emoteOrTrick(Number(n[1]) - 1);
    return true;
  }

  return { emote, emoteWheel, emoteKey };
}
