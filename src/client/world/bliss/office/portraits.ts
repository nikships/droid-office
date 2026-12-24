import * as THREE from 'three';

const TILE = 256;
const COLUMNS = 4;
const SIZE = 0.5;
type Paint = (c: CanvasRenderingContext2D) => void;
type Portrait = { sky: readonly [string, string]; paint: Paint };

const fill = (c: CanvasRenderingContext2D, color: string | CanvasGradient, path: string) => {
  c.fillStyle = color;
  c.fill(new Path2D(path));
};
const stroke = (c: CanvasRenderingContext2D, color: string, width: number, path: string) => {
  c.strokeStyle = color;
  c.lineWidth = width;
  c.lineCap = c.lineJoin = 'round';
  c.stroke(new Path2D(path));
};
const ball = (c: CanvasRenderingContext2D, x: number, y: number, r: number, light: string, dark: string) => {
  const shade = c.createRadialGradient(x - r * 0.35, y - r * 0.45, r * 0.05, x, y, r * 1.05);
  shade.addColorStop(0, light);
  shade.addColorStop(1, dark);
  c.fillStyle = shade;
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fill();
};
const down = (c: CanvasRenderingContext2D, y0: number, y1: number, a: string, b: string) => {
  const wash = c.createLinearGradient(0, y0, 0, y1);
  wash.addColorStop(0, a);
  wash.addColorStop(1, b);
  return wash;
};
const eye = (c: CanvasRenderingContext2D, x: number, y: number, r: number) => {
  ball(c, x, y, r, '#2a2f45', '#05070f');
  ball(c, x - r * 0.3, y - r * 0.35, r * 0.32, '#ffffff', '#ffffff');
};

