import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { sourceAppDir } from './hot-reload.js';
/** The checkout's commit when the office runs from one, else the packaged release's version. */
export function officeVersion(appDir = sourceAppDir() ?? process.cwd()): string {
  if (existsSync(path.join(appDir, '.git')))
    try {
      return execFileSync('git', ['log', '-1', '--format=%h', 'HEAD'], { cwd: appDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    } catch {}
  try {
    return JSON.parse(readFileSync(path.join(appDir, 'package.json'), 'utf8')).version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}
