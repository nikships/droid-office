import * as THREE from 'three';
import { PALETTE } from '../act';
import { capsule } from './capsule';
import { painted, seeded } from './kit';

export type Vessel = { group: THREE.Group; update(turn: number, glow: number): void };

/**
 * The colony from outside. It was the white pill all along: window strips run down its sides
 * and there are fields, a river and lit towns behind the glass. 6 units long, standing up.
 */
export function vessel(): Vessel {
  const random = seeded(260);
  const W = 2048;
  const H = 1024;
  const strips = (c: CanvasRenderingContext2D, fill: (x: number, w: number) => void) => {
    for (const at of [0.12, 0.62]) {
      c.save();
      c.beginPath();
      c.roundRect(at * W, H * 0.06, W * 0.26, H * 0.88, 90);
      c.clip();
      fill(at * W, W * 0.26);
      c.restore();
    }
  };
  const land = painted(W, H, (c) => {
    c.fillStyle = '#000';
    c.fillRect(0, 0, W, H);
    strips(c, (x, w) => {
      const tones = ['#f2b04a', '#d98a2c', '#e7c069', '#b7a13f', '#7d8f3a', '#e0603a', '#c97a2a'];
      for (let i = 0; i < 900; i++) {
        c.save();
        c.translate(x + random() * w, random() * H);
        c.rotate((random() - 0.5) * 0.9);
        c.fillStyle = tones[Math.floor(random() * tones.length)];
        c.fillRect(-26, -16, 20 + random() * 42, 12 + random() * 28);
        c.restore();
      }
      c.strokeStyle = '#8fd4ee';
      c.lineWidth = 9;
      c.beginPath();
      for (let y = -20; y <= H + 20; y += 16) c.lineTo(x + w * (0.52 + 0.2 * Math.sin(y * 0.009) + 0.07 * Math.sin(y * 0.031)), y);
      c.stroke();
      for (let i = 0; i < 900; i++) {
        c.fillStyle = random() < 0.5 ? '#fff3cf' : '#f0523a';
        c.fillRect(x + random() * w, (Math.floor(random() * 5) + 0.35 + random() * 0.3) * (H / 5), 3, 3);
      }
      const sun = c.createLinearGradient(x, 0, x + w, 0);
      sun.addColorStop(0, 'rgba(0,0,0,.75)');
      sun.addColorStop(0.35, 'rgba(255,214,140,.25)');
      sun.addColorStop(1, 'rgba(0,0,0,.72)');
      c.fillStyle = sun;
      c.fillRect(x, 0, w, H);
      c.strokeStyle = 'rgba(255,250,238,.9)';
      c.lineWidth = 2;
      for (let i = 1; i < 16; i++) c.strokeRect(x - 10, (i * H) / 16, w + 20, 0.1);
      for (let i = 1; i < 8; i++) c.strokeRect(x + (i * w) / 8, -10, 0.1, H + 20);
    });
  });
  const pill = capsule(PALETTE.white, '2:14', PALETTE.white);
  const glass = new THREE.MeshPhysicalMaterial({ color: '#000', emissive: '#fff', emissiveMap: land, roughness: 0.08, clearcoat: 1, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  // Only the straight middle of the capsule carries windows; the shell under them is masked dark.
  const dark = painted(W, H, (c) => {
    c.fillStyle = '#fff';
    c.fillRect(0, 0, W, H);
    strips(c, (x, w) => {
      c.fillStyle = '#05070c';
      c.fillRect(x, 0, w, H);
    });
  });
  const wall = new THREE.Mesh(new THREE.CylinderGeometry(1.006, 1.006, 3.5, 96, 1, true).translate(0, 3, 0), new THREE.MeshPhysicalMaterial({ color: PALETTE.white, map: dark, roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.04 }));
  const windows = new THREE.Mesh(new THREE.CylinderGeometry(1.007, 1.007, 3.5, 96, 1, true).translate(0, 3, 0), glass);
  pill.glow.color.set('#000');
  const group = new THREE.Group();
  const spin = new THREE.Group();
  spin.add(pill.group, wall, windows);
  spin.position.y = -3;
  group.add(spin);
  return {
    group,
    update(turn, glow) {
      spin.rotation.y = turn;
      glass.emissiveIntensity = glow;
    },
  };
}
