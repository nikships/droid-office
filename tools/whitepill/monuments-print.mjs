#!/usr/bin/env node
// Print the flat artwork the WHITEPILL monuments wear: node tools/whitepill/monuments-print.mjs [name ...]
// The fonts are the Mac's own, so the artwork ships as images and never depends on them.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { headlessShell } from '../../.agents/skills/office-clone/scripts/office-run-options.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const out = path.join(root, 'src/client/public/whitepill');
const stix = readFileSync(path.join(root, 'src/client/public/fonts/STIXTwoMath-Regular.woff2')).toString('base64');

const sup = (s) => s.replace(/\^\{([^}]+)\}/g, '<sup>$1</sup>').replace(/\^(\S)/g, '<sup>$1</sup>');
const checks = (w, h, size) => `<div style="width:${w}px;height:${h}px;background:repeating-conic-gradient(#17131a 0 25%,#fff8ea 0 50%) 0 0/${size * 2}px ${size * 2}px"></div>`;

const RUNNERS = [
  ['2001', 'HAL'],
  ['1984', 'T-800'],
  ['101', 'HUMAN RACE'],
  ['42', 'DON’T PANIC'],
  ['404', 'NOT LOST'],
  ['1337', 'HUMAN RACE'],
  ['88', '88 MPH'],
  ['451', 'HUMAN RACE'],
  ['2049', 'JOE'],
  ['3000', 'LOVES YOU'],
  ['7', 'HUMAN RACE'],
  ['214', 'WIDE AWAKE'],
];
const bibs = RUNNERS.map(
  ([number, line], i) =>
    `<div class="bib" style="--c:${['#c4141c', '#12325f', '#ee6018', '#2f7d5b'][i % 4]}"><div class="top">THE HUMAN RACE</div><div class="n" style="font-size:${number.length > 3 ? 250 : 300}px">${number}</div><div class="line">${line}</div><i></i><i></i><i></i><i></i></div>`,
).join('');

const PANELS = [
  'det&thinsp;<i>J</i> = −2',
  '(1+<i>xy</i>)^3<i>z</i>',
  '<i>y</i>^2(4+3<i>xy</i>)',
  '2<i>x</i>−3<i>x</i>^2<i>y</i>−<i>x</i>^3<i>z</i>',
  '<i>F</i> : ℂ^3 → ℂ^3',
  '<i>n</i> = 3',
  '3<i>x</i>(1+<i>xy</i>)^2<i>z</i>',
  '∂<i>F</i> / ∂<i>x</i>',
  '<i>w</i>^2−<i>w</i>^3 = <i>Pw</i>−<i>Q</i>',
  '(1, −³⁄₂, ¹³⁄₂)',
  '(−1, ³⁄₂, ¹³⁄₂)',
  '(0, 0, −¼)',
  '3 ↦ 1',
  '1939',
  '<i>u</i> = 1+<i>xy</i>',
  'deg 7',
  '∇<i>F</i>',
  '<i>F</i>(<i>p</i>) = <i>F</i>(<i>q</i>)',
  '<i>p</i> ≠ <i>q</i>',
  '∄ <i>F</i>^{−1}',
];
const cells = PANELS.map((panel) => `<div class="cell"><span>${sup(panel)}</span></div>`).join('');

