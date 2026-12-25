import * as THREE from 'three';
import { breathe } from '../../concert/turns';
import { seeded } from '../endings/tree';

const SIZE = 1024;

/** One repeating square of washi: long mulberry fibres in red, the tooth of the felt in green. */
export async function washi(): Promise<THREE.CanvasTexture> {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const random = seeded(76);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, SIZE, SIZE);
  ctx.lineCap = 'round';
  for (let n = 0; n < 340; n++) {
    if (n % 20 === 0) await breathe();
    const x = random() * SIZE;
    const y = random() * SIZE;
    const angle = random() * Math.PI * 2;
    const length = 50 + 240 * random() ** 2;
    const bend = (random() - 0.5) * 1.3;
    const [cx, cy] = [Math.cos(angle) * length * 0.5, Math.sin(angle) * length * 0.5];
    const [ex, ey] = [cx + Math.cos(angle + bend) * length * 0.5, cy + Math.sin(angle + bend) * length * 0.5];
    ctx.lineWidth = 0.8 + 2.2 * random() ** 3;
    ctx.strokeStyle = `rgba(255,0,0,${0.2 + 0.6 * random()})`;
    for (const dx of [-SIZE, 0, SIZE])
      for (const dy of [-SIZE, 0, SIZE]) {
        ctx.beginPath();
        ctx.moveTo(x + dx, y + dy);
        ctx.quadraticCurveTo(x + cx + dx, y + cy + dy, x + ex + dx, y + ey + dy);
        ctx.stroke();
      }
  }
  await breathe();
  const image = ctx.getImageData(0, 0, SIZE, SIZE);
  const rough = new Float32Array(SIZE * SIZE);
  for (let i = 0; i < rough.length; i++) {
    if (i % (SIZE * 32) === 0) await breathe();
    rough[i] = random();
  }
  const at = (x: number, y: number) => rough[(y & (SIZE - 1)) * SIZE + (x & (SIZE - 1))];
  for (let y = 0; y < SIZE; y++) {
    if (y % 16 === 0) await breathe();
    for (let x = 0; x < SIZE; x++) {
      let sum = 0;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) sum += at(x + i, y + j);
      image.data[(y * SIZE + x) * 4 + 1] = Math.max(0, Math.min(255, 128 + (sum / 9 - 0.5) * 620));
    }
  }
  ctx.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 4;
  return texture;
}
