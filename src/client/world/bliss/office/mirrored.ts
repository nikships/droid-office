import * as THREE from 'three';
import { FLOOR } from '../../../../shared/layout';
import { PANEL_VERTEX, type Screen } from '../../concert/office/screens';

/** The glass of the south windows, a little inside the country that is drawn on it. */
const GLASS = FLOOR.maxZ + 0.24;

/** A screen as the south windows of the loft show it to whoever stands with their back to it: behind the glass, and the wrong way round. */
export class Mirrored {
  readonly mesh: THREE.InstancedMesh;
  private readonly state = new THREE.InstancedBufferAttribute(new Float32Array(4), 4).setUsage(THREE.DynamicDrawUsage);
  private readonly power = { value: 0 };

  constructor(ink: THREE.ShaderMaterial, { matrix }: Screen) {
    const plane = new THREE.PlaneGeometry(1, 1).setAttribute('state', this.state);
    const material = new THREE.ShaderMaterial({
      // No window is seen in the black glass of something that is only seen in a window.
      uniforms: { ...ink.uniforms, power: this.power, dawn: { value: new THREE.Color(0, 0, 0) } },
      // It has the size and the slant of what is far behind the glass, and the depth of the glass, so the wall round the window hides the rest of it.
      vertexShader: PANEL_VERTEX.replace(
        /}\s*$/,
        `float k = (${GLASS.toFixed(3)} - cameraPosition.z) / (at.z - cameraPosition.z);
         vec4 on = projectionMatrix * viewMatrix * vec4(mix(cameraPosition, at.xyz, k), 1.0);
         gl_Position.z = on.z / on.w * gl_Position.w;
       }`,
      ),
      fragmentShader: ink.fragmentShader,
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.mesh = new THREE.InstancedMesh(plane, material, 1);
    this.mesh.setMatrixAt(0, new THREE.Matrix4().set(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 2 * GLASS, 0, 0, 0, 1).multiply(matrix));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }

  /** `shows` is what the screen itself does. */
  show(power: number, { page, age, typed = 0, gain = 1 }: { page: number; age: number; typed?: number; gain?: number }) {
    this.power.value = power;
    this.mesh.visible = power > 0;
    this.state.setXYZW(0, page, age, typed, gain);
    this.state.needsUpdate = true;
  }
}
