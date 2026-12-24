import { sung, timeOfBar } from '../score';
import { mix } from '../stage/kit';

const FEAR = 'End of the world';
const RELIEF = 'End of the nine-to-five';
const nine = sung(RELIEF, 'nine');
const tonight = sung(RELIEF, 'tonight');

export const AT = {
  world: sung(FEAR, 'world'),
  typing: timeOfBar(33.25),
  youre: sung(FEAR, 'You'),
  absolutely: sung(FEAR, 'absolutely'),
  right: sung(FEAR, 'right'),
  /** The field turns out to be an office. */
  office: timeOfBar(35),
  relief: sung(RELIEF, 'End'),
  nine,
  // "nine-to-five" is one word in the lyric sheet; its last syllable starts just past halfway.
  five: mix(nine, tonight, 0.52),
  tonight,
  end: timeOfBar(39),
} as const;

/** Metres risen `since` seconds after letting go, gathering to `speed`. */
export const drift = (since: number, speed: number, ease = 1) => (since <= 0 ? 0 : speed * (since - (1 - Math.exp(-ease * since)) / ease));
