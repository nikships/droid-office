// Line icons for the web companion and the windows that point to it, drawn at the text's color.
// Built on demand: nothing touches the DOM at import time.

export { icon, type IconName } from './svg/ui-icons';
export { orchestratorIcon } from './svg/orchestrator-mark';

export const GROKBOT_LOGO = '/icons/grokbot.webp';

/** The Grok Bot avatar for webhook-push external bots, hidden from screen readers next to the bot's name. */
export function grokBotLogo(size = 20): HTMLImageElement {
  const img = document.createElement('img');
  img.src = GROKBOT_LOGO;
  img.alt = '';
  img.width = size;
  img.height = size;
  img.draggable = false;
  img.setAttribute('aria-hidden', 'true');
  img.className = 'grokbot-logo';
  return img;
}
