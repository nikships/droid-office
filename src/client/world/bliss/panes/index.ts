import * as THREE from 'three';
import type { Cue } from '../score';
import { GUSTS, type PaneLight, paneMaterial } from './material';
import { type Baked, lettering, library, type Room, ROOMS, roomIndex, roomLight, TITLES } from './rooms';
import { type Detail, paneGeometry, TRIM } from './shape';
import { BREAKS, type Way, WAYS } from './ways';

export { AIR, CARD, type PaneLight } from './material';
export { type Baked, type Room, ROOMS, roomLight } from './rooms';
export type { Detail } from './shape';
export { EVERY_WAY, type Way } from './ways';

export type PaneSpec = {
  /** Outside measurements in metres. */
  width: number;
  height: number;
  room: Room;
  way?: Way;
  /** Whose titles it takes from: its own room's unless said, null for a bare bar with no buttons either. */
  named?: Baked | null;
  /** For a `picture`: which tile of a four by four sheet it shows, counted from the top left. All of it unless said. */
  tile?: number;
  /** Metres per unit of trim: the title bar is 2.15 of them, the border a third of one. A fourteenth of the height unless said. */
  unit?: number;
  /** 0 to 1. Picks the title, and varies how it closes. */
  seed?: number;
  /** How bright this room is. */
  glow?: number;
};
export type Panes = {
  /** Add this to the scene. Instance matrices place each pane: its middle at the origin, facing +z. */
  mesh: THREE.InstancedMesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  specs: readonly PaneSpec[];
  /** The same windows again for when they are all more than `CARD.far` times their height away: show one or the other. */
  asCards(): Panes['mesh'];
  place(index: number, matrix: THREE.Matrix4): void;
  /** `progress` 0 is open and 1 is gone. `press` pushes the red button in and lights it. */
  close(index: number, progress: number, press?: number, way?: Way): void;
  light(light: Partial<PaneLight>): void;
  /** Air: up to four places where a window has just gone, and seconds since. Everything near swings towards them and settles. */
  gusts(at: readonly { at: THREE.Vector3; age: number }[]): void;
  /** Light from the neighbours' rooms on this pane's frame. Each pane starts lit by its own. */
  spill(index: number, color: THREE.Color): void;
  /** Call once a frame after posing. Rooms hop on the kick. */
  update(cue: Cue): void;
  /** Where the red button's face is, in the pane's own space. */
  button(index: number, into: THREE.Vector3): THREE.Vector3;
  /** Every window closes by itself, `takes` seconds from its own start on the song's clock. For crowds too big to `close` one at a time. */
  schedule(starts: readonly number[], takes: number): void;
  /** The opening, in the pane's own space: its middle, width and height. */
  opening(index: number): { x: number; y: number; width: number; height: number };
  dispose(): void;
};

const unitOf = (spec: PaneSpec) => spec.unit ?? spec.height / 14;
const size = new THREE.Vector2();
/** Mips are chosen by hand, so the shader has to know how big a pixel is. */
function measure(mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>) {
  mesh.onBeforeRender = (renderer, _scene, camera) => {
    const target = renderer.getRenderTarget();
    const height = target ? target.viewport.w : renderer.getDrawingBufferSize(size).y;
    mesh.material.uniforms.pixel.value = 2 / (camera.projectionMatrix.elements[5] * height);
    mesh.material.uniformsNeedUpdate = true;
  };
}

/**
 * Windows, as many as you like, in one draw call. 'hero' is for the few you stand in front of
 * (about 14,000 triangles each), 'mid' for dozens (800), 'far' for thousands (110).
 */
