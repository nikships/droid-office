import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { FLOOR } from '../../../../shared/layout';
import type { OfficeSet } from '../../concert/office/set';
import { breathe } from '../../concert/turns';
import type { Solid } from '../../concert/venue';
import { toonUnique } from '../../toon';
import { seeded } from '../colony/survey';
import { type Block, BREAK, carried, broken, ISLANDS, moved, NEXT, type Piece, pieceAt, PIECES, type Swing } from './plan';
import { isJukebox } from './places';

type Rest = { x: number; z: number };
const flatten = (geometry: THREE.BufferGeometry, color: THREE.Color): THREE.BufferGeometry => {
  const made = geometry.index ? geometry.toNonIndexed() : geometry.clone();
  for (const name of Object.keys(made.attributes)) if (name !== 'position' && name !== 'normal') made.deleteAttribute(name);
  const { count } = made.attributes.position;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) color.toArray(colors, i * 3);
  return made.setAttribute('color', new THREE.BufferAttribute(colors, 3));
};

/** One flat thing on the floor, cut along the tiles into a geometry for each piece it lies on. */
function carve(mesh: THREE.Mesh): Map<number, THREE.BufferGeometry> {
  const source = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
  const names = Object.keys(source.attributes);
  const at = source.getAttribute('position');
  const turn = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
  const found = new Map<number, number[][]>();
  const corners = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const v = new THREE.Vector3();
  type Share = [a: number, b: number, c: number];
  /** Keeps the part of a triangle on one side of a line across x or z. */
  const cut = (shape: Share[], axis: 'x' | 'z', line: number, sign: 1 | -1): Share[] => {
    const out: Share[] = [];
    const side = (s: Share) => sign * (s[0] * corners[0][axis] + s[1] * corners[1][axis] + s[2] * corners[2][axis] - line);
    for (const [i, a] of shape.entries()) {
      const b = shape[(i + 1) % shape.length];
      const [da, db] = [side(a), side(b)];
      if (da >= 0) out.push(a);
      if (da * db < 0) {
        const k = da / (da - db);
        out.push([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]);
      }
    }
    return out;
  };
  for (let i = 0; i < at.count; i += 3) {
    for (const [k, corner] of corners.entries()) corner.fromBufferAttribute(at, i + k).applyMatrix4(mesh.matrixWorld);
    const [x0, x1] = [Math.max(FLOOR.minX, Math.floor(Math.min(...corners.map((c) => c.x)))), Math.min(FLOOR.maxX, Math.ceil(Math.max(...corners.map((c) => c.x))))];
    const [z0, z1] = [Math.max(FLOOR.minZ, Math.floor(Math.min(...corners.map((c) => c.z)))), Math.min(FLOOR.maxZ, Math.ceil(Math.max(...corners.map((c) => c.z))))];
    for (let x = x0; x < x1; x++) {
      const strip = cut(
        cut(
          [
            [1, 0, 0],
            [0, 1, 0],
            [0, 0, 1],
          ],
          'x',
          x,
          1,
        ),
        'x',
        x + 1,
        -1,
      );
      if (strip.length < 3) continue;
      for (let z = z0; z < z1; z++) {
        const shape = cut(cut(strip, 'z', z, 1), 'z', z + 1, -1);
        if (shape.length < 3) continue;
        const piece = pieceAt(x, z);
        const data = found.get(piece) ?? names.map(() => []);
        found.set(piece, data);
        for (let n = 2; n < shape.length; n++)
          for (const share of [shape[0], shape[n - 1], shape[n]])
            for (const [j, name] of names.entries()) {
              const attribute = source.getAttribute(name);
              const blend = (c: number) => share[0] * attribute.getComponent(i, c) + share[1] * attribute.getComponent(i + 1, c) + share[2] * attribute.getComponent(i + 2, c);
              if (name === 'position') data[j].push(...v.set(blend(0), blend(1), blend(2)).applyMatrix4(mesh.matrixWorld).toArray());
              else if (name === 'normal') data[j].push(...v.set(blend(0), blend(1), blend(2)).applyMatrix3(turn).normalize().toArray());
              else for (let c = 0; c < attribute.itemSize; c++) data[j].push(blend(c));
            }
      }
    }
  }
  if (source !== mesh.geometry) source.dispose();
  return new Map(
    [...found].map(([piece, data]) => {
      const geometry = new THREE.BufferGeometry();
      for (const [j, name] of names.entries()) geometry.setAttribute(name, new THREE.Float32BufferAttribute(data[j], source.getAttribute(name).itemSize));
      return [piece, geometry];
    }),
  );
}

