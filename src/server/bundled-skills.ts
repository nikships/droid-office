import { fileURLToPath } from 'node:url';
import type { BundledSkillEntry, BundledSkillsState } from '../shared/protocol.js';
import { Engine } from './rust-engine.js';
export type BundledSkillFile = { relPath: string; content: Buffer; executable: boolean };
export type BundledSkillSpec = { name: string; description: string; userInvocable: boolean; disableModelInvocation: boolean; files: BundledSkillFile[] };
export type SyncBundledSkillsOptions = { skillsDir: string | undefined; sourceDir?: string; on: boolean; disabled: readonly string[]; reviewModel?: string; compatDirs?: readonly string[] };
export type SyncBundledSkillsResult = { entries: BundledSkillEntry[]; problems: string[] };
const setup = new Engine('setup');
export const BUNDLED_SKILL_MARK = setup.call<string>('skills.mark');
export function findBundledSkillsDir(url = import.meta.url): string | undefined {
  return setup.call<string | null>('skills.find', fileURLToPath(url)) ?? undefined;
}
type Parsed = Omit<BundledSkillSpec, 'files'> & { bodyOffset: number };
export function parseSkillFrontmatter(markdown: string): Parsed | undefined {
  return setup.call<Parsed | null>('skills.parse', markdown) ?? undefined;
}
export function withManagedMark(markdown: string): string {
  return setup.call('skills.markdown', markdown);
}
export function discoverBundledSkills(sourceDir = findBundledSkillsDir()): BundledSkillSpec[] {
  type Wire = Omit<BundledSkillSpec, 'files'> & { files: (Omit<BundledSkillFile, 'content'> & { content: string })[] };
  return setup.call<Wire[]>('skills.discover', { sourceDir }).map((skill) => ({ ...skill, files: skill.files.map((file) => ({ ...file, content: Buffer.from(file.content, 'base64') })) }));
}
export function defaultCompatSkillDirs(skillsDir: string): string[] {
  return setup.call('skills.compat', skillsDir);
}
export function removeManagedSkill(targetDir: string): string | undefined {
  return setup.call<string | null>('skills.remove', targetDir) ?? undefined;
}
export function syncBundledSkills(options: SyncBundledSkillsOptions): SyncBundledSkillsResult {
  return setup.call('skills.apply', { ...options, sourceDir: options.sourceDir ?? findBundledSkillsDir() });
}
export class BundledSkills {
  private service: Engine;
  constructor(
    dataDir: string,
    skillsDir: string | undefined,
    private onState: (state: BundledSkillsState) => void,
    opts: { sourceDir?: string; compatDirs?: readonly string[] } = {},
  ) {
    this.service = new Engine('setup', { mode: 'skills', dataDir, skillsDir, sourceDir: opts.sourceDir ?? findBundledSkillsDir(), compatDirs: opts.compatDirs });
  }
  get on(): boolean {
    return this.service.call('skills.on');
  }
  state(): BundledSkillsState {
    return this.service.call('skills.state');
  }
  sync(): string[] {
    return this.service.call<{ problems: string[] }>('skills.sync').problems;
  }
  set(raw: { on?: unknown; disabled?: unknown; reviewModel?: unknown }, by: string): string[] {
    const result = this.service.call<{ changed?: boolean; problems: string[] }>('skills.set', { raw, by, at: Date.now() });
    if (result.changed) this.onState(this.state());
    return result.problems;
  }
}
