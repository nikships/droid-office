import * as THREE from 'three';
import { FLOOR, JUKEBOX } from '../../../../shared/layout';
import { MONO } from '../../../fonts';
import type { Screen } from '../../concert/office/screens';

const [W, H] = [768, 384];
const HALF = { x: 0.41, y: 0.205 } as const;
/** The middle of the jukebox's arch, just in front of its glass, and how far the glass goes. */
const MIDDLE = new THREE.Vector3(JUKEBOX.x - JUKEBOX.depth / 2 - 0.052, JUKEBOX.height - JUKEBOX.width / 2, JUKEBOX.z);
const GLASS = 0.485;
const RAISED = 0.02;
const DROIDS = 12;

/** What it has to say for itself, in the office's own lettering. */
const PAGES = [
  ['NOW WATCHING', 'you', '#ff3b22', '#ff8468', '#190103'],
  ['NOW WATCHING', 'behind you', '#ff3b22', '#ff8468', '#190103'],
  ['8.3 BN SOCKS', 'hide', '#ff3b22', '#ff8468', '#190103'],
  ['NOW WATCHING', 'found you', '#ff3b22', '#ffb39a', '#5a060a'],
  ['NOW FOLDING', 'morning, babe', '#ee6018', '#ffe7c4', '#3a1609'],
  ['NEW ENDING', 'don’t look up', '#ee6018', '#ffe7c4', '#3a1609'],
  ['JACKPOT', '$∞', '#ffc861', '#ffe7a6', '#07482f'],
] as const;
export const SAYS = { off: -1, you: 0, behind: 1, hide: 2, found: 3, morning: 4, ending: 5, jackpot: 6 } as const;