const TONE = { screed: new THREE.Color('#b9b0a2'), concrete: new THREE.Color('#8d8378'), deep: new THREE.Color('#5a4d49'), steel: new THREE.Color('#8a4a2c') } as const;
const PIPES = ['#c8551f', '#2f7d78', '#c9a24a', '#5b6f8c'].map((c) => new THREE.Color(c));
const WIRES = ['#ee6018', '#26262a', '#3f6fae', '#d9d2c4'].map((c) => new THREE.Color(c));
type Edge = { ax: number; az: number; bx: number; bz: number; nx: number; nz: number };

/** What was under the floor all along: screed, concrete torn away towards the middle, and the building's pipes and wires. */
function underside(piece: Piece, random: () => number): { body: THREE.BufferGeometry; edges: Edge[] } {
  const mine = new Set(piece.tiles.map(([x, z]) => `${x},${z}`));
  const has = (x: number, z: number) => mine.has(`${x},${z}`);
  const edges: Edge[] = [];
  for (const [x, z] of piece.tiles) {
    if (!has(x, z - 1)) edges.push({ ax: x + 1, az: z, bx: x, bz: z, nx: 0, nz: -1 });
    if (!has(x, z + 1)) edges.push({ ax: x, az: z + 1, bx: x + 1, bz: z + 1, nx: 0, nz: 1 });
    if (!has(x - 1, z)) edges.push({ ax: x, az: z, bx: x, bz: z + 1, nx: -1, nz: 0 });
    if (!has(x + 1, z)) edges.push({ ax: x + 1, az: z + 1, bx: x + 1, bz: z, nx: 1, nz: 0 });
  }
  const rim = (x: number, z: number) => Math.min(...edges.map((e) => Math.hypot(x - THREE.MathUtils.clamp(x, Math.min(e.ax, e.bx), Math.max(e.ax, e.bx)), z - THREE.MathUtils.clamp(z, Math.min(e.az, e.bz), Math.max(e.az, e.bz)))));
  const inward = (x: number, z: number) => {
    const sum = [0, 0];
    for (const e of edges) if ((e.ax === x && e.az === z) || (e.bx === x && e.bz === z)) void ((sum[0] -= e.nx), (sum[1] -= e.nz));
    const long = Math.hypot(...sum) || 1;
    return [sum[0] / long, sum[1] / long];
  };
  // Every corner of the grid is shaken once, so neighbours still meet. Corners in the middle hang lowest.
  const corners = new Map<string, { low: THREE.Vector3; mid: THREE.Vector3; shade: number }>();
  const corner = (x: number, z: number) => {
    const key = `${x},${z}`;
    let found = corners.get(key);
    if (!found) {
      const deep = rim(x, z);
      const [ix, iz] = deep > 0 ? [0, 0] : inward(x, z);
      const pull = 0.1 + random() * 0.26;
      const down = deep > 0 ? 0.62 + deep * (0.42 + random() * 0.5) : 0.42 + random() * 0.2;
      found = {
        low: new THREE.Vector3(x + ix * pull + (random() - 0.5) * 0.3 * Math.min(1, deep), -Math.min(down, 2.3), z + iz * pull + (random() - 0.5) * 0.3 * Math.min(1, deep)),
        mid: new THREE.Vector3(x + ix * random() * 0.07, -0.16 - random() * 0.06, z + iz * random() * 0.07),
        shade: random(),
      };
      corners.set(key, found);
    }
    return found;
  };
  const spots: number[] = [];
  const colors: number[] = [];
  const tone = new THREE.Color();
  const tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, color: THREE.Color, shade: number) => {
    for (const p of [a, b, c]) spots.push(p.x, p.y, p.z);
    tone.copy(color).multiplyScalar(0.82 + 0.34 * shade);
    for (let i = 0; i < 3; i++) colors.push(tone.r, tone.g, tone.b);
  };
  const p = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  for (const [x, z] of piece.tiles) {
    const c = [corner(x, z), corner(x + 1, z), corner(x + 1, z + 1), corner(x, z + 1)];
    const middle = p(x + 0.5, Math.min(...c.map((k) => k.low.y)) - 0.05 - random() * 0.35 * rim(x + 0.5, z + 0.5), z + 0.5);
    for (let i = 0; i < 4; i++)
      tri(
        c[i].low,
        c[(i + 1) % 4].low,
        middle,
        tone
          .copy(TONE.concrete)
          .lerp(TONE.deep, Math.min(1, -middle.y / 1.8))
          .clone(),
        random(),
      );
  }
  for (const e of edges) {
    const [a, b] = [corner(e.ax, e.az), corner(e.bx, e.bz)];
    const [ta, tb] = [p(e.ax, -0.012, e.az), p(e.bx, -0.012, e.bz)];
    tri(ta, a.mid, tb, TONE.screed, a.shade);
    tri(tb, a.mid, b.mid, TONE.screed, b.shade);
    tri(a.mid, a.low, b.mid, TONE.concrete, b.shade);
    tri(b.mid, a.low, b.low, TONE.concrete, a.shade);
  }
  const slab = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(spots, 3)).setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  slab.computeVertexNormals();
  const parts = [slab];
  for (const e of edges) {
    if (random() < 0.42) {
      const long = 0.25 + random() * 0.55;
      const rod = new THREE.CylinderGeometry(0.014, 0.014, long, 5).translate(0, long / 2, 0);
      rod.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(p(0, 1, 0), p(e.nx + (random() - 0.5) * 0.6, (random() - 0.6) * 0.8, e.nz + (random() - 0.5) * 0.6).normalize()));
      const k = random();
      parts.push(flatten(rod.translate(e.ax + (e.bx - e.ax) * k - e.nx * 0.15, -0.26, e.az + (e.bz - e.az) * k - e.nz * 0.15), TONE.steel));
    }
    if (random() < 0.2) {
      const k = random();
      const [x, z, drop] = [e.ax + (e.bx - e.ax) * k - e.nx * 0.1, e.az + (e.bz - e.az) * k - e.nz * 0.1, 0.8 + random() * 2.4];
      const line = [0, 0.3, 0.65, 1].map((s) => p(x + e.nx * 0.35 * Math.sin(s * 3) + drop * 0.12 * s * s, -0.25 - drop * s ** 1.4, z + e.nz * 0.35 * Math.sin(s * 3)));
      parts.push(flatten(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(line), 12, 0.022, 5), WIRES[Math.floor(random() * WIRES.length)]));
    }
  }
  if (piece.tiles.length > 7)
    for (let i = 0; i < 1 + piece.tiles.length / 22; i++) {
      const block = piece.blocks[i % piece.blocks.length];
      const long = block.half[0] > block.half[1];
      const reach = Math.max(...block.half) + 0.45;
      const pipe = new THREE.CylinderGeometry(0.11 + random() * 0.1, 0.11 + random() * 0.1, reach * 2, 12);
      if (long) pipe.rotateZ(Math.PI / 2);
      else pipe.rotateX(Math.PI / 2);
      parts.push(flatten(pipe.translate(block.x + (long ? 0 : (random() - 0.5) * block.half[0]), -0.62 - random() * 0.4, block.z + (long ? (random() - 0.5) * block.half[1] : 0)), PIPES[Math.floor(random() * PIPES.length)]));
    }
  const body = mergeGeometries(parts)!;
  for (const part of parts) part.dispose();
  return { body, edges };
}

