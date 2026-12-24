import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { typeface } from '../paper/glyphs';
import { ENDINGS } from './tree';

const WIDE = 0.62;
const TALL = 0.3;

/** The first ending: one white pill on a twig, wearing the kind of enamel label a botanic garden hangs on a tree. */
export async function makeTag() {
  const family = await typeface();
  const canvas = document.createElement('canvas');
  canvas.width = 2048;
  canvas.height = Math.round((2048 * TALL) / WIDE);
  const ctx = canvas.getContext('2d')!;
  const { width: w, height: h } = canvas;
  // Red holds the depth of the engraving and green the enamel's edge.
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = ctx.fillStyle = '#f00';
  ctx.lineWidth = 9;
  ctx.beginPath();
  ctx.roundRect(52, 52, w - 104, h - 104, 90);
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.letterSpacing = '6px';
  ctx.font = `600 330px ${family}`;
  ctx.fillText(ENDINGS.toLocaleString('en-US'), w / 2, h * 0.58);
  ctx.letterSpacing = '58px';
  ctx.font = `500 96px ${family}`;
  ctx.fillText('ENDINGS', w / 2 + 29, h * 0.8);
  const print = new THREE.CanvasTexture(canvas);
  print.anisotropy = 8;

  const tag = (geometry: THREE.BufferGeometry, part: number) => {
    const plain = geometry.index ? geometry.toNonIndexed() : geometry;
    plain.setAttribute('part', new THREE.BufferAttribute(new Float32Array(plain.getAttribute('position').count).fill(part), 1));
    return plain;
  };
  const plate = new THREE.Shape();
  const r = 0.06;
  const [x, y] = [WIDE / 2, TALL / 2];
  plate
    .moveTo(-x + r, -y)
    .lineTo(x - r, -y)
    .quadraticCurveTo(x, -y, x, -y + r)
    .lineTo(x, y - r)
    .quadraticCurveTo(x, y, x - r, y)
    .lineTo(-x + r, y)
    .quadraticCurveTo(-x, y, -x, y - r)
    .lineTo(-x, -y + r)
    .quadraticCurveTo(-x, -y, -x + r, -y);
  const at = -0.44;
  const twig = new THREE.CatmullRomCurve3([new THREE.Vector3(-0.9, 0.62, -0.5), new THREE.Vector3(-0.34, 0.36, -0.12), new THREE.Vector3(-0.06, 0.27, 0), new THREE.Vector3(0, 0.12, 0)]);
  const wire = (side: number) => new THREE.CatmullRomCurve3([new THREE.Vector3(-0.05, 0.27, 0), new THREE.Vector3(side * 0.1, 0.02, 0.055), new THREE.Vector3(side * 0.2, at + TALL / 2 - 0.035, 0.02)]);
  const parts = [
    tag(new THREE.CapsuleGeometry(0.062, 0.1, 12, 32).rotateZ(0.35), 0),
    tag(new THREE.ExtrudeGeometry(plate, { depth: 0.012, bevelEnabled: true, bevelSize: 0.008, bevelThickness: 0.008, bevelSegments: 4, curveSegments: 12 }).translate(0, at, 0), 1),
    tag(new THREE.TubeGeometry(twig, 40, 0.017, 10), 2),
    tag(new THREE.TubeGeometry(wire(-1), 24, 0.0028, 6), 3),
    tag(new THREE.TubeGeometry(wire(1), 24, 0.0028, 6), 3),
  ];
  const geometry = mergeGeometries(parts.map((p) => (p.deleteAttribute('uv'), p)));
  for (const part of parts) part.dispose();
  const uniforms = { tPrint: { value: print }, uLight: { value: 1 }, uWarm: { value: 0 } };
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader:
        'attribute float part; varying vec3 vAt, vNormal, vEye; varying float vPart; void main() { vAt = position; vNormal = normal; vPart = part; vEye = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
varying vec3 vAt, vNormal, vEye;
varying float vPart;
uniform sampler2D tPrint;
uniform float uLight, uWarm;
void main() {
  vec3 n = normalize(vNormal), view = normalize(vEye - vAt);
  vec3 hue = mix(vec3(1.0, 0.93, 0.82), vec3(1.0, 0.74, 0.42), uWarm);
  if (vPart < 0.5) {
    float facing = max(dot(n, view), 0.0);
    // Two halves of a shell with a light inside: brightest at the heart, warm at the rim, dark along the join.
    vec2 axis = vec2(-sin(0.35), cos(0.35));
    float join = 1.0 - 0.30 * exp(-pow((dot(vAt.xy, axis) - 0.012) * 420.0, 2.0));
    vec3 shell = mix(vec3(0.95, 0.52, 0.26), vec3(1.55, 1.42, 1.22), pow(facing, 0.8));
    gl_FragColor = vec4(hue * uLight * shell * join, 1.0);
    return;
  }
  vec3 colour = vPart < 1.5 ? vec3(0.62, 0.60, 0.54) : vPart < 2.5 ? vec3(0.16, 0.10, 0.07) : vec3(0.5, 0.42, 0.3);
  vec2 uv = vec2(vAt.x / ${WIDE} + 0.5, (vAt.y - ${at}) / ${TALL} + 0.5);
  if (vPart > 0.5 && vPart < 1.5 && n.z > 0.9) {
    vec2 e = vec2(0.0012, 0.0025);
    float cut = texture2D(tPrint, uv).r;
    float dx = texture2D(tPrint, uv + vec2(e.x, 0)).r - texture2D(tPrint, uv - vec2(e.x, 0)).r;
    float dy = texture2D(tPrint, uv + vec2(0, e.y)).r - texture2D(tPrint, uv - vec2(0, e.y)).r;
    n = normalize(n + vec3(dx, dy, 0.0) * 0.55);
    colour = mix(colour, vec3(0.020, 0.024, 0.045), cut);
  }
  vec3 to = vec3(0.0, 0.0, 0.10) - vAt;
  float d = length(to);
  float lit = max((dot(n, to / d) + 0.18) / 1.18, 0.0) / (0.10 + d * d * 4.5);
  vec3 c = colour * hue * lit * 0.62 * uLight;
  c += hue * pow(max(dot(reflect(-view, n), to / d), 0.0), 30.0) * 0.18 * uLight * step(vPart, 1.5);
  c += vec3(0.02, 0.03, 0.06) * pow(1.0 - max(dot(n, view), 0.0), 3.0);
  gl_FragColor = vec4(c, 1.0);
}`,
    }),
  );
  return {
    mesh,
    uniforms,
    dispose() {
      geometry.dispose();
      mesh.material.dispose();
      print.dispose();
    },
  };
}