const PRINTS = {
  finish: {
    size: [3072, 640],
    css: `body{background:#fff8ea} .word{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font:700 470px "DIN Condensed";letter-spacing:.17em;padding-left:.17em;color:#c4141c;line-height:1;padding-top:64px;box-sizing:border-box}
      .s{position:absolute;font:700 74px "DIN Condensed";letter-spacing:.2em;color:#12325f;top:52%;transform:translateY(-50%);line-height:1.25;text-align:center}`,
    html: `${checks(3072, 80, 40)}<div class="word">FINISH</div><div class="s" style="left:120px">EVERYONE<br>IS<br>INVITED</div><div class="s" style="right:120px">SEE YOU<br>AT<br>BRUNCH</div><div style="position:absolute;bottom:0">${checks(3072, 80, 40)}</div>`,
  },
  bibs: {
    size: [2048, 1080],
    css: `body{background:#fff8ea;display:grid;grid-template-columns:repeat(4,512px);grid-auto-rows:360px} .bib{position:relative;width:512px;height:360px;box-sizing:border-box;text-align:center;overflow:hidden;border:7px solid var(--c)}
      .top{background:var(--c);color:#fff8ea;font:700 48px "DIN Condensed";letter-spacing:.16em;padding:12px 0 2px} .n{font-family:"DIN Condensed";font-weight:700;line-height:.86;height:206px;margin-top:20px;color:#17131a} .line{font:700 46px "DIN Condensed";letter-spacing:.14em;color:var(--c)}
      .bib i{position:absolute;width:18px;height:18px;border-radius:50%;background:radial-gradient(circle at 35% 35%,#fff,#9a9a9a 60%,#555)} .bib i:nth-of-type(1){left:12px;top:22px}.bib i:nth-of-type(2){right:12px;top:22px}.bib i:nth-of-type(3){left:12px;bottom:12px}.bib i:nth-of-type(4){right:12px;bottom:12px}`,
    html: bibs,
  },
  panels: {
    size: [2560, 2048],
    transparent: true,
    css: 'body{display:grid;grid-template-columns:repeat(5,512px);grid-auto-rows:512px} .cell{display:flex;align-items:center;justify-content:center;width:512px;height:512px;font-family:Stix;font-size:100px;color:#fff;white-space:nowrap} sup{font-size:.62em;vertical-align:.55em;line-height:0}',
    html: cells,
    // Each formula fills its hexagon.
    fit: { inside: 400, tallest: 190 },
  },
  card: {
    size: [1024, 1800],
    css: `body{background:#f1dfb4;background-image:repeating-linear-gradient(0deg,#0000 0 7px,#a8782c0c 7px 9px);color:#23405f;font-family:"DIN Condensed";font-weight:700;text-align:center}
      .h{background:#23405f;color:#f1dfb4;font-size:126px;letter-spacing:.1em;padding:44px 0 14px;line-height:1} .n{display:flex;justify-content:space-between;font-size:62px;padding:26px 64px 10px;border-bottom:6px solid #23405f;letter-spacing:.06em}
      table{width:920px;margin:34px auto 0;border-collapse:collapse;font-size:74px} td,th{border:5px solid #23405f;height:124px;line-height:1;padding-top:12px;text-align:center} th{font-size:58px;letter-spacing:.12em} .p{font:700 66px "Courier New";color:#5c2a63;padding-top:0}
      .stamp{position:absolute;left:120px;top:1290px;width:770px;border:20px solid #c4141c;border-radius:34px;color:#c4141c;font-size:300px;line-height:.9;padding:52px 0 0;transform:rotate(-9deg);letter-spacing:.06em}`,
    html: `<div class="h">TIME CARD</div><div class="n"><span>NAME: EVERYONE</span><span>No. 214</span></div><table><tr><th></th><th>IN</th><th>OUT</th></tr>${['MON', 'TUE', 'WED', 'THU', 'FRI'].map((d, i) => `<tr><th>${d}</th><td class="p">9:0${[0, 1, 0, 3, 7][i]}</td><td class="p">${i < 4 ? `5:0${[0, 0, 2, 0][i]}` : ''}</td></tr>`).join('')}</table><div class="stamp">FREE</div>`,
  },
  blackboard: {
    size: [2560, 1440],
    css: `body{background:#1d3a33;background-image:radial-gradient(1200px 500px at 30% 20%,#ffffff10,transparent),radial-gradient(900px 600px at 80% 75%,#ffffff12,transparent),repeating-linear-gradient(97deg,#ffffff05 0 9px,transparent 9px 31px)}
      div{position:absolute;color:#f3efe2;font-family:Chalkduster;white-space:nowrap;text-shadow:0 0 3px #fff6,2px 1px 0 #0003} sup{font-size:.6em;vertical-align:.6em;line-height:0} b{color:#ffd76a;font-weight:400} em{color:#ff9c86;font-style:normal}`,
    html: `<div style="left:110px;top:70px;font-size:67px">Every polynomial map with constant det J has an inverse.</div>
      <div style="left:112px;top:186px;font-size:46px;opacity:.75">O.-H. Keller, 1939</div>
      <svg style="position:absolute;left:80px;top:60px" width="2300" height="140"><path d="M20 78 C500 50 1200 96 2260 52 M60 96 C700 78 1500 108 2210 80" stroke="#ff9c86" stroke-width="11" fill="none" stroke-linecap="round" opacity=".9"/></svg>
      <div style="left:110px;top:330px;font-size:82px">F(x,y,z) = (</div>
      <div style="left:640px;top:330px;font-size:82px">${sup('(1+xy)^3z + y^2(1+xy)(4+3xy),')}</div>
      <div style="left:640px;top:470px;font-size:82px">${sup('y + 3x(1+xy)^2z + 3xy^2(4+3xy),')}</div>
      <div style="left:640px;top:610px;font-size:82px">${sup('2x − 3x^2y − x^3z )')}</div>
      <div style="left:200px;top:800px;font-size:118px"><b>det J = −2</b></div>
      <svg style="position:absolute;left:140px;top:760px" width="880" height="250"><path d="M60 130 C40 20 780 -10 830 110 C870 230 160 250 70 160" stroke="#ffd76a" stroke-width="9" fill="none" stroke-linecap="round"/></svg>
      <div style="left:1180px;top:800px;font-size:66px">F(0, 0, −1/4)</div><div style="left:1180px;top:900px;font-size:66px">F(1, −3/2, 13/2)</div><div style="left:1180px;top:1000px;font-size:66px">F(−1, 3/2, 13/2)</div>
      <svg style="position:absolute;left:1830px;top:790px" width="70" height="320"><path d="M10 10 C60 20 20 130 58 155 C20 180 60 290 10 305" stroke="#f3efe2" stroke-width="9" fill="none" stroke-linecap="round"/></svg>
      <div style="left:1920px;top:890px;font-size:66px"><em>all (−1/4, 0, 0)</em></div>
      <div style="left:200px;top:1190px;font-size:104px">so: no inverse. <b>Sorry, Otto.</b></div>
      <div style="right:110px;top:1340px;font-size:44px;opacity:.7">19 July 2026, during the final</div>`,
  },
};

