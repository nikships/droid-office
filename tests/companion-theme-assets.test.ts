import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { COMPANION_THEMES, themePreview } from '../src/shared/companion-themes.js';

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const shipped = path.join(repo, 'src/client/public/themes');
const masters = path.join(repo, 'src/client/theme-sources');

/** Lossy WebP derivatives of the 5504px masters. A full JPEG or a lossless preview blows past these. */
const TOTAL_BUDGET = 2 * 1024 * 1024;
const BACKDROP_BUDGET = 512 * 1024;
const PREVIEW_BUDGET = 64 * 1024;

function filesIn(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const abs = path.join(dir, entry.name);
    return entry.isDirectory() ? filesIn(abs) : [abs];
  });
}

function webpWidth(buf: Buffer): number {
  assert.equal(buf.toString('ascii', 0, 4), 'RIFF');
  assert.equal(buf.toString('ascii', 8, 12), 'WEBP');
  if (buf.toString('ascii', 12, 16) === 'VP8X') return 1 + buf.readUIntLE(24, 3);
  const sig = buf.indexOf(Buffer.from([0x9d, 0x01, 0x2a]), 12);
  assert.ok(sig > 0 && sig < 64, 'a lossy WebP frame');
  return buf.readUInt16LE(sig + 3) & 0x3fff;
}

test('shipped theme art stays inside the byte budget', () => {
  const shippedFiles = filesIn(shipped);
  let total = 0;
  for (const file of shippedFiles) {
    assert.match(path.relative(shipped, file), /\.webp$/, `${file} is not a WebP derivative`);
    total += statSync(file).size;
  }
  assert.ok(total <= TOTAL_BUDGET, `theme assets are ${total} bytes, over the ${TOTAL_BUDGET} byte budget`);

  const artwork = COMPANION_THEMES.filter((theme) => theme.backdrop.image);
  assert.equal(artwork.length, 8);
  for (const theme of artwork) {
    const image = theme.backdrop.image!;
    assert.match(image, /^\/themes\/[a-z0-9-]+\.webp$/);
    const backdrop = readFileSync(path.join(shipped, image.slice('/themes/'.length)));
    assert.ok(backdrop.length <= BACKDROP_BUDGET, `${theme.id} backdrop is ${backdrop.length} bytes`);
    assert.equal(webpWidth(backdrop), 2048, theme.id);
    const preview = themePreview(theme);
    assert.equal(preview, image.replace('/themes/', '/themes/previews/'));
    const thumb = readFileSync(path.join(shipped, preview!.slice('/themes/'.length)));
    assert.ok(thumb.length <= PREVIEW_BUDGET, `${theme.id} preview is ${thumb.length} bytes`);
    assert.equal(webpWidth(thumb), 480, theme.id);
    const master = path.join(masters, `${theme.id}.jpg`);
    assert.ok(existsSync(master), `${theme.id} keeps its JPEG master out of the shipped themes folder`);
  }
  assert.equal(themePreview({ backdrop: { gradient: '#000' } }), undefined);
});
