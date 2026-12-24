import { PALETTE } from '../../world/whitepill/act';
import { svgEl, svgStop } from './dom';

const [W, H] = [640, 330];
const HORIZON = 196;
const seeded = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};
const gradient = (id: string, ...stops: [offset: number, color: string, opacity?: number][]) => svgEl('linearGradient', { id, x1: 0, y1: 0, x2: 0, y2: 1 }, ...stops.map((stop) => svgStop(...stop)));

/** Rows of a field that all meet at the middle of the horizon. */
function furrows() {
  const rows = [];
  const count = 26;
  for (let i = 0; i < count; i++) {
    const at = (k: number) => W / 2 + (k - count / 2) * 74;
    rows.push(svgEl('path', { d: `M${W / 2 + (i - count / 2) * 5} ${HORIZON}L${at(i)} ${H}H${at(i + 1)}L${W / 2 + (i + 1 - count / 2) * 5} ${HORIZON}Z`, fill: i % 2 ? PALETTE.wheat : '#d09236' }));
  }
  return rows;
}

function ears(count: number, base: number, height: number, color: string, seed: number) {
  let stems = '';
  let grain = '';
  for (let i = 0; i < count; i++) {
    const x = ((i + seeded(i + seed)) / count) * W;
    const tall = height * (0.65 + 0.5 * seeded(i * 3 + seed));
    const lean = (seeded(i * 7 + seed) - 0.5) * 16;
    const y = base - tall;
    stems += `M${x.toFixed(1)} ${H + 4}Q${x.toFixed(1)} ${(y + tall * 0.4).toFixed(1)} ${(x + lean).toFixed(1)} ${y.toFixed(1)}`;
    for (let k = 0; k < 5; k++) {
      const [gx, gy] = [x + lean - (lean / tall) * k * 5, y + k * 5];
      grain += `M${gx.toFixed(1)} ${gy.toFixed(1)}q-4.5 -2 -3 -7q3.500 2 3 7q-.5 -5 3 -7q1.500 5 -3 7`;
    }
  }
  return [svgEl('path', { d: stems, fill: 'none', stroke: color, 'stroke-width': 1.4 }), svgEl('path', { d: grain, fill: color })];
}

/** The poster behind the three pills. */
export function posterBack(): SVGSVGElement {
  const rays = [];
  for (let i = 0; i < 24; i++) {
    const [a, b] = [(i / 24) * Math.PI * 2, ((i + 0.5) / 24) * Math.PI * 2];
    const point = (angle: number) => `${(W / 2 + Math.cos(angle) * 700).toFixed(0)} ${(HORIZON - 20 + Math.sin(angle) * 700).toFixed(0)}`;
    rays.push(svgEl('path', { d: `M${W / 2} ${HORIZON - 20}L${point(a)}L${point(b)}Z`, fill: PALETTE.white, opacity: 0.13 }));
  }
  // The far side of the colony: the same fields, curving overhead.
  const hull = [0, 1, 2, 3].map((i) =>
    svgEl('ellipse', { cx: W / 2, cy: HORIZON + 26, rx: 392 + i * 26, ry: 236 + i * 21, fill: 'none', stroke: [PALETTE.mint, PALETTE.wheat, '#7fb79c', PALETTE.straw][i], 'stroke-width': 24, opacity: 0.62 }),
  );
  return svgEl(
    'svg',
    { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'xMidYMax slice', 'aria-hidden': 'true', class: 'wp-art' },
    svgEl('defs', {}, gradient('wp-sky', [0, '#2f8fc6'], [0.55, PALETTE.sky], [1, PALETTE.cream]), gradient('wp-dusk', [0, PALETTE.straw, 0], [1, '#7a3f1c', 0.75])),
    svgEl('rect', { width: W, height: HORIZON + 24, fill: 'url(#wp-sky)' }),
    ...rays,
    ...hull,
    svgEl('circle', { cx: W / 2, cy: HORIZON - 20, r: 92, fill: PALETTE.white, opacity: 0.5 }),
    svgEl('circle', { cx: W / 2, cy: HORIZON - 20, r: 74, fill: PALETTE.white }),
    svgEl('path', { d: `M0 ${HORIZON}Q160 ${HORIZON - 22} 320 ${HORIZON - 2}T640 ${HORIZON - 4}V${H}H0Z`, fill: '#8fbf8a' }),
    ...furrows(),
    svgEl('rect', { y: HORIZON, width: W, height: H - HORIZON, fill: 'url(#wp-dusk)' }),
  );
}

/** Wheat and poppies in front of the pills. */
export function posterFront(): SVGSVGElement {
  const poppies = Array.from({ length: 17 }, (_, i) => svgEl('circle', { cx: 14 + i * 38 + seeded(i) * 18, cy: H - 12 - seeded(i + 40) * 40, r: 3.5 + seeded(i + 9) * 3, fill: PALETTE.poppy }));
  return svgEl(
    'svg',
    { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'xMidYMax slice', 'aria-hidden': 'true', class: 'wp-art wp-wheat' },
    ...ears(90, H, 74, '#9c6420', 1),
    ...ears(70, H + 6, 58, PALETTE.wheat, 2),
    ...poppies,
    ...ears(56, H + 14, 46, PALETTE.gold, 5),
  );
}
