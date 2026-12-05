import { readFileSync } from 'node:fs';

const manifest = new URL('../../src/client/style.css', import.meta.url);
const termEngine = new URL('./term-engine/', manifest).href;

/** Inline the manifest's style imports for source assertions and Playwright style tags. */
export function readClientCss({ includeTermEngine = true }: { includeTermEngine?: boolean } = {}): string {
  function expand(file: URL): string {
    if (!includeTermEngine && file.href.startsWith(termEngine)) return '';
    return readFileSync(file, 'utf8').replace(/^@import ['"]((?:\.\.?\/[^'"\r\n]+)|@wterm\/dom\/css)['"];[ \t]*\r?\n/gm, (_line, specifier: string) => {
      const imported = specifier.startsWith('.') ? new URL(specifier, file) : new URL(import.meta.resolve(specifier));
      return expand(imported);
    });
  }
  return expand(manifest);
}