/** Light out of the joints: a curtain along every edge, brightest where it leaves the floor. */
function curtains(edges: readonly Edge[]): THREE.BufferGeometry {
  const spots: number[] = [];
  for (const e of edges)
    for (const [x, z, up] of [
      [e.ax, e.az, 0],
      [e.bx, e.bz, 0],
      [e.bx, e.bz, 1],
      [e.ax, e.az, 0],
      [e.bx, e.bz, 1],
      [e.ax, e.az, 1],
    ])
      spots.push(x, up, z);
  return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(spots, 3));
}

/** The live office's floor in pieces, each with whatever stands on it. While it is whole the real one is showing. */
export class Islands {
  readonly group = new THREE.Group();
  readonly matrices = ISLANDS.map(() => new THREE.Matrix4());
  private readonly later = ISLANDS.map(() => new THREE.Matrix4());
  private roots: THREE.Group[] = [];
  private readonly movers: { node: THREE.Object3D; piece: number }[] = [];
  /** What the pieces are cut from, and the slab under it. */
  private readonly whole: THREE.Object3D[] = [];
  private readonly blocks: { island: number; block: Block & { top: number; bottom: number }; footing?: Solid['footing']; out: Solid }[] = [];
  private readonly back = new THREE.Vector3();
  private readonly havens = new Map<number, Rest>();
  /** The last answer from `solids`, which is wanted several times a frame. */
  private readonly asked = { near: new THREE.Vector3(), reach: -1, out: [] as Solid[] };
  private readonly light: THREE.ShaderMaterial;
  private readonly sheen: THREE.ShaderMaterial;
  private readonly mine: { dispose(): void }[] = [];

