import { rmSync } from 'node:fs';
import path from 'node:path';
import { linearKey, linearUploadUrl, type LinearConnection, type LinearTeamRef } from '../../shared/linear.js';
import type { ImageResult } from '../decor.js';
import { redact } from '../jira.js';
import { LinearApi, LinearError, type Fetch } from './api.js';
import type { SavedConnection, TeamContext } from './mapping.js';
import { restoreConnection, writePrivate } from './storage.js';

const IMAGE_CACHE_BYTES = 64 * 1024 * 1024;
const IMAGE_CACHE_MS = 30 * 60_000;
/** A team's states, labels, members and projects are read again after this long. */
const TEAM_CACHE_MS = 5 * 60_000;
/** The workspace's teams (for the floor's team picker) are read again after this long. */
const TEAMS_MS = 10 * 60_000;

/**
 * The office's one Linear workspace, shared by every floor: a personal API key (full access), kept in
 * the office's .droid-office/linear.json (0600). The key never leaves this class: connection() is what
 * browsers get, and API errors are redacted.
 */
export class LinearOffice {
  private saved?: SavedConnection;
  private api?: LinearApi;
  private teamsAt = 0;
  private teamCache = new Map<string, { at: number; ctx: Promise<TeamContext> }>();
  private imageCache = new Map<string, { type: string; body: Buffer; at: number }>();
  private imageBytes = 0;
  private imageInflight = new Map<string, Promise<ImageResult>>();
  readonly file: string;

  constructor(
    dataDir: string,
    private fetchImpl: Fetch = fetch,
    /** The workspace's teams changed (read again, or a new connection). */
    private onChange: () => void = () => {},
  ) {
    this.file = path.join(dataDir, 'linear.json');
    this.restore();
  }

  /** Who the office works Linear as; undefined while it isn't connected. Never the key. */
  connection(): LinearConnection | undefined {
    const s = this.saved;
    return s ? { workspace: s.workspace, urlKey: s.urlKey, name: s.name, email: s.email, teams: s.teams, by: s.by, at: s.at } : undefined;
  }

  client(): LinearApi | undefined {
    return this.api;
  }

  /** The key's own user id, which a ticket a worker takes is assigned to. */
  get viewerId(): string | undefined {
    return this.saved?.viewerId;
  }

  get viewerName(): string | undefined {
    return this.saved?.name;
  }

  private clearImages() {
    this.imageCache.clear();
    this.imageBytes = 0;
    this.imageInflight.clear();
  }

  /** Checks the key with Linear, then saves it. Resolves to why not, if not. */
  async connect(rawKey: string, by: string): Promise<string | undefined> {
    const key = linearKey(rawKey);
    if (!key) return "That doesn't look like a Linear API key. Make one in Linear under Settings → Account → Security & access → Personal API keys; it starts with lin_api_.";
    const api = new LinearApi(key, this.fetchImpl);
    let me: Awaited<ReturnType<LinearApi['me']>>;
    let teams: LinearTeamRef[];
    try {
      [me, teams] = await Promise.all([api.me(), api.teams()]);
    } catch (err) {
      return redact((err as Error).message, [key]);
    }
    this.saved = { key, viewerId: me.viewer.id, workspace: me.organization.name, urlKey: me.organization.urlKey, name: me.viewer.name, email: me.viewer.email, teams, by, at: Date.now() };
    this.api = api;
    this.teamsAt = Date.now();
    this.teamCache.clear();
    this.clearImages();
    this.persist();
    return undefined;
  }

  disconnect() {
    this.saved = undefined;
    this.api = undefined;
    this.teamCache.clear();
    this.clearImages();
    try {
      rmSync(this.file, { force: true });
    } catch {
      // already gone
    }
  }

  /** Reads an image on `uploads.linear.app` through the office's connection, cached briefly in memory. */
  image(rawUrl: string): Promise<ImageResult> {
    const url = linearUploadUrl(rawUrl);
    if (!url) return Promise.resolve({ status: 400, error: 'Only https://uploads.linear.app links can be loaded through Linear' });
    const api = this.api;
    if (!api) return Promise.resolve({ status: 400, error: 'Linear is not connected. The owner connects it in Settings → Connections → Linear.' });
    const hit = this.imageCache.get(url);
    if (hit && Date.now() - hit.at < IMAGE_CACHE_MS) {
      this.imageCache.delete(url);
      this.imageCache.set(url, hit);
      return Promise.resolve({ type: hit.type, body: hit.body });
    }
    const existing = this.imageInflight.get(url);
    if (existing) return existing;
    const req = api
      .image(url)
      .then((r) => {
        if (!('error' in r) && this.api === api) {
          const prev = this.imageCache.get(url);
          if (prev) this.imageBytes -= prev.body.length;
          this.imageCache.delete(url);
          this.imageCache.set(url, { ...r, at: Date.now() });
          this.imageBytes += r.body.length;
          for (const [k, v] of this.imageCache) {
            if (this.imageBytes <= IMAGE_CACHE_BYTES) break;
            this.imageCache.delete(k);
            this.imageBytes -= v.body.length;
          }
        }
        return r;
      })
      .finally(() => {
        if (this.imageInflight.get(url) === req) this.imageInflight.delete(url);
      });
    this.imageInflight.set(url, req);
    return req;
  }

  /** Reads the workspace's teams again when they're old (or `force`), for the floor's team picker. */
  async refreshTeams(force = false): Promise<void> {
    const api = this.api;
    const saved = this.saved;
    if (!api || !saved || (!force && Date.now() - this.teamsAt < TEAMS_MS)) return;
    this.teamsAt = Date.now();
    try {
      const teams = await api.teams();
      if (this.saved !== saved || JSON.stringify(teams) === JSON.stringify(saved.teams)) return;
      saved.teams = teams;
      this.persist();
      this.onChange();
    } catch {
      // the old list stays
    }
  }

  /** A team's states, labels, members and projects, kept a few minutes. */
  teamContext(teamId: string, fresh = false): Promise<TeamContext> {
    const api = this.api;
    if (!api) return Promise.reject(new LinearError('Linear is not connected. The owner connects it in Settings → Connections → Linear.', 400));
    const hit = this.teamCache.get(teamId);
    if (hit && !fresh && Date.now() - hit.at < TEAM_CACHE_MS) return hit.ctx;
    const ctx = api.team(teamId);
    this.teamCache.set(teamId, { at: Date.now(), ctx });
    ctx.catch(() => this.teamCache.get(teamId)?.ctx === ctx && this.teamCache.delete(teamId));
    return ctx;
  }

  /** A team by its key, name or id, among the workspace's. */
  findTeam(ref: string): LinearTeamRef | undefined {
    const r = ref.trim().toLowerCase();
    return this.saved?.teams.find((t) => t.id === ref.trim() || t.key.toLowerCase() === r || t.name.toLowerCase() === r);
  }

  private persist() {
    try {
      writePrivate(this.file, this.saved);
    } catch (err) {
      console.error(`droid-office: couldn't save the Linear connection: ${(err as Error).message}`);
    }
  }

  private restore() {
    const restored = restoreConnection(this.file);
    if (!restored) return;
    this.saved = restored;
    this.api = new LinearApi(restored.key, this.fetchImpl);
  }
}
