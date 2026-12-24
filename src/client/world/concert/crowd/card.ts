import * as THREE from 'three';

// A far droid on two triangles. The vertex shader lays out the same boxes as the
// real one, turned and tipped to match how the camera sees it; the fragment shader
// fills them in from the front and stops once a pixel is covered.
const VARYINGS = /* glsl */ `
flat varying vec4 vHead, vVisor, vChest, vLegL, vLegR, vArmL, vArmR, vEyes;
flat varying vec4 vBulb;
flat varying vec3 vSkin;
varying vec2 vAt;
varying vec3 vStage;
varying float vDeep;
`;
const LAYOUT = /* glsl */ `
vec2 cardSpot(vec4 turn, vec3 q) {
  float deep = q.z * turn.x - q.x * turn.y;
  return vec2(q.x * turn.x + q.z * turn.y, q.y * turn.z - deep * turn.w);
}
// Middle and half size, on the card, of a box q with half size h.
vec4 cardBox(vec4 turn, vec3 q, vec3 h) {
  float c = abs(turn.x), s = abs(turn.y);
  return vec4(cardSpot(turn, q), h.x * c + h.z * s, h.y * turn.z + (h.z * c + h.x * s) * turn.w);
}
vec4 cardArm(vec4 turn, float side, float raise) {
  float a = raise * 2.75 + 0.12;
  return vec4(cardSpot(turn, vec3(side * 0.25, 0.9, 0.0)), cardSpot(turn, vec3(side * (0.27 + 0.16 * sin(a * 1.1)), 0.9 - cos(a) * 0.52, sin(a) * 0.42)));
}
`;
const PICTURE = /* glsl */ `${VARYINGS}
uniform float uPulse;
uniform vec3 uGlow;
float slab(vec4 box, float round1) {
  vec2 d = abs(vAt - box.xy) - box.zw + round1;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - round1;
}
vec2 limb(vec4 arm) {
  vec2 along = arm.zw - arm.xy;
  float h = clamp(dot(vAt - arm.xy, along) / max(dot(along, along), 1e-4), 0.0, 1.0);
  return vec2(length(vAt - arm.xy - along * h) - 0.05, h);
}
vec4 droidCard() {
  float px = max(fwidth(vAt.y), 0.0005);
  vec4 ink = vec4(0.0);
  float k;
  #define LAY(shape, tone) k = clamp(0.5 - (shape) / px, 0.0, 1.0) * (1.0 - ink.a); ink += vec4((tone) * k, k);
  #define DONE if (ink.a > 0.98) return ink;
  const vec3 DARK = vec3(0.016, 0.023, 0.04), STEEL = vec3(0.06, 0.09, 0.145), HAND = vec3(0.24, 0.29, 0.38);
  float far = 1.0 - 0.6 * smoothstep(0.02, 0.07, px);
  if (vVisor.z > 0.0) {
    if (vBulb.w > 0.0) {
      LAY(min(length((vAt - vEyes.xy) * vec2(1.1, 0.9)), length((vAt - vEyes.zw) * vec2(1.1, 0.9))) - 0.046, vec3(0.75, 0.9, 1.0))
      gCardGlow = vec3(0.56, 0.77, 0.9) * k * far;
    }
    LAY(slab(vVisor, 0.04), DARK * vBulb.z)
  }
  LAY(slab(vHead, 0.06), vSkin)
  DONE
  LAY(length(vAt - vBulb.xy) - 0.045, vSkin)
  gCardGlow += vSkin * (0.4 + 1.8 * uPulse) * k * far;
  vec2 arm = limb(vArmL);
  LAY(arm.x, arm.y < 0.42 ? vSkin * 0.8 : arm.y < 0.84 ? STEEL * 1.5 : HAND)
  arm = limb(vArmR);
  LAY(arm.x, arm.y < 0.42 ? vSkin * 0.8 : arm.y < 0.84 ? STEEL * 1.5 : HAND)
  DONE
  float low = (vAt.y - vChest.y) / vChest.w;
  LAY(slab(vChest, 0.05), low < -0.62 || (vBulb.w > 0.0 && abs(low) < 0.55 && abs(vAt.x - vChest.x) < 0.085) ? DARK : vSkin * 0.72)
  DONE
  LAY(slab(vLegL, 0.02), vAt.y > vLegL.y + 0.08 ? vSkin * 0.6 : STEEL)
  LAY(slab(vLegR, 0.02), vAt.y > vLegR.y + 0.08 ? vSkin * 0.6 : STEEL)
  return ink;
}`;

