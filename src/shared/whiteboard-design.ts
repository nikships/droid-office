// Bundled Factory design language tokens, CSS starter, and official SVG brand marks
// for Droid Office Whiteboard artifacts. Pure ES2022 with no Node or DOM globals so both the server
// (asset loaders) and client (Add/Edit card dialogs) share one source of truth.

import { DOT_LOGO_DARK_SVG, DOT_LOGO_LIGHT_SVG } from './svg/factory-dot-logo.js';
import { FACTORY_LOCKUP_BLACK_SVG, FACTORY_LOCKUP_WHITE_SVG } from './svg/factory-lockup.js';
import { ROTOR_BLACK_SVG, ROTOR_WHITE_SVG } from './svg/factory-rotor.js';

export { FACTORY_ROTOR_INLINE_SVG } from './svg/factory-rotor.js';
export { FACTORY_ARTIFACT_CSS } from './whiteboard/artifact-css.js';
export { FACTORY_HTML_STARTER } from './whiteboard/html-starter.js';

export type DesignTheme = 'dark' | 'light';

/** Canonical Factory design tokens (verified against factory.com live CSS). */
export const FACTORY_TOKENS = {
  dark: {
    background: '#020202',
    surface: '#0A0A0A',
    surfaceRaised: '#101010',
    border: 'rgba(255, 255, 255, 0.09)',
    borderHex: '#191919',
    borderStrong: 'rgba(255, 255, 255, 0.18)',
    borderStrongHex: '#303030',
    gridLine: '#b4b3b014',
    textPrimary: '#EEEEEE',
    textSecondary: '#8C8C8C',
    textTertiary: 'rgba(255, 255, 255, 0.32)',
    accent: '#EE6018',
    accentBright: '#EF6F2E',
    accentDeep: '#D15010',
    danger: '#EF4444',
    success: '#22C55E',
    warning: '#F59E0B',
    primaryButton: { fill: '#EEEEEE', label: '#020202' },
  },
  light: {
    background: '#F5F5F5',
    surface: '#FAFAFA',
    surfaceRaised: '#FFFFFF',
    surfaceSunken: '#EBEBEB',
    border: 'rgba(0, 0, 0, 0.06)',
    borderStrong: 'rgba(0, 0, 0, 0.14)',
    gridLine: '#0000000f',
    textPrimary: '#020202',
    textSecondary: '#575757',
    textTertiary: 'rgba(0, 0, 0, 0.40)',
    accent: '#EE6018',
    accentBright: '#EF6F2E',
    accentDeep: '#D15010',
    danger: '#DC2626',
    success: '#16A34A',
    warning: '#D97706',
    primaryButton: { fill: '#020202', label: '#EEEEEE' },
  },
  typography: {
    body: 'Geist, -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif',
    mono: '"Geist Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    chromeCase: 'uppercase',
    trackingPx: [0.5, 1.6] as const,
    eyebrowSizePx: 10,
    eyebrowWeight: 600,
  },
  radius: {
    default: '3px',
    range: ['2px', '6px'] as const,
  },
  borderWidth: '1px',
  canonicalWidthPx: 1280,
  motion: {
    duration: '150ms',
    easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
    forbid: ['spring', 'bounce', 'shimmer'] as const,
  },
  forbidden: ['gradients', 'glows', 'blur halos', 'drop shadows for depth', 'pill radii', 'purple or indigo accents', 'sparkle icons'] as const,
} as const;

export interface BrandLogo {
  file: string;
  surface: DesignTheme;
  viewBox: string;
  use: string;
  svg: string;
}

/** Official Factory Guild brand kit SVG files, preserved verbatim for dark and light surfaces. */
export const FACTORY_LOGOS: Readonly<Record<string, BrandLogo>> = {
  'rotor-white.svg': {
    file: 'rotor-white.svg',
    surface: 'dark',
    viewBox: '0 0 613 650',
    use: 'Factory rotor (pinwheel droid mark) alone, for dark backgrounds (#020202 / #0A0A0A).',
    svg: ROTOR_WHITE_SVG,
  },
  'rotor-black.svg': {
    file: 'rotor-black.svg',
    surface: 'light',
    viewBox: '0 0 613 650',
    use: 'Factory rotor (pinwheel droid mark) alone, for light backgrounds (#F5F5F5 / #FFFFFF).',
    svg: ROTOR_BLACK_SVG,
  },
  'factory-lockup-white.svg': {
    file: 'factory-lockup-white.svg',
    surface: 'dark',
    viewBox: '0 0 1459 218',
    use: 'Full Factory lockup (rotor + FACTORY wordmark) for dark backgrounds.',
    svg: FACTORY_LOCKUP_WHITE_SVG,
  },
  'factory-lockup-black.svg': {
    file: 'factory-lockup-black.svg',
    surface: 'light',
    viewBox: '0 0 1459 218',
    use: 'Full Factory lockup (rotor + FACTORY wordmark) for light backgrounds.',
    svg: FACTORY_LOCKUP_BLACK_SVG,
  },
  'dot-logo-dark.svg': {
    file: 'dot-logo-dark.svg',
    surface: 'dark',
    viewBox: '0 0 847 159',
    use: 'factory.ai wordmark with orange dot (#EF6F2E) for dark backgrounds.',
    svg: DOT_LOGO_DARK_SVG,
  },
  'dot-logo-light.svg': {
    file: 'dot-logo-light.svg',
    surface: 'light',
    viewBox: '0 0 847 159',
    use: 'factory.ai wordmark with orange dot (#EF6F2E) for light backgrounds.',
    svg: DOT_LOGO_LIGHT_SVG,
  },
};
