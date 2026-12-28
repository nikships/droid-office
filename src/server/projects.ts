import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Project } from '../shared/projects.js';

/** Single office writer. Never expose a mutable reference to a committed revision. */
export class ProjectStore {
  private readonly records = new Map<string, Project>();
  private readonly file: string;
  private unreadable = false;
  private version = randomUUID();

  constructor(directory: string) {
    this.file = join(directory, 'projects.json');
    mkdirSync(directory, { recursive: true });
    if (!existsSync(this.file)) return;
    try {
      const projects: Project[] = JSON.parse(readFileSync(this.file, 'utf8'));
      if (!Array.isArray(projects)) throw new Error('Expected projects');
      for (const p of projects) {
        if (!p.id || this.records.has(p.id) || !p.leadId || !Array.isArray(p.history) || !Array.isArray(p.members) || !Array.isArray(p.canvases) || !Number.isSafeInteger(p.revision)) throw new Error('Invalid project');
        this.records.set(p.id, p);
      }
    } catch {
      this.records.clear();
      this.unreadable = true;
      console.error('Cannot read projects.json. Project writes disabled to protect existing work.');
    }
  }

  get etag(): string {
    if (this.unreadable) throw new Error('Recover projects.json before using Projects.');
    return `"${this.version}"`;
  }

  list(): Project[] {
    if (this.unreadable) throw new Error('Recover projects.json before using Projects.');
    return structuredClone([...this.records.values()].sort((a, b) => b.updatedAt - a.updatedAt));
  }

  get(id: string): Project | undefined {
    return structuredClone(this.records.get(id));
  }

  forWorker(workerId: string): Project | undefined {
    for (const p of this.records.values()) if (p.leadId === workerId || p.members.some((m) => m.workerId === workerId)) return structuredClone(p);
    return undefined;
  }

  suspended(workerId: string): boolean {
    for (const p of this.records.values()) {
      const member = p.members.find((m) => m.workerId === workerId);
      if (member || p.leadId === workerId) return p.archived || p.status === 'paused' || p.status === 'accepted' || member?.status === 'paused';
    }
    return false;
  }

  create(input: Pick<Project, 'floorId' | 'name' | 'goal' | 'leadId' | 'members'>): Project {
    const now = Date.now();
    return this.commit({ ...input, id: randomUUID(), revision: 1, goalRevision: 1, createdAt: now, updatedAt: now, archived: false, status: 'active', history: [{ at: now, kind: 'goal', text: input.goal }], canvases: [], data: {} });
  }

  update(id: string, mutate: (p: Project) => void): Project {
    const draft = this.get(id);
    if (!draft) throw new Error('No such project');
    const version = draft.revision;
    mutate(draft);
    if (draft.id !== id || this.records.get(id)?.revision !== version) throw new Error('Project changed. Refresh and try again.');
    const previous = this.records.get(id)!;
    if (draft.status !== previous.status && (draft.status === 'paused' || draft.status === 'accepted')) draft.deliveryEpoch = (previous.deliveryEpoch ?? 0) + 1;
    draft.revision = version + 1;
    draft.updatedAt = Date.now();
    return this.commit(draft);
  }

  private commit(p: Project): Project {
    if (this.unreadable) throw new Error('Recover projects.json before using Projects.');
    const ids = new Set([p.leadId, ...p.members.map((m) => m.workerId)]);
    if (ids.size !== p.members.length + 1) throw new Error('Duplicate project member.');
    for (const other of this.records.values()) {
      if (other.id !== p.id && (ids.has(other.leadId) || other.members.some((m) => ids.has(m.workerId)))) throw new Error('A worker can only belong to one project.');
    }
    const committed = structuredClone(p);
    const next = new Map(this.records).set(p.id, committed);
    const tmp = `${this.file}.${randomUUID()}.tmp`;
    try {
      writeFileSync(tmp, JSON.stringify([...next.values()]), { mode: 0o600, flag: 'wx', flush: true });
      renameSync(tmp, this.file);
    } finally {
      rmSync(tmp, { force: true });
    }
    this.records.set(p.id, committed);
    this.version = randomUUID();
    return p;
  }
}
