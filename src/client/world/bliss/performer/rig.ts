import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { articulate, type Bulk } from '../../concert/performer/body';
import { buildFinish, type Finish, type Materials } from './materials';

const FINGERS = ['index', 'middle', 'ring'] as const;
/** The globe at rest, seen from the feet. */
export const GLOBE = { at: new THREE.Vector3(0, 1.54, 0), radius: 0.26 };
const KEEP_OUT: readonly Bulk[] = [
  { at: [0, 1.54, 0], radius: 0.262 },
  { at: [0, 1.0, 0], radius: 0.198 },
];

export type Cast = { full: THREE.Object3D; lite: THREE.Object3D; finish: Finish };
let cast: Promise<Cast> | null = null;
let holders = 0;

/** The model and its textures, loaded once however many headliners there are. Call the second result when done with them. */
export async function hire(): Promise<[Cast, () => void]> {
  holders++;
  cast ??= (async () => {
    const draco = new DRACOLoader().setDecoderPath('/props/draco/');
    const loader = new GLTFLoader().setDRACOLoader(draco);
    const [full, lite] = await Promise.all(['', '-lite'].map((size) => loader.loadAsync(`/bliss/performer${size}.glb`))).finally(() => draco.dispose());
    for (const { scene } of [full, lite])
      scene.traverse((node) => {
        if (node instanceof THREE.Mesh) (node.material as THREE.Material).dispose();
      });
    return { full: full.scene, lite: lite.scene, finish: await buildFinish() };
  })();
  const mine = cast;
  let gone = false;
  const release = () => {
    if (gone) return;
    gone = true;
    if (--holders > 0) return;
    cast = null;
    void mine.then(
      ({ full, lite, finish }) => {
        for (const root of [full, lite])
          root.traverse((node) => {
            if (node instanceof THREE.SkinnedMesh) {
              node.geometry.dispose();
              node.skeleton.dispose();
            }
          });
        finish.dispose();
      },
      () => {},
    );
  };
  try {
    return [await mine, release];
  } catch (error) {
    release();
    throw error;
  }
}

export function assemble({ full }: Cast, materials: Materials) {
  const rig = articulate(full, materials.byName, FINGERS, { keepOut: KEEP_OUT });
  const skins = rig.body.children.filter((node): node is THREE.SkinnedMesh => node instanceof THREE.SkinnedMesh);
  const outside = skins.find((skin) => skin.name === 'shell')!;
  // What is in the shell is drawn first and hides most of its inside, which comes next, then the outside over both.
  const inside = new THREE.SkinnedMesh(outside.geometry, materials.wall);
  inside.name = 'wall';
  inside.frustumCulled = false;
  inside.bind(outside.skeleton, new THREE.Matrix4());
  inside.renderOrder = 0.5;
  rig.body.add(inside);
  outside.renderOrder = 1;
  for (const skin of skins) skin.castShadow = skin.name !== 'guts' && skin.name !== 'lamp' && skin.name !== 'rubber';
  for (const skin of [...skins, inside]) skin.receiveShadow = skin.name !== 'globe' && skin.name !== 'lamp';
  return rig;
}
export type Rig = ReturnType<typeof assemble>;

/** A body with nothing to draw, for working out where every bone is. */
export const skeletonOf = ({ lite }: Cast) => articulate(lite, {}, FINGERS, { keepOut: KEEP_OUT });
