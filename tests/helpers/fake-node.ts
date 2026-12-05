import { chmodSync, writeFileSync } from 'node:fs';

/**
 * Writes an executable fake CLI backed by Node with NODE_V8_COVERAGE unset.
 * Killing a child Node process that inherited NODE_V8_COVERAGE can leave a
 * 0-byte coverage JSON file, causing `node --test --experimental-test-coverage`
 * to fail when merging coverage reports.
 */
export function writeFakeNode(filePath: string, body: string, mode = 0o700): void {
  const script = `${filePath}.cjs`;
  writeFileSync(script, body.replace(/^#!\/usr\/bin\/env node\r?\n/, ''));
  writeFileSync(filePath, `#!/bin/sh\nunset NODE_V8_COVERAGE\nexport FAKE_ARGV0="$0"\nexec '${process.execPath}' '${script}' "$@"\n`, { mode });
  chmodSync(filePath, mode);
}
