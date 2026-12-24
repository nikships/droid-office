import * as THREE from 'three';

type Point = readonly [x: number, y: number];
type Crayon = { line(colour: string, wide: number, ...points: Point[]): void; blob(colour: string, x: number, y: number, r: number): void; write(text: string, x: number, y: number, size: number, colour?: string): void };

/** Pages along each side of the sheet of drawings. */
export const PAGES = 4;
const PAGE = 512;
const INK = '#16307c';
const [RED, ORANGE, BLUE, GREEN, PINK, BLACK, YELLOW] = ['#e0323c', '#ff7418', '#2f7df0', '#3fa534', '#f0609c', '#20242e', '#f5b81c'];

const heart = (x: number, y: number, r: number): Point[] =>
  Array.from({ length: 19 }, (_, i) => {
    const a = (i / 18) * Math.PI * 2;
    return [x + r * Math.sin(a) ** 3, y - (r * (13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a))) / 16] as const;
  });
const pointer = (x: number, y: number, s: number): Point[] =>
  [
    [0, 0],
    [0, 0.95],
    [0.24, 0.74],
    [0.4, 1.1],
    [0.55, 1.03],
    [0.4, 0.68],
    [0.7, 0.68],
    [0, 0],
  ].map(([u, v]) => [x + u * s, y + v * s] as const);

/** What somebody has been trying to write about the arrow, and draw, since before it left. */
const DRAFTS: readonly ((crayon: Crayon) => void)[] = [
  ({ line, write }) => {
    line(RED, 16, ...heart(250, 250, 150));
    line(BLACK, 12, ...pointer(190, 180, 130));
    write('u + me', 160, 470, 60);
  },
  ({ line, blob, write }) => {
    line(BLUE, 14, [210, 380], [190, 240], [255, 70], [320, 240], [300, 380], [210, 380]);
    line(RED, 14, [205, 300], [130, 400], [210, 385]);
    line(RED, 14, [305, 300], [380, 400], [300, 385]);
    line(ORANGE, 20, [230, 400], [240, 480], [258, 410], [276, 480], [288, 400]);
    blob(YELLOW, 255, 220, 30);
    write('NO!', 370, 110, 74, RED);
  },
  ({ write, line }) => {
    write('dear cursor,', 40, 80, 66);
    write('sorry i', 40, 170, 66);
    line(INK, 10, [40, 172], [230, 164]);
    write('i miss the way', 40, 260, 60);
    write('you hover', 40, 340, 60);
    line(RED, 9, ...heart(400, 400, 60));
  },
  ({ line, blob, write }) => {
    line(BLUE, 12, [250, 60], [330, 95], [345, 170], [300, 225], [205, 225], [158, 170], [175, 95], [250, 60]);
    line(GREEN, 22, [175, 180], [250, 145], [325, 182]);
    line(ORANGE, 30, [250, 240], [250, 360]);
    line(ORANGE, 20, [250, 262], [140, 200]);
    line(ORANGE, 20, [250, 262], [370, 210]);
    line(ORANGE, 20, [250, 360], [190, 470]);
    line(ORANGE, 20, [250, 360], [320, 465]);
    blob(YELLOW, 430, 70, 40);
    write('me :)', 350, 440, 56);
  },
  ({ write, line }) => {
    write('draft 1', 40, 70, 62);
    write('draft 2', 40, 150, 62);
    write('final', 40, 230, 62);
    write('final_FINAL', 40, 310, 62);
    write('final_FINAL_2', 40, 390, 58);
    line(RED, 12, [30, 70], [230, 70]);
    line(RED, 12, [30, 150], [240, 148]);
    line(RED, 12, [30, 230], [190, 233]);
    line(RED, 12, [30, 312], [390, 304]);
  },
  ({ line, blob }) => {
    line(GREEN, 40, [0, 400], [130, 320], [270, 330], [400, 390], [512, 370]);
    line(GREEN, 40, [0, 460], [200, 400], [512, 450]);
    for (const [x, y] of [
      [120, 120],
      [350, 170],
    ])
      line(BLUE, 14, [x - 60, y + 30], [x - 40, y - 10], [x, y - 26], [x + 44, y - 6], [x + 66, y + 30], [x - 60, y + 30]);
    blob(YELLOW, 430, 70, 46);
  },
  ({ write, line }) => {
    write('do u like me', 60, 110, 70);
    line(INK, 10, [90, 210], [160, 210], [160, 280], [90, 280], [90, 210]);
    write('yes', 200, 250, 70);
    line(INK, 10, [90, 340], [160, 340], [160, 410], [90, 410], [90, 340]);
    write('ok (cancel)', 200, 380, 58);
    line(RED, 16, [100, 240], [125, 272], [190, 180]);
  },
  ({ line, write }) => {
    line(BLACK, 13, [120, 360], [110, 220], [180, 130], [330, 130], [400, 220], [390, 360], [120, 360]);
    line(BLACK, 10, [255, 130], [255, 230]);
    line(PINK, 14, [255, 130], [260, 60], [340, 40], [420, 70]);
    line(RED, 24, [225, 180], [285, 180]);
    write('good boy', 140, 440, 66);
  },
  ({ line }) => {
    line(BLUE, 12, ...Array.from({ length: 46 }, (_, i) => [256 + Math.cos(i * 0.52) * (14 + i * 4.6), 256 + Math.sin(i * 0.52) * (14 + i * 4.6)] as const));
  },
  ({ write, line }) => {
    write('reasons to', 50, 80, 62);
    write('log back on', 50, 155, 62);
    write('1. u', 80, 260, 66);
    write('2.', 80, 345, 66);
    write('3. snacks', 80, 430, 66);
    line(PINK, 10, ...heart(330, 250, 46));
  },
  ({ line, write }) => {
    line(BLACK, 12, ...pointer(110, 90, 210));
    line(RED, 12, [330, 120], [470, 120], [470, 230], [330, 230], [330, 120]);
    write('?', 370, 178, 90, RED);
    write('new phone', 150, 420, 60);
  },
  ({ line, blob }) => {
    line(BLACK, 12, [40, 160], [472, 160], [472, 370], [40, 370], [40, 160]);
    for (let row = 0; row < 3; row++) for (let i = 0; i < 9; i++) blob([RED, ORANGE, YELLOW, GREEN, BLUE, PINK][(i + row * 2) % 6], 78 + i * 45, 200 + row * 62, 15);
  },
  ({ write, line }) => {
    write('untitled', 50, 90, 70);
    write('untitled (1)', 50, 190, 70);
    write('copy of copy', 50, 290, 66);
    write('hello?', 50, 400, 80, BLUE);
    line(BLUE, 9, [50, 446], [270, 440]);
  },
  ({ line, write }) => {
    line(RED, 14, ...heart(256, 220, 150));
    line(BLACK, 16, [256, 95], [215, 170], [290, 220], [225, 280], [262, 365]);
    write('ctrl z', 180, 450, 74);
  },
  ({ line, blob, write }) => {
    for (const x of [130, 380]) {
      line(x < 200 ? ORANGE : BLACK, 22, [x, 230], [x, 340]);
      line(x < 200 ? ORANGE : BLACK, 14, [x, 340], [x - 40, 440]);
      line(x < 200 ? ORANGE : BLACK, 14, [x, 340], [x + 40, 440]);
      blob(x < 200 ? BLUE : BLACK, x, 180, 48);
    }
    line(PINK, 14, [150, 260], [256, 300], [360, 260]);
    write('besties', 160, 80, 70);
  },
  ({ line, write }) => {
    for (let i = 0; i < 6; i++) line(INK, 7, [30, 100 + i * 34], [482, 96 + i * 34]);
    for (const [x, y] of [
      [90, 240],
      [170, 205],
      [250, 170],
      [330, 140],
      [410, 175],
    ])
      line(BLACK, 14, [x, y], [x + 14, y - 8], [x + 18, y - 90]);
    write('la la la (bliss)', 60, 400, 62);
  },
];