function atlas() {
  const canvas = document.createElement('canvas');
  canvas.width = W * 2;
  canvas.height = H * 4;
  const c = canvas.getContext('2d')!;
  c.textBaseline = 'middle';
  for (const [i, [title, text, accent, ink, paper]] of PAGES.entries()) {
    c.save();
    c.translate((i % 2) * W, Math.floor(i / 2) * H);
    c.fillStyle = paper;
    c.fillRect(0, 0, W, H);
    c.fillStyle = accent;
    c.fillRect(46, 66, 26, 26);
    c.font = `600 46px ${MONO}`;
    c.letterSpacing = '7px';
    c.fillText(title, 98, 81);
    c.letterSpacing = '0px';
    c.fillRect(46, 126, W - 92, 4);
    c.fillStyle = ink;
    c.textAlign = 'center';
    let size = 200;
    do c.font = `700 ${size}px ${MONO}`;
    while (c.measureText(text).width > W - 84 && (size -= 4) > 40);
    c.fillText(text, W / 2, 252);
    c.restore();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/**
 * The jukebox the owner has just put the record on. They are still facing it when the lights go, so its dark glass is a
 * mirror: their own outline, and whatever is waking up in the room behind them. Its screen has gone over to the other side.
 */
export class Haunted {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  readonly at = new THREE.Vector3(MIDDLE.x - 0.05, MIDDLE.y, MIDDLE.z);
  readonly facing = new THREE.Vector3(-1, 0, 0);

  constructor() {
    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(GLASS * 2, GLASS + HALF.y).translate(0, (GLASS - HALF.y) / 2 + RAISED / 2, 0),
      new THREE.ShaderMaterial({
        transparent: true,
        uniforms: {
          atlas: { value: atlas() },
          page: { value: -1 },
          was: { value: -1 },
          age: { value: 0 },
          cover: { value: 0 },
          shut: { value: 0 },
          time: { value: 0 },
          kick: { value: 0 },
          lit: { value: 0 },
          open: { value: 0 },
          caught: { value: 0 },
          dawn: { value: 0 },
          day: { value: 0 },
          eye: { value: new THREE.Vector3() },
          sun: { value: new THREE.Vector3() },
          droids: { value: Array.from({ length: DROIDS }, () => new THREE.Vector4()) },
          desks: { value: Array.from({ length: DROIDS }, () => new THREE.Vector3(0, -99, 0)) },
        },
        vertexShader: /* glsl */ `
          varying vec2 vAt;
          varying vec3 vWorld;
          void main() {
            vAt = position.xy;
            vec4 w = modelMatrix * vec4(position, 1.0);
            vWorld = w.xyz;
            gl_Position = projectionMatrix * viewMatrix * w;
          }`,
        fragmentShader: /* glsl */ `
          uniform sampler2D atlas;
          uniform float page, was, age, cover, shut, time, kick, open, lit, caught, dawn, day;
          uniform vec3 eye, sun;
          uniform vec4 droids[${DROIDS}];
          uniform vec3 desks[${DROIDS}];
          varying vec2 vAt;
          varying vec3 vWorld;
          float box(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
          /** How far a reflected ray passes from something, in metres across and up. */
          vec2 miss(vec3 ray, vec3 what) {
            vec3 to = what - vWorld;
            float far = length(to);
            to /= far;
            return vec2(atan(ray.z, -ray.x) - atan(to.z, -to.x), asin(ray.y) - asin(to.y)) * far;
          }
          float limb(vec2 p, vec2 a, vec2 b, float r) { vec2 k = b - a; return length(p - a - k * clamp(dot(p - a, k) / dot(k, k), 0.0, 1.0)) - r; }
          /** The owner as the light behind sees them, with both hands up as they have them. */
          float figure(vec2 p) {
            p.x = abs(p.x);
            float d = min(length(p * vec2(1.0, 0.86)) - 0.16, box(p - vec2(0.0, -0.22), vec2(0.06, 0.12), 0.03));
            d = min(d, box(p - vec2(0.0, -0.74), vec2(0.23, 0.42), 0.13));
            d = min(d, limb(p, vec2(0.24, -0.42), vec2(0.36, -0.72), 0.065));
            return min(d, limb(p, vec2(0.36, -0.72), vec2(0.3, -0.5), 0.05));
          }
          vec3 leaf(float n, vec2 q) {
            vec2 cell = vec2(mod(n, 2.0), 3.0 - floor(n / 2.0));
            return textureGrad(atlas, (cell + clamp(q, 0.004, 0.996)) / vec2(2.0, 4.0), dFdx(q) / vec2(2.0, 4.0), dFdy(q) / vec2(2.0, 4.0)).rgb;
          }
          void main() {
            float screen = box(vAt - vec2(0.0, ${RAISED}), vec2(${HALF.x}, ${HALF.y}), 0.008);
            float arch = max(length(vAt) - ${GLASS}, ${(HALF.y + RAISED + 0.035).toFixed(3)} - vAt.y);
            float edge = min(screen, arch);
            float soft = fwidth(edge);
            float inside = 1.0 - smoothstep(-soft, 0.0, edge);
            if (inside <= 0.0) discard;

            vec3 dir = normalize(vWorld - cameraPosition);
            vec3 ray = vec3(-abs(dir.x), dir.yz);
            // The room behind them: its far wall with the windows, and the floor up to it.
            float reach = (${FLOOR.minX.toFixed(1)} - vWorld.x) / ray.x;
            vec3 wall = vWorld + ray * reach;
            float bay = smoothstep(0.06, 0.12, abs(fract(wall.z / 3.0 + 0.5) - 0.5)) * smoothstep(12.4, 12.0, abs(wall.z));
            float pane = bay * smoothstep(0.75, 0.85, wall.y) * smoothstep(4.6, 4.5, wall.y);
            vec3 room = vec3(0.008, 0.007, 0.013);
            vec3 sky = mix(vec3(1.5, 0.5, 0.12), vec3(0.75, 0.22, 0.28), smoothstep(0.8, 4.6, wall.y));
            vec2 up = miss(ray, sun);
            sky += vec3(2.2, 1.25, 0.45) * exp(-dot(up, up) * 0.35) + vec3(3.0, 2.2, 1.2) * smoothstep(0.95, 0.8, length(up));
            room += dawn * (sky * pane + vec3(0.07, 0.03, 0.022));
            if (wall.y < 0.0) room = mix(room, dawn * vec3(0.5, 0.17, 0.06) * smoothstep(-14.0, 0.0, wall.y) * (0.4 + 0.6 * bay) + vec3(0.006), 0.9);
            // Every desk's screen, and two eyes over it.
            for (int i = 0; i < ${DROIDS}; i++) {
              vec2 d = miss(ray, desks[i]);
              room += vec3(0.5, 0.02, 0.012) * exp(-dot(d, d) * 5.0) * lit * 0.5;
              vec2 e = miss(ray, droids[i].xyz);
              float off = length(vec2(abs(e.x) - 0.1, e.y));
              vec3 stare = mix(vec3(2.6, 0.1, 0.03), vec3(1.0, 1.1, 1.1), dawn);
              room += stare * droids[i].w * (smoothstep(0.075, 0.03, off) + 0.16 * exp(-off * 7.0));
            }
            // The one that is looking for them.
            vec2 a = miss(ray, eye);
            vec2 lids = vec2(a.x, a.y / max(0.04, open));
            float r = length(lids);
            float turn = atan(a.y, a.x);
            float iris = exp(-pow((r - 1.05) * 6.0, 2.0)) * (0.65 + 0.35 * sin(turn * 18.0 + time * 3.0));
            float glare = smoothstep(0.6, 0.38, r) * 2.4 + iris * 1.3 + open * (0.6 / (1.0 + dot(a, a) * 0.9) + 0.55 * exp(-abs(a.y) * 4.0) / (1.0 + a.x * a.x * 0.08));
            vec3 blood = vec3(1.7, 0.07, 0.025) * (1.0 + 0.35 * kick + 1.4 * caught);
            room += blood * glare * lit;

            // Themselves, between it and the glass, twice as far off as the glass is.
            float back = 2.0 * (${MIDDLE.x.toFixed(3)} - cameraPosition.x);
            vec2 me = dir.zy / max(dir.x, 0.05) * back;
            float body = figure(me);
            float mine = (1.0 - smoothstep(-0.006, 0.006, body)) * step(0.0, dir.x) * step(0.05, back);
            vec2 outward = normalize(vec2(figure(me + vec2(0.004, 0.0)), figure(me + vec2(0.0, 0.004))) - body + 1e-5);
            float rim = exp(body * 30.0) * mine;
            vec3 behind = blood * lit * (0.8 + 1.8 * caught) * (0.06 + 1.1 * pow(max(dot(outward, -normalize(a)), 0.0), 1.5)) + vec3(1.7, 0.75, 0.25) * dawn * (0.15 + max(dot(outward, -normalize(up)), 0.0));
            // What light the screen throws comes from in front.
            vec3 front = (page < 0.0 ? 0.0 : 1.0) * mix(vec3(0.09, 0.006, 0.004), vec3(0.09, 0.05, 0.025), dawn) * (1.0 - smoothstep(-0.3, 0.05, me.y));
            room = mix(room, vec3(0.008, 0.006, 0.01) + front + behind * rim, mine);

            float smear = 0.82 + 0.18 * sin(vAt.x * 23.0 + sin(vAt.y * 31.0) * 1.3) * sin(vAt.y * 17.0 + 2.0);
            vec3 glass = room * smear * (1.0 - 0.75 * day) + day * vec3(0.05, 0.036, 0.03) * (1.0 + vAt.y);

            vec2 q = (vAt - vec2(0.0, ${RAISED})) / vec2(${HALF.x}, ${HALF.y}) * 0.5 + 0.5;
            vec3 c = glass;
            if (screen < 0.0) {
              // The picture falls in to a line, and the line to a dot.
              float gone = shut * 3.2;
              float line = exp(-abs(q.y - 0.5) * mix(9.0, 190.0, smoothstep(0.0, 0.35, gone))) * smoothstep(0.02, 0.0, abs(q.x - 0.5) - 0.5 * exp(-max(0.0, gone - 0.5) * 7.0));
              c += vec3(1.5, 0.95, 0.55) * line * exp(-gone * 1.1) * step(0.001, shut);
              if (page >= 0.0 && age >= 0.0) {
                float wake = smoothstep(0.0, 0.1, age);
                float torn = exp(-age * 7.0) + 0.06 * step(0.985, fract(sin(floor(time * 11.0)) * 43758.5));
                vec2 t = q;
                t.x += (fract(sin(floor(q.y * 21.0) + floor(time * 24.0) * 7.0) * 43758.5) - 0.5) * 0.5 * torn;
                float n = was >= 0.0 && fract(sin(floor(q.y * 9.0) * 12.99) * 43758.5) > wake ? was : page;
                float split = 0.004 + 0.02 * torn;
                vec3 ink = vec3(leaf(n, t + vec2(split, 0.0)).r, leaf(n, t).g, leaf(n, t - vec2(split, 0.0)).b);
                float drawn = was >= 0.0 ? 1.0 : smoothstep(0.0, 0.03, wake * 0.5 - abs(q.y - 0.5) + 0.02);
                ink *= (0.84 + 0.16 * sin(q.y * 460.0)) * (0.92 + 0.3 * kick);
                c = mix(c * 0.55, c * 0.3 + ink * 1.2, drawn);
              }
            } else {
              // Its light comes up the glass over it.
              c += (page < 0.0 ? 0.0 : 1.0) * (page > 5.5 ? vec3(0.05, 0.3, 0.16) : mix(vec3(0.42, 0.02, 0.012), vec3(0.4, 0.17, 0.05), dawn)) * (0.12 + 0.2 * kick) * exp(-(vAt.y - 0.24) * 7.0);
            }
            gl_FragColor = vec4(c, inside * cover);
          }`,
      }),
    );
    this.mesh.position.copy(MIDDLE);
    this.mesh.rotation.y = -Math.PI / 2;
  }

  /** The workers' desks, for their eyes in the glass. */
  seats(screens: readonly Screen[]) {
    const { desks } = this.mesh.material.uniforms;
    const laptops = screens.filter(({ desk }) => desk >= 0).slice(0, DROIDS);
    for (const [i, { at }] of laptops.entries()) desks.value[i].copy(at);
  }

  /** One droid's head, and how far its eyes are open. */
  stare(i: number, at: THREE.Vector3, open: number) {
    if (i < DROIDS) this.mesh.material.uniforms.droids.value[i].set(at.x, at.y, at.z, open);
  }
}
