import * as THREE from 'three';

type Hand = 'left' | 'right';
export type Pixels = {
  hand: Hand;
  /** How much of the hand has turned, from the fingertips at 0 to the wrist at 1. */
  amount: number;
  /** Edge of one cube in metres. They sit on a grid that belongs to the world, not to the hand. */
  size: number;
  /** Where loose ones float to. */
  toward: THREE.Vector3;
};

const MOST = 2600;
const LOOSE = 64;
const TINT: Record<string, string> = { shell: '#ff7a1c', silver: '#aab2bf', rubber: '#4a4a4e' };
const hash = (n: number) => {
  const s = Math.sin(n * 127.1 + 11.7) * 43758.5453;
  return s - Math.floor(s);
};

type Point = { bone: THREE.Bone; at: THREE.Vector3; color: THREE.Color; along: number; chance: number };

/** The skin of one hand as points that ride its bones, ordered from the fingertips up. */
function sample(skins: readonly THREE.SkinnedMesh[], side: 'L' | 'R') {
  const points: Point[] = [];
  const seen = new Set<string>();
  const ours = new RegExp(`^(hand|thumb\\d|index\\d|middle\\d|ring\\d|fore)${side}$`);
  const p = new THREE.Vector3();
  let wrist = new THREE.Vector3();
  let axis = new THREE.Vector3();
  for (const skin of skins) {
    const tint = TINT[skin.name];
    if (!tint) continue;
    const { bones, boneInverses } = skin.skeleton;
    const rest = (name: string) => new THREE.Vector3().setFromMatrixPosition(boneInverses[bones.findIndex((bone) => bone.name === name)]).negate();
    wrist = rest(`hand${side}`);
    axis = wrist
      .clone()
      .sub(rest(`fore${side}`))
      .normalize();
    const { position, skinIndex, skinWeight, color } = skin.geometry.attributes;
    for (let i = 0; i < position.count; i++) {
      let best = 0;
      for (let k = 1; k < 4; k++) if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, best)) best = k;
      const index = skinIndex.getComponent(i, best);
      const bone = bones[index];
      if (!ours.test(bone.name)) continue;
      p.fromBufferAttribute(position, i);
      const along = p.clone().sub(wrist).dot(axis);
      if (along < -0.03) continue;
      const cell = `${bone.name} ${p
        .toArray()
        .map((n) => Math.round(n / 0.005))
        .join()}`;
      if (seen.has(cell)) continue;
      seen.add(cell);
      const shade = color ? 0.35 + 0.65 * Math.max(color.getX(i), color.getY(i), color.getZ(i)) : 1;
      points.push({ bone, at: p.clone().applyMatrix4(boneInverses[index]), color: new THREE.Color(tint).multiplyScalar(shade), along, chance: hash(points.length) });
    }
  }
  const longest = Math.max(...points.map(({ along }) => along));
  const reach = new Map<THREE.Bone, number>();
  for (const point of points) {
    point.along = 1 - point.along / longest;
    reach.set(point.bone, Math.max(reach.get(point.bone) ?? 0, point.along));
  }
  points.sort((a, b) => a.along - b.along);
  return { points, reach };
}

/** Lets a hand come apart into cubes, for the moment it reaches for something that is only a picture. */
export function buildPixels(body: THREE.Object3D) {
  const skins: THREE.SkinnedMesh[] = [];
  body.traverse((node) => void (node instanceof THREE.SkinnedMesh && skins.push(node)));
  const hands = { left: sample(skins, 'L'), right: sample(skins, 'R') };
  const material = new THREE.MeshStandardMaterial({ roughness: 0.5 });
  // Each cube gives off a little of its own colour, as a pixel does, so the side away from the light is never black.
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += diffuseColor.rgb * 0.45;');
  };
  material.customProgramCacheKey = () => 'bliss-cubes';
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), material, MOST);
  mesh.setColorAt(0, new THREE.Color());
  mesh.frustumCulled = false;
  mesh.matrixWorldAutoUpdate = false;
  mesh.count = 0;
  mesh.visible = false;
  const matrix = new THREE.Matrix4();
  const p = new THREE.Vector3();
  const taken = new Set<number>();
  return {
    mesh,
    /** Gives the hands their size back. Runs before the pose, or everything on a hidden hand is measured at its wrist. */
    whole() {
      for (const { reach } of [hands.left, hands.right]) for (const bone of reach.keys()) bone.scale.setScalar(1);
    },
    /** Runs after the pose is final. Hides the part of the hand that the cubes stand in for. */
    update(state: Pixels | undefined, clock: number) {
      mesh.visible = !!state && state.amount > 0;
      if (!state || state.amount <= 0) return;
      const { points, reach } = hands[state.hand];
      const front = state.amount * 1.12;
      taken.clear();
      let n = 0;
      for (const { bone, at, color, along, chance } of points) {
        if (along + 0.16 * (chance - 0.5) > front || n >= MOST - LOOSE) continue;
        p.copy(at).applyMatrix4(bone.matrixWorld).divideScalar(state.size).floor();
        const key = (p.x & 1023) | ((p.y & 1023) << 10) | ((p.z & 1023) << 20);
        if (taken.has(key)) continue;
        taken.add(key);
        p.addScalar(0.5).multiplyScalar(state.size);
        mesh.setMatrixAt(n, matrix.makeScale(state.size * 0.94, state.size * 0.94, state.size * 0.94).setPosition(p));
        mesh.setColorAt(n++, color);
      }
      const step = Math.max(1, Math.floor(points.length / LOOSE));
      for (let i = 0; i < LOOSE; i++) {
        const { bone, at, color, along } = points[(i * step) % points.length];
        const life = (clock * (0.1 + 0.08 * hash(i)) + hash(i + 90)) % 1;
        const size = state.size * 0.8 * (1 - life) * THREE.MathUtils.smoothstep(front - along, 0.1, 0.5);
        if (size < 1e-4) continue;
        p.copy(at).applyMatrix4(bone.matrixWorld);
        p.lerp(state.toward, 0.75 * life * life);
        p.x += (hash(i + 31) - 0.5) * 0.3 * life;
        p.y += (hash(i + 57) - 0.25) * 0.3 * life;
        mesh.setMatrixAt(n, matrix.makeScale(size, size, size).setPosition(p));
        mesh.setColorAt(n++, color);
      }
      mesh.count = n;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor!.needsUpdate = true;
      for (const [bone, end] of reach) if (!bone.name.startsWith('fore') && front > end + 0.08) bone.scale.setScalar(0.001);
      body.updateMatrixWorld(true);
    },
    dispose() {
      mesh.geometry.dispose();
      material.dispose();
      mesh.dispose();
    },
  };
}
