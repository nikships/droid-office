import * as THREE from 'three';
import { PALETTE } from '../act';
import { painted } from './kit';

export type Flap = {
  group: THREE.Group;
  /** 0 shows the old ending, 1 the new one. The top half falls over the hinge in between. */
  update(turn: number): void;
};

/** A split-flap board as big as a building: THE END falls away and the new ending is behind it. */
export function endingBoard(width: number): Flap {
  const height = width * 0.5;
  const face = (draw: (c: CanvasRenderingContext2D) => void) =>
    painted(2048, 1024, (c) => {
      draw(c);
      c.fillStyle = 'rgba(0,0,0,.35)';
      c.fillRect(0, 508, 2048, 8);
    });
  const centered = (c: CanvasRenderingContext2D, text: string, y: number, font: string, color: string) => {
    c.font = font;
    c.fillStyle = color;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(text, 1024, y);
  };
  const old = face((c) => {
    const g = c.createRadialGradient(1024, 512, 100, 1024, 512, 1150);
    g.addColorStop(0, '#4a0c12');
    g.addColorStop(1, '#130608');
    c.fillStyle = g;
    c.fillRect(0, 0, 2048, 1024);
    centered(c, 'The End', 520, 'italic 400px "Snell Roundhand", "Brush Script MT", Georgia, serif', '#f0dcc0');
  });
  const fresh = face((c) => {
    c.fillStyle = PALETTE.white;
    c.fillRect(0, 0, 2048, 1024);
    // Sunrise stripes in the sleeve's colours, thickest at the horizon.
    const bands = [PALETTE.poppy, PALETTE.orange, PALETTE.wheat, PALETTE.gold];
    bands.forEach((color, i) => {
      c.strokeStyle = color;
      c.lineWidth = 46;
      c.beginPath();
      c.arc(1024, 1030, 560 - i * 62, Math.PI, 0);
      c.stroke();
    });
    c.fillStyle = PALETTE.gold;
    c.beginPath();
    c.arc(1024, 1030, 330, Math.PI, 0);
    c.fill();
    centered(c, 'NEW ENDING', 230, '900 250px "Futura", "Avenir Next", "Helvetica Neue", sans-serif', PALETTE.ink);
    centered(c, 'the good one', 880, 'italic 150px Georgia, serif', PALETTE.ink);
  });
  const material = (map: THREE.Texture) => new THREE.MeshStandardMaterial({ map, roughness: 0.55, emissiveMap: map, emissive: '#fff', emissiveIntensity: 0.12, fog: false });
  const oldPaint = material(old);
  const newPaint = material(fresh);
  const half = (top: boolean, flip = false) => {
    const g = new THREE.PlaneGeometry(width, height / 2).translate(0, top ? height / 4 : -height / 4, 0);
    const uv = g.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) uv.setY(i, uv.getY(i) * 0.5 + (top ? 0.5 : 0));
    if (flip) g.rotateX(Math.PI);
    return g;
  };
  const group = new THREE.Group();
  const frame = new THREE.Mesh(new THREE.BoxGeometry(width * 1.05, height * 1.1, width * 0.03), new THREE.MeshPhysicalMaterial({ color: PALETTE.poppy, roughness: 0.35, clearcoat: 0.6 }));
  frame.position.set(0, 0, -width * 0.02);
  const top = new THREE.Mesh(half(true), newPaint);
  const bottom = new THREE.Mesh(half(false), oldPaint);
  const leaf = new THREE.Group();
  const front = new THREE.Mesh(half(true), oldPaint);
  const back = new THREE.Mesh(half(false, true), newPaint);
  // The leaf's back is the new lower half, upside down until it lands.
  back.position.z = -0.02;
  leaf.add(front, back);
  leaf.position.z = width * 0.004;
  const hinge = new THREE.Mesh(new THREE.CylinderGeometry(width * 0.006, width * 0.006, width * 1.04, 12).rotateZ(Math.PI / 2), new THREE.MeshStandardMaterial({ color: PALETTE.ink, roughness: 0.4 }));
  hinge.position.z = width * 0.006;
  group.add(frame, top, bottom, leaf, hinge);
  return {
    group,
    update(turn) {
      leaf.rotation.x = Math.PI * Math.max(0.0001, Math.min(0.9999, turn));
    },
  };
}
