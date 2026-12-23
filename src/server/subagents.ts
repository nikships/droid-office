import { homedir } from 'node:os';
import path from 'node:path';
import { AGENT_EFFORTS, SUBAGENT_DEFAULTS, SUBAGENT_MAX_PER_LEAD, SUBAGENT_MODEL_NOTE_MAX, SUBAGENT_MODELS_MAX, type SubagentSettings, type SubagentsState } from '../shared/protocol.js';
import { Engine } from './rust-engine.js';
export const FACTORY_SKILLS_DIR = path.join(homedir(), '.factory', 'skills');
export const SKILL_MARK = '<!-- Written by Droid Office (⚙️ Settings → Subagents & visits), which keeps this file up to date: edits here are overwritten. Turn the skill off there to remove it. -->';
export const WHITEBOARD_SKILL_MARK = '<!-- Written by Droid Office (⚙️ Settings → Droid → Whiteboard skill), which keeps this file up to date: edits here are overwritten. Turn the skill off there to remove it. -->';
const limits = { efforts: AGENT_EFFORTS, max: SUBAGENT_MAX_PER_LEAD, noteMax: SUBAGENT_MODEL_NOTE_MAX, modelsMax: SUBAGENT_MODELS_MAX };
const setup = new Engine('setup', limits);
export function removeBundledSkills(skillsDir: string | undefined): string[] {
  return setup.call('skills.legacy', { skillsDir, mark: SKILL_MARK, whiteboard: WHITEBOARD_SKILL_MARK });
}
export function cleanSettings(raw: unknown, base: SubagentSettings = SUBAGENT_DEFAULTS): SubagentSettings {
  return setup.call('subagents.clean', { raw, base });
}
export class Subagents {
  private service: Engine;
  constructor(
    dataDir: string,
    private onState: (state: SubagentsState) => void,
  ) {
    this.service = new Engine('setup', { mode: 'subagents', ...limits, dataDir, defaults: SUBAGENT_DEFAULTS });
  }
  get settings(): SubagentSettings {
    return this.service.call('subagents.settings');
  }
  state(): SubagentsState {
    return this.service.call('subagents.state');
  }
  set(raw: unknown, by: string): string | undefined {
    const error = this.service.call<string | null>('subagents.set', { raw, by, at: Date.now() });
    if (error) return error;
    this.onState(this.state());
    return undefined;
  }
}
