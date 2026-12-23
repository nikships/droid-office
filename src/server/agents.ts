import { Engine } from './rust-engine.js';
import { isAgentEffort } from '../shared/protocol.js';
export const DROID_MODEL_MAX = 256;
const catalog = new Engine('catalog');
export const isValidDroidModel = (value: unknown): value is string => typeof value === 'string' && catalog.call<boolean>('valid', value);
export const validateWorkerModel = (kind: 'agent' | 'shell', model: unknown): string | undefined =>
  model === undefined ? undefined : kind === 'shell' ? 'Shell workers do not have an agent model' : isValidDroidModel(model) ? undefined : 'Invalid Droid model (expected a model id without whitespace)';
export const validateWorkerEffort = (kind: 'agent' | 'shell', effort: unknown): string | undefined =>
  effort === undefined ? undefined : kind === 'shell' ? 'Shell workers do not have a reasoning effort' : isAgentEffort(effort) ? undefined : 'Invalid effort (expected low, medium, high, xhigh or max)';
