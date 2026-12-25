import * as THREE from 'three';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SANS } from '../../../fonts';
import type { Screen } from '../../concert/office/screens';
import { KEYS } from '../desk/keyboard';

/** The desk keyboard's layout, shrunk to the keyboard of a laptop. */
const SHRINK = 0.12;
const PITCH = 0.34 * SHRINK;
const DECK = 0.0306;
const RISE = 0.0074;
/** How much of its height a key loses under a foot. */
const GIVE = 0.3;
const MIDDLE = -0.0865;
const COLS = 16;
const CELL = 80;

function legends() {
  const canvas = document.createElement('canvas');
  canvas.width = COLS * CELL;
  canvas.height = Math.ceil(KEYS.length / COLS) * CELL;
  const c = canvas.getContext('2d')!;
  c.fillStyle = '#000';
  c.fillRect(0, 0, canvas.width, canvas.height);
  c.fillStyle = '#fff';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  for (const [i, { label }] of KEYS.entries()) {
    const text = label.trim();
    if (text === 'space') continue;
    c.font = `500 ${text.length > 3 ? 21 : text.length > 1 ? 25 : 42}px ${SANS}`;
    c.fillText(text, ((i % COLS) + 0.5) * CELL, (Math.floor(i / COLS) + 0.53) * CELL);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = 8;
  return texture;
}

function cap() {
  const half = PITCH * 0.4;
  const r = PITCH * 0.12;
  const shape = new THREE.Shape();
  shape
    .moveTo(-half + r, -half)
    .lineTo(half - r, -half)
    .quadraticCurveTo(half, -half, half, -half + r);
  shape.lineTo(half, half - r).quadraticCurveTo(half, half, half - r, half);
  shape.lineTo(-half + r, half).quadraticCurveTo(-half, half, -half, half - r);
  shape.lineTo(-half, -half + r).quadraticCurveTo(-half, -half, -half + r, -half);
  const bevel = PITCH * 0.05;
  const body = new THREE.ExtrudeGeometry(shape, { depth: RISE - bevel * 2, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3, curveSegments: 4 });
  body
    .translate(0, 0, bevel)
    .rotateX(-Math.PI / 2)
    .deleteAttribute('uv');
  const smooth = toCreasedNormals(body, 0.7);
  if (smooth !== body) body.dispose();
  return smooth;
}

const SHARED = /* glsl */ `
uniform vec3 feet[2];
uniform vec4 guest;   // where the guest stands, and its scale. No scale, no guest.
uniform vec4 pane;    // the screen: its z, the bottom, the height, and the horizon of its picture
uniform vec3 sky, land, backlight, sunColor, sunTo, air;
uniform vec4 stalk;   // the foot of a blade of grass, and its height
uniform float left;   // how much of them has not dissolved
varying vec3 vWorld;
void dissolve() {
  if (fract(52.9829 * fract(dot(gl_FragCoord.xy, vec2(0.06711, 0.00584)))) >= left) discard;
}
float blade() {
  vec2 away = -normalize(sunTo.xz);
  vec2 d = vWorld.xz - stalk.xz;
  float along = dot(d, away), up = along * sunTo.y / length(sunTo.xz) / max(stalk.w, 0.001);
  float wide = 0.011 * sqrt(max(1.0 - up * up, 0.0)), soft = 0.002 + along * 0.02;
  float side = abs(dot(d, vec2(away.y, -away.x)) - 0.02 * up * up);
  return 1.0 - 0.85 * step(0.0, along) * step(up, 1.0) * smoothstep(wide + soft, wide - soft, side);
}
float contact() {
  float shade = 1.0;
  if (guest.w <= 0.0) return shade;
  for (int i = 0; i < 2; i++) {
    vec3 d = (vWorld - feet[i]) / guest.w;
    float up = max(-d.y, 0.0);
    shade *= 1.0 - 0.9 * exp(-dot(d.xz, d.xz) / (0.018 + up * up * 2.0)) / (1.0 + up * 6.0);
  }
  vec2 under = (vWorld.xz - guest.xz) / guest.w;
  return shade * (1.0 - 0.45 * exp(-dot(under, under) * 3.5));
}`;

/** Modelled, lit keys for the owner's laptop, laid over the ones that are only good from across a desk. */
export class Keys {
  readonly group = new THREE.Group();
  /** The height, in the world, of a key that is being stood on. */
  readonly top: number;
  private readonly uniforms;
  private readonly state: THREE.InstancedBufferAttribute;
  private readonly spots: THREE.Vector3[] = [];
  private readonly toes: [THREE.Object3D | undefined, THREE.Object3D | undefined];

  constructor(laptop: THREE.Object3D, screen: Screen, performer?: THREE.Object3D) {
    laptop.updateWorldMatrix(true, false);
    this.group.matrixAutoUpdate = false;
    this.group.matrix.copy(laptop.matrixWorld);
    this.toes = [performer?.getObjectByName('toeL'), performer?.getObjectByName('toeR')];
    this.uniforms = {
      feet: { value: [new THREE.Vector3(), new THREE.Vector3()] },
      guest: { value: new THREE.Vector4() },
      stalk: { value: new THREE.Vector4() },
      pane: { value: new THREE.Vector4(screen.at.z, screen.at.y - screen.height / 2, screen.height, 0.2) },
      sky: { value: new THREE.Color() },
      land: { value: new THREE.Color() },
      backlight: { value: new THREE.Color() },
      sunColor: { value: new THREE.Color(0, 0, 0) },
      sunTo: { value: new THREE.Vector3(0, 1, 0) },
      air: { value: new THREE.Color() },
      legends: { value: legends() },
      left: { value: 1 },
    };
    const geometry = cap();
    this.state = new THREE.InstancedBufferAttribute(new Float32Array(KEYS.length * 3), 3).setUsage(THREE.DynamicDrawUsage);
    for (const [i, key] of KEYS.entries()) this.state.setXYZ(i, key.units, 0, i);
    geometry.setAttribute('key', this.state);
    const caps = new THREE.InstancedMesh(
      geometry,
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        vertexShader: /* glsl */ `
          attribute vec3 key;
          varying vec3 vWorld, vNormalW, vCap;
          varying vec2 vKey;
          void main() {
            vec3 p = position;
            vCap = position;
            float pull = (key.x - 1.0) * ${(PITCH / 2).toFixed(5)};
            p.x += sign(position.x) * pull;
            vCap.x = p.x;
            p.y -= key.y * ${(RISE * GIVE).toFixed(5)};
            vKey = key.xz;
            vec4 world = modelMatrix * instanceMatrix * vec4(p, 1.0);
            vWorld = world.xyz;
            vNormalW = normalize(mat3(modelMatrix) * normal);
            gl_Position = projectionMatrix * viewMatrix * world;
          }`,
        fragmentShader: /* glsl */ `
          uniform sampler2D legends;
          varying vec3 vNormalW, vCap;
          varying vec2 vKey;
          ${SHARED}
          float bone(vec2 p, vec2 a, vec2 b, float r) {
            vec2 pa = p - a, ba = b - a;
            return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0)) - r;
          }
          void main() {
            dissolve();
            vec3 n = normalize(vNormalW), v = normalize(cameraPosition - vWorld);
            // A shallow dish, so that the light slides over every key a little differently.
            n = normalize(n + vec3(-vCap.x, 0.0, vCap.z * 0.6) * 3.2 * step(0.9, n.y));
            float face = 1.0 - max(dot(n, v), 0.0);
            // Satin plastic: at a glancing angle it keeps its own colour, or the hill makes it look like green glass.
            float fresnel = 0.045 + 0.17 * pow(face, 5.0);
            vec3 r = reflect(-v, n);
            float dark = contact();
            vec3 c = vec3(0.032, 0.036, 0.046) * (air * (0.55 + 0.45 * n.y) + sunColor * max(dot(n, sunTo), 0.0) * 2.4 * blade());
            float side = smoothstep(${(RISE * 0.75).toFixed(5)}, 0.0, vCap.y);
            c += backlight * side * 0.5;
            vec3 seen = air * 0.12;
            if (r.z < -0.02) {
              float reach = (pane.x - vWorld.z) / r.z;
              float h = (vWorld.y + r.y * reach - pane.y) / pane.z;
              vec3 picture = mix(land, sky, smoothstep(pane.w - 0.1, pane.w + 0.1, h));
              seen = mix(seen, picture, smoothstep(-0.12, 0.05, h) * smoothstep(1.15, 0.95, h));
            }
            float mirrored = 0.0;
            if (guest.w > 0.0) {
              // Whoever stands here, mirrored as a few soft limbs on a card that faces the lens.
              vec2 card = normalize(cameraPosition.xz - guest.xz);
              float along = dot(r.xz, card);
              float reach = dot(guest.xz - vWorld.xz, card) / (abs(along) < 0.001 ? 0.001 : along);
              vec3 hit = (vWorld + r * reach - guest.xyz) / guest.w;
              vec2 across = vec2(card.y, -card.x);
              vec2 p = vec2(dot(hit.xz, across), hit.y);
              vec3 l = (feet[0] - guest.xyz) / guest.w, q = (feet[1] - guest.xyz) / guest.w;
              float d = min(bone(p, vec2(dot(l.xz, across), 0.03), vec2(0.1, 0.8), 0.07), bone(p, vec2(dot(q.xz, across), 0.03), vec2(-0.1, 0.8), 0.07));
              d = min(d, bone(p, vec2(0.0, 0.85), vec2(0.0, 1.12), 0.19));
              float soft = 0.03 + 0.16 * max(p.y, 0.0);
              if (reach > 0.0) mirrored = smoothstep(soft, -soft, d) * 0.85;
            }
            seen = mix(seen, vec3(dot(seen, vec3(0.3, 0.59, 0.11))), 0.4);
            c += mix(seen * fresnel, vec3(0.9, 0.216, 0.018) * (0.05 + 0.6 * pow(face, 4.0)), mirrored);
            float ink = 0.0;
            vec2 spot = vec2(vCap.x, vCap.z) / ${(PITCH * 0.86).toFixed(5)};
            vec2 slopeX = dFdx(spot) / vec2(${COLS}.0, ${Math.ceil(KEYS.length / COLS)}.0), slopeY = dFdy(spot) / vec2(${COLS}.0, ${Math.ceil(KEYS.length / COLS)}.0);
            if (n.y > 0.85 && max(abs(spot.x), abs(spot.y)) < 0.49) {
              vec2 cell = vec2(mod(vKey.y + 0.5, ${COLS}.0) - 0.5, floor((vKey.y + 0.5) / ${COLS}.0));
              vec2 uv = (cell + spot + 0.5) / vec2(${COLS}.0, ${Math.ceil(KEYS.length / COLS)}.0);
              ink = textureGrad(legends, vec2(uv.x, 1.0 - uv.y), slopeX, slopeY).r;
            }
            c += (backlight * 1.1 + air * 0.25 + sunColor * 0.12) * ink;
            gl_FragColor = vec4(c * dark, 1.0);
          }`,
      }),
      KEYS.length,
    );
    const place = new THREE.Matrix4();
    for (const [i, key] of KEYS.entries()) {
      const at = new THREE.Vector3(key.x * SHRINK, DECK, MIDDLE + key.z * SHRINK);
      caps.setMatrixAt(i, place.makeTranslation(at));
      this.spots.push(at.setY(DECK + RISE).applyMatrix4(laptop.matrixWorld));
    }
    this.top = new THREE.Vector3(0, DECK + RISE * (1 - GIVE), 0).applyMatrix4(laptop.matrixWorld).y;
    caps.frustumCulled = false;
    const plate = new THREE.Mesh(
      new THREE.PlaneGeometry(15.15 * PITCH, 6.15 * PITCH).rotateX(-Math.PI / 2).translate(0, DECK, MIDDLE),
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        vertexShader: 'varying vec3 vWorld; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
        fragmentShader: `${SHARED}\nvoid main() { dissolve(); gl_FragColor = vec4((vec3(0.01) * air + backlight * 0.42) * mix(1.0, contact(), 0.8), 1.0); }`,
      }),
    );
    this.group.add(plate, caps);
  }

  /** Lights the keys. `guest` is set when the headliner is standing on them, after it has been posed, and `left` is how much of them there still is. */
  show(light: {
    left?: number;
    sky: THREE.Color;
    land: THREE.Color;
    horizon: number;
    backlight: THREE.Color;
    air: THREE.Color;
    sun?: { color: THREE.Color; toward: THREE.Vector3 };
    guest?: THREE.Object3D;
    stalk?: { at: THREE.Vector3; tall: number };
  }) {
    const u = this.uniforms;
    u.left.value = light.left ?? 1;
    this.group.visible = u.left.value > 0;
    u.sky.value.copy(light.sky);
    u.land.value.copy(light.land);
    u.pane.value.w = light.horizon;
    u.backlight.value.copy(light.backlight);
    u.air.value.copy(light.air);
    if (light.sun) {
      u.sunColor.value.copy(light.sun.color);
      u.sunTo.value.copy(light.sun.toward).normalize();
    }
    if (light.stalk) u.stalk.value.set(light.stalk.at.x, light.stalk.at.y, light.stalk.at.z, light.stalk.tall);
    const { guest } = light;
    if (guest) {
      u.guest.value.set(guest.position.x, guest.position.y, guest.position.z, guest.scale.x);
      for (const [i, toe] of this.toes.entries()) toe?.getWorldPosition(u.feet.value[i]);
    } else u.guest.value.w = 0;
    for (const [i, spot] of this.spots.entries()) {
      let down = 0;
      if (guest)
        for (const foot of u.feet.value) {
          const near = Math.hypot((foot.x - spot.x) / (KEYS[i].units * PITCH * 0.5), (foot.z - spot.z) / (PITCH * 0.5));
          const height = (foot.y - spot.y) / guest.scale.x;
          down = Math.max(down, THREE.MathUtils.smoothstep(1.15 - near, 0, 0.3) * (1 - THREE.MathUtils.smoothstep(height, 0.06, 0.12)));
        }
      this.state.setY(i, down);
    }
    this.state.needsUpdate = true;
  }

  dispose() {
    this.uniforms.legends.value.dispose();
  }
}
