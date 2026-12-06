#!/usr/bin/env node
// Deterministic adb + uiautomator Compose UI driver for ai.factory.droidoffice.debug.
// Drives screens by Tags.kt resource-id, switches artwork themes in one command, and captures PNGs.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PKG = 'ai.factory.droidoffice.debug';
const ACTIVITY = 'ai.factory.droidoffice.MainActivity';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CHECKOUT = path.resolve(__dirname, '../../../..');

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function die(msg) {
  console.error(`android-ui: ${msg}`);
  process.exit(1);
}

function parseEnvFile(filePath) {
  const out = {};
  const raw = fs.readFileSync(filePath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (!m) continue;
    let val = m[2];
    if ((val.startsWith("'") && val.endsWith("'")) || (val.startsWith('"') && val.endsWith('"'))) {
      val = val.slice(1, -1);
    } else {
      val = val.replace(/\\(.)/g, '$1');
    }
    out[m[1]] = val;
  }
  return out;
}

function resolveAdb(stateEnv) {
  if (stateEnv.ADB && fs.existsSync(stateEnv.ADB)) return stateEnv.ADB;
  const sdkCandidates = [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT];
  const localProps = path.join(CHECKOUT, 'android', 'local.properties');
  if (fs.existsSync(localProps)) {
    const m = /^sdk\.dir=(.+)$/m.exec(fs.readFileSync(localProps, 'utf8'));
    if (m) sdkCandidates.push(m[1].trim().replace(/\\:/g, ':').replace(/\\\\/g, '\\'));
  }
  sdkCandidates.push(path.join(process.env.HOME || '', 'Library', 'Android', 'sdk'));
  for (const dir of sdkCandidates) {
    if (!dir) continue;
    const bin = path.join(dir, 'platform-tools', 'adb');
    if (fs.existsSync(bin)) return bin;
  }
  return 'adb';
}

function resolveSerial(adb, explicit, stateEnv) {
  const serial = explicit || stateEnv.SERIAL || '';
  if (serial) return serial;
  const out = execFileSync(adb, ['devices'], { encoding: 'utf8' });
  const emus = out
    .split(/\r?\n/)
    .map((l) => l.trim().split(/\s+/))
    .filter((parts) => parts.length >= 2 && parts[1] === 'device' && parts[0].startsWith('emulator-'))
    .map((parts) => parts[0]);
  if (emus.length === 1) return emus[0];
  if (emus.length === 0) die('no running emulator found; run session.sh prepare/connect or pass --serial');
  die(`multiple emulators running (${emus.join(', ')}); pass --state or --serial`);
}

