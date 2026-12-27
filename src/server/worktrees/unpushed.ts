import { spawn } from 'node:child_process';

// The send-home dialog gives up after 8s, and this is only one part of its check.
// The recount gets whatever listing the remotes leaves of the whole budget.
const LIST_TIMEOUT_MS = 3500;
const CHECK_TIMEOUT_MS = 5000;
// So `droid-office prune` waits for a hung remote once, not once per branch. Answers
// are never reused, since a branch may have been deleted since.
const HUNG_FOR_MS = 60_000;
const hungUntil = new Map<string, number>();
class TimedOut extends Error {}

// Remote-tracking refs can be stale: a narrow fetch refspec never records a push to
// another branch. So when commits look unpushed, ask the remotes what they hold.
// A remote that can't answer excludes nothing, which leaves the local count.
export async function countUnpushed(git: (args: string[]) => Promise<string>, dir: string, tips: string[], besides: string[] = []): Promise<number> {
  const not = ['--not', 'HEAD', '--remotes', ...besides, '--'];
  const local = Number(await git(['rev-list', '--count', ...tips, ...not]));
  if (!local) return 0;
  const deadline = Date.now() + CHECK_TIMEOUT_MS;
  try {
    const remotes = (await git(['remote'])).split('\n').filter(Boolean);
    const heads = (await Promise.all(remotes.map((remote) => remoteHeads(dir, remote)))).flat();
    if (!heads.length) return local;
    // --stdin goes before --not, which would otherwise flip what it reads on older Git.
    // A remote commit we don't have can't be walked from, so --ignore-missing drops it.
    const exclude = [...new Set(heads)].map((sha) => `^${sha}\n`).join('');
    return Number(await quietGit(dir, ['rev-list', '--count', '--ignore-missing', '--stdin', ...tips, ...not], deadline - Date.now(), exclude));
  } catch {
    return local;
  }
}

async function remoteHeads(dir: string, remote: string): Promise<string[]> {
  const key = `${dir}\0${remote}`;
  if ((hungUntil.get(key) ?? 0) > Date.now()) return [];
  try {
    const out = await quietGit(dir, ['ls-remote', '--heads', remote], LIST_TIMEOUT_MS);
    return out.split('\n').flatMap((line) => /^([0-9a-f]{40,64})\t/.exec(line)?.[1] ?? []);
  } catch (err) {
    if (err instanceof TimedOut) hungUntil.set(key, Date.now() + HUNG_FOR_MS);
    return [];
  }
}

// Git that never prompts or fetches. It gets its own process group, without a
// terminal for ssh to ask on, so a timeout also stops the helpers holding its pipes.
function quietGit(cwd: string, args: string[], timeout: number, input = ''): Promise<string> {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS_REQUIRE: 'never', GCM_INTERACTIVE: 'never', GIT_NO_LAZY_FETCH: '1' };
    const group = process.platform !== 'win32';
    const child = spawn('git', args, { cwd, env, detached: group, stdio: ['pipe', 'pipe', 'ignore'] });
    const chunks: Buffer[] = [];
    const timer = setTimeout(() => {
      try {
        if (group) process.kill(-child.pid!, 'SIGKILL');
        else child.kill('SIGKILL');
      } catch {
        // already gone
      }
      child.stdout.destroy();
      reject(new TimedOut(`git ${args[0]} timed out`));
    }, timeout);
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.stdin.on('error', () => {}).end(input);
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(Buffer.concat(chunks).toString().trim());
      else reject(new Error(`git ${args[0]} failed`));
    });
  });
}
