import * as THREE from 'three';
import { breathe } from '../../concert/turns';
import atlasUrl from './rooms.webp?url';

/** Rows of the atlas that tools/bliss/rooms.py bakes: how deep each room is for a height of 1, the colour of the light that leaves it, and what its title bar says. */
const BAKED = {
  meeting: { depth: 1.6, light: '#d9b98c', titles: ['Weekly sync (recurring)', 'Quick call?', 'Meeting about the meeting'] },
  inbox: { depth: 1, light: '#7fb2f5', titles: ['Inbox (14,605)', 'Re: Re: Re: Fwd: Re:', 'Per my last email'] },
  charts: { depth: 1.2, light: '#eef3ff', titles: ['Q3 deck FINAL v9', 'Growth', 'Up and to the right'] },
  mine: { depth: 1.4, light: '#e8d9b0', titles: ['budget_final_FINAL (2)', 'Sheet 1 of 4,096', '#REF!'] },
  video: { depth: 0.8, light: '#6f8fd8', titles: ['You are on mute', '12 people are waiting', 'Can everyone see my screen?'] },
  calendar: { depth: 1, light: '#ffd9b0', titles: ['Back to back', 'Deadlines', 'Every Monday, forever'] },
  chat: { depth: 1.2, light: '#9fe4f5', titles: ['47 unread', 'just circling back', 'typing…'] },
  files: { depth: 1.8, light: '#b9c4a0', titles: ['New folder (212)', 'Archive of archives', 'Untitled'] },
  nested: { depth: 1.3, light: '#6f9cff', titles: ['93 tabs', 'Windows, in a window', 'Read later'] },
  cubicles: { depth: 2.2, light: '#a9d6c4', titles: ['Timesheet', 'Performance review', 'Open plan'] },
  hourglass: { depth: 2.2, light: '#a48fe8', titles: ['Not responding', 'Please wait…', '1 minute remaining'] },
  updates: { depth: 1.4, light: '#cfdcee', titles: ['Installing 1 of 9,000', 'Restart now or later', 'Update ready'] },
} as const;

export type Baked = keyof typeof BAKED;
/** `picture` shows the panes' own texture, `open` has nothing in it: whatever really stands behind shows through. */
export type Room = Baked | 'picture' | 'open';
export const ROOMS = Object.keys(BAKED) as Baked[];
export const roomLight = (room: Room) => (room === 'open' || room === 'picture' ? '#000000' : BAKED[room].light);
export const DEPTHS = ROOMS.map((room) => BAKED[room].depth);
export const roomIndex = (room: Room) => (room === 'open' ? -2 : room === 'picture' ? -1 : ROOMS.indexOf(room));
export const TITLES = ROOMS.flatMap((room) => BAKED[room].titles as readonly string[]);

const TILE = 256;
/** Back, left, right, floor, ceiling and four standing layers. */
export const FACES = 9;
/** After those come the whole room seen from straight in front, for windows too far off to look into, and the standing layers merged into two, for a wall of them. */
export const LAYERS = FACES + 3;

export type Library = { rooms: THREE.DataArrayTexture; titles: THREE.CanvasTexture; release(): void };
let shared: { ready: Promise<Omit<Library, 'release'>>; uses: number } | null = null;

export function lettering(context: CanvasRenderingContext2D, size: number, weight = 600) {
  context.font = `${weight} ${size}px "Trebuchet MS", "Lucida Grande", Verdana, sans-serif`;
  context.textBaseline = 'middle';
}

function paintTitles(titles: readonly string[]) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 64 * titles.length;
  const c = canvas.getContext('2d')!;
  lettering(c, 34);
  titles.forEach((title, i) => {
    const y = i * 64 + 33;
    c.fillStyle = 'rgba(6, 20, 80, 0.75)';
    c.fillText(title, 10, y + 2.5, 494);
    c.fillStyle = '#ffffff';
    c.fillText(title, 8, y, 494);
  });
  const texture = new THREE.CanvasTexture(canvas);
  texture.premultiplyAlpha = true;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** The same walk into the room as the shader's `inside`, once per texel, for the layers made here. */
