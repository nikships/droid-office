import * as THREE from 'three';
import { FLOOR } from '../../../../shared/layout';
import { SANS } from '../../../fonts';
import { PALETTE } from '../act';
import { ramp, timeOfBar } from '../score';
import { clamp01, mix, painted, patch } from '../stage/kit';

/** A white pill lying on its side with words pressed into its face. Its length runs along x and the words face +z. */
export function titlePill(text: string, radius: number, length: number) {
  const straight = length - radius * 2;
  // Red is the depth of the press, blurred so its walls slope. Green is a wide blur, for the shade that pools round the letters.
  const [width, height] = [4096, 1024];
  const press = painted(
    width,
    height,
    (c) => {
      const write = (color: string, blur: number) => {
        c.globalCompositeOperation = 'lighter';
        c.filter = `blur(${blur}px)`;
        c.fillStyle = color;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        let size = 900;
        do c.font = `800 ${(size -= 10)}px ${SANS}`;
        while (c.measureText(text).width > width * 0.93);
        c.fillText(text, width / 2, height * 0.53);
      };
      c.fillStyle = '#000';
      c.fillRect(0, 0, width, height);
      write('#f00', 5);
      write('#0f0', 26);
    },
    false,
  );
  press.wrapS = press.wrapT = THREE.ClampToEdgeWrapping;
  const span = straight * 1.16;
  const material = patch(
    new THREE.MeshPhysicalMaterial({ color: PALETTE.white, roughness: 0.34, clearcoat: 0.7, clearcoatRoughness: 0.18, envMapIntensity: 0.45, emissive: '#dfe6ff', emissiveIntensity: 0.3, fog: false }),
    'title-pill',
    { press: { value: press }, pressSize: { value: new THREE.Vector2(span, (span * height) / width) }, pillRadius: { value: radius } },
    {
      head: 'varying vec3 vPill, vAlong;',
      vertex: { begin_vertex: 'vPill = position;\nvAlong = normalize(normalMatrix * vec3(1.0, 0.0, 0.0));' },
      fragmentHead: /* glsl */ `
varying vec3 vPill, vAlong;
uniform sampler2D press; uniform vec2 pressSize; uniform float pillRadius;
vec2 pressAt() { return vec2(vPill.x, atan(vPill.y, vPill.z) * pillRadius) / pressSize + 0.5; }`,
      fragment: {
        color_fragment: /* glsl */ `
vec2 pressUv = pressAt();
vec2 pressed = texture2D(press, pressUv).rg;
// The wall nearest the light throws its shade down into the letter.
float overhang = texture2D(press, pressUv + vec2(-0.0035, 0.013)).r;
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.43, 0.022, 0.002), smoothstep(0.25, 0.75, pressed.r));
diffuseColor.rgb *= mix(vec3(1.0), vec3(0.42, 0.25, 0.32), clamp(pressed.r - overhang, 0.0, 1.0));
diffuseColor.rgb *= 1.0 - 0.16 * pressed.g * (1.0 - pressed.r);`,
        roughnessmap_fragment: 'roughnessFactor = mix(roughnessFactor, 0.95, pressed.r);',
        lights_physical_fragment: 'material.clearcoat *= 1.0 - pressed.r;\nmaterial.specularColor *= 1.0 - pressed.r;',
        // The wheat lights it from below, and its letters are red whichever way it is turned.
        emissivemap_fragment: /* glsl */ `
float below = max(0.0, -inverseTransformDirection(normal, viewMatrix).y);
totalEmissiveRadiance += vec3(0.62, 0.42, 0.2) * below * (0.55 + 0.45 * below);
totalEmissiveRadiance = mix(totalEmissiveRadiance, vec3(0.4, 0.016, 0.004), pressed.r);`,
        normal_fragment_maps: /* glsl */ `
{
  vec2 uvP = pressAt(), e = vec2(1.5 / 4096.0, 1.5 / 1024.0);
  float dx = texture2D(press, uvP + vec2(e.x, 0.0)).r - texture2D(press, uvP - vec2(e.x, 0.0)).r;
  float dy = texture2D(press, uvP + vec2(0.0, e.y)).r - texture2D(press, uvP - vec2(0.0, e.y)).r;
  vec3 along = normalize(vAlong - normal * dot(vAlong, normal));
  normal = normalize(normal + (along * dx + cross(normal, along) * dy) * 1.9);
}`,
      },
    },
  );
  const mesh = new THREE.Mesh(new THREE.CapsuleGeometry(radius, straight, 40, 128, 1).rotateZ(Math.PI / 2), material);
  return { mesh, material, press };
}

/** Out of the sun, there on the bar, held while it is read, and then over their heads. */
const FLIGHT = { from: timeOfBar(14.55), there: timeOfBar(15.05), leaves: timeOfBar(15.12), over: timeOfBar(16.05), ahead: 235, sun: 1500 } as const;
export const TITLE_SHOWS = { from: FLIGHT.from, over: FLIGHT.over } as const;
/** Where the title is: metres in front of the bow's middle, and up from the valley, and how far it has rolled to keep its face to them. */
export function titleAt(time: number, out: { ahead: number; y: number; roll: number }): typeof out {
  const come = clamp01((time - FLIGHT.from) / (FLIGHT.there - FLIGHT.from));
  const go = Math.max(0, time - FLIGHT.leaves) / (FLIGHT.over - FLIGHT.leaves);
  // Then away into the other sun.
  const gone = go < 1 ? go ** 1.5 : 1 + 1.5 * (go - 1) + 3 * (go - 1) ** 2;
  out.ahead = FLIGHT.ahead * (1 - gone) + FLIGHT.sun * (1 - come) ** 3;
  out.y = mix(mix(70, 112, clamp01(out.ahead / FLIGHT.ahead)), 236, (1 - come) ** 2);
  if (go > 1) out.y += 160 * clamp01((go - 1.1) / 0.9);
  out.roll = Math.atan2(out.y - 4, out.ahead) * ramp(time, FLIGHT.leaves, FLIGHT.leaves + 0.5) - 5.5 * (1 - come) ** 2;
  return out;
}

/** The shade under it, for the flat of the valley. It lies on the tops of the wheat. */
export function titleShade(radius: number, length: number) {
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(length + radius, radius * 3.4).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      uniforms: { halves: { value: new THREE.Vector2(length / 2 - radius, radius) }, deck: { value: 0 }, heading: { value: new THREE.Vector2(1, 0) } },
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        varying vec2 vAt;
        void main() {
          vAt = position.xz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec2 halves, heading;
        uniform float deck;
        varying vec2 vAt;
        void main() {
          // The deck is lit by the office's own lamp, which is turned down instead.
          vec2 at = vec2(vAt.x, vAt.y - deck);
          vec2 out1 = abs(vec2(at.x * heading.x - at.y * heading.y, at.x * heading.y + at.y * heading.x)) - vec2(${FLOOR.maxZ.toFixed(1)}, ${FLOOR.maxX.toFixed(1)});
          // Right beside the deck it would be seen from the side, as a film over the field.
          float clear = smoothstep(0.3, 10.0, length(max(out1, 0.0)));
          if (clear <= 0.0) discard;
          float off = length(vec2(max(abs(vAt.x) - halves.x, 0.0), vAt.y)) - halves.y;
          gl_FragColor = vec4(0.1, 0.03, 0.12, 0.42 * clear * smoothstep(10.0, -10.0, off));
        }`,
    }),
  );
  mesh.renderOrder = 2;
  return mesh;
}
