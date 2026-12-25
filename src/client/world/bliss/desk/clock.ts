import * as THREE from 'three';

const [W, H] = [512, 176];
/** How far the light of it reaches over the wall, in widths and heights of it. */
const SPILL = [2.6, 4.2] as const;
/** On the wall behind the desk, between the corner and the name on the door, for whoever is looking that way when the light goes. */
const WALL = { at: new THREE.Vector3(-47, 12.5, -55.4), wide: 30 } as const;

/** The corner of the taskbar as a sign on the wall, by day on the upper half and by night on the lower. */
function paint() {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [W, H * 2];
  const g = canvas.getContext('2d')!;
  for (const [i, half] of ['PM', 'AM'].entries()) {
    const top = i * H;
    const blue = g.createLinearGradient(0, top, 0, top + H);
    for (const [at, tone] of [
      [0, '#0c59b9'],
      [0.05, '#5cc9ff'],
      [0.14, '#17a2f0'],
      [0.55, '#0d8fe6'],
      [0.9, '#1ab0f8'],
      [1, '#0a6cc4'],
    ] as const)
      blue.addColorStop(at, tone);
    g.fillStyle = blue;
    g.fillRect(0, top, W, H);
    g.fillStyle = '#0a4fa8';
    g.fillRect(0, top, 6, H);
    g.fillStyle = '#7fd8ff';
    g.fillRect(6, top, 4, H);
    g.font = '700 108px "Trebuchet MS", "Lucida Grande", Verdana, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = 'rgba(2, 30, 90, 0.55)';
    g.fillText(`3:00 ${half}`, W / 2 + 8, top + H / 2 + 11, W - 60);
    g.fillStyle = '#ffffff';
    g.fillText(`3:00 ${half}`, W / 2 + 4, top + H / 2 + 6, W - 60);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** What time it is. By night it is most of the light on its wall. */
export function buildClock() {
  const sign = paint();
  const uniforms = { sign: { value: sign }, night: { value: 0 }, gain: { value: 1 } };
  const group = new THREE.Group();
  const face = new THREE.Mesh(
    new THREE.PlaneGeometry(WALL.wide, (WALL.wide * H) / W),
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'varying vec2 vUv; uniform sampler2D sign; uniform float night, gain; void main() { gl_FragColor = vec4(texture2D(sign, vec2(vUv.x, vUv.y * 0.5 + (night > 0.5 ? 0.0 : 0.5))).rgb * gain, 1.0); }',
    }),
  );
  const spill = new THREE.Mesh(
    new THREE.PlaneGeometry(WALL.wide * SPILL[0], ((WALL.wide * H) / W) * SPILL[1]),
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: face.material.vertexShader,
      fragmentShader: /* glsl */ `
        varying vec2 vUv; uniform float gain;
        void main() {
          vec2 p = (vUv * 2.0 - 1.0) * vec2(${SPILL[0].toFixed(1)}, ${SPILL[1].toFixed(1)});
          vec2 q = max(abs(p) - 1.0, 0.0) / vec2(${(SPILL[0] - 1).toFixed(1)}, ${(SPILL[1] - 1).toFixed(1)});
          float left = max(0.0, 1.0 - length(q));
          gl_FragColor = vec4(vec3(0.05, 0.3, 0.75) * left * left * 0.42 * gain, 1.0);
        }`,
    }),
  );
  spill.position.z = -0.3;
  group.position.copy(WALL.at);
  group.add(face, spill);
  return {
    group,
    /** `since` is how long ago it turned three in the morning. */
    show(night: number, since: number, kick: number) {
      uniforms.night.value = night;
      uniforms.gain.value = night > 0.5 ? 1.15 + 0.25 * kick + (since > 0 ? 1.1 * Math.exp(-3.5 * since) : 0) : 0.8;
      spill.visible = night > 0.5;
    },
    dispose: () => sign.dispose(),
  };
}