export async function buildPanes(specs: readonly PaneSpec[], detail: Detail, options: { picture?: THREE.Texture; choices?: readonly { x: number; width: number }[] } = {}): Promise<Panes> {
  const books = await library();
  const geometry = await paneGeometry(detail, options.choices);
  const material = paneMaterial(
    books,
    options.picture ?? null,
    specs.some((spec) => spec.room === 'open'),
    detail === 'hero' && specs.some((spec) => BREAKS.includes(WAYS[spec.way ?? 'slam'])) ? 'clear' : 'solid',
    detail === 'hero',
  );
  const mesh = new THREE.InstancedMesh(geometry, material, specs.length);
  mesh.frustumCulled = false;
  measure(mesh);
  let cards: Panes['mesh'] | null = null;
  const plan = new Float32Array(specs.length * 4);
  const state = new THREE.InstancedBufferAttribute(new Float32Array(specs.length * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const extra = new Float32Array(specs.length * 2);
  const spill = new THREE.InstancedBufferAttribute(new Float32Array(specs.length * 3), 3);
  const tone = new THREE.Color();
  specs.forEach((spec, i) => {
    tone
      .set(roomLight(spec.room))
      .multiplyScalar(0.5 * (spec.glow ?? 1))
      .toArray(spill.array, i * 3);
    const seed = spec.seed ?? (i * 0.618034) % 1;
    const room = roomIndex(spec.room);
    plan.set([spec.width / 2, spec.height / 2, unitOf(spec), spec.tile === undefined ? room : -10 - spec.tile], i * 4);
    state.setXYZW(i, WAYS[spec.way ?? 'slam'], 0, 0, seed);
    const perRoom = TITLES.length / ROOMS.length;
    const named = spec.named === undefined ? room : spec.named === null ? -2 : roomIndex(spec.named);
    extra.set([spec.named === null ? -2 : named < 0 ? -1 : named * perRoom + Math.floor(seed * 0.999 * perRoom), spec.glow ?? 1], i * 2);
  });
  const own = { plan: new THREE.InstancedBufferAttribute(plan, 4), state, spill, extra: new THREE.InstancedBufferAttribute(extra, 2) };
  for (const [name, attribute] of Object.entries(own)) geometry.setAttribute(name, attribute);
  const plainest = detail === 'far' ? await paneGeometry('card') : null;
  const u = material.uniforms;
  return {
    mesh,
    specs,
    asCards() {
      if (cards) return cards;
      const plain = paneMaterial(books, null, false, 'cards', false);
      plain.uniforms = u;
      if (plainest) for (const [name, attribute] of Object.entries(own)) plainest.setAttribute(name, attribute);
      cards = new THREE.InstancedMesh(plainest ?? geometry, plain, specs.length);
      cards.instanceMatrix = mesh.instanceMatrix;
      cards.frustumCulled = false;
      measure(cards);
      return cards;
    },
    place: (index, matrix) => {
      mesh.setMatrixAt(index, matrix);
      mesh.instanceMatrix.needsUpdate = true;
    },
    close(index, progress, press = 0, way) {
      state.setY(index, Math.min(1, Math.max(0, progress)));
      state.setZ(index, press);
      if (way) state.setX(index, WAYS[way]);
      state.needsUpdate = true;
    },
    schedule(starts, takes) {
      starts.forEach((start, i) => state.setY(i, start));
      state.setUsage(THREE.StaticDrawUsage).needsUpdate = true;
      u.takes.value = takes;
    },
    light(light) {
      for (const [key, value] of Object.entries(light)) {
        if (typeof value === 'number') u[key].value = value;
        else u[key].value.copy(value);
      }
      if (light.sun) u.sun.value.normalize();
    },
    gusts(at) {
      for (let i = 0; i < GUSTS; i++) {
        const gust = at[i];
        if (gust) u.gusts.value[i].set(gust.at.x, gust.at.y, gust.at.z, gust.age);
        else u.gusts.value[i].w = -1;
      }
    },
    spill(index, color) {
      color.toArray(spill.array, index * 3);
      spill.needsUpdate = true;
    },
    update(cue) {
      u.time.value = cue.time;
      u.kick.value = cue.kick;
    },
    button(index, into) {
      const spec = specs[index];
      const unit = unitOf(spec);
      return into.set(spec.width / 2 - TRIM.inset * unit, spec.height / 2 - ((TRIM.title + TRIM.border * 0.6) / 2) * unit, 0.7 * unit);
    },
    opening(index) {
      const spec = specs[index];
      const unit = unitOf(spec);
      return { x: 0, y: ((TRIM.border - TRIM.title) / 2) * unit, width: spec.width - 2 * TRIM.border * unit, height: spec.height - (TRIM.border + TRIM.title) * unit };
    },
    dispose() {
      geometry.dispose();
      plainest?.dispose();
      material.dispose();
      mesh.dispose();
      cards?.material.dispose();
      cards?.dispose();
      books.release();
    },
  };
}

export type DialogSpec = {
  width: number;
  height: number;
  title: string;
  /** One entry a line; the first is set large. */
  text: readonly string[];
  /** Up to four, left to right. */
  buttons: readonly string[];
  /** Drawn in a gel disc beside the text. */
  sign?: '?' | '!' | 'i' | '✓';
  count?: number;
};
export type Dialog = Omit<Panes, 'specs' | 'button' | 'opening' | 'schedule' | 'asCards'> & {
  /** Push a button in, 0 to 1. It turns green under the finger. */
  press(button: number, amount: number): void;
  /** The middle of a button's face, in the dialog's own space. */
  button(button: number, into: THREE.Vector3): THREE.Vector3;
};

/** A dialog box: the same slab and frame, a white enamel face, and real buttons that go in when pressed. */
export async function buildDialog({ width, height, title, text, buttons, sign, count = 1 }: DialogSpec): Promise<Dialog> {
  const unit = Math.min(height / 11, width / 17);
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  const opening = { width: width - 2 * TRIM.border * unit, height: height - (TRIM.border + TRIM.title) * unit };
  canvas.height = Math.min(2048, Math.round((1024 * opening.height) / opening.width));
  const c = canvas.getContext('2d')!;
  const px = 1024 / (opening.width / unit);
  const wash = c.createLinearGradient(0, 0, 0, canvas.height);
  wash.addColorStop(0, '#ffffff');
  wash.addColorStop(1, '#dfe8f6');
  c.fillStyle = wash;
  c.fillRect(0, 0, 1024, canvas.height);
  let left = px * 1.1;
  const middle = (canvas.height - px * 3) / 2;
  if (sign) {
    const r = px * 1.7;
    const gel = c.createRadialGradient(left + r * 0.8, middle - r * 0.5, r * 0.1, left + r, middle, r);
    gel.addColorStop(0, '#a9dcff');
    gel.addColorStop(0.5, sign === '!' ? '#ffd23e' : '#2e74ea');
    gel.addColorStop(1, sign === '!' ? '#c88a00' : '#0b2f94');
    c.fillStyle = gel;
    c.beginPath();
    c.arc(left + r, middle, r, 0, 7);
    c.fill();
    c.fillStyle = '#ffffff';
    c.textAlign = 'center';
    lettering(c, r * 1.5, 700);
    c.fillText(sign, left + r, middle + r * 0.08);
    c.textAlign = 'left';
    left += r * 2 + px * 0.9;
  }
  c.fillStyle = '#0c1c46';
  text.forEach((line, i) => {
    lettering(c, px * (i ? 1 : 1.25), i ? 500 : 700);
    c.fillText(line, left, middle + (i - (text.length - 1) / 2) * px * 1.65, 1024 - left - px * 0.8);
  });
  const face = new THREE.CanvasTexture(canvas);
  face.colorSpace = THREE.SRGBColorSpace;
  face.anisotropy = 8;

  // The buttons' labels and the title share a second sheet: sixteen rows, the first four for buttons.
  const labels = document.createElement('canvas');
  labels.width = 512;
  labels.height = 64 * 16;
  const l = labels.getContext('2d')!;
  l.textAlign = 'center';
  l.fillStyle = '#0c1c46';
  buttons.forEach((label, i) => {
    lettering(l, 40, 700);
    l.fillText(label, 256, labels.height - (i + 0.5) * 64 + 2, 440);
  });
  l.textAlign = 'left';
  lettering(l, 34);
  l.fillStyle = 'rgba(6, 20, 80, 0.75)';
  l.fillText(title, 10, 35.5, 494);
  l.fillStyle = '#ffffff';
  l.fillText(title, 8, 33, 494);
  const sheet = new THREE.CanvasTexture(labels);
  sheet.colorSpace = THREE.SRGBColorSpace;
  sheet.premultiplyAlpha = true;
  sheet.anisotropy = 8;

  const wide = Math.min(6.4, (width / unit - 2) / buttons.length - 0.7);
  const across = (i: number) => (i - (buttons.length - 1) / 2) * (wide + 0.8);
  const panes = await buildPanes(
    Array.from({ length: count }, () => ({ width, height, unit, room: 'picture' as const })),
    count > 12 ? 'mid' : 'hero',
    { picture: face, choices: buttons.map((_, i) => ({ x: across(i), width: wide })) },
  );
  const { material } = panes.mesh;
  material.uniforms.tLabels = { value: sheet };
  material.uniforms.span.value = wide / 12.8;
  material.fragmentShader = material.fragmentShader
    .replace('uniform sampler2D tTitles,', 'uniform sampler2D tLabels, tTitles,')
    .replace('texture2D(tPicture, vec2((q.x', 'texture2D(tLabels, vec2((q.x')
    .replace(/texture2D\(tTitles, vec2\(t\.x, .*\)\);/, 'texture2D(tLabels, vec2(t.x, (15.0 + t.y) / 16.0));');
  const extra = panes.mesh.geometry.getAttribute('extra');
  for (let i = 0; i < count; i++) extra.setX(i, 0);
  const { mesh, place, close, light, gusts, spill: lit, update } = panes;
  return {
    mesh,
    place,
    close,
    light,
    gusts,
    spill: lit,
    update,
    press: (button, amount) => void (material.uniforms.choice.value[button] = amount),
    button: (button, into) => into.set(across(button) * unit, -height / 2 + 2.1 * unit, 0.5 * unit),
    dispose() {
      face.dispose();
      sheet.dispose();
      panes.dispose();
    },
  };
}