/** `uniforms` are the crowd's own, so a card dances the step its droid would. */
export function cardMaterial(uniforms: Record<string, THREE.IUniform>, pose: string): THREE.MeshLambertMaterial {
  const material = new THREE.MeshLambertMaterial({ alphaToCoverage: true, side: THREE.DoubleSide, forceSinglePass: true });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
${VARYINGS}
${pose}
${LAYOUT}`,
      )
      .replace(
        '#include <beginnormal_vertex>',
        /* glsl */ `vec3 unused = vec3(0.0, 1.0, 0.0);
vec3 stand = pose(vec3(0.0), unused, 0.0, int(aWho + 0.5));
vec3 toEye1 = normalize(uEye - stand);
vec3 up1 = vec3(-sin(leanAt(gFeet.x)), cos(leanAt(gFeet.x)), 0.0);
vec3 right1 = normalize(cross(up1, toEye1) + vec3(1e-5, 0.0, 0.0));
vec3 tall = cross(toEye1, right1);
float steep = clamp(dot(up1, toEye1), -1.0, 1.0);
float turned = atan(toEye1.x, toEye1.z) - gYaw;
vec4 turn1 = vec4(cos(turned), -sin(turned), sqrt(1.0 - steep * steep), max(0.0, steep));
#ifdef LAWN
// Lying down they are seen from the front by the sky, on a card laid on the grass and tipped up a little for whoever looks across it.
float flat1 = step(0.5, gLie);
if (flat1 > 0.5) {
  vec3 above = normalize(vec3(0.0, 1.0, 0.0) + toEye1 * 0.45);
  right1 = normalize(cross(ry(gYaw) * vec3(0.0, 0.0, -1.0), above));
  tall = cross(above, right1);
  stand = onLand(gFeet) + vec3(0.0, 0.17, 0.0) - tall * 0.68 * gSize;
  turn1 = vec4(1.0, 0.0, 1.0, 0.0);
}
#endif
bool facing1 = turn1.x > 0.05;
vHead = cardBox(turn1, vec3(0.0, 1.13, 0.0), vec3(0.245, 0.135, 0.145));
vVisor = facing1 ? cardBox(turn1, vec3(0.0, 1.107, 0.146), vec3(0.18, 0.1, 0.004)) : cardBox(turn1, vec3(0.0, 1.1, -0.15), vec3(0.15, 0.09, 0.004));
vChest = cardBox(turn1, vec3(0.0, 0.82, 0.0), vec3(0.19, 0.18, 0.15));
vLegL = cardBox(turn1, vec3(-0.118, 0.38, 0.02), vec3(0.058, 0.31, 0.065));
vLegR = cardBox(turn1, vec3(0.118, 0.38, 0.02), vec3(0.058, 0.31, 0.065));
vArmL = cardArm(turn1, -1.0, gRaise.x);
vArmR = cardArm(turn1, 1.0, gRaise.y);
vEyes = vec4(cardSpot(turn1, vec3(-0.084, 1.107, 0.15)), cardSpot(turn1, vec3(0.084, 1.107, 0.15)));
vBulb = vec4(cardSpot(turn1, vec3(0.0, 1.35, 0.0)), facing1 ? 1.0 : 1.6, facing1 ? 1.0 : 0.0);
vSkin = gColor;
// No wider or taller than this droid needs: most of a card's cost is the pixels round the edge.
vec4 arms1 = vec4(vArmL.xz, vArmR.xz);
float left1 = min(min(min(arms1.x, arms1.y), min(arms1.z, arms1.w)) - 0.07, vHead.x - vHead.z - 0.02);
float right2 = max(max(max(arms1.x, arms1.y), max(arms1.z, arms1.w)) + 0.07, vHead.x + vHead.z + 0.02);
float top1 = max(vBulb.y, max(vArmL.w, vArmR.w)) + 0.07;
vAt = vec2(mix(left1, right2, position.x + 0.5), mix(min(vLegL.y - vLegL.w, vLegR.y - vLegR.w) - 0.02, max(top1, vHead.y + vHead.w), position.y + 0.5));
vDeep = mix(0.5, 1.0, smoothstep(0.1, 1.05, vAt.y));
#ifdef LAWN
vDeep = mix(vDeep, 0.95, flat1);
#endif
vec3 objectNormal = normalize(toEye1 * 0.55 + up1 * 0.6 + right1 * position.x);
vec3 card = stand + (right1 * vAt.x + tall * vAt.y) * gSize;
vStage = normalize((viewMatrix * modelMatrix * vec4(uCenter + vec3(0.0, 6.0, 0.0), 1.0)).xyz - (modelViewMatrix * vec4(card, 1.0)).xyz);`,
      )
      .replace('#include <begin_vertex>', 'vec3 transformed = card;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nif (gShow < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvec3 gCardGlow;\n${PICTURE}`)
      .replace('#include <color_fragment>', 'vec4 ink = droidCard();\nif (ink.a < 0.3) discard;\nink.rgb /= ink.a;\ndiffuseColor = vec4(ink.rgb * vDeep, ink.a);')
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `float lit = max(0.0, dot(normalize(vNormal), normalize(vStage)));
totalEmissiveRadiance += gCardGlow + uGlow * vDeep * (ink.rgb * lit * 0.8 + 0.06);`,
      );
  };
  return material;
}
