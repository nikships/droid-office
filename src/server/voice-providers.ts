import { voiceJob } from './voice-job.js';
import { execute } from './rust-engine.js';

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { VoiceProviderInfo } from '../shared/voice-settings.js';
import type { VoiceWordTiming } from '../shared/voice-wire.js';
import { workerHelper } from './worker-runtime/process.js';

const ASSETS = fileURLToPath(new URL('./voice-providers/fish/', import.meta.url));
export type VoiceProvider = VoiceProviderInfo & { dir: string; notes: string; runtime?: 'node' };
export type SynthesizedVoice = { audio: Buffer; words?: VoiceWordTiming[] };

export class VoiceProviders {
  readonly root: string;
  private installed?: Promise<void>;
  constructor(dataDir: string) {
    this.root = path.join(dataDir, 'voice-providers');
  }
  initialize() {
    return (this.installed ??= execute<boolean>('voice', {}, 'install', { root: this.root, assets: ASSETS }).then((ok) => {
      if (!ok) this.installed = undefined;
    }));
  }
  async get(id: string): Promise<VoiceProvider | undefined> {
    await this.initialize();
    return (await execute<VoiceProvider | null>('voice', {}, 'provider', { id, root: this.root })) ?? undefined;
  }
  async list(): Promise<VoiceProviderInfo[]> {
    await this.initialize();
    const providers = await execute<VoiceProviderInfo[]>('voice', {}, 'providers', { root: this.root });
    return providers.sort((a, b) => a.name.localeCompare(b.name));
  }
}

/** Recheck on every sentence because an owner can edit installed providers at any time. */
export function bundledFish(provider: VoiceProvider): Promise<boolean> {
  return execute('voice', {}, 'bundled', { provider, assets: ASSETS });
}

/** The provider sees text over stdin, never on the process command line. It can only report back through the audio file and word sidecar. */
export async function synthVoice(provider: VoiceProvider, voice: string, text: string, cancelled: AbortSignal): Promise<SynthesizedVoice> {
  const helper = process.platform === 'darwin' && provider.id === 'fish' && provider.runtime === 'node' ? workerHelper() : undefined;
  const { data, words } = await voiceJob<{ data: string; words?: VoiceWordTiming[] }>('synth', { provider, voice, text, assets: ASSETS, node: process.execPath, helper }, cancelled);
  return { audio: Buffer.from(data, 'base64'), ...(words ? { words } : {}) };
}
