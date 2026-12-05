// Per-theme animated artwork layers for the companion's sidebar floor card (.dash-side-head).
// Each animated theme (every artwork theme with a backdrop stage) gets a bespoke vector scene
// anchored to the card edges so the left text column stays calm and readable at every width.
// Animations are pure GPU-composited transforms/opacity in style.css, paused cleanly by
// body[data-motion="still"] and prefers-reduced-motion: reduce.

import type { CompanionTheme, CompanionThemeId } from '../../shared/companion-themes';
import { abyssalSvg } from './svg/side-cards/abyssal';
import { astralCathedralSvg } from './svg/side-cards/astral-cathedral';
import { carbonsCopySvg } from './svg/side-cards/carbons-copy';
import { kyotoFireflySvg } from './svg/side-cards/kyoto-firefly';
import { neoTokyoSvg } from './svg/side-cards/neo-tokyo';
import { nightlyOrbitSvg } from './svg/side-cards/nightly-orbit';
import { orbitalFoundrySvg } from './svg/side-cards/orbital-foundry';
import { sakuraMistSvg } from './svg/side-cards/sakura-mist';

/** One bespoke side-nav card builder per animated companion theme. */
export const SIDE_CARD_BUILDERS: Readonly<Partial<Record<CompanionThemeId, () => SVGSVGElement>>> = {
  'carbons-copy': carbonsCopySvg,
  'nightly-orbit': nightlyOrbitSvg,
  'neo-tokyo': neoTokyoSvg,
  'kyoto-firefly': kyotoFireflySvg,
  'orbital-foundry': orbitalFoundrySvg,
  'abyssal-biolume': abyssalSvg,
  'astral-cathedral': astralCathedralSvg,
  'sakura-mist': sakuraMistSvg,
};

/** The theme IDs that ship with an animated sidebar nameplate layer. */
export const SIDE_CARD_THEME_IDS: readonly CompanionThemeId[] = Object.keys(SIDE_CARD_BUILDERS) as CompanionThemeId[];

/** Mounts, updates or removes the animated `.dash-side-fx` artwork inside `.dash-side-head`. */
export function renderSideCardFx(host: HTMLElement, theme: Pick<CompanionTheme, 'id' | 'backdrop'>): void {
  const existing = host.querySelector<HTMLElement>(':scope > .dash-side-fx');
  const build = theme.backdrop.stage ? SIDE_CARD_BUILDERS[theme.id as CompanionThemeId] : undefined;
  if (!build) {
    existing?.remove();
    return;
  }
  if (existing?.dataset.card === theme.id) return;
  const fx = document.createElement('div');
  fx.className = 'dash-side-fx';
  fx.dataset.card = theme.id;
  fx.setAttribute('aria-hidden', 'true');
  const edge = document.createElement('span');
  edge.className = 'dash-side-fx-edge';
  fx.append(build(), edge);
  if (existing) existing.replaceWith(fx);
  else host.prepend(fx);
}