  /** `gone` went with the walls. `beyond` is what the floor has to reflect, seen from the middle of it. */
  static async make(set: OfficeSet, gone: readonly THREE.Object3D[], beyond: THREE.CubeTexture, noise: THREE.Texture): Promise<Islands> {
    const islands = new Islands(set, beyond, noise);
    await islands.build(gone);
    return islands;
  }

  private own<T extends { dispose(): void }>(thing: T): T {
    this.mine.push(thing);
    return thing;
  }

  private constructor(
    private readonly set: OfficeSet,
    beyond: THREE.CubeTexture,
    noise: THREE.Texture,
  ) {
    this.light = this.own(
      new THREE.ShaderMaterial({
        uniforms: { power: { value: 0 }, high: { value: 1 }, from: { value: new THREE.Vector2() }, reach: { value: 0 }, time: { value: 0 }, noiseMap: { value: noise } },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        // The brightest curtain wins. Added up, a floor's worth of them would be white, and only the pill is white.
        blending: THREE.CustomBlending,
        blendEquation: THREE.MaxEquation,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneFactor,
        vertexShader: /* glsl */ `
          uniform sampler2D noiseMap;
          uniform vec2 from;
          uniform float reach, high, time;
          varying float vUp, vHot;
          void main() {
            float n = textureLod(noiseMap, position.xz * 0.043 + time * 0.03, 0.0).g;
            float far = distance(position.xz, from);
            vHot = smoothstep(0.0, 2.2, reach - far) * (0.5 + n) * (1.0 + 2.5 * exp(-abs(reach - far)));
            vUp = position.y;
            vec3 p = vec3(position.x, position.y * high * (0.3 + 1.5 * n) - 0.05, position.z);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          uniform float power;
          varying float vUp, vHot;
          void main() {
            float k = 1.0 - vUp;
            gl_FragColor = vec4(mix(vec3(1.0, 0.36, 0.07), vec3(1.0, 0.62, 0.22), k * k) * (k * k * k * power * min(vHot, 2.2)), 1.0);
          }`,
      }),
    );
    this.sheen = this.own(
      new THREE.ShaderMaterial({
        uniforms: { map: { value: beyond }, noiseMap: { value: noise }, power: { value: 0 }, gone: { value: 0 }, clouded: { value: 0 }, wet: { value: 0 }, over: { value: new THREE.Matrix4() } },
        transparent: true,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
        vertexShader: /* glsl */ `
          varying vec3 vWorld, vN;
          varying vec2 vTile;
          void main() {
            vTile = position.xz;
            vec4 w = modelMatrix * vec4(position, 1.0);
            vWorld = w.xyz;
            vN = normalize(mat3(modelMatrix) * vec3(0.0, 1.0, 0.0));
            gl_Position = projectionMatrix * viewMatrix * w;
          }`,
        fragmentShader: /* glsl */ `
          uniform samplerCube map;
          uniform sampler2D noiseMap;
          uniform float power, gone, clouded, wet;
          uniform mat4 over;
          varying vec3 vWorld, vN;
          varying vec2 vTile;
          void main() {
            vec3 away = normalize(vWorld - cameraPosition);
            vec4 worn = texture2D(noiseMap, vTile * 0.13);
            vec3 n = normalize(vN + 0.012 * vec3(worn.r - 0.5, 0.0, worn.g - 0.5));
            vec3 r = reflect(away, n);
            float edge = 1.0 - clamp(dot(n, -away), 0.0, 1.0);
            float f = (0.045 + 0.62 * edge * edge * edge * edge * edge) * (0.7 + 0.6 * worn.b);
            // The joints are matt.
            vec2 joint = abs(fract(vTile + 0.5) - 0.5);
            f *= smoothstep(0.004, 0.012, min(joint.x, joint.y)) * power;
            // What came over the bow lies in the hollows, and draws off from the edges in.
            vec4 hollow = texture2D(noiseMap, vTile * 0.071 + 0.4);
            float pool = smoothstep(1.02 - wet, 1.1 - wet, hollow.r * 0.8 + hollow.b * 0.3 + 0.12) * step(0.001, wet);
            f = mix(f, 0.16 + 0.7 * edge * edge * edge, pool);
            // The office's west is the way the raft sails, and that is -z out there.
            vec3 c = min(textureLod(map, vec3(-r.z, r.y, r.x), 2.5 + 2.0 * worn.a).rgb, 2.2);
            // Shadows of clouds they pass under run aft across the floor, and the whale's with them.
            vec2 field = vec2(vWorld.x - gone, vWorld.z);
            float shade = smoothstep(0.5, 0.6, texture2D(noiseMap, field * vec2(0.0085, 0.011)).r) * clouded;
            vec3 w = (over * vec4(vWorld + vec3(-0.45, 0.8, 0.3) * 12.0, 1.0)).xyz;
            vec2 b = vec2(w.x / (5.6 * (1.0 - 0.75 * smoothstep(0.0, 18.0, w.z))), w.z / 19.0);
            float fins = (1.0 - smoothstep(0.7, 1.0, length(vec2((abs(w.x) - 9.0) / 6.0, (w.z + 3.0 - abs(w.x) * 0.4) / 2.2)))) + (1.0 - smoothstep(0.7, 1.0, length(vec2(w.x / 7.5, (w.z - 21.0 - abs(w.x) * 0.4) / 2.4))));
            shade = max(shade, clamp(1.0 - smoothstep(0.82, 1.08, length(b)) + fins, 0.0, 1.0) * step(0.001, abs(over[3].w)) * smoothstep(60.0, 20.0, abs(w.y)));
            float dark = max(0.5 * shade * power, 0.16 * pool);
            gl_FragColor = vec4(c * f * (1.0 - 0.6 * shade) + vec3(0.05, 0.02, 0.07) * dark, f + (1.0 - f) * dark);
          }`,
      }),
    );
  }