mkdirSync(out, { recursive: true });
const names = process.argv.slice(2);
const browser = await chromium.launch({ executablePath: headlessShell() });
for (const [name, { size, css, html, transparent, fit }] of Object.entries(PRINTS)) {
  if (names.length && !names.includes(name)) continue;
  const page = await browser.newPage({ viewport: { width: size[0], height: size[1] } });
  await page.setContent(`<style>@font-face{font-family:Stix;src:url(data:font/woff2;base64,${stix})} *{margin:0} body{width:${size[0]}px;height:${size[1]}px;overflow:hidden;position:relative} ${css}</style>${html}`);
  await page.evaluate(() => document.fonts.ready);
  if (fit)
    await page.evaluate(({ inside, tallest }) => {
      for (const span of document.querySelectorAll('.cell span')) {
        const { width } = span.getBoundingClientRect();
        span.style.fontSize = `${Math.min(tallest, (100 * inside) / width)}px`;
      }
    }, fit);
  const png = (await page.screenshot({ omitBackground: !!transparent })).toString('base64');
  const encoded = await page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
    canvas.getContext('2d').drawImage(image, 0, 0);
    return canvas.toDataURL('image/webp', 0.9).split(',')[1];
  }, png);
  await page.close();
  const webp = path.join(out, `monuments-${name}.webp`);
  writeFileSync(webp, Buffer.from(encoded, 'base64'));
  console.log(webp);
}
await browser.close();
