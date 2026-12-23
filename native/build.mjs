import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mac = process.platform === 'darwin';
if (!mac && process.platform !== 'linux') process.exit(0);
if (mac && process.arch !== 'arm64') throw new Error('Build Droid Office on an Apple silicon Mac with arm64 Node.js.');
const binaries = mac ? [] : ['--bin', 'office-pty', '--bin', 'office-worker'];
execFileSync('cargo', ['build', '--release', '--locked', ...binaries], {
  cwd: path.join(root, 'src/desktop'),
  stdio: 'inherit',
  env: { ...process.env, MACOSX_DEPLOYMENT_TARGET: '14.0' },
});
if (mac) execFileSync(path.join(root, 'src/desktop/target/release/office-package'), ['--quick-send'], { cwd: root, stdio: 'inherit' });
