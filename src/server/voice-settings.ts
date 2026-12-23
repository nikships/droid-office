import { Engine } from './rust-engine.js';
import path from 'node:path';
import { defaultVoiceNarrationSettings, VOICE_PROFILES, type VoiceLocalModel, type VoiceNarrationSettings, type VoiceProfile } from '../shared/voice-settings.js';
import { parseLabelEndpointUrl } from '../shared/worker-labels.js';
import { type VoiceProviders, synthVoice } from './voice-providers.js';
import type { VoiceRewriteEndpoint } from './voice-rewrite.js';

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

const LOCAL_MODEL = {
  kokoro: 'Kokoro (mlx-community/Kokoro-82M-bf16; neutral stock voices)',
  'drama-3': 'Drama 3 (mlx-community/fish-audio-drama-3-4bit; reference clips; may not synthesize in real time)',
} satisfies Record<VoiceLocalModel, string>;

export function voiceProviderSetupTask(root: string, description: string, local?: VoiceLocalModel) {
  const target = local ? `Install the optional Apple Silicon local MLX-Audio model ${LOCAL_MODEL[local]}. Use the provider ID ${local}.` : `Set up a voice provider or model with the owner. Requested setup: ${JSON.stringify(description)}`;
  return [
    target,
    `Work in your own worktree. Do not modify its shared checkout or commit credentials or provider files. The office-wide provider directory is ${root}.`,
    'Talk with the owner to determine the model, voices, tag/SSML support and how they want to supply the key. Ask them to put any credential in a mode 0600 file in the provider directory; do not ask them to paste it into chat or print a key in terminal output. Never read other provider credentials.',
    'Install a private directory named with a lowercase letters, numbers and hyphens identifier starting with a letter. Write provider.json with id (same as the directory name), name, format (mp3 or wav), integer sampleRate, and boolean wordTimestamps. Write notes.md with concise speech markup rules.',
    'Write an executable synth script. Its arguments are voice ID and the absolute output filename, and it reads UTF-8 text to speak from standard input. The working directory is the provider directory. It must write one complete audio file at the requested path. For wordTimestamps, also write <output>.words.json with an ordered array of {text,startMs,endMs} for fully spoken words, with times relative to audio start. Include no secrets in synth output or diagnostics.',
    'Run the synth script locally with a short test phrase and verify the audio is playable. Tell the owner the provider ID and a usable voice ID, and ask them to listen using Try voice in Settings \u2192 Voice. Fix failures with the owner before reporting completion.',
  ].join('\n\n');
}
