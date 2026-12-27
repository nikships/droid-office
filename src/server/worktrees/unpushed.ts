import { spawn } from 'node:child_process';

// The send-home dialog gives up after 8s, and this is only one part of its check.
const REMOTE_TIMEOUT_MS = 4000;

// Remote-tracking refs can be stale: a narrow fetch refspec never records a push to
// another branch. So when commits look unpushed, ask the remotes what they hold.
// A remote that can't answer excludes nothing, which leaves the local count.
export async function countUnpushed(git: (args: string[]) => Promise<string>, dir: string, tips: string[], besides: string[] = []): Promise<number> {
  const not = ['--not', 'HEAD', '--remotes', ...besides, '--'];
  const local = Number(await git(['rev-list', '--count', ...tips, ...not]));
  if (!local) return 0;
  try {
    const remotes = (await git(['remote'])).split('\n').filter(Boolean);
    const heads = (await Promise.all(remotes.map((remote) => remoteHeads(dir, remote)))).flat();
    if (!heads.length) return local;
    // --stdin goes before --not, which would otherwise flip what it reads on older Git.
    // A remote commit we don't have can't be walked from, so --ignore-missing drops it.
    const exclude = [...new Set(heads)].map((sha) => `^${sha}\n`).join('');
    return Number(await quietGit(dir, ['rev-list', '--count', '--ignore-missing', '--stdin', ...tips, ...not], exclude));
  } catch {
    return local;
  }
}

async function remoteHeads(dir: string, remote: string): Promise<string[]> {
  try {
    const out = await quietGit(dir, ['ls-remote', '--heads', remote]);
    return out.split('\n').flatMap((line) => /^([0-9a-f]{40,64})\t/.exec(line)?.[1] ?? []);
  } catch {
    return [];
  }
}

// Git that never prompts or fetches. It gets its own process group, without a
// terminal for ssh to ask on, so a timeout also stops the helpers holding its pipes.
function quietGit(cwd: string, args: string[], input = ''): Promise<string> {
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
      reject(new Error(`git ${args[0]} timed out`));
    }, REMOTE_TIMEOUT_MS);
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
