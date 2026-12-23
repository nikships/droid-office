import { writeFileSync } from 'node:fs';
import { Engine } from './rust-engine.js';
import path from 'node:path';
import {
  INCLUDE_FILE,
  PROJECT_FILES,
  SETUP_FILE,
  cleanPatterns,
  detectSetup,
  parsePatterns,
  parseSetupFile,
  resolveSetup,
  setupProblem,
  suggestNestedSetup,
  type SetupInputs,
  type WorktreeSetupOverride,
  type WorktreeSetupState,
} from '../shared/worktree-setup.js';
const OVERRIDE_FILE = 'worktree-setup.json';
const SCRIPT_FILE = 'worktree-setup.cjs';
const PLANS_DIR = 'setup';
const engine = new Engine('checkout');
export type SetupStep = { dir: string; root: string; label?: string; setup?: string; from?: string; copy: string[]; problem?: string };
export function readOverride(dataDir: string): WorktreeSetupOverride | undefined {
  try {
    const raw = engine.call<string | null>('readOverride', { dir: dataDir });
    if (raw === null) return;
    const o = JSON.parse(raw) as WorktreeSetupOverride;
    if (setupProblem(o) || (o.automatic !== undefined && typeof o.automatic !== 'boolean')) throw new Error();
    return { setup: o.setup.trim(), copy: cleanPatterns(o.copy), by: typeof o.by === 'string' ? o.by : undefined, at: typeof o.at === 'number' ? o.at : undefined, ...(o.automatic ? { automatic: true } : {}) };
  } catch {
    throw new Error(`Could not read .droid-office/${OVERRIDE_FILE}. Save a new setup or reset this floor.`);
  }
}
export function writeOverride(dataDir: string, override: WorktreeSetupOverride | null) {
  const problem = override && setupProblem(override);
  if (problem) throw new Error(problem);
  engine.call('writeOverride', { dir: dataDir, value: override });
}
function inspect(dir: string, base?: string): SetupInputs {
  const raw = engine.call<{ files: string[]; error?: string; [SETUP_FILE]?: string; [INCLUDE_FILE]?: string }>('setupInputs', { dir, base, files: PROJECT_FILES });
  if (raw.error) return { error: raw.error };
  const has = (name: string) => raw.files.includes(name);
  const out: SetupInputs = {};
  try {
    const file = raw[SETUP_FILE];
    if (file !== undefined) out.repo = parseSetupFile(file);
    const include = raw[INCLUDE_FILE];
    if (include !== undefined) {
      if (include.includes('\0')) throw new Error();
      out.include = parsePatterns(include);
    }
    const detected = detectSetup(has);
    if (detected) out.detected = detected;
    if (!hasRepoSetup(out) && !out.repo?.error) {
      if (detected) out.suggestion = detected;
      else if (has('pom.xml')) out.suggestion = { setup: `${has('mvnw') ? './mvnw' : 'mvn'} -B dependency:go-offline`, from: ['pom.xml'] };
    }
  } catch {
    out.error = `Could not read the worktree configuration. Check that ${SETUP_FILE} and ${INCLUDE_FILE} are regular text files up to 64 KB.`;
  }
  return out;
}
export function inspectCheckout(dir: string): SetupInputs {
  return inspect(dir);
}
export function inspectCommit(dir: string, base: string): SetupInputs {
  const inputs = inspect(dir, base);
  inspectProjects(inputs, dir, base);
  return inputs;
}
function inspectProjects(inputs: SetupInputs, dir: string, base: string) {
  if (inputs.suggestion || inputs.error || inputs.repo?.error || hasRepoSetup(inputs)) return;
  try {
    const files = new Set(engine.call<string[]>('projects', { dir, base, files: PROJECT_FILES }));
    inputs.suggestion = suggestNestedSetup(files);
  } catch {
    inputs.error = 'Could not check the tracked projects for automatic setup. Recheck the floor or choose a custom command.';
  }
}
const hasRepoSetup = (inputs: SetupInputs) => inputs.repo?.setup !== undefined || inputs.repo?.copy !== undefined;
export function planKey(plan: Pick<SetupStep, 'setup' | 'copy'>) {
  return engine.call<string>('planKey', plan);
}
export function setupState(floor: string, checkout: string, dataDir: string, git: boolean, preview?: SetupInputs, branch?: string): WorktreeSetupState {
  const inputs = preview ?? (git ? inspectCheckout(checkout) : {});
  let saved: WorktreeSetupOverride | undefined;
  let overrideError: string | undefined;
  if (git) {
    try {
      saved = readOverride(dataDir);
    } catch (err) {
      overrideError = (err as Error).message;
    }
  }
  if (!preview && saved?.automatic) inspectProjects(inputs, checkout, 'HEAD');
  const fallback = resolveSetup(inputs);
  const { chosen, warning, error, revision } = engine.call<Pick<WorktreeSetupState, 'warning' | 'error' | 'revision'> & { chosen: boolean }>('setupState', { floor, git, inputs, saved, branch, overrideError, fallback });
  const override = chosen ? saved : undefined;
  const resolved = override ? resolveSetup({ override }) : fallback;
  return { floor, git, ...inputs, branch, override, resolved, warning, error, revision };
}
export function setupStep(root: string, dir: string, dataDir: string, label?: string): SetupStep | undefined {
  return engine.call<SetupStep | null>('setupStep', { root, dir, label, state: setupState('', dir, dataDir, true) }) ?? undefined;
}
export const planFile = (dataDir: string, workerId: string) => path.join(dataDir, PLANS_DIR, `${workerId}.json`);
export function writePlan(dataDir: string, workerId: string, steps: SetupStep[]): string {
  return engine.call('writePlan', { dir: dataDir, workerId, steps });
}
export function writeSetupScript(dataDir: string): string {
  const file = path.join(dataDir, SCRIPT_FILE);
  return writeFileSync(file, SETUP_SCRIPT, { mode: 0o600 }), file;
}
const SETUP_SCRIPT = `'use strict';
const { execFileSync, spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const path = require('path');

const dim = (s) => '\\x1b[2m' + s + '\\x1b[0m';
const say = (s) => process.stdout.write(s + '\\n');

function report(body) {
  return new Promise((done) => {
    const { DROID_OFFICE_HOOK_URL: base, DROID_OFFICE_WORKER_ID: worker, DROID_OFFICE_HOOK_TOKEN: token } = process.env;
    if (!base || !worker || !token) return done();
    const url = new URL(base + '/hooks/droid');
    url.searchParams.set('worker', worker);
    url.searchParams.set('event', 'WorktreeSetup');
    const req = http.request(url, { method: 'POST', timeout: 3000, headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' } }, (res) => {
      res.resume();
      res.on('end', done);
    });
    req.on('error', () => done());
    req.on('timeout', () => req.destroy());
    req.end(JSON.stringify({ hook_event_name: 'WorktreeSetup', ...body }));
  });
}

function copy(step) {
  if (!step.copy.length) return;
  const args = ['ls-files', '-z', '--others', '--ignored', ...step.copy.map(p => '--exclude=' + p), '--', '.', ':(exclude).droid-office'];
  const listed = execFileSync('git', args, { cwd: step.root, encoding: 'utf8', timeout: 10000, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }).split('\\0');
  const copied = [];
  const errors = [];
  for (const rel of listed) {
    const parts = rel.split('/');
    if (!rel || rel.endsWith('/') || parts.some(p => p === '.droid-office' || p === '.git' || p === '..')) continue;
    const to = path.join(step.dir, rel);
    try {
      // A different branch may have a symlink where the checkout has a directory.
      let parent = step.dir;
      for (const part of parts.slice(0, -1)) {
        parent = path.join(parent, part);
        const st = fs.lstatSync(parent, { throwIfNoEntry: false });
        if (!st) fs.mkdirSync(parent);
        else if (!st.isDirectory()) throw new Error('Destination parent is not a directory');
      }
      if (fs.lstatSync(to, { throwIfNoEntry: false })) continue;
      const source = path.join(step.root, rel);
      const st = fs.lstatSync(source);
      if (!st.isFile() && !st.isSymbolicLink()) throw new Error('Not a regular file or symlink');
      fs.cpSync(source, to, { force: false, errorOnExist: true, verbatimSymlinks: true, mode: fs.constants.COPYFILE_FICLONE });
      copied.push(rel);
    } catch (err) {
      errors.push('Could not copy ' + rel + ': ' + err.message);
    }
  }
  if (copied.length) say(dim('Copied from the checkout: ' + copied.join(', ')));
  if (errors.length) throw new Error(errors.slice(0, 10).join('\\n'));
}

// Piped rather than inherited so the end of what it printed can go to the office: Droid clears the
// terminal when it starts.
function run(step, env) {
  return new Promise((done) => {
    let tail = '';
    const keep = (chunk) => {
      process.stdout.write(chunk);
      tail = (tail + chunk.toString()).slice(-6000);
    };
    const child = spawn(step.setup, { cwd: step.dir, env, shell: true, stdio: ['inherit', 'pipe', 'pipe'] });
    child.stdout?.on('data', keep);
    child.stderr?.on('data', keep);
    child.on('error', (err) => done({ code: 127, tail: tail + String(err.message) }));
    child.on('close', (code) => done({ code: code === null ? 1 : code, tail }));
  });
}

async function main() {
  const file = process.argv[2];
  let plan;
  try {
    plan = JSON.parse(fs.readFileSync(file, 'utf8'));
    fs.rmSync(file, { force: true });
    if (!Array.isArray(plan.steps) || !plan.steps.length || plan.steps.some(s =>
      !s || !path.isAbsolute(s.root) || !path.isAbsolute(s.dir) || !Array.isArray(s.copy) ||
      s.copy.some(p => typeof p !== 'string') || (s.setup !== undefined && typeof s.setup !== 'string')
    )) throw new Error();
  } catch {
    const output = 'Could not read the worktree setup plan. The agent starts anyway.';
    say(output);
    return report({ phase: 'done', failed: [{ command: 'Read setup plan', code: 1, output }] });
  }
  const steps = plan.steps;
  const commands = steps.filter((s) => s.setup).map((s) => s.setup);
  await report({ phase: 'start', commands });
  const failed = [];
  for (const step of steps) {
    if (step.label) say('\\x1b[1m' + step.label + '\\x1b[0m');
    const problem = (command, output) => {
      say(output);
      failed.push({ command, code: 1, label: step.label, output: output.slice(-2000) });
    };
    if (step.problem) problem('Read worktree setup', step.problem);
    try {
      copy(step);
    } catch (err) {
      problem('Copy local files', err.message);
    }
    if (!step.setup) continue;
    say('\\x1b[1;38;5;208m› Setting up this worktree:\\x1b[0m ' + step.setup + (step.from ? dim(' (' + step.from + ')') : ''));
    const started = Date.now();
    const env = { ...process.env, DROID_OFFICE_ROOT_PATH: step.root, DROID_OFFICE_WORKTREE_PATH: step.dir };
    delete env.ELECTRON_RUN_AS_NODE;
    const { code, tail } = await run(step, env).catch(err => ({ code: 127, tail: err.message }));
    const took = Math.round((Date.now() - started) / 1000) + 's';
    if (code === 0) say('\\x1b[32m✓ Set up in ' + took + '\\x1b[0m');
    else {
      const output = tail.replace(/\\x1b\\[[0-9;?]*[A-Za-z]/g, '').replace(/\\r/g, '').trim().split('\\n').slice(-40).join('\\n');
      failed.push({ command: step.setup, code, label: step.label, output });
      say('\\x1b[31m✗ Setup failed with exit code ' + code + ' after ' + took + '. The agent starts anyway.\\x1b[0m');
    }
  }
  say('');
  await report({ phase: 'done', failed, key: plan.key });
}

main().then(
  () => process.exit(0),
  async () => {
    const output = 'Could not finish worktree setup. The agent starts anyway.';
    say(output);
    await report({ phase: 'done', failed: [{ command: 'Run setup plan', code: 1, output }] }).catch(() => {});
    process.exit(0);
  },
);
`;
