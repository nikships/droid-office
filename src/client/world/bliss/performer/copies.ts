import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { blendTree } from '../../concert/performer/pose';
import { timeOfBeat } from '../score';
import { GLASS, PLACE, skyUniforms } from './globe';
import { CANDY_LIGHT, REST, REST_AT } from './materials';
import { STAGED, type Move } from './moves';
import { GLOBE, hire, skeletonOf } from './rig';

export type Copy = {
  matrix: THREE.Matrix4;
  /** One of the moves the copies were built with. */
  move: Move;
  /** Where in the move this copy is, in beats. Hold it still for a frozen copy; offset it for a canon. */
  beat: number;
  /** Multiplies the plastic. White leaves it tangerine. */
  tint?: THREE.Color;
  /** The time of day in this copy's globe: 0 noon, 1 night. */
  night?: number;
  /** Turns the place inside the globe about its axis, in radians, so that neighbours do not show the same view. */
  turn?: number;
  /** Turns the head on top of the move, in radians: `yaw` to its own left, `pitch` up. */
  yaw?: number;
  pitch?: number;
};
export type Copies = {
  mesh: THREE.InstancedMesh;
  /** Pose copy `i`. Call `commit` once after all of them. */
  set(i: number, copy: Copy): void;
  /** Draw the first `count` copies as they were set. `clock` moves the clouds and the fans. */
  commit(count: number, clock: number, room?: number): void;
  dispose(): void;
};

/** Every move in the bank is a loop this long, sampled this often. */
const LOOP = 16;
const PER_BEAT = 8;
const FRAMES = LOOP * PER_BEAT;
const KINDS = ['shell', 'silver', 'rubber', 'globe', 'lamp'] as const;

/**
 * Many headliners in one draw call: 8,000 triangles each, opaque, posed from a bank of baked frames.
 * Cheap enough for a hundred. From closer than about two metres use the real one.
 */