/** All of the drawings on one white sheet, in wax crayon. */
export function drawDrafts(random: () => number) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = PAGE * PAGES;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.textBaseline = 'middle';
  const jog = (by: number) => (random() - 0.5) * by;
  const crayon: Crayon = {
    line(colour, wide, ...points) {
      ctx.strokeStyle = colour;
      // Wax goes on in passes that never quite cover each other.
      for (let pass = 0; pass < 4; pass++) {
        ctx.globalAlpha = 0.5;
        ctx.lineWidth = wide * (0.45 + 0.3 * random());
        ctx.beginPath();
        for (const [i, [x, y]] of points.entries()) ctx[i ? 'lineTo' : 'moveTo'](x + jog(wide * 0.7), y + jog(wide * 0.7));
        ctx.stroke();
      }
    },
    blob(colour, x, y, r) {
      const turns = Math.ceil(r / 4);
      crayon.line(colour, 11, ...Array.from({ length: turns * 6 }, (_, i) => [x + Math.cos(i * 1.05) * r * (i / (turns * 6)), y + Math.sin(i * 1.05) * r * (i / (turns * 6))] as const));
    },
    write(text, x, y, size, colour = INK) {
      ctx.fillStyle = colour;
      ctx.font = `600 ${size}px "Bradley Hand", "Chalkboard SE", cursive`;
      ctx.globalAlpha = 0.9;
      ctx.fillText(text, x, y, PAGE - x - 10);
    },
  };
  for (const [i, draw] of DRAFTS.entries()) {
    ctx.save();
    ctx.translate((i % PAGES) * PAGE, Math.floor(i / PAGES) * PAGE);
    ctx.beginPath();
    ctx.rect(0, 0, PAGE, PAGE);
    ctx.clip();
    // Half of it is on lined paper.
    if (i % 2) {
      ctx.fillStyle = '#7fb0ff';
      ctx.globalAlpha = 0.5;
      for (let y = 46; y < PAGE; y += 46) ctx.fillRect(0, y, PAGE, 3);
      ctx.fillStyle = '#ff8a94';
      ctx.fillRect(34, 0, 3, PAGE);
    }
    draw(crayon);
    ctx.restore();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** Cream, a legal pad, sugar paper and whatever was in the printer. */
export const STOCK = ['#fff6e2', '#ffffff', '#ffe88c', '#fff6e2', '#ffd3dd', '#ffffff', '#cfe5ff', '#fff1d0', '#d9f2c6'] as const;