  private async build(gone: readonly THREE.Object3D[]) {
    const { set } = this;
    const random = seeded(1212);
    const stone = this.own(toonUnique('#ffffff', 'concrete'));
    stone.vertexColors = true;
    stone.side = THREE.DoubleSide;

    set.scene.updateMatrixWorld(true);
    const hidden = new Set(gone);
    const tops = PIECES.map((): THREE.Mesh[] => []);
    const bounds = new THREE.Box3();
    const meshes = (node: THREE.Object3D, into: THREE.Object3D[]) => {
      if (hidden.has(node) || !node.visible || node instanceof THREE.Light) return into;
      if (node instanceof THREE.Mesh || node instanceof THREE.Points || node instanceof THREE.Line || node instanceof THREE.Sprite) into.push(node);
      for (const child of node.children) meshes(child, into);
      return into;
    };
    const place = (node: THREE.Object3D) => {
      if (node instanceof THREE.InstancedMesh) node.computeBoundingBox();
      bounds.setFromObject(node, false);
      return bounds;
    };
    const desks = new Map(set.desks.map((d) => [d.group, d.def]));
    const sort = async (node: THREE.Object3D) => {
      await breathe();
      if (hidden.has(node) || !node.visible || node instanceof THREE.Light) return;
      const def = desks.get(node as THREE.Group);
      if (def) return void this.movers.push({ node, piece: pieceAt(def.x, def.z) });
      const solid = meshes(node, []);
      if (!solid.length) return;
      const spots = solid.map((mesh) => {
        const { min, max } = place(mesh);
        return {
          flat: max.y < 0.06 && max.y - min.y < 0.03 && min.y > -0.05,
          low: max.y < 0.04,
          piece: pieceAt((min.x + max.x) / 2, (min.z + max.z) / 2),
          single: pieceAt(min.x + 0.02, min.z + 0.02) === pieceAt(max.x - 0.02, max.z - 0.02),
        };
      });
      const first = spots[0];
      if (spots.every((s) => s.piece === first.piece && (s.single || !s.flat) && (s.flat || !s.low))) return void this.movers.push({ node, piece: first.piece });
      if (node === solid[0] && node instanceof THREE.Mesh) {
        if (!first.low) return void this.movers.push({ node, piece: first.piece });
        this.whole.push(node);
        if (!first.flat) return;
        for (const [piece, geometry] of carve(node)) {
          const top = new THREE.Mesh(this.own(geometry), node.material);
          top.renderOrder = node.renderOrder;
          tops[piece].push(top);
          if ((node.material as THREE.Material).userData?.floorContact) {
            const gloss = new THREE.Mesh(geometry, this.sheen);
            gloss.renderOrder = 1;
            tops[piece].push(gloss);
          }
        }
        return;
      }
      for (const child of [...node.children]) await sort(child);
    };
    // Somebody may come into the office while it is being cut up.
    for (const child of [...set.room.children]) await sort(child);

    const bodies: THREE.Mesh[][] = [];
    for (const piece of PIECES) {
      await breathe();
      const { body, edges } = underside(piece, random);
      const glow = new THREE.Mesh(this.own(curtains(edges)), this.light);
      glow.renderOrder = 4;
      bodies.push([new THREE.Mesh(this.own(body), stone), glow]);
    }
    this.roots = ISLANDS.map(({ piece, stray }) => {
      const i = PIECES.indexOf(piece);
      const root = new THREE.Group();
      root.matrixAutoUpdate = false;
      root.add(...[...tops[i], ...bodies[i]].filter((mesh) => stray === undefined || mesh.material !== this.light).map((mesh) => (stray === undefined ? mesh : mesh.clone())));
      this.group.add(root);
      return root;
    });

    for (const [island, { piece }] of ISLANDS.entries()) for (const block of piece.blocks) this.blocks.push({ island, block: { ...block, top: 0, bottom: -0.7 }, out: { x: 0, z: 0, top: 0 } });
    for (const { x, z, half, top, bottom, footing } of set.venue.solids ?? []) {
      if (!half || top < 0.05 || Math.abs(x) > FLOOR.maxX || Math.abs(z) > FLOOR.maxZ || half[0] > 6) continue;
      // The wind has had the jukebox by the time the floor is in pieces.
      if (isJukebox({ x, z })) continue;
      this.blocks.push({ island: pieceAt(x, z), block: { x, z, half, top: Math.min(top, 3), bottom: bottom ?? 0 }, footing, out: { x: 0, z: 0, top: 0 } });
    }
    const taken = this.blocks.filter(({ block }) => block.top > 0);
    for (const [i, piece] of PIECES.entries()) {
      const free = piece.tiles
        .map(([x, z]) => ({ x: x + 0.5, z: z + 0.5 }))
        .filter(({ x, z }) => taken.every(({ block }) => Math.abs(x - block.x) > block.half[0] + 0.4 || Math.abs(z - block.z) > block.half[1] + 0.4))
        .sort((a, b) => Math.hypot(a.x - piece.x, a.z - piece.z) - Math.hypot(b.x - piece.x, b.z - piece.z));
      if (free.length && piece.tiles.length > 5) this.havens.set(i, free[0]);
    }
  }