export async function buildCopies(count: number, moves: readonly Move[]): Promise<Copies> {
  const [cast, release] = await hire();
  const parts: THREE.BufferGeometry[] = [];
  cast.lite.traverse((node) => {
    if (!(node instanceof THREE.SkinnedMesh)) return;
    const kind = KINDS.indexOf(node.name as (typeof KINDS)[number]);
    const from = node.geometry as THREE.BufferGeometry;
    const plain = new THREE.BufferGeometry();
    const n = from.attributes.position.count;
    // The pieces are quantised differently, and only plain floats merge.
    const floats = (name: string, size: number, fallback: number) => {
      const out = new Float32Array(n * size).fill(fallback);
      const at = from.attributes[name];
      if (at) for (let i = 0; i < n; i++) for (let c = 0; c < size; c++) out[i * size + c] = at.getComponent(i, c);
      return new THREE.BufferAttribute(out, size);
    };
    plain.setAttribute('position', floats('position', 3, 0));
    plain.setAttribute('normal', floats('normal', 3, 0));
    plain.setAttribute('color', floats('color', 3, 1));
    plain.setAttribute('boneIndex', floats('skinIndex', 4, 0));
    plain.setAttribute('boneWeight', floats('skinWeight', 4, 0));
    plain.setAttribute('kind', new THREE.BufferAttribute(new Float32Array(n).fill(kind), 1));
    plain.setIndex(from.index!.clone());
    parts.push(plain);
  });
  const geometry = mergeGeometries(parts);
  for (const part of parts) part.dispose();

  const rig = skeletonOf(cast);
  const order = rig.parts[0].skeleton.bones.map((bone) => rig.bone(bone.name));
  const rest = order.map((bone) => rig.at(bone.name));
  const width = order.length * 3;
  const bank = new Float32Array(width * FRAMES * moves.length * 4);
  const matrix = new THREE.Matrix4();
  // Start the loop on a phrase so that sixteen-beat moves join up by themselves.
  const from = 16;
  moves.forEach((move, m) => {
    for (let f = 0; f < FRAMES; f++) {
      const at = (beat: number) => STAGED[move]({ time: timeOfBeat(beat), beat, energy: 1, soft: false });
      const beat = from + f / PER_BEAT;
      let pose = at(beat);
      // Moves with a slower swing of their own cross-fade over the last beat into the frames before the first.
      const joining = (f - (FRAMES - PER_BEAT)) / PER_BEAT;
      if (joining > 0) {
        const early = at(beat - LOOP);
        early.yaw += Math.PI * 2 * Math.round((pose.yaw - early.yaw) / (Math.PI * 2));
        pose = blendTree(pose, early, joining);
      }
      rig.apply(pose, pose, pose);
      rig.body.updateMatrixWorld(true);
      order.forEach((bone, b) => {
        matrix.copy(bone.matrixWorld).multiply(new THREE.Matrix4().makeTranslation(-rest[b].x, -rest[b].y, -rest[b].z));
        const e = matrix.elements;
        for (let row = 0; row < 3; row++) bank.set([e[row], e[4 + row], e[8 + row], e[12 + row]], ((m * FRAMES + f) * width + b * 3 + row) * 4);
      });
    }
  });
  rig.dispose();
  const bones = new THREE.DataTexture(bank, width, FRAMES * moves.length, THREE.RGBAFormat, THREE.FloatType);
  bones.needsUpdate = true;

  // Row of the bank, its neighbour's share, night, and the turn of the place in the globe.
  const state = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('copyState', state);
  const gaze = new THREE.InstancedBufferAttribute(new Float32Array(count * 2), 2).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('copyGaze', gaze);
  const sky = skyUniforms();
  const head = order.findIndex((bone) => bone.name === 'head');
  const uniforms = { ...sky, grain: { value: cast.finish.grain }, bones: { value: bones }, candyDeep: { value: new THREE.Color('#ff7410') }, thin: { value: 0.3 }, room: { value: 1 } };
  const material = new THREE.MeshPhysicalMaterial({ vertexColors: true, envMap: cast.finish.envMap, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 0.5, specularIntensity: 0.7 });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        REST[0],
        /* glsl */ `#include <common>
        attribute vec4 boneIndex, boneWeight, copyState;
        attribute vec2 copyGaze;
        attribute float kind;
        uniform sampler2D bones;
        flat varying float vKind;
        varying float vNight;
        varying vec3 vRest, vGlobe, vGlobeEye;
        mat4 copyBone(int b, int row) {
          vec4 x = texelFetch(bones, ivec2(b * 3, row), 0), y = texelFetch(bones, ivec2(b * 3 + 1, row), 0), z = texelFetch(bones, ivec2(b * 3 + 2, row), 0);
          return mat4(x.x, y.x, z.x, 0.0, x.y, y.y, z.y, 0.0, x.z, y.z, z.z, 0.0, x.w, y.w, z.w, 1.0);
        }
        // Turns the head about the top of the neck.
        mat4 copyNod(int row) {
          vec3 neck = (copyBone(${head}, row) * vec4(${rest[head]
            .toArray()
            .map((n) => n.toFixed(4))
            .join(', ')}, 1.0)).xyz;
          float cy = cos(copyGaze.x), sy = sin(copyGaze.x), cp = cos(copyGaze.y), sp = sin(copyGaze.y);
          mat3 about = mat3(cy, 0.0, -sy, 0.0, 1.0, 0.0, sy, 0.0, cy) * mat3(1.0, 0.0, 0.0, 0.0, cp, -sp, 0.0, sp, cp);
          return mat4(vec4(about[0], 0.0), vec4(about[1], 0.0), vec4(about[2], 0.0), vec4(neck - about * neck, 1.0));
        }
        mat4 copyPose(int row) {
          mat4 m = copyBone(int(boneIndex.x), row) * boneWeight.x;
          if (boneWeight.y > 0.0) m += copyBone(int(boneIndex.y), row) * boneWeight.y;
          if (boneWeight.z > 0.0) m += copyBone(int(boneIndex.z), row) * boneWeight.z;
          return m;
        }`,
      )
      .replace('#include <color_vertex>', 'vColor = vec4(color * (kind == 0.0 ? instanceColor : vec3(1.0)), 1.0);')
      .replace(
        '#include <beginnormal_vertex>',
        /* glsl */ `
        int row = int(copyState.x);
        int next = row - row % ${FRAMES} + (row + 1) % ${FRAMES};
        mat4 posed = copyPose(row) * (1.0 - copyState.y) + copyPose(next) * copyState.y;
        float skullShare = dot(vec3(equal(ivec3(boneIndex.xyz), ivec3(${head}))), boneWeight.xyz);
        if (skullShare > 0.0) posed = (copyNod(row) * skullShare + mat4(1.0) * (1.0 - skullShare)) * posed;
        vec3 objectNormal = mat3(posed) * normal;`,
      )
      .replace(
        REST_AT[0],
        /* glsl */ `
        vec3 transformed = (posed * vec4(position, 1.0)).xyz;
        vRest = position;
        vKind = kind;
        vNight = copyState.z;
        vGlobe = (position - vec3(0.0, ${GLOBE.at.y}, 0.0)) / ${GLOBE.radius};
        if (kind == 3.0) {
          mat4 skull = modelMatrix * instanceMatrix * copyNod(row) * copyBone(${head}, row);
          vGlobeEye = ((inverse(skull) * vec4(cameraPosition, 1.0)).xyz - vec3(0.0, ${GLOBE.at.y}, 0.0)) / ${GLOBE.radius};
          float c = cos(copyState.w), s = sin(copyState.w);
          vGlobe.xz = mat2(c, -s, s, c) * vGlobe.xz;
          vGlobeEye.xz = mat2(c, -s, s, c) * vGlobeEye.xz;
        } else vGlobeEye = vec3(0.0);`,
      );
    shader.fragmentShader = shader.fragmentShader
      // Each copy keeps its own hours.
      .replace(
        '#include <common>',
        `#include <common>\nflat varying float vKind;\nvarying float vNight;\nvarying vec3 vRest, vGlobe, vGlobeEye;\nuniform float room;\n${PLACE.replace('uniform float clock, storm, night,', '#define night vNight\nuniform float clock, storm,')}`,
      )
      .replace('#include <lights_physical_pars_fragment>', CANDY_LIGHT.replace('through * thin', 'through * thin * step(vKind, 0.5)'))
      .replace(
        '#include <color_fragment>',
        /* glsl */ `
        diffuseColor.rgb *= vColor.rgb;
        bool isShell = vKind == 0.0, isGlobe = vKind == 3.0;
        if (isGlobe) diffuseColor.rgb = vec3(0.0);
        if (vKind == 2.0) diffuseColor.rgb *= 0.72;`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vKind == 1.0 ? 0.32 : vKind == 2.0 ? 0.62 : isGlobe ? 0.03 : 0.25;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vKind == 1.0 ? 1.0 : 0.0;')
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `
        if (isGlobe) { ${GLASS} }
        if (vKind == 4.0) totalEmissiveRadiance += vec3(0.9, 1.0, 0.9);`,
      )
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `
        if (isShell) {
          float edge = 1.0 - saturate(dot(normal, normalize(vViewPosition)));
          float pitch = vRest.y / 0.021;
          float rib = mix(smoothstep(0.35, 0.95, 0.5 + 0.5 * cos(6.2831853 * pitch)), 0.4, smoothstep(0.25, 0.6, fwidth(pitch)));
          // Stands in for the hollow body: darker straight on, lit where the plastic turns edge on.
          outgoingLight = mix(outgoingLight, totalDiffuse, smoothstep(0.25, 0.85, edge) * 0.7) * (0.66 + 0.16 * rib + 0.2 * edge);
          outgoingLight += diffuseColor.rgb * vec3(1.0, 0.45, 0.2) * (0.02 + 0.06 * edge) * room;
        }
        #include <opaque_fragment>`,
      );
  };
  material.customProgramCacheKey = () => 'bliss-copies';
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(count * 3).fill(1), 3).setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.count = 0;

  return {
    mesh,
    set(i, { matrix: place, move, beat, tint, night = 0, turn = 0, yaw = 0, pitch = 0 }) {
      const m = moves.indexOf(move);
      if (m < 0) throw new Error(`These copies were not built with "${move}"`);
      const f = ((((beat - from) % LOOP) + LOOP) % LOOP) * PER_BEAT;
      const row = Math.min(FRAMES - 1, Math.floor(f));
      mesh.setMatrixAt(i, place);
      state.setXYZW(i, m * FRAMES + row, f - row, night, turn);
      gaze.setXY(i, yaw, pitch);
      if (tint) mesh.setColorAt(i, tint);
      else mesh.instanceColor!.setXYZ(i, 1, 1, 1);
    },
    commit(shown, clock, room = 1) {
      mesh.count = Math.min(count, shown);
      state.needsUpdate = gaze.needsUpdate = mesh.instanceMatrix.needsUpdate = mesh.instanceColor!.needsUpdate = true;
      sky.clock.value = clock;
      sky.sun.value = 0.7;
      uniforms.room.value = room;
      sky.shine.value = 0.35 + 0.65 * room;
      material.envMapIntensity = 0.5 * room;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      bones.dispose();
      mesh.dispose();
      release();
    },
  };
}
