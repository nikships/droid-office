import { Engine } from './rust-engine.js';
import type { AgentChoice, PromptsState } from '../shared/protocol.js';
import { PROMPTS, fillPrompt, isPromptId, type PromptId, type PromptVars } from '../shared/prompts.js';
import { validateWorkerEffort, validateWorkerModel } from './agents.js';
export type PromptSource = { text(id: PromptId): string; agent(): AgentChoice | undefined };
export const officePrompt = (source: PromptSource | undefined, id: PromptId, vars: PromptVars = {}): string => fillPrompt(source ? source.text(id) : PROMPTS[id].text, vars);
export const agentChoiceProblem = (c: AgentChoice): string | undefined => validateWorkerModel('agent', c.model) ?? validateWorkerEffort('agent', c.effort);
export class OfficePrompts implements PromptSource {
  private readonly catalog: Engine;
  constructor(
    dataDir: string,
    private onState: (state: PromptsState) => void,
  ) {
    this.catalog = new Engine('catalog', { dataDir, kind: 'prompts' });
  }
  state(): PromptsState {
    return this.catalog.call('state');
  }
  text(id: PromptId): string {
    return PROMPTS[id].text;
  }
  agent(): AgentChoice | undefined {
    const a = this.state().agent;
    return a && { ...(a.model ? { model: a.model } : {}), ...(a.effort ? { effort: a.effort } : {}) };
  }
  setPrompt(id: unknown, _text: string | null, _by: string): string | undefined {
    return !isPromptId(id) ? 'Unknown prompt' : 'Prompts are read-only';
  }
  setAgent(choice: AgentChoice | null, by: string): string | undefined {
    const error = this.catalog.call<string | null>('setAgent', { choice, by, at: Date.now() });
    if (error) return error;
    this.onState(this.state());
  }
}
