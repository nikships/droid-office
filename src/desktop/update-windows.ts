import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
export type UpdateWindows = { open: boolean };
export function saveUpdateWindows(file: string, windows: UpdateWindows) {
  try {
    void (mkdirSync(path.dirname(file), { recursive: true }), writeFileSync(file, `${JSON.stringify(windows)}\n`, { mode: 0o600 }));
  } catch {}
}
export function takeUpdateWindows(file: string): UpdateWindows | undefined {
  try {
    const text = readFileSync(file, 'utf8');
    unlinkSync(file);
    const raw: unknown = JSON.parse(text);
    if (!raw || typeof raw !== 'object') return;
    if ('open' in raw && typeof raw.open === 'boolean') return { open: raw.open };
  } catch {}
}
