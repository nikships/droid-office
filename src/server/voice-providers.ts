import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { execute } from './rust-engine.js';
import os from 'node:os';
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
  if (!provider.ready) throw new Error('Set up this voice provider before using it.');
  const args = [voice];
  const dir = await mkdtemp(path.join(os.tmpdir(), 'office-voice-'));
  const out = path.join(dir, `sentence.${provider.format}`);
  args.push(out);
  const script = path.join(provider.dir, 'synth');
  const signal = AbortSignal.any([cancelled, AbortSignal.timeout(60_000)]);
  try {
    const helper = process.platform === 'darwin' && (await bundledFish(provider)) ? workerHelper() : undefined;
    const node = !helper && provider.runtime === 'node';
    const command = helper ?? (node ? process.execPath : script);
    if (helper) args.unshift('synth');
    else if (node) args.unshift(script);
    signal.throwIfAborted();
    await new Promise<void>((resolve, reject) => {
      const child = spawn(command, args, {
        cwd: provider.dir,
        detached: process.platform !== 'win32',
        stdio: ['pipe', 'ignore', 'ignore'],
        env: {
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          TMPDIR: process.env.TMPDIR,
        },
      });
      const stop = () => {
        try {
          if (child.pid && process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL');
          else child.kill('SIGKILL');
        } catch {
          // The process exited before the abort handler ran.
        }
      };
      signal.addEventListener('abort', stop, { once: true });
      void (child.stdin.on('error', () => {}), child.stdin.end(text));
      child.on('error', (error) => {
        signal.removeEventListener('abort', stop);
        reject(error);
      });
      child.on('close', (code) => {
        signal.removeEventListener('abort', stop);
        if (signal.aborted) reject(signal.reason);
        else if (code !== 0) reject(new Error('The provider could not synthesize this sentence.'));
        else resolve();
      });
      if (signal.aborted) stop();
    });
    const { data, words } = await execute<{ data: string; words?: VoiceWordTiming[] }>('voice', {}, 'audio', { file: out, format: provider.format, wordTimestamps: provider.wordTimestamps });
    signal.throwIfAborted();
    return { audio: Buffer.from(data, 'base64'), ...(words ? { words } : {}) };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
