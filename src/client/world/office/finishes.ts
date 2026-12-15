import * as THREE from 'three';
import { WALL_HEIGHT } from '../../../shared/layout';
import { ANISOTROPY } from '../texture-quality';
import { toonUnique } from '../toon';

function canvas(width: number, height = width) {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  return c.getContext('2d')!;
}

function randomStream() {
  let seed = 371;
  return () => ((seed = (seed * 16807) % 2147483647), seed / 2147483647);
}

function grain(ctx: CanvasRenderingContext2D, width: number, height: number, opacity: number) {
  const g = canvas(width, height);
  const pixels = g.createImageData(width, height);
  const random = randomStream();
  for (let i = 0; i < pixels.data.length; i += 4) {
    const v = random() * 255;
    pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = v;
    pixels.data[i + 3] = 255;
  }
  g.putImageData(pixels, 0, 0);
  ctx.save();
  ctx.resetTransform();
  ctx.globalAlpha = opacity;
  ctx.drawImage(g.canvas, 0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.restore();
}

export function aggregate(ctx: CanvasRenderingContext2D) {
  grain(ctx, 16, 16, 0.08);
  grain(ctx, 128, 128, 0.065);
  grain(ctx, 1024, 1024, 0.13);
  const random = randomStream();
  for (const pigment of ['#1723316b', '#eadac075', '#f4ede654', '#11232b52']) {
    ctx.fillStyle = pigment;
    ctx.beginPath();
    for (let i = 0; i < 1600; i++) {
      const x = random() * 512;
      const y = random() * 512;
      const s = 0.26 + random() ** 3 * 1.1;
      ctx.moveTo(x - s, y);
      ctx.lineTo(x - random() * s, y - s);
      ctx.lineTo(x + s, y - random() * s);
      ctx.lineTo(x + random() * s, y + s);
      ctx.closePath();
    }
    ctx.fill();
  }
}

function repeat(image: HTMLCanvasElement) {
  const t = new THREE.CanvasTexture(image);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = ANISOTROPY;
  return t;
}

// Wrapped central differences preserve the bevel across the repeat boundary.
function relief(source: HTMLCanvasElement) {
  const size = 512;
  const g = canvas(size);
  g.drawImage(source, 0, 0, size, size);
  const pixels = g.getImageData(0, 0, size, size).data;
  const data = new Uint8Array(pixels.length);
  const height = (x: number, y: number) => pixels[4 * (((y + size) % size) * size + ((x + size) % size)) + 1];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = 4 * (y * size + x);
      data[i] = THREE.MathUtils.clamp(128 + height(x - 1, y) - height(x + 1, y), 0, 255);
      data[i + 1] = THREE.MathUtils.clamp(128 + height(x, y + 1) - height(x, y - 1), 0, 255);
      data[i + 2] = data[i + 3] = 255;
    }
  }
  const normal = new THREE.DataTexture(data, size, size);
  normal.flipY = true;
  normal.wrapS = normal.wrapT = THREE.RepeatWrapping;
  normal.generateMipmaps = true;
  normal.minFilter = THREE.LinearMipmapLinearFilter;
  normal.magFilter = THREE.LinearFilter;
  normal.anisotropy = 4;
  normal.needsUpdate = true;
  return normal;
}

let slabNormal: THREE.DataTexture | undefined;
export function terrazzo(map: THREE.CanvasTexture) {
  const m = toonUnique('#ffffff', 'terrazzo');
  slabNormal ??= relief(map.image);
  m.map = map;
  m.normalMap = slabNormal.clone();
  m.normalMap.repeat.copy(map.repeat);
  m.normalScale.setScalar(0.42);
  return m;
}

export function cladding(wall: THREE.MeshToonMaterial) {
  const g = canvas(1024);
  g.fillStyle = '#f4f1e9';
  g.fillRect(0, 0, 1024, 1024);
  grain(g, 12, 24, 0.09);
  grain(g, 512, 12, 0.07);
  grain(g, 1024, 1024, 0.15);
  for (let x = 0; x < 1024; x += 512) {
    for (let y = 0; y < 1024; y += 512) {
      g.fillStyle = '#2d343a';
      g.fillRect(x, y, 512, 3);
      g.fillRect(x, y, 3, 512);
      g.fillStyle = '#fff8e9';
      g.fillRect(x + 3, y + 3, 509, 2);
      g.fillRect(x + 3, y + 3, 2, 509);
      for (const u of [x + 32, x + 480]) {
        for (const v of [y + 32, y + 480]) {
          g.fillStyle = '#fffaf0';
          g.beginPath();
          g.arc(u, v + 2, 5, 0, 2 * Math.PI);
          g.fill();
          g.fillStyle = '#626468';
          g.beginPath();
          g.arc(u, v, 5, 0, 2 * Math.PI);
          g.fill();
        }
      }
    }
  }
  const m = toonUnique('#ffffff', 'concrete');
  m.color = wall.color;
  m.userData.wallContact = true;
  m.map = repeat(g.canvas);
  m.normalMap = relief(g.canvas);
  m.normalScale.setScalar(0.38);
  return m;
}

export function carpet() {
  const g = canvas(512);
  for (let i = 0; i < 2; i++) {
    for (let j = 0; j < 2; j++) {
      g.save();
      g.translate(128 + i * 256, 128 + j * 256);
      if (i !== j) g.rotate(Math.PI / 2);
      g.fillStyle = i === j ? '#354751' : '#3d5059';
      g.fillRect(-128, -128, 256, 256);
      g.fillStyle = '#12223075';
      for (let y = -128; y < 128; y += 4) g.fillRect(-128, y, 256, 1);
      g.fillStyle = '#c6e0dd36';
      for (let x = -128; x < 128; x += 8) g.fillRect(x, -128, 2, 256);
      g.restore();
    }
  }
  grain(g, 512, 512, 0.19);
  const m = toonUnique('#ffffff', 'fabric');
  m.map = repeat(g.canvas);
  m.normalMap = relief(g.canvas);
  m.normalScale.setScalar(0.22);
  m.userData.outlineParameters = { visible: false };
  m.userData.floorContact = true;
  return m;
}

// mergeByMaterial welds by position/normal and strips UVs. Project after batching
// so that panel joints continue across the separately cut window and door spans.
export function projectPanels(group: THREE.Group, material: THREE.Material, width: number, height = WALL_HEIGHT / 2) {
  for (const part of group.children) {
    if (!(part instanceof THREE.Mesh) || part.material !== material) continue;
    const p = part.geometry.getAttribute('position');
    const n = part.geometry.getAttribute('normal');
    const uv = new THREE.BufferAttribute(new Float32Array(p.count * 2), 2);
    for (let i = 0; i < p.count; i++) {
      const u = Math.abs(n.getX(i)) > 0.5 ? p.getZ(i) : p.getX(i);
      const v = Math.abs(n.getY(i)) > 0.5 ? -p.getZ(i) : p.getY(i);
      uv.setXY(i, u / width, v / height);
    }
    part.geometry.setAttribute('uv', uv);
  }
  return group;
}
