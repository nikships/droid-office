import { Engine } from './rust-engine.js';
import path from 'node:path';
import { forgeVars } from '../shared/prompts.js';
import type { ProjectInfo } from '../shared/protocol.js';
import { INCLUDE_FILE, SETUP_FILE, cleanPatterns, describeSetup, setupProblem, type SetupChange, type SetupInputs, type WorktreeSetupOverride, type WorktreeSetupState } from '../shared/worktree-setup.js';
import { officePrompt, type PromptSource } from './prompts.js';
import { inspectCommit, planKey, setupState, writeOverride } from './worktree-setup.js';

export class FloorSetup {
  private readonly state = new Engine('floor', { service: 'setup' });
  private readonly dataDir: string;
  constructor(
    private id: string,
    private project: ProjectInfo,
    private prompts: PromptSource,
    private start: () => { base: string; from?: string },
  ) {
    this.dataDir = path.join(project.dir, '.droid-office');
  }
  read(recheck = false): WorktreeSetupState {
    const { dir, forge } = this.project;
    if (!this.project.branch) return setupState(this.id, dir, this.dataDir, false);
    let branch: string | undefined;
    let inputs: SetupInputs;
    try {
      const { base, from } = this.start();
      branch = from ?? base.slice(0, 8);
      const cached = this.state.call<SetupInputs | null>('cached', { base, recheck });
      inputs = cached ?? inspectCommit(dir, base);
      if (!cached) this.state.call('inspected', { base, inputs });
    } catch {
      inputs = { error: 'Could not inspect the starting commit. Check the repository’s default branch and try again.' };
    }
    const state = setupState(this.id, dir, this.dataDir, true, inputs, branch);
    const warning = this.state.call<WorktreeSetupState['warning'] | null>('warning', { revision: state.revision, warning: state.warning });
    if (warning) state.warning = warning;
    const now = describeSetup(state.resolved);
    state.task = officePrompt(this.prompts, 'worktree.setup', { file: SETUP_FILE, include: INCLUDE_FILE, now, ...forgeVars(forge) });
    return state;
  }
  save(change: SetupChange, by: string, revision: string): WorktreeSetupState {
    const state = this.read();
    const problem = change !== null && change !== 'automatic' ? setupProblem(change) : undefined;
    const patterns = !problem && change && change !== 'automatic' ? cleanPatterns(change.copy) : undefined;
    const override = this.state.call<WorktreeSetupOverride | null>('override', { state, change, by, revision, at: Date.now(), problem, patterns });
    writeOverride(this.dataDir, override);
    this.state.call('saved');
    return this.read();
  }
  completed(failed: boolean, key: string) {
    const state = this.read();
    this.state.call('completed', { plan: planKey(state.resolved), key, failed, revision: state.revision });
  }
}