  /**
   * Works out where every piece is. Everything else here goes by the last time this was called. The swing is asked for
   * twice, because feet are carried at the speed between the two.
   */
  sail(time: number, soft: boolean, cracked: Rest, swung: (time: number, soft: boolean) => Swing) {
    this.asked.reach = -1;
    const [swing, next] = [swung(time, soft), swung(time + NEXT, soft)];
    for (const [i, island] of ISLANDS.entries()) {
      moved(island, time, soft, this.matrices[i], cracked, swing);
      moved(island, time + NEXT, soft, this.later[i], cracked, next);
    }
  }

  /** Where the floor under a spot in the office has gone. */
  readonly under = (x: number, z: number) => this.matrices[pieceAt(x, z)];

  /** The nearest piece with room for two feet, as a spot in the office. `under` says where that is now. */
  haven(near: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    let best = Infinity;
    for (const [i, { x, z }] of this.havens) {
      const e = this.matrices[i].elements;
      const away = Math.hypot(e[0] * x + e[8] * z + e[12] - near.x, e[2] * x + e[10] * z + e[14] - near.z);
      if (away < best) [best] = [away, out.set(x, 0, z)];
    }
    return out;
  }

  /** What there is to stand on and bump into within reach of somebody. */
  solids(near: THREE.Vector3, reach: number): Solid[] {
    const { asked } = this;
    if (asked.reach === reach && asked.near.equals(near)) return asked.out;
    const out: Solid[] = [];
    asked.near.copy(near);
    Object.assign(asked, { reach, out });
    for (const { island, block, footing, out: solid } of this.blocks) {
      const e = this.matrices[island].elements;
      const dx = e[0] * block.x + e[8] * block.z + e[12] - near.x;
      const dz = e[2] * block.x + e[10] * block.z + e[14] - near.z;
      const room = reach + block.half[0] + block.half[1];
      if (dx * dx + dz * dz < room * room) out.push(carried(block, this.matrices[island], this.later[island], near, footing, solid));
    }
    return out;
  }