function adbExec(adb, serial, args, opts = {}) {
  return execFileSync(adb, ['-s', serial, ...args], {
    encoding: opts.binary ? undefined : 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function decodeXml(s) {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function dumpXml(adb, serial, retries = 8) {
  let lastErr = '';
  for (let i = 0; i < retries; i++) {
    try {
      const raw = adbExec(adb, serial, ['exec-out', 'uiautomator', 'dump', '/dev/tty']);
      const start = raw.indexOf('<?xml');
      const end = raw.lastIndexOf('</hierarchy>');
      if (start !== -1 && end !== -1) return raw.slice(start, end + '</hierarchy>'.length);
      lastErr = raw.trim().slice(0, 200);
    } catch (err) {
      lastErr = String(err?.stderr || err?.message || err).slice(0, 200);
    }
    try {
      adbExec(adb, serial, ['shell', 'uiautomator', 'dump', '/sdcard/window_dump.xml']);
      const raw = adbExec(adb, serial, ['shell', 'cat', '/sdcard/window_dump.xml']);
      const start = raw.indexOf('<?xml');
      const end = raw.lastIndexOf('</hierarchy>');
      if (start !== -1 && end !== -1) return raw.slice(start, end + '</hierarchy>'.length);
    } catch (err) {
      lastErr = String(err?.stderr || err?.message || err).slice(0, 200);
    }
    sleep(450);
  }
  die(`uiautomator dump failed after ${retries} attempts: ${lastErr}`);
}

function parseNodes(xml) {
  const nodes = [];
  const tagRe = /<node\s+([^>]+?)\/?>/g;
  const attrRe = /([a-zA-Z0-9_-]+)="([^"]*)"/g;
  let match = tagRe.exec(xml);
  while (match !== null) {
    const attrs = {};
    let am = attrRe.exec(match[1]);
    while (am !== null) {
      attrs[am[1]] = decodeXml(am[2]);
      am = attrRe.exec(match[1]);
    }
    const bm = /^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/.exec(attrs.bounds || '');
    if (bm) {
      const x1 = Number(bm[1]);
      const y1 = Number(bm[2]);
      const x2 = Number(bm[3]);
      const y2 = Number(bm[4]);
      nodes.push({
        id: attrs['resource-id'] || '',
        text: attrs.text || '',
        desc: attrs['content-desc'] || '',
        cls: attrs.class || '',
        checked: attrs.checked === 'true',
        clickable: attrs.clickable === 'true',
        enabled: attrs.enabled !== 'false',
        bounds: { x1, y1, x2, y2 },
        cx: Math.round((x1 + x2) / 2),
        cy: Math.round((y1 + y2) / 2),
      });
    }
    match = tagRe.exec(xml);
  }
  return nodes;
}

function formatNode(n) {
  const flags = [n.checked ? 'checked' : '', !n.enabled ? 'disabled' : ''].filter(Boolean).join(',');
  return `${n.id || '(no-id)'}  (${n.cx},${n.cy}) [${n.bounds.x1},${n.bounds.y1}][${n.bounds.x2},${n.bounds.y2}]  text=${JSON.stringify(n.text)} desc=${JSON.stringify(n.desc)}${flags ? ` [${flags}]` : ''}`;
}

function findNode(nodes, query) {
  if (query.id) {
    const exact = nodes.find((n) => n.id === query.id);
    if (exact) return exact;
    return nodes.find((n) => n.id.startsWith(query.id));
  }
  if (query.text) return nodes.find((n) => n.text === query.text) || nodes.find((n) => n.text.includes(query.text));
  if (query.desc) return nodes.find((n) => n.desc === query.desc) || nodes.find((n) => n.desc.includes(query.desc));
  return undefined;
}

function screenSize(adb, serial) {
  const out = adbExec(adb, serial, ['shell', 'wm', 'size']);
  const m = /(\d+)x(\d+)/.exec(out);
  return m ? { w: Number(m[1]), h: Number(m[2]) } : { w: 1080, h: 2400 };
}

function tapPoint(adb, serial, x, y) {
  adbExec(adb, serial, ['shell', 'input', 'tap', String(x), String(y)]);
}

function swipe(adb, serial, x1, y1, x2, y2, ms = 350) {
  adbExec(adb, serial, ['shell', 'input', 'swipe', String(x1), String(y1), String(x2), String(y2), String(ms)]);
}

function shellInputText(adb, serial, text) {
  // Android `input text` splits spaces unless encoded as %s, and runs inside remote sh.
  const encoded = text.replace(/ /g, '%s').replace(/([\\'"`$&|;<>()!*?[\]{}~#])/g, '\\$1');
  adbExec(adb, serial, ['shell', `input text ${encoded}`]);
}

function waitForNode(adb, serial, query, timeoutSec) {
  const deadline = Date.now() + timeoutSec * 1000;
  while (Date.now() < deadline) {
    const nodes = parseNodes(dumpXml(adb, serial, 3));
    const hit = findNode(nodes, query);
    if (hit) return hit;
    sleep(400);
  }
  return undefined;
}

function tapWithScroll(adb, serial, query, doScroll, maxScrolls, marginBottom = 0) {
  const size = screenSize(adb, serial);
  for (let i = 0; i <= (doScroll ? maxScrolls : 0); i++) {
    const nodes = parseNodes(dumpXml(adb, serial));
    const hit = findNode(nodes, query);
    if (hit && hit.bounds.y2 <= size.h - marginBottom) {
      tapPoint(adb, serial, hit.cx, hit.cy);
      return hit;
    }
    if (!doScroll || i === maxScrolls) break;
    swipe(adb, serial, Math.round(size.w * 0.5), Math.round(size.h * 0.72), Math.round(size.w * 0.5), Math.round(size.h * 0.3), 380);
    sleep(350);
  }
  return undefined;
}

// Parse global flags (--state, --serial) before command
const argv = process.argv.slice(2);
let stateFile = '';
let explicitSerial = '';
const rest = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--state' && i + 1 < argv.length) {
    stateFile = argv[++i];
  } else if (argv[i] === '--serial' && i + 1 < argv.length) {
    explicitSerial = argv[++i];
  } else {
    rest.push(argv[i]);
  }
}

const cmd = rest.shift();
if (!cmd || cmd === '-h' || cmd === '--help') {
  console.log(`Usage: ui.mjs [--state FILE | --serial ID] <command> [args]
Commands:
  dump [--raw] [--filter SUBSTR]
  wait <id-or-prefix> [--timeout SEC]
  tap [<id-or-prefix>] [--text STR] [--desc STR] [--scroll] [--max-scrolls N]
  type <id-or-prefix> <text> [--clear]
  theme <theme-id|default|original>
  open <droidoffice-uri>
  launch
  back | key <keycode> | swipe <x1> <y1> <x2> <y2> [ms]
  shot <out.png>`);
  process.exit(0);
}

const stateEnv = stateFile ? parseEnvFile(stateFile) : {};
const adb = resolveAdb(stateEnv);
const serial = resolveSerial(adb, explicitSerial, stateEnv);

if (cmd === 'dump') {
  const rawMode = rest.includes('--raw');
  const fi = rest.indexOf('--filter');
  const filter = fi !== -1 ? rest[fi + 1] || '' : '';
  const xml = dumpXml(adb, serial);
  if (rawMode) {
    process.stdout.write(xml);
  } else {
    const nodes = parseNodes(xml).filter((n) => (filter ? n.id.includes(filter) || n.text.includes(filter) || n.desc.includes(filter) : Boolean(n.id)));
    for (const n of nodes) console.log(formatNode(n));
  }
} else if (cmd === 'wait') {
  const target = rest[0];
  if (!target) die('wait requires <id-or-prefix>');
  const ti = rest.indexOf('--timeout');
  const timeout = ti !== -1 ? Number(rest[ti + 1]) : 15;
  const hit = waitForNode(adb, serial, { id: target }, timeout);
  if (!hit) die(`timed out after ${timeout}s waiting for '${target}'`);
  console.log(formatNode(hit));
} else if (cmd === 'tap') {
  const query = {};
  let doScroll = false;
  let maxScrolls = 8;
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--text') query.text = rest[++i];
    else if (rest[i] === '--desc') query.desc = rest[++i];
    else if (rest[i] === '--scroll') doScroll = true;
    else if (rest[i] === '--max-scrolls') maxScrolls = Number(rest[++i]);
    else if (!query.id) query.id = rest[i];
  }
  if (!query.id && !query.text && !query.desc) die('tap requires <id-or-prefix>, --text, or --desc');
  const hit = tapWithScroll(adb, serial, query, doScroll, maxScrolls);
  if (!hit) die(`could not find node matching ${JSON.stringify(query)}`);
  console.log(`TAPPED ${formatNode(hit)}`);
} else if (cmd === 'type') {
  const target = rest[0];
  const textVal = rest[1];
  if (!target || textVal === undefined) die('type requires <id-or-prefix> <text>');
  const clear = rest.includes('--clear');
  const hit = tapWithScroll(adb, serial, { id: target }, false, 0);
  if (!hit) die(`could not find input '${target}'`);
  sleep(350);
  if (clear) {
    // Select all (Ctrl+A on API 33+ or repeated backspace fallback)
    adbExec(adb, serial, ['shell', 'input', 'keycombination', '113', '29']);
    sleep(100);
    adbExec(adb, serial, ['shell', 'input', 'keyevent', '67']);
    sleep(150);
  }
  shellInputText(adb, serial, textVal);
  console.log(`TYPED into ${hit.id}: ${textVal}`);
} else if (cmd === 'theme') {
  const rawTheme = rest[0];
  if (!rawTheme) die('theme requires <theme-id|default|original> (e.g. orbital-foundry, kyoto-firefly, sakura-mist, default)');
  const themeId = rawTheme === 'original' ? 'default' : rawTheme;
  const choiceTag = `artwork.choice/${themeId}`;

  // Return to top-level tabs if currently inside a worker screen or modal
  for (let i = 0; i < 4; i++) {
    const nodes = parseNodes(dumpXml(adb, serial));
    if (findNode(nodes, { id: 'tab.me' })) break;
    adbExec(adb, serial, ['shell', 'input', 'keyevent', '4']);
    sleep(400);
  }
  const meTab = tapWithScroll(adb, serial, { id: 'tab.me' }, false, 0);
  if (!meTab) die('could not reach tab.me');
  sleep(350);

  const openBtn = waitForNode(adb, serial, { id: 'artwork.open' }, 10);
  if (!openBtn) die('artwork.open not found on Me tab');
  tapPoint(adb, serial, openBtn.cx, openBtn.cy);
  if (!waitForNode(adb, serial, { id: 'artwork.picker' }, 10)) die('artwork.picker did not open');
  sleep(300);

  // Scroll until target theme row sits comfortably above the bottom navigation bar
  const picked = tapWithScroll(adb, serial, { id: choiceTag }, true, 10, 140);
  if (!picked) die(`theme '${choiceTag}' not found in artwork.picker`);
  sleep(350);

  const closeBtn = waitForNode(adb, serial, { id: 'artwork.close' }, 5);
  if (closeBtn) tapPoint(adb, serial, closeBtn.cx, closeBtn.cy);
  else adbExec(adb, serial, ['shell', 'input', 'keyevent', '4']);
  sleep(350);
  console.log(`THEME=${themeId}`);
} else if (cmd === 'open') {
  const uri = rest[0];
  if (!uri) die('open requires <droidoffice-uri>');
  const quotedUri = `'${uri.replace(/'/g, "'\\''")}'`;
  adbExec(adb, serial, ['shell', 'am', 'start', '-W', '-a', 'android.intent.action.VIEW', '-d', quotedUri, '-p', PKG]);
  console.log(`OPENED ${uri}`);
} else if (cmd === 'launch') {
  adbExec(adb, serial, ['shell', 'am', 'start', '-W', '-n', `${PKG}/${ACTIVITY}`]);
  console.log(`LAUNCHED ${PKG}/${ACTIVITY}`);
} else if (cmd === 'back') {
  adbExec(adb, serial, ['shell', 'input', 'keyevent', '4']);
} else if (cmd === 'key') {
  if (!rest[0]) die('key requires <keycode>');
  adbExec(adb, serial, ['shell', 'input', 'keyevent', rest[0]]);
} else if (cmd === 'swipe') {
  if (rest.length < 4) die('swipe requires <x1> <y1> <x2> <y2> [ms]');
  swipe(adb, serial, Number(rest[0]), Number(rest[1]), Number(rest[2]), Number(rest[3]), rest[4] ? Number(rest[4]) : 350);
} else if (cmd === 'shot') {
  const outPath = rest[0];
  if (!outPath) die('shot requires <out.png>');
  const buf = adbExec(adb, serial, ['exec-out', 'screencap', '-p'], { binary: true });
  if (buf.length < 8 || buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) {
    die(`screencap did not return a valid PNG (${buf.length} bytes)`);
  }
  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
  fs.writeFileSync(outPath, buf);
  console.log(`SHOT ${outPath} (${buf.length} bytes)`);
} else {
  die(`unknown command: ${cmd}`);
}