/** Our own pictures, each painted in a hundred-unit square. */
const PORTRAITS: Record<string, Portrait> = {
  duck: {
    sky: ['#8fe0ff', '#1f8fd6'],
    paint(c) {
      fill(c, down(c, 66, 100, '#4cc3f2', '#0c6fb8'), 'M0 70 Q12 64 25 70 T50 70 T75 70 T100 70 V100 H0Z');
      fill(c, down(c, 38, 84, '#ffe14a', '#f09a12'), 'M16 56 Q24 60 34 56 Q42 50 50 50 Q76 48 82 62 Q84 82 58 84 Q28 86 20 72 Q16 64 16 56Z');
      ball(c, 62, 36, 19, '#fff08a', '#f7ae1a');
      fill(c, down(c, 34, 48, '#ff9a3a', '#df5312'), 'M77 35 Q92 34 94 40 Q88 48 76 45Z');
      stroke(c, '#d8840c', 3, 'M34 64 Q46 76 60 66');
      eye(c, 67, 31, 4.2);
    },
  },
  kite: {
    sky: ['#5fb4ff', '#1450c4'],
    paint(c) {
      ball(c, 20, 80, 13, '#ffffff', '#cfe4ff');
      ball(c, 36, 84, 15, '#ffffff', '#cfe4ff');
      stroke(c, '#fdf7e0', 2, 'M46 62 Q30 74 44 84 T34 98');
      fill(c, '#f0463a', 'M64 10 L88 32 L62 40Z');
      fill(c, '#ffd23e', 'M64 10 L62 40 L36 28Z');
      fill(c, '#3cb44a', 'M36 28 L62 40 L46 64Z');
      fill(c, '#8a4fd0', 'M88 32 L62 40 L46 64Z');
      stroke(c, '#fff8e8', 2.4, 'M64 10 L46 64 M36 28 L88 32');
      fill(c, '#f0463a', 'M42 72 l-9 -4 l1 9Z M42 72 l8 5 l1 -9Z');
      fill(c, '#ffd23e', 'M40 87 l-9 -3 l2 9Z M40 87 l9 4 l0 -9Z');
    },
  },
  guitar: {
    sky: ['#ffd98a', '#d8662a'],
    paint(c) {
      c.save();
      c.translate(50, 50);
      c.rotate(0.62);
      fill(c, '#5b2c14', 'M-4 -52 H4 V6 H-4Z M-7 -60 H7 L5 -48 H-5Z');
      fill(c, down(c, -8, 46, '#f2a24a', '#a3451a'), 'M0 -10 Q17 -12 17 4 Q17 12 14 15 Q25 20 24 32 Q22 48 0 48 Q-22 48 -24 32 Q-25 20 -14 15 Q-17 12 -17 4 Q-17 -12 0 -10Z');
      ball(c, 0, 14, 8, '#3a1a0c', '#140703');
      fill(c, '#3c1c0e', 'M-11 33 H11 V38 H-11Z');
      for (const x of [-2.6, -0.9, 0.9, 2.6]) stroke(c, '#fff4d8', 0.7, `M${x} -54 V35`);
      for (const y of [-54, -57]) for (const x of [-9, 9]) ball(c, x, y, 2, '#ffffff', '#aab4c4');
      c.restore();
    },
  },
  knight: {
    sky: ['#cfd8ea', '#5c6f9a'],
    paint(c) {
      for (let i = 0; i < 6; i++) if (i % 2) fill(c, '#3e4d78', `M${i * 17} 82 h17 v18 h-17Z`);
      fill(c, down(c, 10, 90, '#ffffff', '#b9c2d6'), 'M26 84 Q30 66 42 56 Q38 52 30 56 Q22 60 18 52 Q16 46 24 38 Q30 26 40 20 L42 10 L50 18 Q76 22 76 54 Q76 70 78 84Z');
      fill(c, '#e4e9f4', 'M20 84 H82 V92 H20Z');
      stroke(c, '#8d9abb', 3, 'M54 24 Q68 34 66 56 M58 40 Q64 44 70 40 M58 54 Q66 56 72 52');
      eye(c, 40, 34, 3.4);
      ball(c, 22, 49, 1.8, '#6d7a9c', '#4a5679');
    },
  },
  goldfish: {
    sky: ['#7df0e0', '#0f7fa6'],
    paint(c) {
      fill(c, down(c, 26, 78, '#ffb02e', '#e8431a'), 'M66 50 Q80 26 94 30 Q86 50 94 72 Q78 74 66 54Z');
      fill(c, down(c, 26, 78, '#ffcf4a', '#f0581a'), 'M8 52 Q22 26 48 28 Q66 32 72 52 Q62 74 42 74 Q20 74 8 52Z');
      fill(c, '#f7792a', 'M34 30 Q44 12 58 20 Q56 28 54 32Z M40 72 Q46 84 56 82 Q54 74 54 70Z');
      stroke(c, '#ffe08a', 2, 'M44 42 Q50 52 44 62 M54 42 Q60 52 54 62');
      eye(c, 24, 47, 4.6);
      for (const [x, y, r] of [
        [14, 26, 4],
        [22, 14, 6],
        [12, 8, 3],
      ] as const)
        stroke(c, '#e8ffff', 1.6, `M${x - r} ${y} a${r} ${r} 0 1 0 ${r * 2} 0 a${r} ${r} 0 1 0 ${-r * 2} 0`);
    },
  },
  sunflower: {
    sky: ['#a9dcff', '#4aa0ea'],
    paint(c) {
      stroke(c, '#3c8f2a', 6, 'M50 56 Q52 78 48 102');
      fill(c, '#57b23a', 'M50 84 Q68 68 80 76 Q70 92 50 90Z');
      for (let i = 0; i < 16; i++) {
        c.save();
        c.translate(50, 44);
        c.rotate((i / 16) * Math.PI * 2);
        fill(c, i % 2 ? '#ffd23e' : '#ffb01e', 'M-7 -14 Q0 -44 7 -14Z');
        c.restore();
      }
      ball(c, 50, 44, 16, '#a45a22', '#4a2008');
      for (let i = 0; i < 40; i++) {
        const r = Math.sqrt(i / 40) * 13;
        ball(c, 50 + Math.cos(i * 2.4) * r, 44 + Math.sin(i * 2.4) * r, 1.1, '#f0b45a', '#d08a30');
      }
    },
  },
  sailboat: {
    sky: ['#ffe3b0', '#ff9a6a'],
    paint(c) {
      ball(c, 76, 34, 11, '#fffbe0', '#ffe48a');
      fill(c, '#ffffff', 'M48 10 Q30 40 20 66 H46Z');
      fill(c, '#e2452a', 'M52 18 Q70 40 74 66 H52Z');
      fill(c, '#7a3c1c', 'M47 8 H51 V72 H47Z');
      fill(c, down(c, 70, 84, '#2459d6', '#0b2f94'), 'M14 71 H84 Q78 86 66 86 H30 Q18 84 14 71Z');
      fill(c, down(c, 80, 100, '#3aa8d8', '#0f5f9a'), 'M0 83 Q8 78 17 83 T34 83 T51 83 T68 83 T85 83 T102 83 V100 H0Z');
    },
  },
  teapot: {
    sky: ['#ffd0dd', '#d45a86'],
    paint(c) {
      stroke(c, '#5fc3b6', 7, 'M74 46 Q94 42 90 58 Q86 70 72 70');
      fill(c, '#4fb3a6', 'M28 56 Q12 52 8 36 L16 34 Q20 46 32 46Z');
      fill(c, down(c, 34, 84, '#9af0e2', '#2f9488'), 'M24 58 Q24 36 50 36 Q76 36 76 58 Q76 82 50 84 Q24 82 24 58Z');
      fill(c, '#e8fffa', 'M34 38 Q50 26 66 38 Q50 44 34 38Z');
      ball(c, 50, 28, 4.5, '#ffd23e', '#e08a12');
      for (const [x, y] of [
        [40, 60],
        [52, 66],
        [63, 58],
      ] as const) {
        for (let i = 0; i < 5; i++) ball(c, x + Math.cos(i * 1.257) * 3.6, y + Math.sin(i * 1.257) * 3.6, 2.4, '#ffffff', '#ffe6ee');
        ball(c, x, y, 1.9, '#ffd23e', '#f0a01e');
      }
      stroke(c, '#ffffff', 2.6, 'M12 28 Q8 20 13 14 T12 2');
    },
  },
  cactus: {
    sky: ['#ffe9a0', '#f2a648'],
    paint(c) {
      stroke(c, '#3f9a4a', 11, 'M32 60 Q20 58 21 42 M68 52 Q80 50 79 32');
      fill(c, down(c, 12, 74, '#6fd06a', '#2f7f3c'), 'M36 74 V28 Q36 12 50 12 Q64 12 64 28 V74Z');
      for (const x of [43, 50, 57]) stroke(c, '#c8f0b0', 1.3, `M${x} 24 V70`);
      for (let i = 0; i < 5; i++) ball(c, 50 + Math.cos(i * 1.257) * 5, 11 + Math.sin(i * 1.257) * 4, 3.6, '#ff8ab4', '#e0457c');
      ball(c, 50, 11, 2.6, '#ffe48a', '#ffc03a');
      fill(c, down(c, 70, 96, '#f0764a', '#b03e1e'), 'M28 70 H72 L67 96 H33Z');
      fill(c, '#ff966a', 'M25 68 H75 V76 H25Z');
    },
  },
  plane: {
    sky: ['#9fd0ff', '#2b74e4'],
    paint(c) {
      ball(c, 24, 82, 11, '#ffffff', '#dcebff');
      ball(c, 38, 86, 14, '#ffffff', '#dcebff');
      ball(c, 84, 20, 9, '#ffffff', '#dcebff');
      fill(c, '#ffffff', 'M92 22 L8 44 L38 56Z');
      fill(c, '#d2def2', 'M92 22 L38 56 L48 82Z');
      fill(c, '#9fb2d6', 'M92 22 L38 56 L36 78 L46 66Z');
      c.setLineDash([3, 5]);
      stroke(c, '#ffffff', 2, 'M30 66 Q14 70 6 88');
      c.setLineDash([]);
    },
  },
  snowman: {
    sky: ['#b9d8ff', '#4a72c8'],
    paint(c) {
      ball(c, 50, 74, 26, '#ffffff', '#b8cbea');
      ball(c, 50, 38, 18, '#ffffff', '#c2d2ee');
      fill(c, '#1c2340', 'M33 26 H67 V22 H60 V6 H40 V22 H33Z');
      fill(c, '#e2452a', 'M40 17 H60 V22 H40Z M33 50 Q50 60 67 50 V57 Q50 66 33 57Z M60 55 L70 74 L61 76 L55 58Z');
      fill(c, '#ff8a2a', 'M50 38 L70 42 L50 44Z');
      eye(c, 43, 34, 2.6);
      eye(c, 56, 34, 2.6);
      for (const y of [70, 80]) ball(c, 50, y, 2.3, '#3a4468', '#1c2340');
      for (let i = 0; i < 14; i++) ball(c, (i * 37) % 100, (i * 53) % 96, 1.6, '#ffffff', '#ffffff');
    },
  },
  mushroom: {
    sky: ['#c9f08a', '#4c9a34'],
    paint(c) {
      fill(c, down(c, 50, 92, '#fffaf0', '#d8c6a4'), 'M40 50 H60 Q58 74 66 90 H34 Q42 74 40 50Z');
      fill(c, down(c, 12, 60, '#ff5a44', '#b81e1a'), 'M10 54 Q10 14 50 12 Q90 14 90 54 Q50 64 10 54Z');
      for (const [x, y, r] of [
        [50, 24, 7],
        [28, 38, 6],
        [72, 36, 7],
        [48, 46, 5],
        [18, 50, 3.5],
        [82, 50, 3.5],
      ] as const)
        ball(c, x, y, r, '#ffffff', '#f0e6dc');
      fill(c, '#3a8a2c', 'M0 100 V88 Q8 80 12 90 Q18 78 24 90 Q32 82 38 91 Q50 84 60 91 Q68 80 76 90 Q84 80 88 90 Q96 82 100 88 V100Z');
    },
  },
};
const LIST = Object.values(PORTRAITS);
const ROWS = Math.ceil(LIST.length / COLUMNS);

