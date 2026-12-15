import * as THREE from 'three';
import { BALCONY_DOOR, FLOOR, GLASS_ROOM, GLASS_ROOM_TABLE, WALL_HEIGHT, WINDOWS } from '../../../shared/layout';

const width = FLOOR.maxX - FLOOR.minX;
const depth = FLOOR.maxZ - FLOOR.minZ;
const origin = new THREE.Vector3(FLOOR.minX, 0, FLOOR.minZ);
const span = new THREE.Vector3(width, WALL_HEIGHT, depth);
const shadowSize = new THREE.Vector2(2048, 1536);
const skew = new THREE.Vector2(0.34, -0.24);
const clipHeight = GLASS_ROOM.height - 0.1;

export const roomUniforms = {
  roomOrigin: { value: origin },
  roomSpan: { value: span },
  roomVolume: { value: null as THREE.Data3DTexture | null },
  roomDepth: { value: null as THREE.DepthTexture | null },
  roomSkew: { value: skew },
};

// Keep electric light and window light separate so the overhead dimmer needn't rebuild the volume.
function lightVolume(scene: THREE.Scene) {
  const fixtures: { x: number; y: number; z: number; bar: boolean }[] = [{ x: GLASS_ROOM_TABLE.x, y: GLASS_ROOM.height, z: GLASS_ROOM_TABLE.z, bar: true }];
  scene.traverseVisible((node) => {
    if (node.name !== 'led-bar-housing' && node.name !== 'high-bay-lamp') return;
    const { x, y, z } = new THREE.Vector3().setFromMatrixPosition(node.matrixWorld);
    fixtures.push({ x, y, z, bar: node.name === 'led-bar-housing' });
  });
  const nx = 128;
  const ny = 24;
  const nz = 96;
  const data = new Uint8Array(nx * ny * nz * 4);
  const windows = [...WINDOWS, BALCONY_DOOR];
  let offset = 0;
  for (let k = 0; k < nz; k++) {
    const z = origin.z + ((k + 0.5) * depth) / nz;
    for (let j = 0; j < ny; j++) {
      const y = ((j + 0.5) * WALL_HEIGHT) / ny;
      for (let i = 0; i < nx; i++) {
        const x = origin.x + ((i + 0.5) * width) / nx;
        let power = 0;
        let dx = 0;
        let dz = 0;
        for (const lamp of fixtures) {
          const dy = lamp.y - y;
          if (dy < -0.4) continue;
          const u = (lamp.x - x) * (lamp.bar ? 0.68 : 1);
          const v = lamp.z - z;
          const r2 = u * u + v * v;
          const spread = 1.5 + 0.55 * dy;
          if (r2 >= spread * spread * 3) continue;
          const cone = 1 - r2 / (spread * spread * 3);
          const flux = (lamp.bar ? 0.48 : 0.95) * cone ** 3 * Math.min(1, dy + 0.4);
          power += flux;
          dx += u * flux;
          dz += v * flux;
        }
        let sky = 0;
        for (const w of windows) {
          const dist = w.wall === 'south' ? FLOOR.maxZ - z : w.wall === 'west' ? x - FLOOR.minX : FLOOR.maxX - x;
          if (dist > 6) continue;
          const u = (w.wall === 'south' ? x : z) - w.u - 0.32 * dist;
          const v = y + 0.72 * dist;
          const edge = Math.min(w.width * 0.5 - Math.abs(u), v - w.y0, w.y1 - v);
          sky += THREE.MathUtils.smoothstep(edge, -0.38, 0.32) * (1 - dist / 6);
        }
        const norm = Math.sqrt(dx * dx + dz * dz + 2.25 * power * power + 0.001);
        data[offset++] = Math.min(255, power * 255);
        data[offset++] = Math.min(255, sky * 255);
        data[offset++] = 128 + (127 * dx) / norm;
        data[offset++] = 128 + (127 * dz) / norm;
      }
    }
  }
  const texture = new THREE.Data3DTexture(data, nx, ny, nz);
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

// A sheared top view keeps the clipping planes horizontal: no ceiling, upstairs floor or street
// can shadow the work area. Only frozen solids participate, never workers or moving furniture.
export function bakeRoomLight(renderer: Pick<THREE.WebGLRenderer, 'render' | 'setRenderTarget'>, world: THREE.Scene) {
  world.updateMatrixWorld(true);
  const casters = new THREE.Scene();
  const material = new THREE.ShaderMaterial({
    uniforms: roomUniforms,
    side: THREE.DoubleSide,
    colorWrite: false,
    vertexShader: /* glsl */ `
      uniform vec3 roomOrigin, roomSpan;
      uniform vec2 roomSkew;
      void main() {
        vec3 p = (modelMatrix * vec4(position, 1.0)).xyz - roomOrigin;
        vec2 uv = (p.xz + roomSkew * p.y) / roomSpan.xz;
        gl_Position = vec4(uv * 2.0 - 1.0, 1.0 - 2.0 * p.y / ${clipHeight.toFixed(3)}, 1.0);
      }`,
    fragmentShader: 'void main() { gl_FragColor = vec4(0.0); }',
  });
  world.traverseVisible((node) => {
    if (!(node instanceof THREE.Mesh) || node.matrixAutoUpdate || node.parent?.matrixAutoUpdate || node instanceof THREE.InstancedMesh) return;
    if (!(node.material instanceof THREE.MeshToonMaterial) || node.material.transparent || node.material.userData.wallContact) return;
    const proxy = new THREE.Mesh(node.geometry, material);
    proxy.matrix.copy(node.matrixWorld);
    proxy.matrixAutoUpdate = false;
    proxy.frustumCulled = false;
    casters.add(proxy);
  });
  const depthTexture = new THREE.DepthTexture(shadowSize.x, shadowSize.y);
  depthTexture.minFilter = depthTexture.magFilter = THREE.LinearFilter;
  depthTexture.compareFunction = THREE.LessEqualCompare;
  const target = new THREE.WebGLRenderTarget(shadowSize.x, shadowSize.y, { depthTexture, format: THREE.RedFormat });
  try {
    renderer.setRenderTarget(target);
    renderer.render(casters, new THREE.OrthographicCamera());
    roomUniforms.roomDepth.value = depthTexture;
    roomUniforms.roomVolume.value = lightVolume(world);
  } finally {
    renderer.setRenderTarget(null);
    material.dispose();
  }
}

export const ROOM_PARS = /* glsl */ `
#if defined(TOON) && defined(USE_FOG)
uniform vec3 roomOrigin, roomSpan;
uniform vec2 roomSkew;
uniform highp sampler3D roomVolume;
uniform highp sampler2DShadow roomDepth;
float roomVisibility(vec3 p, vec3 n) {
  if (p.y > ${clipHeight.toFixed(3)}) return 1.0;
  p += n * 0.04;
  vec2 uv = (p.xz + roomSkew * p.y) / roomSpan.xz;
  if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return 1.0;
  float z = 1.0 - (p.y + 0.018) / ${clipHeight.toFixed(3)};
  vec2 d = vec2(1.3, 0.65) / vec2(${shadowSize.x}.0, ${shadowSize.y}.0);
  return 0.25 * (texture(roomDepth, vec3(uv + d, z)) + texture(roomDepth, vec3(uv - d, z))
    + texture(roomDepth, vec3(uv + vec2(-d.y,d.x), z)) + texture(roomDepth, vec3(uv + vec2(d.y,-d.x), z)));
}
#endif
`;
export const ROOM_LIGHT = /* glsl */ `
#if defined(TOON) && defined(USE_FOG)
if (skyIndoor > 0.0) {
  vec3 local = vSkyWorld - roomOrigin;
  vec4 field = texture(roomVolume, local / roomSpan);
  vec2 dir = field.ba * 2.0 - 1.0;
  float incidence = max(0.0, dot(skyN.xz, dir) + skyN.y * sqrt(max(0.0, 1.0 - dot(dir,dir))));
  float visibility = roomVisibility(local, skyN);
  vec3 pool = skyOffice * vec3(6.6, 4.95, 2.7) * field.r * (0.24 + 0.76 * incidence);
  vec3 windowLight = vec3(0.12, 0.29, 0.61) * field.g * (0.5 + 0.5 * skyN.y);
  vec3 fill = skyOffice * vec3(1.12, 1.28, 1.52) * (0.65 + 0.35 * skyN.y);
  skyLight += skyIndoor * (rmFill * fill + (rmFill * pool + windowLight) * (0.12 + 0.88 * visibility));
  reflectedLight.directDiffuse *= 0.35 + 0.65 * visibility;
}
if (skyIndoor < 1.0) {
  vec3 skylight = vec3(0.12, 0.21, 0.39) * (0.55 + 0.45 * skyN.y);
  vec2 edge = min(vSkyWorld.xz - roomOrigin.xz, roomOrigin.xz + roomSpan.xz - vSkyWorld.xz);
  float edgeDist = min(edge.x, edge.y);
  float falloff = 1.0 - smoothstep(0.0, 1.55, length(vec2(edgeDist, vSkyWorld.y - 0.38)));
  skylight += vec3(1.7,0.65,0.19) * falloff * (1.0 - skyInside) * max(0.0, skyN.y);
  skyLight += (1.0 - skyIndoor) * (1.0 - skyGar) * skylight;
}
#endif
`;
