import * as THREE from 'three';
import { BALCONY_DOOR, FLOOR, WINDOWS } from '../../../../shared/layout';

const panes = [...WINDOWS, BALCONY_DOOR];

/** One sheet of `glass` just outside every window, for painting whatever should be out there. */
export function glazing(glass: THREE.Material) {
  return panes.map((w) => {
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(w.width + 0.1, w.y1 - w.y0 + 0.1), glass);
    const y = (w.y0 + w.y1) / 2;
    if (w.wall === 'west') {
      pane.position.set(FLOOR.minX - 0.27, y, w.u);
      pane.rotation.y = Math.PI / 2;
    } else if (w.wall === 'east') {
      pane.position.set(FLOOR.maxX + 0.27, y, w.u);
      pane.rotation.y = -Math.PI / 2;
    } else {
      pane.position.set(w.u, y, FLOOR.maxZ + 0.27);
      pane.rotation.y = Math.PI;
    }
    return pane;
  });
}

/** What is outside the windows for the length of an act, whatever the hour really is. */
export class Outside {
  readonly group = new THREE.Group();
  private readonly uniforms = { sun: { value: 0 }, height: { value: 0 }, night: { value: 1 }, moon: { value: 1 }, moonAt: { value: new THREE.Vector3(0.25, 0.11, 0.96).normalize() } };