function atlas() {
  const canvas = document.createElement('canvas');
  canvas.width = TILE * COLUMNS;
  canvas.height = TILE * ROWS;
  const c = canvas.getContext('2d')!;
  for (const [i, { sky, paint }] of LIST.entries()) {
    c.save();
    c.translate((i % COLUMNS) * TILE, Math.floor(i / COLUMNS) * TILE);
    c.beginPath();
    c.rect(0, 0, TILE, TILE);
    c.clip();
    c.scale(TILE / 100, TILE / 100);
    const glow = c.createRadialGradient(34, 24, 4, 50, 50, 84);
    glow.addColorStop(0, sky[0]);
    glow.addColorStop(1, sky[1]);
    c.fillStyle = glow;
    c.fillRect(0, 0, 100, 100);
    c.translate(8, 7);
    c.scale(0.84, 0.84);
    paint(c);
    c.restore();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

function rounded(shape: THREE.Path, half: number, r: number) {
  shape.moveTo(-half + r, -half);
  for (const [x, y, a] of [
    [1, -1, -0.5],
    [1, 1, 0],
    [-1, 1, 0.5],
    [-1, -1, 1],
  ] as const)
    shape.absarc(x * (half - r), y * (half - r), r, a * Math.PI, (a + 0.5) * Math.PI, false);
  return shape;
}

function frame() {
  const shape = rounded(new THREE.Shape(), 0.5, 0.11) as THREE.Shape;
  shape.holes.push(rounded(new THREE.Path(), 0.425, 0.05));
  return new THREE.ExtrudeGeometry(shape, { depth: 0.035, bevelEnabled: true, bevelSize: 0.022, bevelThickness: 0.026, bevelSegments: 4, curveSegments: 8 });
}

const SEEN = /* glsl */ `
attribute float present;
varying float vPresent;
varying vec3 vN, vEye;
vec4 stand() {
  vPresent = present;
  vec4 at = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vN = normalize(mat3(instanceMatrix) * normal);
  vEye = normalize(cameraPosition - at.xyz);
  return projectionMatrix * viewMatrix * at;
}`;

/** The small framed picture over each worker's head, as on the screen where you choose who you are. */
export class Portraits {
  readonly group = new THREE.Group();
  private readonly frames: THREE.InstancedMesh;
  private readonly tiles: THREE.InstancedMesh;
  private readonly present: THREE.InstancedBufferAttribute;

  constructor(count: number) {
    this.present = new THREE.InstancedBufferAttribute(new Float32Array(count), 1).setUsage(THREE.DynamicDrawUsage);
    const picture = new Float32Array(count * 2);
    // Neighbours never get the same picture.
    for (let i = 0; i < count; i++) picture.set([((i * 5) % LIST.length) % COLUMNS, Math.floor(((i * 5) % LIST.length) / COLUMNS)], i * 2);
    const silver = frame().setAttribute('present', this.present);
    this.frames = new THREE.InstancedMesh(
      silver,
      new THREE.ShaderMaterial({
        vertexShader: `${SEEN}\nvoid main() { gl_Position = stand(); }`,
        fragmentShader: /* glsl */ `
          varying float vPresent;
          varying vec3 vN, vEye;
          void main() {
            vec3 n = normalize(vN);
            vec3 r = reflect(-vEye, n);
            float up = r.y * 0.5 + 0.5;
            vec3 c = mix(vec3(0.16, 0.22, 0.34), vec3(0.5, 0.64, 0.86), smoothstep(0.2, 0.52, up));
            c = mix(c, vec3(0.82, 0.87, 0.95), smoothstep(0.55, 0.9, up));
            c += vec3(1.0) * pow(max(dot(r, normalize(vec3(0.5, 0.7, 0.4))), 0.0), 40.0) * 1.2;
            gl_FragColor = vec4(c * (0.55 + 0.45 * vPresent), 1.0);
          }`,
      }),
      count,
    );
    const plane = new THREE.PlaneGeometry(0.88, 0.88).translate(0, 0, 0.03);
    plane.setAttribute('picture', new THREE.InstancedBufferAttribute(picture, 2));
    plane.setAttribute('present', this.present);
    this.tiles = new THREE.InstancedMesh(
      plane,
      new THREE.ShaderMaterial({
        uniforms: { map: { value: atlas() } },
        side: THREE.DoubleSide,
        vertexShader: `attribute vec2 picture;\nvarying vec2 vUv, vPicture;\n${SEEN}\nvoid main() { vUv = uv; vPicture = picture; gl_Position = stand(); }`,
        fragmentShader: /* glsl */ `
          uniform sampler2D map;
          varying vec2 vUv, vPicture;
          varying float vPresent;
          varying vec3 vN, vEye;
          void main() {
            vec2 p = gl_FrontFacing ? vUv : vec2(1.0 - vUv.x, vUv.y);
            vec2 at = vec2(vPicture.x + p.x, ${(ROWS - 1).toFixed(1)} - vPicture.y + p.y) / vec2(${COLUMNS.toFixed(1)}, ${ROWS.toFixed(1)});
            vec3 c = textureGrad(map, at, dFdx(vUv) / ${COLUMNS.toFixed(1)}, dFdy(vUv) / ${ROWS.toFixed(1)}).rgb;
            // Gel: a lit upper half with a curved edge, and a rim of shade.
            float lip = 0.56 + 0.1 * (p.x - 0.5) * (p.x - 0.5) * 4.0;
            c += vec3(0.85, 0.94, 1.0) * smoothstep(lip - 0.006, lip + 0.006, p.y) * mix(0.03, 0.2, smoothstep(0.5, 1.0, p.y));
            vec2 q = abs(p - 0.5);
            c *= 1.0 - 0.45 * smoothstep(0.4, 0.5, max(q.x, q.y));
            float flash = exp(-pow((p.x + p.y * 0.6 - vPresent * 2.6 + 0.5) * 6.0, 2.0)) * step(vPresent, 0.999);
            gl_FragColor = vec4(c * 0.95 + flash * 0.55, 1.0);
          }`,
      }),
      count,
    );
    for (const mesh of [this.frames, this.tiles]) {
      mesh.frustumCulled = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    }
    this.group.add(this.frames, this.tiles);
  }

  private readonly m = new THREE.Matrix4();
  private readonly spin = new THREE.Euler();
  private readonly q = new THREE.Quaternion();
  private readonly size = new THREE.Vector3();
  /** `age` is the seconds since the picture popped up. */
  place(i: number, at: THREE.Vector3, eye: THREE.Vector3, age: number, scale = 1) {
    const k = age <= 0 ? 0 : 1 - Math.exp(-6.5 * age) * Math.cos(age * 13);
    const yaw = Math.atan2(eye.x - at.x, eye.z - at.z) + (age > 0 ? Math.exp(-4.2 * age) * Math.PI * 2 : 0);
    this.q.setFromEuler(this.spin.set(-0.08, yaw, Math.sin(age * 2.1 + i) * 0.05));
    this.m.compose(at, this.q, this.size.setScalar(Math.max(0.0001, k * SIZE * scale)));
    this.frames.setMatrixAt(i, this.m);
    this.tiles.setMatrixAt(i, this.m);
    this.present.setX(i, Math.max(0, Math.min(1, age / 0.9)));
    this.frames.instanceMatrix.needsUpdate = this.tiles.instanceMatrix.needsUpdate = this.present.needsUpdate = true;
  }
}
