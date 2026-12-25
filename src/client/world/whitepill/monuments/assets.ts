import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { openQuarry, type Quarry } from './materials';
import { costume } from './troupe';

const MODELS = ['race', 'zero', 'years', 'paradise', 'conjecture', 'clock', 'bubble', 'office'] as const;
const PRINTS = ['finish', 'bibs', 'panels', 'blackboard', 'card'] as const;
type Model = (typeof MODELS)[number];
type Print = (typeof PRINTS)[number];

export type Assets = {
  quarry: Quarry;
  prints: Record<Print, THREE.Texture>;
  droid: THREE.BufferGeometry;
  /** A model with its Blender materials exchanged for the show's, by name. Its geometry is shared. */
  model(name: Model, materials: Record<string, THREE.Material>): THREE.Group;
  /** One named part of a model, for instancing. A part with one material has one geometry. */
  shape(name: Model, part: string): THREE.BufferGeometry;
  dispose(): void;
};

/** Loads only the named models; asking for another afterwards throws. */
export async function deliver(renderer: THREE.WebGLRenderer, wanted: readonly Model[] = MODELS): Promise<Assets> {
  const draco = new DRACOLoader().setDecoderPath('/props/draco/');
  const loader = new GLTFLoader().setDRACOLoader(draco);
  // A plain image is decoded as it is uploaded, and the page stands still for that. These are decoded before.
  const images = new THREE.ImageBitmapLoader().setOptions({ imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const quarry = openQuarry(renderer);
  const [models, prints, droid] = await Promise.all([
    Promise.all(wanted.map(async (name) => [name, (await loader.loadAsync(`/whitepill/monuments-${name}.glb`)).scene] as const)),
    Promise.all(
      PRINTS.map(async (name) => {
        const texture = new THREE.Texture(await images.loadAsync(`/whitepill/monuments-${name}.webp`));
        texture.flipY = false;
        texture.needsUpdate = true;
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.anisotropy = 8;
        return [name, texture] as const;
      }),
    ),
    costume(),
  ]);
  draco.dispose();
  const shelf = new Map<Model, THREE.Group>(models);
  const printed = Object.fromEntries(prints) as Record<Print, THREE.Texture>;
  for (const [, scene] of models)
    scene.traverse((node) => {
      if (node instanceof THREE.Mesh) (node.material as THREE.Material).dispose();
    });
  return {
    quarry,
    prints: printed,
    droid,
    model(name, materials) {
      const copy = shelf.get(name)!.clone(true);
      copy.traverse((node) => {
        if (!(node instanceof THREE.Mesh)) return;
        const wanted = (node.material as THREE.Material).name;
        const material = materials[wanted];
        if (!material) throw new Error(`monuments-${name}.glb needs a "${wanted}" material`);
        node.material = material;
        node.castShadow = node.receiveShadow = true;
      });
      return copy;
    },
    shape(name, part) {
      let found: THREE.BufferGeometry | undefined;
      shelf
        .get(name)!
        .getObjectByName(part)
        ?.traverse((node) => {
          if (node instanceof THREE.Mesh) found ??= node.geometry;
        });
      if (!found) throw new Error(`monuments-${name}.glb has no "${part}"`);
      return found;
    },
    dispose() {
      for (const scene of shelf.values())
        scene.traverse((node) => {
          if (node instanceof THREE.Mesh) node.geometry.dispose();
        });
      for (const texture of Object.values(printed)) {
        texture.dispose();
        (texture.image as ImageBitmap).close();
      }
      droid.dispose();
      quarry.dispose();
    },
  };
}