  constructor() {
    const glass = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        varying vec3 vWorld;
        void main() {
          vec4 world = modelMatrix * vec4(position, 1.0);
          vWorld = world.xyz;
          gl_Position = projectionMatrix * viewMatrix * world;
        }`,
      fragmentShader: /* glsl */ `
        uniform float sun, height, night, moon;
        uniform vec3 moonAt;
        varying vec3 vWorld;
        float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        void main() {
          // Everything outside is far away, so it is painted by direction rather than position.
          vec3 dir = normalize(vWorld - cameraPosition);
          float up = dir.y;
          vec3 dark = mix(vec3(0.028, 0.045, 0.12), vec3(0.008, 0.012, 0.05), smoothstep(-0.1, 0.5, up));
          float city = h(floor(vec2(atan(dir.z, dir.x) * 26.0, 1.0)));
          float roofs = step(up, 0.02 + city * 0.1);
          vec2 cell = vec2(atan(dir.z, dir.x) * 130.0, up * 110.0);
          float lit = step(0.8, h(floor(cell))) * step(0.25, fract(cell.x)) * step(0.35, fract(cell.y));
          dark = mix(dark, vec3(0.006, 0.008, 0.024) + vec3(0.42, 0.25, 0.1) * lit * 0.55, roofs);
          float disc = length(dir - moonAt);
          dark += (1.0 - roofs) * moon * (vec3(1.0, 0.98, 0.9) * smoothstep(0.036, 0.032, disc) * 1.5 + vec3(0.25, 0.33, 0.6) * exp(-disc * 9.0) * 0.55);
          vec3 at = normalize(vec3(-1.0, height, -0.13));
          float d = length((dir - at) * vec3(1.0, 1.0, 0.82));
          vec3 dawn = mix(vec3(0.86, 0.3, 0.09), vec3(0.42, 0.2, 0.24), smoothstep(0.02, 0.3, up)) + vec3(0.95, 0.4, 0.1) * exp(-d * 9.0);
          dawn = mix(dawn, vec3(4.2, 3.0, 1.5), smoothstep(0.04, 0.035, d));
          dawn = mix(dawn, vec3(0.2, 0.05, 0.05), roofs * 0.92 * smoothstep(0.0, 0.1, d));
          gl_FragColor = vec4(mix(dark * night, dawn, sun), 1.0);
        }`,
    });
    this.group.add(...glazing(glass));
  }

  show(o: { sun?: number; height?: number; night?: number; moon?: number }) {
    this.uniforms.sun.value = o.sun ?? 0;
    this.uniforms.height.value = o.height ?? 0;
    this.uniforms.night.value = o.night ?? 1;
    this.uniforms.moon.value = o.moon ?? 1;
  }
}

/** Light made visible by dust: a prism from each west window, falling into the room. */
export class Shafts {
  readonly mesh: THREE.Mesh;
  private readonly uniforms = { power: { value: 0 }, drop: { value: 0.3 }, time: { value: 0 }, color: { value: new THREE.Color('#ffb566') } };

  constructor(length = 30) {
    const position: number[] = [];
    const along: number[] = [];
    const across: number[] = [];
    const index: number[] = [];
    for (const w of panes) {
      if (w.wall !== 'west') continue;
      // Slices across the window: from any angle a few overlap, which reads as volume.
      for (let s = 0; s <= 10; s++) {
        const k = s / 10;
        const z = w.u + (k - 0.5) * (w.width - 0.2);
        const y = w.y0 + 0.1 + k * (w.y1 - w.y0 - 0.2);
        for (const upright of [true, false]) {
          const base = position.length / 3;
          for (const [a, far] of [
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
          ]) {
            position.push(FLOOR.minX + far * length, upright ? w.y0 + a * (w.y1 - w.y0) : y, upright ? z : w.u + (a - 0.5) * w.width);
            along.push(far);
            across.push(a);
          }
          index.push(base, base + 1, base + 2, base, base + 2, base + 3);
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setIndex(index);
    geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    geo.setAttribute('along', new THREE.Float32BufferAttribute(along, 1));
    geo.setAttribute('across', new THREE.Float32BufferAttribute(across, 1));
    this.mesh = new THREE.Mesh(
      geo,
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        vertexShader: /* glsl */ `
          attribute float along, across;
          uniform float drop;
          varying float vAlong, vAcross, vNear;
          varying vec3 vWorld;
          void main() {
            vAlong = along;
            vAcross = across;
            vWorld = position + vec3(0.0, -along * drop * ${length.toFixed(1)}, 0.0);
            vec4 view = viewMatrix * vec4(vWorld, 1.0);
            vNear = -view.z;
            gl_Position = projectionMatrix * view;
          }`,
        fragmentShader: /* glsl */ `
          uniform float power, time;
          uniform vec3 color;
          varying float vAlong, vAcross, vNear;
          varying vec3 vWorld;
          void main() {
            float edge = smoothstep(0.0, 0.25, vAcross) * smoothstep(1.0, 0.75, vAcross);
            float dust = 0.75 + 0.25 * sin(vWorld.x * 1.7 + time * 0.8) * sin(vWorld.y * 5.0 + vWorld.z * 3.0 - time * 0.5);
            float fade = (1.0 - vAlong) * (1.0 - vAlong) * smoothstep(0.3, 2.5, vNear) * smoothstep(-0.05, 0.4, vWorld.y);
            gl_FragColor = vec4(color * edge * dust * fade * power * 0.055, 1.0);
          }`,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }

  show(time: number, power: number, drop: number, color?: THREE.Color) {
    this.mesh.visible = power > 0.001;
    this.uniforms.power.value = power;
    this.uniforms.drop.value = drop;
    this.uniforms.time.value = time;
    if (color) this.uniforms.color.value.copy(color);
  }
}

/** A flare that always faces the lens: a hot core, a long horizontal streak and a halo. */
export function flare(color: THREE.ColorRepresentation) {
  const uniforms = { color: { value: new THREE.Color(color) }, power: { value: 1 }, size: { value: new THREE.Vector2(1, 1) }, streak: { value: 1 } };
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        uniform vec2 size;
        varying vec2 p;
        void main() {
          p = position.xy;
          vec4 view = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          view.xy += position.xy * size;
          gl_Position = projectionMatrix * view;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 color;
        uniform float power, streak;
        varying vec2 p;
        void main() {
          float r = length(p);
          float core = exp(-r * r * 420.0) * 2.2;
          float halo = pow(max(0.0, 1.0 - r), 3.0) * 0.35;
          float line = exp(-abs(p.y) * 70.0) * pow(max(0.0, 1.0 - abs(p.x)), 2.0) * streak;
          gl_FragColor = vec4((color * (halo + line) + mix(color, vec3(1.0), 0.6) * core) * power, 1.0);
        }`,
    }),
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = 6;
  return { mesh, uniforms };
}
