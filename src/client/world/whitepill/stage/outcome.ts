import * as THREE from 'three';
import { PALETTE } from '../act';
import { clamp01, painted, pop } from './kit';

export type Outcome = {
  group: THREE.Group;
  /** Metres the middle column stands at when fully risen. */
  peak: number;
  /** `rise` 0 flush with the ground, 1 a full bell curve. `kick` makes the bars breathe like a meter. */
  update(rise: number, kick: number): number;
};

/** The most likely outcome, as a stage: a histogram rises into a bell curve and the middle bar lifts whoever stands on it. */
export function outcome(bars: number, width: number, depth: number, peak: number): Outcome {
  const geometry = new THREE.CylinderGeometry(0.5, 0.5, 1, 40).translate(0, -0.5, 0);
  const stone = new THREE.MeshPhysicalMaterial({
    roughness: 0.42,
    clearcoat: 0.5,
    clearcoatRoughness: 0.25,
    map: painted(8, 512, (c) => {
      const g = c.createLinearGradient(0, 0, 0, 512);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.012, '#ffffff');
      g.addColorStop(0.013, '#d8b98a');
      g.addColorStop(0.03, '#ffffff');
      g.addColorStop(1, '#c79c6a');
      c.fillStyle = g;
      c.fillRect(0, 0, 8, 512);
    }),
  });
  const top = new THREE.MeshPhysicalMaterial({ roughness: 0.3, clearcoat: 0.6 });
  const columns = new THREE.InstancedMesh(geometry, [stone, top, top], bars);
  const rims = new THREE.InstancedMesh(new THREE.TorusGeometry(0.47, 0.018, 8, 48).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: PALETTE.gold }), bars);
  for (const mesh of [columns, rims]) mesh.frustumCulled = false;
  const group = new THREE.Group();
  group.add(columns, rims);
  const pitch = width / bars;
  const m = new THREE.Object3D();
  const c = new THREE.Color();
  const middle = (bars - 1) / 2;
  const tone = [PALETTE.cream, PALETTE.wheat, PALETTE.poppy, PALETTE.wheat, PALETTE.cream];
  for (let i = 0; i < bars; i++) columns.setColorAt(i, c.set(i === middle ? PALETTE.white : tone[Math.abs(Math.round(i - middle)) % tone.length]));
  return {
    group,
    peak,
    update(rise, kick) {
      let lift = 0;
      group.visible = rise > 0.001;
      for (let i = 0; i < bars; i++) {
        const off = (i - middle) / (bars / 5.4);
        // The tails come up first and the wave runs in to the middle.
        const own = pop(clamp01(rise * 1.7 - 0.7 * (1 - Math.abs(i - middle) / middle)));
        const high = peak * Math.exp(-0.5 * off * off) * own + kick * 0.8 * Math.exp(-0.5 * off * off) * own;
        if (i === middle) lift = high;
        m.position.set((i - middle) * pitch, high, -0.35 * Math.abs(i - middle) ** 1.4);
        m.scale.set(pitch * 0.94, 60, depth);
        m.updateMatrix();
        columns.setMatrixAt(i, m.matrix);
        m.position.y += 0.05;
        m.scale.set(pitch * 0.94, pitch * 0.94, depth);
        m.updateMatrix();
        rims.setMatrixAt(i, m.matrix);
      }
      columns.instanceMatrix.needsUpdate = true;
      rims.instanceMatrix.needsUpdate = true;
      return lift;
    },
  };
}