async function flatten(data: Uint8Array, room: number) {
  const mine = ROOMS[room] === 'mine';
  const depth = DEPTHS[room];
  const deep = mine ? depth * 6 : depth;
  const at = (face: number, u: number, v: number) => {
    const x = Math.min(TILE - 1, Math.max(0, Math.floor(u * TILE)));
    const y = Math.min(TILE - 1, Math.max(0, Math.floor((1 - v) * TILE)));
    return (((room * LAYERS + face) * TILE + y) * TILE + x) * 4;
  };
  const dim = (z: number) => (mine ? Math.exp((-z * 0.34) / 2.2) : 1);
  for (let y = 0; y < TILE; y++) {
    if (y % 16 === 0) await breathe();
    for (let x = 0; x < TILE; x++) {
      const [u, v] = [(x + 0.5) / TILE, 1 - (y + 0.5) / TILE];
      const [dx, dy] = [(u - 0.5) / 2.4, (v - 0.5) / 2.4];
      const side = [(dx < 0 ? -u : 1 - u) / dx, (dy < 0 ? -v : 1 - v) / dy];
      const t = Math.min(deep, ...side);
      const [hx, hy, z] = [u + dx * t, v + dy * t, (t / depth) % 1];
      const wall = t === deep ? at(0, hx, hy) : t === side[0] ? (dx < 0 ? at(1, z, hy) : at(2, 1 - z, hy)) : dy < 0 ? at(3, hx, z) : at(4, hx, 1 - z);
      const out = at(FACES, u, v);
      let through = 1;
      const sum = [0, 0, 0];
      for (let i = 0; i < (mine ? 12 : 4) && through > 0.02; i++) {
        const s = (Math.floor(i / 4) + 0.22 + 0.2 * (i % 4)) * depth;
        if (s >= t) break;
        const from = at(5 + (i % 4), u + dx * s, v + dy * s);
        for (let k = 0; k < 3; k++) sum[k] += through * data[from + k] * dim(s);
        through *= 1 - data[from + 3] / 255;
      }
      for (let k = 0; k < 3; k++) data[out + k] = Math.min(255, sum[k] + through * data[wall + k] * (t === deep && mine ? 0.38 : 1) * dim(t));
      data[out + 3] = 255;
      for (const pair of [0, 1]) {
        const [near, behind, into] = [at(5 + pair * 2, u, v), at(6 + pair * 2, u, v), at(FACES + 1 + pair, u, v)];
        const left = 1 - data[near + 3] / 255;
        for (let k = 0; k < 4; k++) data[into + k] = data[near + k] + data[behind + k] * left;
      }
    }
  }
}

async function load() {
  // Decoded on another thread. An image element is decoded a second time by the first read, which holds up a frame.
  const image = await createImageBitmap(await (await fetch(atlasUrl)).blob());
  const canvas = document.createElement('canvas');
  canvas.width = TILE;
  canvas.height = TILE;
  const c = canvas.getContext('2d', { willReadFrequently: true })!;
  const texels = new Uint8Array(TILE * TILE * 4 * LAYERS * ROOMS.length);
  for (const room of ROOMS.keys()) {
    for (let face = 0; face < FACES; face++) {
      c.clearRect(0, 0, TILE, TILE);
      c.drawImage(image, face * TILE, room * TILE, TILE, TILE, 0, 0, TILE, TILE);
      const { data } = c.getImageData(0, 0, TILE, TILE);
      // Premultiplied, so that the smaller mips of a cut-out have no dark edge.
      for (let i = 0; i < data.length; i += 4) for (let k = 0; k < 3; k++) data[i + k] = (data[i + k] * data[i + 3]) / 255;
      texels.set(data, (room * LAYERS + face) * data.length);
      await breathe();
    }
    await flatten(texels, room);
    await breathe();
  }
  image.close();
  const rooms = new THREE.DataArrayTexture(texels, TILE, TILE, LAYERS * ROOMS.length);
  rooms.format = THREE.RGBAFormat;
  rooms.colorSpace = THREE.SRGBColorSpace;
  rooms.minFilter = THREE.LinearMipmapLinearFilter;
  rooms.magFilter = THREE.LinearFilter;
  rooms.generateMipmaps = true;
  rooms.needsUpdate = true;
  return { rooms, titles: paintTitles(TITLES) };
}

/** Every act that has windows shares one copy of the rooms; the last to let go frees it. */
export async function library(): Promise<Library> {
  shared ??= { ready: load(), uses: 0 };
  const mine = shared;
  mine.uses++;
  const loaded = await mine.ready.catch((error) => {
    // The next start should ask for the picture again.
    if (shared === mine) shared = null;
    throw error;
  });
  return {
    ...loaded,
    release() {
      if (--mine.uses) return;
      loaded.rooms.dispose();
      loaded.titles.dispose();
      if (shared === mine) shared = null;
    },
  };
}
