import * as THREE from 'three';

export const KEY = { depth: 13, height: 8.4 } as const;

/** A sculpted keycap: rounded-square sections from a wide skirt up to a dished top. */
function cap(width: number) {
  const around = 72;
  const rings: { half: [number, number]; y: number; round: number }[] = [];
  const ring = (inset: number, y: number, round: number) => rings.push({ half: [width / 2 - inset, KEY.depth / 2 - inset], y, round });
  ring(0.35, 0, 1.1);
  ring(0, 0.45, 1.3);
  for (let i = 1; i <= 6; i++) ring(1.9 * (i / 6) ** 0.9, 0.45 + (KEY.height - 1.5) * (i / 6), 1.3 + 0.9 * (i / 6));
  for (let i = 1; i <= 6; i++) {
    const a = (i / 6) * (Math.PI / 2);
    ring(1.9 + 1.05 * (1 - Math.cos(a)), KEY.height - 1.05 + 1.05 * Math.sin(a), 2.2);
  }
  const position: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  const section = ({ half: [hx, hz], round }: (typeof rings)[number], k: number): [number, number] => {
    const a = (k / around) * Math.PI * 2;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    const n = 2 / Math.max(0.16, round / Math.min(hx, hz));
    const r = (Math.abs(c) ** n + Math.abs(s) ** n) ** (-1 / n);
    return [c * r * hx, s * r * hz];
  };
  const push = (x: number, y: number, z: number) => {
    position.push(x, y, z);
    uv.push(x / width + 0.5, 0.5 - z / KEY.depth);
  };
  for (const r of rings) for (let k = 0; k < around; k++) push(...(([x, z]) => [x, r.y, z] as const)(section(r, k)));
  const top = rings[rings.length - 1];
  const steps = 9;
  for (let i = 1; i <= steps; i++) {
    const s = 1 - i / steps;
    for (let k = 0; k < around; k++) {
      const [x, z] = section(top, k);
      push(x * s, KEY.height - 0.85 * (1 - s * s), z * s);
    }
  }
  const total = rings.length + steps;
  for (let j = 0; j < total - 1; j++)
    for (let k = 0; k < around; k++) {
      const [a, b] = [j * around + k, j * around + ((k + 1) % around)];
      index.push(a, a + around, b, b, a + around, b + around);
    }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

function legend(text: string, wide: number, tall: number, size: number, bare = false) {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [Math.round(1024 * (wide / tall)), 1024];
  const ctx = canvas.getContext('2d')!;
  if (!bare) {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.fillStyle = '#0b2f94';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 ${1024 * size}px "Arial Rounded MT Bold", "Helvetica Neue", sans-serif`;
  ctx.fillText(text, canvas.width / 2, 540);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

export function buildKey(text: string, width: number) {
  const group = new THREE.Group();
  const plastic = new THREE.MeshPhysicalMaterial({
    color: '#aab6d2',
    map: legend(text, width, KEY.depth, text.length > 1 ? 0.5 : 0.74),
    roughness: 0.32,
    clearcoat: 0.8,
    clearcoatRoughness: 0.12,
    emissive: '#5f9bff',
    emissiveIntensity: 0.03,
  });
  const body = new THREE.Mesh(cap(width), plastic);
  // The legend again on the front skirt, for eyes that are lower than the key.
  const skirt = new THREE.Mesh(
    new THREE.PlaneGeometry(width * 0.74, 5.2),
    new THREE.MeshPhysicalMaterial({
      transparent: true,
      map: legend(text, width * 0.74, 5.2, 0.92, true),
      roughness: 0.32,
      clearcoat: 0.8,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      emissive: '#5f9bff',
      emissiveIntensity: 0.03,
    }),
  );
  const slope = Math.atan2(1.9, KEY.height - 1.5);
  skirt.position.set(0, 3.9, KEY.depth / 2 - 0.93);
  skirt.rotation.x = -slope;
  group.add(body, skirt);
  // The same cap upside down under the glass.
  const mirror = group.clone();
  mirror.scale.y = -1;
  return { group, mirror, plastic, skins: [plastic, skirt.material] };
}
export type Key = ReturnType<typeof buildKey>;
