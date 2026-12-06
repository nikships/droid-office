import type { AgentEffort } from '../../shared/protocol';
import { h } from './dom';
import { modelBadgeNode } from './models';
import type { LiveSettings } from './thread-live-view';

export interface ThreadSettings {
  chips: HTMLElement[];
  /** Repaints the Spec mark from Droid's live settings and the model badge from the worker's running model and effort. */
  paint(settings: LiveSettings | undefined, model: string | undefined, effort: AgentEffort | undefined): void;
}

/** The composer's Spec mark and model badge: the same logo, DroidProxy mark and effort dial as the worker list. */
export function mountThreadSettings(): ThreadSettings {
  const modeChip = h('span.wt-setting.wt-mode', { hidden: true }, 'Spec');
  const modelSlot = h('span.wt-model', { hidden: true });
  let shown = '';

  return {
    chips: [modeChip, modelSlot],
    paint(settings, model, effort) {
      modeChip.hidden = settings?.interactionMode !== 'spec';
      const key = JSON.stringify([model, effort]);
      if (key === shown) return;
      shown = key;
      const badge = modelBadgeNode(model, effort);
      modelSlot.hidden = !badge;
      modelSlot.replaceChildren(...(badge ? [badge] : []));
    },
  };
}
