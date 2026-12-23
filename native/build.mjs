import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, renameSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mac = process.platform === 'darwin';
if (mac && process.arch !== 'arm64') throw new Error('Build Droid Office on an Apple silicon Mac with arm64 Node.js.');
const build = (...args) =>
  execFileSync('cargo', ['build', '--release', '--locked', ...args], {
    cwd: path.join(root, 'src/desktop'),
    stdio: 'inherit',
    env: { ...process.env, MACOSX_DEPLOYMENT_TARGET: '14.0' },
  });
// Build the helper and the binding in the same Cargo invocation so the
// engine is compiled once with the workspace's unified feature set.
if (mac || process.platform === 'linux') build('-p', 'office-bindings', '-p', 'droid-office');
else build('-p', 'office-bindings');
const extension = mac ? 'liboffice_bindings.dylib' : process.platform === 'win32' ? 'office_bindings.dll' : 'liboffice_bindings.so';
const target = path.join(root, 'native/engine/build');
mkdirSync(target, { recursive: true });
const temp = path.join(target, `office-engine.${process.pid}.tmp`);
// Existing offices can keep their loaded copy until the next restart.
copyFileSync(path.join(root, 'src/desktop/target/release', extension), temp);
renameSync(temp, path.join(target, 'office-engine.node'));
if (mac) {
  execFileSync(path.join(root, 'src/desktop/target/release/office-package'), ['--quick-send'], { cwd: root, stdio: 'inherit' });
}