  /** The way to the nearest landing no further off than `reach`, and `inside` its edge. Nothing for anybody already above one. */
  private landing(near: THREE.Vector3, reach: number, inside: number, out: THREE.Vector3): THREE.Vector3 {
    out.set(0, 0, 0);
    let best = reach;
    for (const { block, out: solid } of this.blocks) {
      if (block.top || solid.top > near.y + 0.3 || !solid.yaw) continue;
      const [s, c] = [Math.sin(solid.yaw), Math.cos(solid.yaw)];
      const [dx, dz] = [near.x - solid.x, near.z - solid.z];
      const [x, z] = [dx * c - dz * s, dx * s + dz * c];
      const [ox, oz] = [Math.max(0, Math.abs(x) - block.half[0] + inside) * -Math.sign(x), Math.max(0, Math.abs(z) - block.half[1] + inside) * -Math.sign(z)];
      const away = Math.hypot(ox, oz);
      if (away >= best) continue;
      best = away;
      out.set(ox * c + oz * s, 0, -ox * s + oz * c);
      if (!away) return out;
    }
    return out;
  }

  /** Whoever the deck throws up comes down on it again, though it slides away under them. */
  readonly over = (at: THREE.Vector3) => void at.add(this.landing(at, 0.6, 0.02, this.back).clampLength(0, 0.1));

  /** Which way the nearest landing is for somebody over a gap, in metres a second. */
  draught(near: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    const length = this.landing(near, 3.2, 0.3, out).length();
    return length > 0 ? out.multiplyScalar(Math.min(2.6, length * 3) / length) : out;
  }

  /** Shows the pieces instead of the floor. Call after `sail`, inside the set's guard. */
  show(time: number, cracked: Rest, sky: { gone: number; clouded: number; wet: number; over: THREE.Matrix4 }) {
    const { set, light, sheen } = this;
    const apart = broken(time);
    const since = time - BREAK.cracks;
    light.uniforms.time.value = time;
    sheen.uniforms.gone.value = sky.gone;
    sheen.uniforms.clouded.value = sky.clouded;
    sheen.uniforms.wet.value = sky.wet;
    sheen.uniforms.over.value.copy(sky.over);
    light.uniforms.from.value.set(cracked.x, cracked.z);
    light.uniforms.reach.value = Math.max(0, since) * 34;
    const { smoothstep } = THREE.MathUtils;
    const burst = Math.exp(-Math.max(0, time - BREAK.parts) * 0.9);
    const click = Math.exp(-(((time - BREAK.whole) / 0.16) ** 2));
    light.uniforms.power.value = since < 0 ? 0 : 1.15 * smoothstep(since, 0, 0.35) * burst + 0.12 * (1 - burst) + 0.8 * click;
    light.uniforms.high.value = 0.2 + 0.9 * Math.exp(-(((time - BREAK.parts) / 0.55) ** 2)) + 0.3 * burst + 0.4 * click;
    sheen.uniforms.power.value = smoothstep(time, BREAK.cracks - 0.9, BREAK.cracks);
    if (!apart && (since < -0.9 || time > BREAK.whole + 0.5)) return false;
    for (const node of this.whole) set.lease.hide(node);
    for (const [i, root] of this.roots.entries()) {
      root.matrix.copy(this.matrices[i]);
      root.matrixWorldNeedsUpdate = true;
      root.visible = ISLANDS[i].stray === undefined ? true : apart && root.matrix.elements[13] > -50;
    }
    if (apart) for (const { node, piece } of this.movers) set.lease.carry(node, this.matrices[piece]);
    return true;
  }

  dispose() {
    for (const thing of this.mine) thing.dispose();
    this.group.clear();
  }
}
