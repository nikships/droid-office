import { Engine } from './rust-engine.js';
import path from 'node:path';
import { defaultVoiceNarrationSettings, VOICE_PROFILES, VOICE_LOCAL_MODELS, type VoiceLocalModel, type VoiceNarrationSettings, type VoiceProfile } from '../shared/voice-settings.js';
import { parseLabelEndpointUrl } from '../shared/worker-labels.js';
import { type VoiceProvider, type VoiceProviders, synthVoice } from './voice-providers.js';
import type { VoiceOffice } from './voice-session.js';
import type { VoiceRewrite, VoiceRewriteEndpoint } from './voice-rewrite.js';

const defaults = { profiles: VOICE_PROFILES, defaults: defaultVoiceNarrationSettings() };
const engine = new Engine('voice', defaults);
export function readVoiceProfile(value: unknown): VoiceProfile | undefined {
  return engine.call<VoiceProfile | null>('profile', value) ?? undefined;
}
export function selectedVoiceProfile(settings: VoiceNarrationSettings, profileId = settings.profileId) {
  return engine.call<VoiceProfile | null>('selected', { settings, profileId }) ?? undefined;
}

export class VoiceSettingsStore {
  readonly file: string;
  private readonly service: Engine;
  constructor(dataDir: string) {
    this.file = path.join(dataDir, 'voice-settings.json');
    this.service = new Engine('voice', { ...defaults, file: this.file });
  }
  get(): VoiceNarrationSettings {
    return this.service.call('get');
  }
  rewriteKey() {
    return this.service.call<string | null>('key') ?? undefined;
  }
  change(change: unknown): string | undefined {
    return this.service.call<string | null>('change', change) ?? undefined;
  }
  phrase(value: unknown) {
    return this.service.call<{ error: string } | { text: string; profile: VoiceProfile }>('phrase', value);
  }
}
export async function testVoicePhrase(store: VoiceSettingsStore, providers: VoiceProviders, value: unknown, signal: AbortSignal) {
  const phrase = store.phrase(value);
  if ('error' in phrase) return phrase;
  const { text, profile } = phrase;
  const provider = await providers.get(profile.provider);
  if (!provider?.ready) return { error: 'Set up the voice provider before trying this profile.' };
  try {
    const { audio } = await synthVoice(provider, profile.voice, text, signal);
    return { format: provider.format, sampleRate: provider.sampleRate, data: audio.toString('base64') };
  } catch {
    return { error: 'The provider did not return playable audio. Check its setup.' };
  }
}

export function readRewriteEndpoint(root: string, modelId: string, openRouterKey?: string): VoiceRewriteEndpoint {
  const result = engine.call<VoiceRewriteEndpoint & { baseUrl?: unknown }>('endpoint', { root, modelId, key: openRouterKey });
  if (!('baseUrl' in result)) return result;
  // Use the same origin and metadata restrictions as label endpoints.
  const { baseUrl, ...config } = result;
  const url = parseLabelEndpointUrl(baseUrl);
  return 'error' in url ? {} : { ...config, url: url.completionsUrl };
}

const calls = new Engine('calls');
export function voiceProviderSetupTask(root: string, description: string, local?: VoiceLocalModel) {
  return calls.call<string>('provider.setup', { root, description, local });
}

export async function voiceCallConfig(store: VoiceSettingsStore, providers: VoiceProviders, rewrite: VoiceRewrite): ReturnType<VoiceOffice['config']> {
  const settings = store.get();
  const selected = selectedVoiceProfile(settings);
  const config = calls.call<{ error: string } | { profile: VoiceProfile; provider: VoiceProvider; model: string }>('provider.config', {
    selected,
    provider: selected ? await providers.get(selected.provider) : undefined,
    model: settings.rewriteModel,
  });
  if ('error' in config) return config;
  const { profile, provider, model } = config;
  return {
    rewrite: (message, cancel) => rewrite(message, profile, model, cancel),
    synth: async (text, cancel) => ({ ...(await synthVoice(provider, profile.voice, text, cancel)), format: provider.format, sampleRate: provider.sampleRate }),
  };
}

const host = { platform: process.platform, arch: process.arch };
export async function voiceProviderChoices(source: VoiceProviders) {
  const providers = await source.list();
  const localModels = calls.call<VoiceLocalModel[]>('provider.models', { ...host, models: VOICE_LOCAL_MODELS, providers });
  return { providers, localModels };
}

export function voiceSetupFloor(ready: boolean, local: VoiceLocalModel | undefined, current: string | undefined, floors: Iterable<{ id: string; plain?: boolean }>) {
  return calls.call<{ floorId: string } | { error: string }>('provider.floor', { ...host, ready, local, current, floors: Array.from(floors, ({ id, plain }) => ({ id, plain })) });
}
