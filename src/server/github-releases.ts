import { homedir } from 'node:os';
import { gh } from './github.js';
import { Engine, execute } from './rust-engine.js';
export const ANDROID_RELEASE_REPO = 'nikships/droid-office';
export type GhRunner = (args: string[]) => Promise<string>;
export const ghRunner: GhRunner = (args) => gh(args, homedir(), 20_000);
export type GitHubRelease = { tag_name: string; draft: boolean; prerelease: boolean; assets: { name: string; browser_download_url: string; size: number; digest: string | null; state: string }[] };
const planner = new Engine('forge');
export async function latestGitHubRelease(repo: string, run: GhRunner = ghRunner): Promise<GitHubRelease> {
  if (run === ghRunner) return execute('forge', { dir: homedir(), forge: 'github' }, 'release', { repo });
  const out = await run(planner.call('release.args', { repo }));
  return planner.call('release.parse', { repo, out });
}
export function cachedLatestRelease(repo: string, run: GhRunner = ghRunner, now: () => number = Date.now, ttlMs = 60000) {
  const cache = new Engine('forge');
  let inflight: Promise<GitHubRelease> | undefined;
  return (): Promise<GitHubRelease> => {
    const kept = cache.call<GitHubRelease | null>('release.get', { now: now(), ttl: ttlMs });
    if (kept) return Promise.resolve(kept);
    return (inflight ??= latestGitHubRelease(repo, run)
      .then((release) => {
        cache.call('release.save', { release, now: now() });
        return release;
      })
      .finally(() => {
        inflight = undefined;
      }));
  };
}
