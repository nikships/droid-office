export type StartupFailureKind = 'platform' | 'macos' | 'chip' | 'native-module' | 'renderer-crashed';
export type StartupFailure = { kind: StartupFailureKind; title: string; detail: string };
export const formatStartupFailure = (f: StartupFailure) => `${f.title}\n\n${f.detail}`;
const failureReason = (err: unknown) => (err instanceof Error ? err.message || err.name : String(err));
export const nativeModuleFailure = (err: unknown): StartupFailure => ({
  kind: 'native-module',
  title: "Droid Office's window module didn't load",
  detail: `The native module that tells the office when its window is covered could not be loaded. Reinstall the latest Droid Office from github.com/nikships/droid-office/releases. If it keeps failing, report this message.\n\n${failureReason(err)}`,
});
export const rendererCrashFailure = (reasons: unknown): StartupFailure => ({
  kind: 'renderer-crashed',
  title: 'The office window crashed',
  detail: `The page that draws the office stopped twice in a minute. Reload it to try again, or quit and open Droid Office again. If it keeps happening, report this message.\n\n${failureReason(reasons)}`,
});
