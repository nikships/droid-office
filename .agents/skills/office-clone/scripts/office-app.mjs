// Launches a built checkout's Electron app against an office clone, on its own fresh profile.
import { spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { nativeClonePage } from './office-run-options.mjs';

const OWNER_DATA = path.join(os.homedir(), 'Library/Application Support/com.nikships.droid-office');

function canonicalPath(input) {
  const missing = [];
  let parent = path.resolve(input);
  while (!existsSync(parent)) {
    missing.unshift(path.basename(parent));
    parent = path.dirname(parent);
  }
  return path.join(realpathSync(parent), ...missing);
}

export function isolatedProfile(userData, ownerData = OWNER_DATA) {
  const resolved = path.resolve(userData);
  const canonical = canonicalPath(resolved);
  const owner = canonicalPath(ownerData);
  if (canonical === owner || canonical.startsWith(`${owner}${path.sep}`)) throw new Error(`refusing the owner's userData ${resolved}`);
  if (existsSync(resolved) && readdirSync(resolved).length) throw new Error(`refusing nonempty userData ${resolved}: choose a fresh profile directory`);
  return resolved;
}

function electronFor(source) {
  const checkout = realpathSync(path.resolve(source));
  const pkg = JSON.parse(readFileSync(path.join(checkout, 'package.json'), 'utf8'));
  if (pkg.name !== 'droid-office' || pkg.main !== 'dist/desktop/main.js' || !existsSync(path.join(checkout, pkg.main))) throw new Error('--source must be a built Droid Office checkout: run npm run build first');
  const exe = createRequire(path.join(checkout, 'package.json'))('electron');
  if (!existsSync(exe)) throw new Error(`no Electron at ${exe}`);
  return { exe, checkout };
}

const pages = async (debugPort) => {
  const res = await fetch(`http://127.0.0.1:${debugPort}/json`, { signal: AbortSignal.timeout(3000) });
  return res.json();
};

/** The clone's office must already run on `port`; the app only attaches to it. */
export async function launchApp({ source, clone, port, userData, debugPort, log, signal }) {
  signal?.throwIfAborted();
  const profile = isolatedProfile(userData);
  const { exe, checkout } = electronFor(source);
  mkdirSync(profile, { recursive: true });
  writeFileSync(path.join(profile, 'settings.json'), `${JSON.stringify({ officeDir: path.join(clone, 'office'), port })}\n`);
  const logFd = openSync(log, 'a');
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(exe, [checkout, `--user-data-dir=${profile}`, `--remote-debugging-port=${debugPort}`], { env, stdio: ['ignore', logFd, logFd], detached: true });
  closeSync(logFd);
  let spawnError;
  child.once('error', (error) => {
    spawnError = error;
  });
  const quit = () => {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      // already gone
    }
  };
  const deadline = Date.now() + 60_000;
  try {
    for (;;) {
      signal?.throwIfAborted();
      if (spawnError || child.exitCode !== null || child.signalCode !== null) throw new Error(`the app exited (${spawnError ?? child.exitCode ?? child.signalCode}); see ${log}`);
      const targets = await pages(debugPort).catch(() => []);
      if (targets.some((t) => t.type === 'page' && nativeClonePage(t.url, port))) break;
      if (Date.now() > deadline) throw new Error(`the app showed no page on :${port} in time; see ${log}`);
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  } catch (error) {
    quit();
    throw error;
  }
  return { pid: child.pid, quit };
}
