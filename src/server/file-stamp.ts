import { statSync, type Stats } from 'node:fs';
/** A file's identity and version: changes when it is replaced, resized or rewritten. */
export const statStamp = (st: Stats): string => `${st.ino}:${st.size}:${st.mtimeMs}`;
/** The stamp of `file`, or undefined when it can't be read. */
export function fileStamp(file: string): string | undefined {
  try {
    return statStamp(statSync(file));
  } catch {
    return undefined;
  }
}
