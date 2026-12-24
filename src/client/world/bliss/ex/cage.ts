import * as THREE from 'three';

const EDGES: readonly (readonly [axis: 0 | 1 | 2, a: 0 | 1, b: 0 | 1])[] = [0, 1, 2].flatMap((axis) => [0, 1].flatMap((a) => [0, 1].map((b) => [axis, a, b] as [0 | 1 | 2, 0 | 1, 0 | 1])));

/** A selection box as a real thing: twelve glowing cords with dashes running round them, eight handles and four faint panes, unless somebody has to see out of it. */
export function buildCage({ thick = 0.075, handle = 0.34, glazed = true } = {}) {
  const group = new THREE.Group();
  const uniforms = { uTime: { value: 0 }, uLight: { value: 1 } };
  const cords = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(1, 1, 1, 10, 1, true).translate(0, 0.5, 0),
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader: /* glsl */ `
      varying float vAlong; varying vec3 vN, vE;
      void main() {
        vAlong = position.y * length(instanceMatrix[1].xyz);
        vec4 m = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * mat3(instanceMatrix) * vec3(normal.x, 0.0, normal.z)); vE = normalize(-m.xyz);
        gl_Position = projectionMatrix * m;
      }`,
      fragmentShader: /* glsl */ `
      varying float vAlong; varying vec3 vN, vE; uniform float uTime, uLight;
      void main() {
        float dash = smoothstep(0.42, 0.5, abs(fract(vAlong * 1.15 - uTime * 2.6) - 0.5) + 0.22);
        float core = 0.45 + 0.55 * abs(dot(vN, vE));
        gl_FragColor = vec4(mix(vec3(0.05, 0.28, 0.95), vec3(1.5, 2.1, 2.6), dash) * core * uLight, 1.0);
      }`,
    }),
    12,
  );
  const handles = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: new THREE.Color('#eaf6ff').multiplyScalar(1.5) }), 8);
  const pane = new THREE.Mesh(
    new THREE.BoxGeometry(1, 1, 1).translate(0.5, 0.5, 0.5),
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexShader: 'varying vec3 vP; void main() { vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
      varying vec3 vP; uniform float uLight;
      void main() {
        vec3 e = 1.0 - 2.0 * abs(vP - 0.5);
        float edge = 1.0 - min(min(max(e.x, e.y), max(e.y, e.z)), max(e.x, e.z));
        gl_FragColor = vec4(0.16, 0.48, 1.0, (0.10 + 0.16 * edge * edge) * uLight);
      }`,
    }),
  );
  pane.renderOrder = 6;
  pane.visible = glazed;
  for (const part of [cords, handles, pane]) {
    part.frustumCulled = false;
    group.add(part);
  }
  const matrix = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const dir = new THREE.Vector3();
  return {
    group,
    /** Stretch it between two corners. */
    update(a: THREE.Vector3, b: THREE.Vector3, light: number, time: number) {
      group.visible = light > 0.001 && a.distanceToSquared(b) > 0.01;
      if (!group.visible) return;
      uniforms.uTime.value = time;
      uniforms.uLight.value = light;
      const low = a.clone().min(b);
      const size = a.clone().max(b).sub(low);
      EDGES.forEach(([axis, s, t], i) => {
        const at = low.clone();
        const [u, w] = [(axis + 1) % 3, (axis + 2) % 3];
        at.setComponent(u, at.getComponent(u) + s * size.getComponent(u));
        at.setComponent(w, at.getComponent(w) + t * size.getComponent(w));
        dir.set(0, 0, 0).setComponent(axis, 1);
        cords.setMatrixAt(i, matrix.compose(at, q.setFromUnitVectors(up, dir), new THREE.Vector3(thick, Math.max(0.01, size.getComponent(axis)), thick)));
      });
      for (let i = 0; i < 8; i++) handles.setMatrixAt(i, matrix.makeScale(handle, handle, handle).setPosition(low.x + (i & 1) * size.x, low.y + ((i >> 1) & 1) * size.y, low.z + ((i >> 2) & 1) * size.z));
      cords.instanceMatrix.needsUpdate = handles.instanceMatrix.needsUpdate = true;
      pane.position.copy(low);
      pane.scale.copy(size).max(new THREE.Vector3(0.01, 0.01, 0.01));
    },
  };
}
