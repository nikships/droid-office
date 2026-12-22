import { existsSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

export function runnerOptions(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      out: { type: 'string' },
      size: { type: 'string', default: '1440x900' },
      timeout: { type: 'string', default: '120' },
      source: { type: 'string' },
      desktop: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (positionals.length > 2) throw new Error('expected a clone directory and optional steps file');
  if (values.desktop && !values.source) throw new Error('--desktop requires --source (an isolated native clone app)');
  const timeout = Number(values.timeout);
  if (!/^[1-9]\d*x[1-9]\d*$/.test(values.size) || !Number.isFinite(timeout) || timeout <= 0) throw new Error('--size must be WIDTHxHEIGHT and --timeout must be positive seconds');
  return { ...values, timeout, positional: positionals };
}

/** Native app navigation must retain its trusted localhost origin, not switch it to 127.0.0.1. */
export const runnerUrl = (port, source) => `http://${source ? 'localhost' : '127.0.0.1'}:${port}/dashboard`;
export function nativeClonePage(url, port) {
  try {
    return new URL(url).origin === `http://localhost:${port}`;
  } catch {
    return false;
  }
}

/** The headless shell `droid-office browser install` puts in the office's browser cache. */
export function headlessShell() {
  const roots = [process.env.DROID_OFFICE_BROWSERS_PATH, path.join(os.homedir(), 'Library/Caches/droid-office/browsers'), path.join(os.homedir(), '.cache/droid-office/browsers')].filter(Boolean);
  for (const root of roots) {
    if (!existsSync(root)) continue;
    for (const dir of readdirSync(root)
      .filter((d) => d.startsWith('chromium_headless_shell-'))
      .sort()
      .reverse()) {
      for (const sub of readdirSync(path.join(root, dir))) {
        const exe = path.join(root, dir, sub, process.platform === 'win32' ? 'chrome-headless-shell.exe' : 'chrome-headless-shell');
        if (existsSync(exe)) return exe;
      }
    }
  }
  return undefined;
}
