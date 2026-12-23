// Launches a checkout's signed Rust app against an office clone, on its own fresh profile.
import { execFileSync, spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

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

// Check the outer app's Developer ID separately from nested signed helpers.
export function signedExecutable(source) {
  if (process.platform !== 'darwin') throw new Error('--source requires a signed Mac build on macOS');
  const checkout = realpathSync(source);
  const app = path.join(checkout, 'release/mac-arm64/Droid Office.app');
  const exe = path.join(app, 'Contents/MacOS/Droid Office');
  if (!existsSync(exe) || !existsSync(path.join(app, 'Contents/Helpers/node'))) throw new Error(`expected a packaged Rust companion at ${app}`);
  const requirement = 'anchor apple generic and identifier "com.nikships.droid-office" and certificate leaf[subject.OU] = "NW6B3R27LQ" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists';
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
  execFileSync('/usr/bin/codesign', ['--verify', `-R=${requirement}`, app]);
  return exe;
}

/** The clone's office must already run on port. Check the host's own attachment
 * announcement without opening any inspector port or injecting page scripts. */
export async function launchApp({ source, clone, port, userData, log, signal, timeout }) {
  signal.throwIfAborted();
  if (!Number.isInteger(port) || port < 1 || port > 65535 || port === 4600) throw new Error('expected an isolated clone port');
  const profile = isolatedProfile(userData);
  const exe = signedExecutable(source);
  mkdirSync(profile, { recursive: true });
  writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({ officeDir: path.join(clone, 'office'), port, notify: false }), { mode: 0o600 });
  const logFd = openSync(log, 'a', 0o600);
  let child;
  try {
    child = spawn(exe, [`--user-data-dir=${profile}`], { stdio: ['ignore', logFd, logFd] });
  } finally {
    closeSync(logFd);
  }
  let spawnError;
  child.once('error', (error) => {
    spawnError = error;
  });
  const assertAlive = () => {
    if (spawnError || child.exitCode !== null || child.signalCode !== null) throw new Error(`the app exited (${spawnError ?? child.exitCode ?? child.signalCode}); see ${log}`);
  };
  const quit = () => {
    if (child.pid && !child.killed && child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
  };
  const endpoint = path.join(profile, 'quick-send.json');
  const deadline = Date.now() + timeout * 1000;
  try {
    for (;;) {
      signal.throwIfAborted();
      assertAlive();
      if (existsSync(endpoint)) {
        const attached = JSON.parse(readFileSync(endpoint, 'utf8'));
        if (attached.pid !== child.pid || attached.port !== port) throw new Error('the native endpoint does not belong to the launched app and clone');
        return { pid: child.pid, quit, assertAlive };
      }
      if (Date.now() > deadline) throw new Error(`the app did not attach to :${port} in time; see ${log}`);
      await sleep(200, undefined, { signal });
    }
  } catch (error) {
    quit();
    throw error;
  }
}
