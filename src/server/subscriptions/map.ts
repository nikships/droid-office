import { SUBSCRIPTION_MODEL_PREFIX, availabilityWords, type ModelAvailability, type SubscriptionProvider, type SubscriptionProviderKey, type UsageWindow } from '../../shared/subscriptions.js';
import type { RawModels, RawStatus, RawUsage } from './control.js';
import { Engine } from '../rust-engine.js';
const engine = new Engine('usage');
export const usageWindows = (u: NonNullable<RawUsage['accounts']>[number] | undefined): UsageWindow[] => engine.call('windows', u);
export const mapProviders = (status: RawStatus, usage: RawUsage | undefined, now: number): SubscriptionProvider[] => engine.call('providers', { status, usage, at: now });
export const providersFromUsage = (usage: RawUsage | undefined): SubscriptionProvider[] => engine.call('legacy', usage);
type Models = { availability: Record<string, ModelAvailability>; providers: Record<string, SubscriptionProviderKey>; names: Record<string, string> };
export const mapAvailability = (models: RawModels) => engine.call<Models>('models', models).availability;
export const modelProviders = (models: RawModels) => engine.call<Models>('models', models).providers;
export const modelNames = (models: RawModels | undefined) => engine.call<Models>('models', models).names;
export function stripPrefix(name: string): string {
  return name.replace(/^DroidProxy:\s*/i, '');
}
export const fallbackName = (id: string): string => (id.startsWith(SUBSCRIPTION_MODEL_PREFIX) ? id.slice(SUBSCRIPTION_MODEL_PREFIX.length) : id);
function reasonWords(a: ModelAvailability, now: number): string {
  const words = availabilityWords(a, now);
  return a.state === 'exhausted' || a.state === 'signed-out' ? words.charAt(0).toLowerCase() + words.slice(1) : words;
}
export const hireRefusal = (name: string, a: ModelAvailability, now: number): string => `Can't hire on ${name}: ${reasonWords(a, now)}.`;
