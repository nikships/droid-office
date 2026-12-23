// Standalone JSCore script with the same Ghostty binary used by the dashboard.
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

await build({
  configFile: false,
  publicDir: false,
  resolve: { alias: [{ find: './pty-platform.js', replacement: fileURLToPath(new URL('./pty-platform.mjs', import.meta.url)) }] },
  build: {
    target: 'es2022',
    emptyOutDir: false,
    outDir: 'dist/server/server',
    lib: { entry: 'build/pty-jsc.mjs', name: 'OfficeCheckpoint', formats: ['iife'], fileName: () => 'pty-checkpoint.bundle.js' },
  },
});
