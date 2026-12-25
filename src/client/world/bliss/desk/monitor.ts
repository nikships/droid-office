import * as THREE from 'three';

const W = 640;
const H = 480;
const FRAMES = 8;

/** One of the eight frames of a very small animation of somebody happy. `f` runs 0 to 1 through two hops. */
function dancer(g: CanvasRenderingContext2D, x: number, y: number, size: number, f: number) {
  const hop = Math.abs(Math.sin(f * Math.PI * 2));
  const side = f < 0.5 ? 1 : -1;
  g.save();
  g.translate(x, y - hop * 0.16 * size);
  g.rotate(side * 0.1 * hop);
  g.scale(size, size);
  g.lineCap = 'round';
  g.strokeStyle = g.fillStyle = '#ff7415';
  g.lineWidth = 0.1;
  const limb = (...at: [number, number][]) => {
    g.beginPath();
    at.forEach(([px, py], i) => (i ? g.lineTo(px, py) : g.moveTo(px, py)));
    g.stroke();
  };
  limb([-0.07, -0.42], [-0.13 - 0.05 * hop, -0.2], [-0.12 - 0.1 * hop, 0]);
  limb([0.07, -0.42], [0.13 + 0.05 * hop, -0.2], [0.12 + 0.1 * hop, 0]);
  limb([-0.15, -0.72], [-0.32, -0.72 - 0.12 * side], [-0.4, -0.74 - 0.3 * side * (0.4 + 0.6 * hop)]);
  limb([0.15, -0.72], [0.32, -0.72 + 0.12 * side], [0.4, -0.74 + 0.3 * side * (0.4 + 0.6 * hop)]);
  g.beginPath();
  g.ellipse(0, -0.62, 0.17, 0.22, 0, 0, Math.PI * 2);
  g.fill();
  g.beginPath();
  g.arc(0, -1.0, 0.19, 0, Math.PI * 2);
  g.fillStyle = '#7cc4ff';
  g.fill();
  g.clip();
  g.fillStyle = '#4fae1f';
  g.beginPath();
  g.ellipse(0.04, -0.82, 0.26, 0.14, 0, 0, Math.PI * 2);
  g.fill();
  g.restore();
}

/** The music they are hopping to: two quavers with a bar across, bobbing by turns. */
const NOTES = [
  { x: 60, y: 206, size: 46, color: '#ff4f86', late: 0 },
  { x: 86, y: 284, size: 34, color: '#1b4fd0', late: 0.25 },
  { x: 276, y: 196, size: 42, color: '#4fae1f', late: 0.5 },
] as const;
function quavers(g: CanvasRenderingContext2D, { x, y, size, color, late }: (typeof NOTES)[number], f: number) {
  g.save();
  g.translate(x, y - 0.3 * size * Math.abs(Math.sin((f + late) * Math.PI * 2)));
  g.rotate(0.14 * Math.sin((f + late) * Math.PI * 2));
  g.scale(size, size);
  g.fillStyle = color;
  g.fillRect(0.2, -1, 0.09, 0.95);
  g.fillRect(0.86, -1.12, 0.09, 0.95);
  g.beginPath();
  g.moveTo(0.2, -1);
  g.lineTo(0.95, -1.12);
  g.lineTo(0.95, -0.88);
  g.lineTo(0.2, -0.76);
  g.fill();
  for (const [cx, cy] of [
    [0.12, -0.05],
    [0.78, -0.17],
  ]) {
    g.beginPath();
    g.ellipse(cx, cy, 0.18, 0.13, -0.35, 0, Math.PI * 2);
    g.fill();
  }
  g.restore();
}

/** What the monitor shows: somebody is expected back, and a reply is being typed by foot. */
export function buildMonitor() {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext('2d')!;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.flipY = false;
  texture.anisotropy = 4;
  const sky = g.createLinearGradient(0, 0, 0, H * 0.7);
  sky.addColorStop(0, '#1c56c9');
  sky.addColorStop(1, '#9fd0ff');
  const face = '"Trebuchet MS", "Helvetica Neue", Arial, sans-serif';
  const pane = (x: number, y: number, w: number, h: number) => {
    g.fillStyle = '#1b4fd0';
    g.beginPath();
    g.roundRect(x, y, w, h, 12);
    g.fill();
    g.fillStyle = '#d3e2fa';
    g.fillRect(x + 6, y + 34, w - 12, h - 40);
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.roundRect(x + w - 30, y + 9, 18, 17, 4);
    g.fill();
  };
  let shown = '';

  /** `sent` once the reply has left the screen. */
  function show(reply: string, beat: number, sent = false) {
    const frame = ((Math.floor((beat / 2) * FRAMES) % FRAMES) + FRAMES) % FRAMES;
    const caret = beat - Math.floor(beat) < 0.55;
    const key = `${reply}|${frame}|${caret}|${sent}`;
    if (key === shown) return;
    shown = key;
    g.fillStyle = sky;
    g.fillRect(0, 0, W, H);
    g.fillStyle = '#4c9a1d';
    g.beginPath();
    g.moveTo(0, H);
    g.lineTo(0, 330);
    g.bezierCurveTo(180, 250, 380, 290, W, 360);
    g.lineTo(W, H);
    g.fill();
    g.textAlign = 'left';
    pane(38, 40, 300, 262);
    g.fillStyle = '#12306f';
    g.font = `700 38px ${face}`;
    g.fillText('welcome back', 58, 118, 262);
    for (const note of NOTES) quavers(g, note, (frame + 0.5) / FRAMES);
    dancer(g, 188, 288, 132, (frame + 0.5) / FRAMES);
    if (!sent) {
      pane(224, 214, 380, 206);
      g.fillStyle = '#5c78ad';
      g.font = `400 24px ${face}`;
      g.fillText('to: you', 248, 282);
      g.fillStyle = '#0b2158';
      g.font = `700 74px ${face}`;
      g.fillText(reply, 246, 366, 330);
      if (caret) g.fillRect(252 + Math.min(330, g.measureText(reply).width), 308, 7, 68);
    }
    texture.needsUpdate = true;
  }
  show('', 0);
  return { texture, show };
}
