import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FLOOR_PALETTES, MAX_FLOORS, type CloneUrl, parseCloneUrl } from '../shared/floors.js';
import type { FolderChoice, ProjectsDirState, RepoChoice } from '../shared/protocol.js';
import { isGitlabHost } from './gitlab.js';
import { FloorCleanup } from './floor-cleanup.js';
import { Engine, execute } from './rust-engine.js';

export type FloorDef = { id: string; name: string; repo?: string; dir: string; palette: number; addedBy: string; addedAt: number };
export type FolderListing = { dir: string; shown: string; git: boolean; blocked?: string; parent?: string; folders: FolderChoice[]; more?: boolean; error?: string };
type ClonePlan = { target: string; parsed?: CloneUrl; reuse?: boolean };
const MAX_FOLDERS = 500;
const REPOS_TTL_MS = 30_000;

export class Building {
  private engine: Engine;
  private cleanup: FloorCleanup;
  private repoCache?: { at: number; repos: Promise<RepoChoice[]> };

  constructor(dataDir: string, defaultProjectsDir: string) {
    this.engine = new Engine('building', { registry: true, office: dataDir, projects: defaultProjectsDir, home: path.resolve(os.homedir()), tmp: os.tmpdir(), max: MAX_FLOORS, palettes: FLOOR_PALETTES.length });
    this.cleanup = new FloorCleanup(dataDir, this.engine);
  }
  get projectsDir(): string {
    return this.engine.call('projects');
  }
  recoverRemovedFloors(home?: string) {
    return this.cleanup.recover(undefined, home ?? this.engine.call<string>('home'));
  }
  projectsDirState(): ProjectsDirState {
    return this.engine.call('workspace');
  }
  setProjectsDir(raw: string, by: string): string | undefined {
    const error = this.engine.call<string | null>('setProjects', { raw, by });
    if (!error) this.repoCache = undefined;
    return error ?? undefined;
  }
  list(): FloorDef[] {
    return this.engine.call('list');
  }
  reorder(id: string, before: string | null): string | undefined {
    return this.engine.call<string | null>('reorder', { id, before }) ?? undefined;
  }
  ensureLocal(dir: string, by: string): FloorDef | undefined {
    return this.engine.call<FloorDef | null>('ensureLocal', { dir: path.resolve(dir), by }) ?? undefined;
  }
  ensureHome(home = os.homedir()): FloorDef | undefined {
    return this.engine.call<FloorDef | null>('ensureHome', { dir: path.resolve(home) }) ?? undefined;
  }
  isHome(id: string): boolean {
    return this.engine.call('isHome', { id });
  }
  hasProjects(): boolean {
    return this.engine.call('hasProjects');
  }
  isLocal(id: string): boolean {
    return this.engine.call('isLocal', { id });
  }
  remove(id: string, by = '?', close?: () => void, identity?: string): FloorDef | string {
    const result = this.engine.call<string | { def: FloorDef; opened: boolean }>('remove', { id, by, identity });
    if (typeof result === 'string') return result;
    close?.();
    const { def, opened } = result;
    try {
      if (opened) this.engine.call('finish', { dir: def.dir, stopped: true });
    } catch (err) {
      console.error(`droid-office: couldn't clean ${def.dir}: ${(err as Error).message}`);
      return `Removed ${def.name}, but cleanup couldn't finish. The office will retry on restart or before adding it back.`;
    }
    return def;
  }
  async addFolder(input: string, by: string) {
    try {
      return this.add(input, by, await this.cleanup.probe(input));
    } catch (err) {
      return `Couldn't add the floor: ${(err as Error).message}`;
    }
  }
  add(input: string, by: string, stopped?: string): FloorDef | string {
    return this.engine.call('add', { input, by, stopped });
  }
  isCloneUrl(raw: string): boolean {
    return Boolean(parseCloneUrl(raw, isGitlabHost));
  }
  async cloneAndAdd(rawUrl: string, by: string): Promise<FloorDef | string> {
    const parsed = parseCloneUrl(rawUrl, isGitlabHost);
    if (!parsed) return 'Use a valid GitHub or GitLab repository URL, like https://github.com/owner/repo';
    const plan = this.engine.call<ClonePlan | string>('reserve', parsed);
    if (typeof plan === 'string') return plan;
    if (plan.reuse) return this.addFolder(plan.target, by);
    try {
      const failure = await execute<string | null>('building', {}, 'clone', plan);
      if (failure) return failure;
      this.repoCache = undefined;
      return await this.addFolder(plan.target, by);
    } catch (err) {
      return `Couldn't clone ${parsed.repo}: ${(err as Error).message}`;
    } finally {
      this.engine.call('release', { dir: plan.target });
    }
  }
  async repos(refresh = false): Promise<RepoChoice[]> {
    const cached = this.repoCache;
    if (cached && !refresh && Date.now() - cached.at < REPOS_TTL_MS) return cached.repos;
    const repos = execute<RepoChoice[]>('building', { projects: this.projectsDir }, 'repos').then((items) => items.sort((a, b) => (b.activeAt ?? '').localeCompare(a.activeAt ?? '') || a.dir.localeCompare(b.dir)));
    this.repoCache = { at: Date.now(), repos };
    return repos;
  }
  async folders(raw?: string): Promise<FolderListing> {
    const result = await execute<FolderListing>('building', this.engine.call('browser'), 'folders', { raw });
    // Keep host-locale collation (including numeric ordering) before truncation.
    result.folders.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
    if (result.folders.length > MAX_FOLDERS) {
      result.folders.length = MAX_FOLDERS;
      result.more = true;
    }
    if (result.folders.length) {
      const git = await execute<boolean[]>(
        'building',
        {},
        'folderGit',
        result.folders.map((f) => f.dir),
      );
      result.folders.forEach((folder, i) => (folder.git = git[i]));
    }
    return result;
  }
}

const files = new Engine('building', {});
export function tildify(p: string): string {
  const home = os.homedir();
  return p === home || p.startsWith(home + path.sep) ? `~${p.slice(home.length)}` : p;
}
export function isCheckout(dir: string): boolean {
  return existsSync(path.join(dir, '.git'));
}
export function originRepo(dir: string): string | undefined {
  return files.call<string | null>('origin', { dir }) ?? undefined;
}
export function configOrigin(dir: string): string | undefined {
  return files.call<string | null>('configOrigin', { dir }) ?? undefined;
}
