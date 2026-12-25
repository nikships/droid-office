import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { fortyTwo } from './forty-two';
import { DECK, LEG, legs, stage, vessel } from './ship';
import { makeTree } from './tree';

/** The booster standing on its ship with its legs down; the deck is DECK.height above y = 0. Colours are per vertex. */
function landed() {
  const parts = [vessel(), stage().translate(0, DECK.height, 0)];
  for (let k = 0; k < 4; k++)
    parts.push(
      legs()
        .rotateX(LEG.open)
        .translate(0, LEG.pivot, LEG.radius)
        .rotateY((k / 4) * Math.PI * 2 + Math.PI / 4)
        .translate(0, DECK.height, 0),
    );
  const geometry = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  geometry.setAttribute('color', geometry.getAttribute('tone'));
  geometry.deleteAttribute('tone');
  return geometry;
}

/** Light copies of the bridge and breakdown for another act to instance under its own lights. */
export function makeKeepsakes() {
  const shapes = { landed: landed(), fortyTwo: fortyTwo() };
  const materials = { landed: new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), fortyTwo: new THREE.MeshLambertMaterial({ color: '#cbb285', side: THREE.DoubleSide }) };
  const tree = makeTree(28);
  return {
    /** Add `tree.group` and call `tree.update`. 142,884 points instead of a million. */
    tree,
    shapes,
    materials,
    dispose() {
      tree.dispose();
      for (const item of [...Object.values(shapes), ...Object.values(materials)]) item.dispose();
    },
  };
}
