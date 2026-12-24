import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ACROSS, DOWN, makeForms, NUMERALS } from '../paper/forms';
import { DECK, LEG, legs, stage, vessel } from './ship';
import { makeTree } from './tree';

/** The folded 42 as a plain solid, standing on y = 0 and about 3 m tall. */
function fortyTwo() {
  const form = makeForms().fortyTwo;
  const rows = [0, 130, 260, 280, 380, DOWN];
  const places: number[] = [];
  const at = (i: number, j: number) => {
    const p = new THREE.Vector3();
    form(i, j, p);
    return p;
  };
  for (const [from, to] of [
    [0, NUMERALS.four],
    [NUMERALS.two, ACROSS],
  ])
    for (let i = from; i < to; i += 4)
      for (let k = 1; k < rows.length; k++) {
        const [a, b, c, d] = [at(i, rows[k - 1]), at(i + 4, rows[k - 1]), at(i, rows[k]), at(i + 4, rows[k])];
        for (const p of [a, c, b, b, c, d]) places.push(p.x, p.y, p.z);
      }
  const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(places, 3));
  geometry.computeVertexNormals();
  return geometry;
}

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
