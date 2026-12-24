import * as THREE from 'three';

const X = [-15.4, 4.6] as const;
const Z = 6.2;
const Y = 4.86;
const CORNER = 2.4;
const BLOCK = 1.25;
const GAP = 1.62;

function loop() {
  const path = new THREE.CurvePath<THREE.Vector3>();
  const [w, e] = X;
  const v = (x: number, z: number) => new THREE.Vector3(x, Y, z);
  // A quarter circle as a cubic, so equal steps along the ring stay equal steps.
  const k = CORNER * 0.5523;
  const side = (a: THREE.Vector3, b: THREE.Vector3) => path.add(new THREE.LineCurve3(a, b));
  const bend = (a: THREE.Vector3, corner: THREE.Vector3, b: THREE.Vector3) => {
    const toward = (from: THREE.Vector3) => from.clone().add(corner.clone().sub(from).normalize().multiplyScalar(k));
    path.add(new THREE.CubicBezierCurve3(a, toward(a), toward(b), b));
  };
  side(v(w + CORNER, -Z), v(e - CORNER, -Z));
  bend(v(e - CORNER, -Z), v(e, -Z), v(e, -Z + CORNER));
  side(v(e, -Z + CORNER), v(e, Z - CORNER));
  bend(v(e, Z - CORNER), v(e, Z), v(e - CORNER, Z));
  side(v(e - CORNER, Z), v(w + CORNER, Z));
  bend(v(w + CORNER, Z), v(w, Z), v(w, Z - CORNER));
  side(v(w, Z - CORNER), v(w, -Z + CORNER));
  bend(v(w, -Z + CORNER), v(w, -Z), v(w + CORNER, -Z));
  return path;
}

/** The loading bar: a glass tube round the whole room with three soft blocks of light in it. */
export class Ring {
  readonly group = new THREE.Group();
  readonly length: number;
  readonly blocks = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  private readonly path = loop();
  private readonly uniforms = { head: { value: 0 }, power: { value: 0 }, drawn: { value: 0 }, around: { value: 0 } };

  constructor() {
    this.length = this.path.getLength();
    this.uniforms.around.value = this.length;
    const vertexShader = /* glsl */ `
      varying vec2 vUv;
      varying vec3 vN, vEye;
      void main() {
        vUv = uv;
        vN = normalize(mat3(modelMatrix) * normal);
        vec4 at = modelMatrix * vec4(position, 1.0);
        vEye = cameraPosition - at.xyz;
        gl_Position = projectionMatrix * viewMatrix * at;
      }`;
    const blocks = /* glsl */ `
      uniform float head, power, drawn, around;
      varying vec2 vUv;
      varying vec3 vN, vEye;
      // Distance along the ring from the middle of the nearest block.
      float nearest(out float which) {
        float s = vUv.x * around, best = 1e3;
        for (int i = 0; i < 3; i++) {
          float d = abs(mod(s - head + float(i) * ${GAP.toFixed(2)} + around * 0.5, around) - around * 0.5);
          if (d < best) { best = d; which = float(i); }
        }
        return best;
      }`;
    const core = new THREE.Mesh(
      new THREE.TubeGeometry(this.path, 420, 0.185, 14, true),
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        vertexShader,
        fragmentShader: /* glsl */ `${blocks}
          void main() {
            float which = 0.0;
            float d = nearest(which);
            float body = smoothstep(${(BLOCK / 2).toFixed(3)}, ${(BLOCK / 2 - 0.09).toFixed(3)}, d);
            if (body * power < 0.01) discard;
            float face = max(dot(normalize(vN), normalize(vEye)), 0.0);
            vec3 c = mix(vec3(0.01, 0.07, 0.62), vec3(0.03, 0.3, 1.0), smoothstep(0.1, 0.75, face));
            c = mix(c, vec3(1.0), smoothstep(0.86, 1.0, face) * 0.35 + smoothstep(0.55, 0.85, vN.y) * 0.6);
            gl_FragColor = vec4(c * (1.35 - which * 0.22) * power * body, 1.0);
          }`,
      }),
    );
    const glass = new THREE.Mesh(
      new THREE.TubeGeometry(this.path, 420, 0.26, 18, true),
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        transparent: true,
        depthWrite: false,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
        vertexShader,
        fragmentShader: /* glsl */ `${blocks}
          void main() {
            if (vUv.x > drawn) discard;
            float which = 0.0;
            float d = nearest(which);
            vec3 n = normalize(vN), e = normalize(vEye);
            float rim = pow(1.0 - abs(dot(n, e)), 2.2);
            float gel = smoothstep(0.72, 0.95, n.y) * 0.55 + smoothstep(0.86, 0.97, dot(reflect(-e, n), normalize(vec3(0.4, 0.8, -0.3)))) * 0.8;
            float glow = exp(-max(d - ${(BLOCK / 2).toFixed(2)}, 0.0) * 1.7) * power;
            vec3 c = vec3(0.3, 0.5, 0.9) * rim * 0.6 + vec3(0.8, 0.92, 1.0) * gel * 0.4 + vec3(0.1, 0.45, 1.0) * glow * (0.5 + rim);
            float tip = exp(-(drawn - vUv.x) * around * 1.2) * step(drawn, 0.999);
            gl_FragColor = vec4(c + vec3(0.6, 0.85, 1.0) * tip * 3.0, rim * 0.35 + gel * 0.12);
          }`,
      }),
    );
    core.frustumCulled = glass.frustumCulled = false;
    glass.renderOrder = 5;
    this.group.add(core, glass);
  }

  /** `head` is laps travelled by the first block, `drawn` how much of the tube has been blown. */
  show(head: number, power: number, drawn: number) {
    this.group.visible = drawn > 0;
    this.uniforms.head.value = (((head % 1) + 1) % 1) * this.length;
    this.uniforms.power.value = power;
    this.uniforms.drawn.value = drawn;
    for (const [i, block] of this.blocks.entries()) this.path.getPointAt((((head - (i * GAP) / this.length) % 1) + 1) % 1, block);
  }
}
