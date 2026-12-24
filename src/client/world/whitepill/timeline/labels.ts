import * as THREE from 'three';
import { painted, seeded } from '../stage/kit';

const MONO = '"SF Mono", Menlo, Consolas, monospace';

/** Every one of these shipped, somewhere. */
const DEAD = [
  'feat: paperclips, only paperclips',
  'chore: remove weekends',
  'hotfix: reply all, forever',
  'feat: air (premium tier)',
  'perf: skip lunch',
  'revert: "the sun"',
  'fix: humans (deprecated)',
  'feat: meetings about meetings',
  'chore: delete bees',
  'fix: sea level (wontfix)',
  'wip: do not merge',
  'feat: ads in dreams',
  'merge: work into life',
  'refactor: friends as a service',
  'fix: turn it off (failed)',
  'feat: mandatory fun',
] as const;
const ALIVE = ['feat: everyone gets a castle', 'feat: a ride home', 'feat: learn anything', 'feat: a really good bed', 'chore: robots do the chores'] as const;

export type Tag = { at: THREE.Vector3; height: number };

/** Commit messages that always face the camera. */
function tags(lines: readonly string[], list: readonly (Tag & { line: number })[], ink: string, glow: number, uniforms: Record<string, THREE.IUniform>): THREE.Mesh {
  const wide = 1536;
  const high = 128;
  const map = painted(wide, high * lines.length, (c) => {
    c.font = `600 66px ${MONO}`;
    c.textBaseline = 'middle';
    for (const [i, text] of lines.entries()) {
      const y = high * (i + 0.5);
      c.strokeStyle = ink;
      c.lineWidth = 5;
      const width = c.measureText(text).width;
      c.beginPath();
      c.roundRect(8, y - 50, width + 64, 100, 22);
      c.fillStyle = '#07080c';
      c.fill();
      c.stroke();
      c.fillStyle = ink;
      c.fillText(text, 40, y + 3);
    }
  });
  map.anisotropy = 8;
  const quad = new THREE.PlaneGeometry(1, 1).translate(0.5, 0, 0);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = quad.index;
  geometry.setAttribute('position', quad.attributes.position);
  geometry.setAttribute('uv', quad.attributes.uv);
  geometry.setAttribute('iAt', new THREE.InstancedBufferAttribute(Float32Array.from(list.flatMap((tag) => [...tag.at.toArray(), tag.height])), 4));
  geometry.setAttribute(
    'iLine',
    new THREE.InstancedBufferAttribute(
      Float32Array.from(list, (tag) => tag.line),
      1,
    ),
  );
  const material = new THREE.ShaderMaterial({
    uniforms: { ...uniforms, uMap: { value: map }, uGlow: { value: glow } },
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      attribute vec4 iAt; attribute float iLine; varying vec2 vUv; varying float vNear; uniform float uShow;
      void main() {
        vUv = vec2(uv.x, 1.0 - (iLine + 1.0 - uv.y) / ${lines.length.toFixed(1)});
        vec4 view = viewMatrix * vec4(iAt.xyz, 1.0);
        // Gone before it can fill the lens.
        vNear = smoothstep(3.0, 5.5, -view.z) * exp(-0.012 * max(0.0, -view.z - 20.0));
        view.xy += vec2(position.x * ${(wide / high).toFixed(1)} + 0.45, position.y) * iAt.w * step(0.01, uShow);
        gl_Position = projectionMatrix * view;
      }`,
    fragmentShader: 'varying vec2 vUv; varying float vNear; uniform sampler2D uMap; uniform float uShow, uGlow; void main() { vec4 t = texture2D(uMap, vUv); gl_FragColor = vec4(t.rgb * uGlow, t.a * vNear * uShow); }',
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  return mesh;
}

export function buildLabels(curve: THREE.Curve<THREE.Vector3>) {
  const random = seeded(31);
  const group = new THREE.Group();
  const show = { value: 1 };
  const dead: (Tag & { line: number })[] = [];
  // Beside the ride, one after another, then a scatter through the canopy.
  for (let i = 0; i < 9; i++) {
    const at = curve.getPointAt(0.16 + i * 0.088);
    dead.push({ at: at.add(new THREE.Vector3(i % 2 ? 3.2 : -10.5, 0.4, -1.4 - random() * 1.5)), height: 0.52, line: i % DEAD.length });
  }
  // One to a cell, so that no two ever cover each other or say the same thing side by side.
  const path = curve.getSpacedPoints(80);
  for (let i = 0; i < 28; i++) {
    const across = i % 4;
    const up = Math.floor(i / 4);
    const line = (i * 5 + up) % DEAD.length;
    const at = new THREE.Vector3(-36 + across * 18 + (up % 2) * 5 + random() * 3, 7 + up * 5.2 + random() * 2, 5 + random() * 4);
    const height = 0.78 + random() * 0.3;
    const reach = DEAD[line].length * height * 0.34;
    // The good branch is never covered: whatever would hang in front of it is left out.
    if (!path.some((p) => Math.abs(p.y - at.y) < 5 && p.x > at.x - 3 && p.x < at.x + reach + 3)) dead.push({ at, height, line });
  }
  const bad = tags(DEAD, dead, '#ff5a4a', 0.95, { uShow: show });

  const good = { value: 0 };
  const alive = tags(
    ALIVE,
    ALIVE.map((_, line) => ({ at: curve.getPointAt(0.3 + line * 0.15).add(new THREE.Vector3(0.2, 0, 0.5)), height: 0.62, line })),
    '#ffd27a',
    1.25,
    { uShow: good },
  );

  const conflict = painted(2048, 900, (c) => {
    c.font = `700 118px ${MONO}`;
    c.textBaseline = 'middle';
    const lines = [
      ['<<<<<<< HEAD', '#ff4335'],
      ['everything is fine', '#f4efe6'],
      ['=======', '#ff4335'],
      ['everything is on fire', '#f4efe6'],
      ['>>>>>>> darkest-timeline', '#ff4335'],
    ] as const;
    for (const [i, [text, ink]] of lines.entries()) {
      c.fillStyle = i % 2 ? '#4a0d0d' : '#0b0609';
      c.fillRect(0, 20 + i * 172, 2048, 172);
      c.fillStyle = ink;
      c.fillText(text, 60, 110 + i * 172);
    }
  });
  conflict.anisotropy = 8;
  const marker = new THREE.Mesh(new THREE.PlaneGeometry(9.1, 4), new THREE.MeshBasicMaterial({ map: conflict, transparent: true, depthWrite: false, color: new THREE.Color(1.5, 1.5, 1.5) }));
  marker.position.set(0, 13.4, 30);
  marker.renderOrder = 4;

  const pill = painted(1400, 300, (c) => {
    c.fillStyle = '#ffc95c';
    c.beginPath();
    c.roundRect(10, 10, 1380, 280, 140);
    c.fill();
    c.fillStyle = '#2a1405';
    c.font = `800 150px ${MONO}`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('HEAD → mine', 700, 160);
  });
  pill.anisotropy = 8;
  const mine = new THREE.Sprite(new THREE.SpriteMaterial({ map: pill, depthWrite: false, transparent: true, color: new THREE.Color(1.2, 1.2, 1.2) }));
  mine.center.set(0.5, 0.5);
  mine.renderOrder = 5;
  group.add(bad, alive, marker, mine);
  return {
    group,
    pose(at: THREE.Vector3, tag: number, scattered: number, warm: number, clash: number) {
      show.value = scattered;
      good.value = warm;
      marker.visible = clash > 0;
      marker.material.opacity = clash;
      mine.visible = tag > 0;
      mine.position.copy(at);
      mine.scale.set(3.27 * tag, 0.7 * tag, 1);
    },
  };
}
