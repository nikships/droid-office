import path from 'node:path';
import { adfToMarkdown, childrenJql, jiraKey, type JiraBoardState, type JiraComment, type JiraConnection, type JiraEpic, type JiraFloorState, type JiraTicket, type JiraTicketDetail } from '../shared/jira.js';
import { Engine } from './rust-engine.js';
import { requestProvider } from './provider-http.js';
const apiPolicy = new Engine('provider', { kind: 'api' });
export function acceptLanguage(locale: string | undefined = Intl.DateTimeFormat().resolvedOptions().locale): string {
  return apiPolicy.call('jira.language', locale);
}
const LANGUAGE = acceptLanguage();
export const CHECK_JQL = 'created >= -1d ORDER BY created DESC';
export class JiraError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryAfter?: number,
  ) {
    super(message);
  }
}
type Fetch = typeof fetch;
export function jiraSite(raw: unknown): string | undefined {
  return typeof raw === 'string' ? (apiPolicy.call<string | null>('jira.site', raw) ?? undefined) : undefined;
}
export function redact(text: string, secrets: string[]): string {
  return apiPolicy.call('jira.redact', { text, secrets });
}
type Credentials = { site: string; cloudId: string; email: string; token: string };
type Failure = { error: string; status: number; retryAfter?: number };
async function request<T>(init: Record<string, unknown>, fetchImpl?: Fetch): Promise<T> {
  const result = await requestProvider<{ value: T } | Failure>('jira', init, { fetchImpl });
  if ('error' in result) throw new JiraError(result.error, result.status, result.retryAfter);
  return result.value;
}
export function cloudIdOf(site: string, fetchImpl?: Fetch): Promise<string> {
  return request({ site }, fetchImpl);
}
export class JiraApi {
  constructor(
    private creds: Credentials,
    private fetchImpl?: Fetch,
  ) {}
  get site(): string {
    return this.creds.site;
  }
  get cloudId(): string {
    return this.creds.cloudId;
  }
  request<T>(method: 'GET' | 'POST', api: string, body?: unknown): Promise<T> {
    return request({ method, api, body, creds: this.creds, language: LANGUAGE }, this.fetchImpl);
  }
  issue(key: string, fields: string[]): Promise<RawIssue> {
    return this.request('GET', `/rest/api/3/issue/${encodeURIComponent(key)}?fields=${fields.join(',')}`);
  }
  async name(): Promise<string | undefined> {
    try {
      const me = await this.request<{ displayName?: string }>('GET', '/rest/api/3/myself');
      return me?.displayName || undefined;
    } catch {
      return undefined;
    }
  }
  async children(epic: string): Promise<RawIssue[]> {
    const pages = new Engine('provider', { kind: 'pages' });
    let nextPageToken: string | undefined;
    for (;;) {
      const page = await this.request('POST', '/rest/api/3/search/jql', { jql: childrenJql(epic), fields: CARD_FIELDS, maxResults: 100, nextPageToken });
      const step = pages.call<{ nextPageToken: string } | { items: RawIssue[] }>('jira.page', page);
      if ('items' in step) return step.items;
      nextPageToken = step.nextPageToken;
    }
  }
  async comments(key: string): Promise<JiraComment[]> {
    const r = await this.request<{ comments?: RawComment[] }>('GET', `/rest/api/3/issue/${encodeURIComponent(key)}/comment?orderBy=created&maxResults=100`);
    return (r?.comments ?? []).map(commentOf);
  }
}
type RawComment = { id?: string; author?: { displayName?: string }; body?: unknown; created?: string };
export type RawIssue = { key: string; fields?: Record<string, any> };
const CARD_FIELDS = ['summary', 'issuetype', 'priority', 'assignee', 'status', 'updated'];
const DETAIL_FIELDS = [...CARD_FIELDS, 'description', 'reporter', 'created', 'parent'];
function commentOf(c: RawComment): JiraComment {
  return { id: String(c.id ?? ''), author: c.author?.displayName ?? 'someone', body: adfToMarkdown(c.body), created: c.created ?? '' };
}
export function ticketOf(site: string, raw: RawIssue): JiraTicket {
  const ticket = apiPolicy.call<JiraTicket>('jira.ticket', { site, raw });
  return { ...ticket, assignee: ticket.assignee };
}
export class JiraOffice {
  private readonly store: Engine;
  private api?: JiraApi;
  readonly file: string;
  constructor(
    dataDir: string,
    private fetchImpl?: Fetch,
  ) {
    this.file = path.join(dataDir, 'jira.json');
    this.store = new Engine('provider', { kind: 'jira', dir: dataDir, now: Date.now() });
    const saved = this.store.call<Credentials | null>('jira.saved');
    if (saved) this.api = new JiraApi(saved, fetchImpl);
  }
  connection(): JiraConnection | undefined {
    return this.store.call<JiraConnection | null>('jira.connection') ?? undefined;
  }
  client(): JiraApi | undefined {
    return this.api;
  }
  async connect(site: string, email: string, token: string, by: string): Promise<string | undefined> {
    const checked = this.store.call<Omit<Credentials, 'cloudId'> | { error: string }>('jira.validate', { site, email, token });
    if ('error' in checked) return checked.error;
    try {
      const creds = { ...checked, cloudId: await cloudIdOf(checked.site, this.fetchImpl) };
      const api = new JiraApi(creds, this.fetchImpl);
      await api.request('POST', '/rest/api/3/search/jql', { jql: CHECK_JQL, fields: ['summary'], maxResults: 1 });
      const name = (await api.name()) ?? creds.email;
      const error = this.store.call<string | null>('jira.save', { ...creds, name, by, at: Date.now() });
      if (error) return error;
      this.api = api;
      return undefined;
    } catch (err) {
      return redact((err as Error).message, [checked.token]);
    }
  }
  disconnect() {
    this.api = undefined;
    this.store.call('jira.clear');
  }
}
export type FloorJiraEvents = { state(state: JiraFloorState): void; board(state: JiraBoardState | null): void };
export class FloorJira {
  epic?: JiraEpic;
  board: JiraBoardState | null;
  private readonly store: Engine;
  constructor(
    dataDir: string,
    private office: JiraOffice,
    private events: FloorJiraEvents,
  ) {
    this.store = new Engine('provider', { kind: 'floor', dir: dataDir, now: Date.now(), connected: !!office.client() });
    this.epic = this.store.call<JiraEpic | null>('jira.saved') ?? undefined;
    this.board = this.store.call('jira.board');
  }
  state(): JiraFloorState {
    return { connection: this.office.connection(), epic: this.epic };
  }
  get on(): boolean {
    return !!this.epic && !!this.office.client();
  }
  connectionChanged(): Promise<void> {
    this.board = this.store.call('jira.reset', !!this.office.client());
    this.events.state(this.state());
    this.events.board(this.board);
    return this.on ? this.refresh(true) : Promise.resolve();
  }
  async setEpic(rawKey: string, by: string): Promise<{ epic: JiraEpic } | { error: string }> {
    const api = this.office.client();
    if (!api) return { error: 'Connect the office to Jira first' };
    const key = jiraKey(rawKey);
    if (!key) return { error: 'An epic key looks like EDP-168' };
    let raw: RawIssue;
    try {
      raw = await api.issue(key, ['summary', 'issuetype']);
    } catch (err) {
      return err instanceof JiraError && err.status === 404 ? { error: `There's no ${key} in Jira, or the office's account can't see it` } : { error: (err as Error).message };
    }
    if (this.office.client() !== api) return { error: 'The office’s Jira connection changed while that was read. Open the ticket again.' };
    const result = this.store.call<{ epic: JiraEpic } | { error: string }>('jira.epic', { raw, key, by, now: Date.now() });
    if ('epic' in result) {
      this.epic = result.epic;
      await this.connectionChanged();
    }
    return result;
  }
  clearEpic() {
    this.store.call('jira.clear');
    this.epic = undefined;
    void this.connectionChanged();
  }
  async refresh(force = false) {
    const api = this.office.client();
    if (!api || !this.epic) return;
    const start = this.store.call<{ generation: number; board: JiraBoardState } | null>('jira.start', { force, now: Date.now() });
    if (!start) return;
    this.board = start.board;
    this.events.board(start.board);
    let result: { items: RawIssue[] } | { error: string; status: number; retryAfter?: number };
    try {
      result = { items: await api.children(start.board.epic) };
    } catch (err) {
      const failure = err as JiraError;
      result = { error: failure.message, status: failure.status, retryAfter: failure.retryAfter };
    }
    if (this.office.client() !== api) return;
    const board = this.store.call<JiraBoardState | null>('jira.finish', { generation: start.generation, site: api.site, now: Date.now(), ...result });
    if (!board) return;
    this.board = board;
    this.events.board(board);
  }
  get fetchedAt(): number {
    return this.board?.fetchedAt ?? 0;
  }
  async detail(rawKey: string): Promise<JiraTicketDetail> {
    const api = this.office.client();
    const epic = this.epic;
    if (!api || !epic) throw new JiraError('This floor has no Jira epic set up', 400);
    const key = jiraKey(rawKey);
    if (!key) throw new JiraError('A ticket key looks like EDP-12', 400);
    let raw: RawIssue;
    try {
      raw = await api.issue(key, DETAIL_FIELDS);
    } catch (err) {
      if (err instanceof JiraError && err.status === 404) throw new JiraError(`There's no ${key} in Jira, or the office's account can't see it`, 404);
      throw err;
    }
    const fields = raw.fields ?? {};
    const verify = () => {
      if (this.office.client() !== api) throw new JiraError('The office’s Jira connection changed while that was read. Open the ticket again.', 409);
      const denied = this.store.call<Failure | null>('jira.parent', { key, epic: epic.key, parent: fields.parent?.key });
      if (denied) throw new JiraError(denied.error, denied.status);
    };
    verify();
    const comments = await api.comments(key);
    verify();
    return { ...ticketOf(api.site, raw), description: adfToMarkdown(fields.description), reporter: fields.reporter?.displayName ?? undefined, created: String(fields.created ?? ''), comments };
  }
}
