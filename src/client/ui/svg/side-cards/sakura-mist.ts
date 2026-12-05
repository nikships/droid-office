import { svgEl as el, svgStop as stop } from '../dom';

/** Sakura Mist: swaying cherry blossom bough, warm dusk mist and drifting notched sakura petals. */
export function sakuraMistSvg(): SVGSVGElement {
  const defs = el(
    'defs',
    {},
    el('radialGradient', { id: 'sc-sm-mist', cx: '88%', cy: '26%', r: '56%' }, stop('0%', '#ffd1e0', 0.2), stop('44%', '#ca86a3', 0.12), stop('100%', '#22161e', 0)),
    el('path', { id: 'sc-sm-petal', d: 'M0 0C-1.9-1.5-4.3-5-2.4-7.4Q-1.3-8.6 0-6.9Q1.4-8.6 2.5-7.3C4.5-5.1 1.9-1.4 0 0Z' }),
    el('g', { id: 'sc-sm-flower' }, ...[0, 72, 144, 216, 288].map((deg) => el('use', { href: '#sc-sm-petal', transform: deg ? `rotate(${deg})` : undefined })), el('circle', { r: 1.25, fill: '#ffe4c4' })),
  );

  // Soft dusk rose-gold mist behind the blossoms
  const mist = el('rect', { class: 'sc-sm-mist', x: '-14%', y: '-14%', width: '128%', height: '128%', fill: 'url(#sc-sm-mist)' });

  // Drifting notched cherry petals
  const drifting: [number, number, number, string, string][] = [
    [-26, 22, 0.82, 'sc-sm-p1', '#f8bbcf'],
    [-58, 16, 0.72, 'sc-sm-p2', '#ffe4d8'],
    [-86, 28, 0.68, 'sc-sm-p3', '#edb4c7'],
    [-40, 38, 0.78, 'sc-sm-p4', '#ffe4d8'],
    [-108, 14, 0.62, 'sc-sm-p5', '#f8bbcf'],
    [-16, 42, 0.7, 'sc-sm-p6', '#d88eaa'],
  ];

  // Starboard cherry blossom sprig anchored to upper-right corner + drifting petals
  const canopy = el(
    'svg',
    { x: '100%', y: '0', width: '1', height: '1', overflow: 'visible' },
    // Swaying cherry bough anchored cleanly at (0, 0) = top-right edge
    el(
      'g',
      { class: 'sc-sm-bough', opacity: 0.78 },
      el('path', { fill: '#c493a1', d: 'M4 1C-13 2-23 18-42 20C-64 22-78 14-106 23C-83 12-66 17-48 17C-32 17-19 5-9-2Z' }),
      el('path', { fill: 'none', stroke: '#c493a1', 'stroke-linecap': 'round', 'stroke-width': 1.05, d: 'M-28 15Q-37 29-56 38M-42 20Q-48 12-58 9M-71 18Q-80 23-85 29M-89 18Q-99 13-112 15M-16 8Q-17 23-28 27' }),
      el(
        'g',
        { fill: '#f2bed0' },
        el('use', { href: '#sc-sm-flower', transform: 'translate(-48 16) rotate(24) scale(1.06)' }),
        el('use', { href: '#sc-sm-flower', transform: 'translate(-79 23) rotate(-11) scale(.72)' }),
        el('use', { href: '#sc-sm-flower', transform: 'translate(-31 29) rotate(19) scale(.84)' }),
        el('use', { href: '#sc-sm-flower', transform: 'translate(-17 5) rotate(-14) scale(.78)' }),
      ),
      el(
        'g',
        { fill: '#da94b0' },
        el('use', { href: '#sc-sm-petal', transform: 'translate(-54 38) rotate(-115) scale(.84)' }),
        el('use', { href: '#sc-sm-petal', transform: 'translate(-58 9) rotate(-47) scale(.82)' }),
        el('use', { href: '#sc-sm-petal', transform: 'translate(-105 18) rotate(-104) scale(.76)' }),
      ),
    ),
    // Drifting breeze petals
    ...drifting.map(([x, y, s, cls, fill]) => el('g', { class: `sc-sm-petal ${cls}` }, el('use', { href: '#sc-sm-petal', fill, transform: `translate(${x} ${y}) scale(${s})` }))),
  );

  return el('svg', { class: 'dash-side-fx-svg', width: '100%', height: '100%', fill: 'none', 'aria-hidden': 'true' }, defs, mist, canopy);
}
