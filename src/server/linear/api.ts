import { linearUploadUrl, type LinearState, type LinearTeamRef, type LinearTicket, type LinearTicketDetail } from '../../shared/linear.js';
import { sniffImage, type ImageResult } from '../decor.js';
import { redact } from '../jira.js';
import { detailOf, stateType, ticketOf, type RawDetail, type RawIssue, type TeamContext } from './mapping.js';

const ENDPOINT = 'https://api.linear.app/graphql';
const UPLOAD_ORIGIN = 'https://uploads.linear.app';
const TIMEOUT_MS = 20_000;
const IMAGE_MAX_BYTES = 20 * 1024 * 1024;
const MAX_IMAGE_REDIRECTS = 3;
/** The most tickets the Linear tab shows (pages of 100). */
const MAX_TICKETS = 300;
/** Done tickets stay on the board this long after they're completed. */
const DONE_FOR = '-P14D';

/** Fields of a ticket card, as every issue query asks for them. */
const CARD = 'id identifier title url priority priorityLabel estimate sortOrder createdAt updatedAt state { id name type color } assignee { id name } labels(first: 8) { nodes { name color } } project { name }';
const DETAIL = `${CARD} description branchName creator { name } team { id key name } parent { identifier title } children(first: 50) { nodes { identifier title state { name } } } attachments(first: 30) { nodes { title url } } comments(first: 100) { nodes { id body createdAt user { name } botActor { name } } }`;

/** Something Linear (or the way to it) turned down, in words for whoever asked. */
export class LinearError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    /** Seconds, from a rate limit's reset time. */
    readonly retryAfter?: number,
  ) {
    super(message);
  }
}

export type Fetch = typeof fetch;

interface GqlError {
  message?: string;
  extensions?: { code?: string; userPresentableMessage?: string; type?: string };
}

/**
 * Linear's GraphQL API as the office's one account: the personal API key in the Authorization header,
 * as Linear takes it. Nothing here logs; errors carry no key.
 */
export class LinearApi {
  constructor(
    private key: string,
    private fetchImpl: Fetch = fetch,
  ) {}

  private get auth(): string {
    return this.key.startsWith('lin_oauth_') ? `Bearer ${this.key}` : this.key;
  }

  private redact(text: string): string {
    return redact(text, [this.auth, this.key]);
  }

  async graphql<T>(query: string, variables?: Record<string, unknown>): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(ENDPOINT, {
        method: 'POST',
        headers: { authorization: this.auth, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ query, ...(variables ? { variables } : {}) }),
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      const e = err as Error & { cause?: { code?: string } };
      const why = e.name === 'TimeoutError' ? 'it did not answer in time' : (e.cause?.code ?? e.message);
      throw new LinearError(this.redact(`Couldn't reach Linear (${why}).`), 0);
    }
    const text = await res.text().catch(() => '');
    let body: { data?: T; errors?: GqlError[] } | undefined;
    try {
      body = text ? JSON.parse(text) : undefined;
    } catch {
      body = undefined;
    }
    const errors = body?.errors ?? [];
    const code = errors[0]?.extensions?.code;
    const said = this.redact(
      errors
        .map((e) => e.extensions?.userPresentableMessage || e.message || '')
        .filter(Boolean)
        .join(' ')
        .slice(0, 400),
    );
    if (res.status === 401 || code === 'AUTHENTICATION_ERROR') throw new LinearError(`Linear didn't accept the API key${said ? `: ${said}` : ''}. Check that it hasn't been revoked.`, 401, code);
    if (res.status === 429 || code === 'RATELIMITED') {
      const reset = Number(res.headers.get('x-ratelimit-requests-reset'));
      const retry = res.headers.get('retry-after');
      const seconds = retry ? Number(retry) : NaN;
      const retryAt = retry && !Number.isFinite(seconds) ? Date.parse(retry) : NaN;
      const waits = [Number.isFinite(reset) && reset > Date.now() ? Math.ceil((reset - Date.now()) / 1000) : 0, Number.isFinite(seconds) ? Math.ceil(seconds) : Number.isFinite(retryAt) ? Math.ceil((retryAt - Date.now()) / 1000) : 0];
      const after = Math.max(...waits) > 0 ? Math.max(...waits) : undefined;
      throw new LinearError('Linear is rate limiting the office. It tries again in a while.', 429, code, after);
    }
    if (code === 'FORBIDDEN') throw new LinearError(`The office's Linear key may not do that${said ? `: ${said}` : ''}`, 403, code);
    if (errors.length) throw new LinearError(said || `Linear answered ${res.status}`, res.ok ? 400 : res.status, code);
    if (!res.ok || !body?.data) throw new LinearError(`Linear answered ${res.status}`, res.status || 502);
    return body.data;
  }

  /** Who the key belongs to, and its workspace. */
  me(): Promise<{ viewer: { id: string; name: string; email: string }; organization: { name: string; urlKey: string } }> {
    return this.graphql('query Me { viewer { id name email } organization { name urlKey } }');
  }

  async teams(): Promise<LinearTeamRef[]> {
    // Projects nested under teams multiply Linear's query complexity past its 10,000 limit, so they're one flat list, matched to teams here.
    const r = await this.graphql<{
      teams: { nodes: { id: string; key: string; name: string; defaultIssueState?: { type: string } | null }[] };
      projects: { nodes: { id: string; name: string; state: string; teams: { nodes: { id: string }[] } }[] };
    }>('query Teams { teams(first: 100) { nodes { id key name defaultIssueState { type } } } projects(first: 100) { nodes { id name state teams(first: 10) { nodes { id } } } } }');
    const open = r.projects.nodes.filter((p) => p.state !== 'canceled' && p.state !== 'completed');
    return r.teams.nodes
      .map((t) => ({
        id: t.id,
        key: t.key,
        name: t.name,
        ...(t.defaultIssueState?.type ? { defaultState: stateType(t.defaultIssueState.type) } : {}),
        projects: open.filter((p) => p.teams.nodes.some((x) => x.id === t.id)).map((p) => ({ id: p.id, name: p.name })),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /** A team's open tickets and those done in the last two weeks, in Linear's order, up to MAX_TICKETS. */
  async board(teamId: string, projectId?: string): Promise<LinearTicket[]> {
    const filter = {
      team: { id: { eq: teamId } },
      ...(projectId ? { project: { id: { eq: projectId } } } : {}),
      or: [{ state: { type: { nin: ['completed', 'canceled', 'duplicate'] } } }, { state: { type: { eq: 'completed' } }, completedAt: { gte: DONE_FOR } }],
    };
    return (await this.issues(filter, MAX_TICKETS)).map(ticketOf);
  }

  /** Issues matching a Linear IssueFilter, newest change first, up to `limit`. */
  async issues(filter: Record<string, unknown>, limit: number): Promise<RawIssue[]> {
    const out: RawIssue[] = [];
    let after: string | undefined;
    do {
      const r = await this.graphql<{ issues: { nodes: RawIssue[]; pageInfo: { hasNextPage: boolean; endCursor?: string } } }>(
        `query Issues($filter: IssueFilter, $first: Int, $after: String) { issues(first: $first, after: $after, filter: $filter, orderBy: updatedAt) { nodes { ${CARD} } pageInfo { hasNextPage endCursor } } }`,
        { filter, first: Math.min(100, limit - out.length), ...(after ? { after } : {}) },
      );
      out.push(...r.issues.nodes);
      after = r.issues.pageInfo.hasNextPage ? r.issues.pageInfo.endCursor : undefined;
    } while (after && out.length < limit);
    return out.slice(0, limit);
  }

  /** One issue in full, by identifier (DOFF-12) or id; a missing one is a 404. */
  async issue(ref: string): Promise<LinearTicketDetail> {
    try {
      const r = await this.graphql<{ issue: RawDetail | null }>(`query Issue($id: String!) { issue(id: $id) { ${DETAIL} } }`, { id: ref });
      if (!r.issue) throw new LinearError(`There's no ${ref} in Linear`, 404);
      return detailOf(r.issue);
    } catch (err) {
      if (err instanceof LinearError && err.status !== 404 && /not found|could not find|entity not found/i.test(err.message)) throw new LinearError(`There's no ${ref} in Linear, or the office's key can't see it`, 404);
      throw err;
    }
  }

  async team(id: string): Promise<TeamContext> {
    const r = await this.graphql<{
      team: {
        id: string;
        key: string;
        name: string;
        states: { nodes: LinearState[] };
        labels: { nodes: { id: string; name: string; color: string }[] };
        members: { nodes: { id: string; name: string; displayName: string; email: string; active: boolean }[] };
        projects: { nodes: { id: string; name: string; state: string }[] };
        activeCycle?: { id: string; number: number; name?: string } | null;
      } | null;
      issueLabels: { nodes: { id: string; name: string; color: string; team?: { id: string } | null }[] };
    }>(
      `query Team($id: String!) { team(id: $id) { id key name states { nodes { id name type color position } } labels(first: 250) { nodes { id name color } } members(first: 250) { nodes { id name displayName email active } } projects(first: 100) { nodes { id name state } } activeCycle { id number name } } issueLabels(first: 250, filter: { team: { null: true } }) { nodes { id name color } } }`,
      { id },
    );
    const t = r.team;
    if (!t) throw new LinearError(`There's no team ${id} in Linear`, 404);
    const labels = [...t.labels.nodes, ...r.issueLabels.nodes.map(({ id, name, color }) => ({ id, name, color }))];
    return {
      id: t.id,
      key: t.key,
      name: t.name,
      states: t.states.nodes.map((s) => ({ ...s, type: stateType(s.type) })).sort((a, b) => a.position - b.position),
      labels,
      members: t.members.nodes.filter((m) => m.active).map(({ id, name, displayName, email }) => ({ id, name, displayName, email })),
      projects: t.projects.nodes,
      ...(t.activeCycle ? { cycle: t.activeCycle } : {}),
    };
  }

  async createIssue(input: Record<string, unknown>): Promise<LinearTicketDetail> {
    const r = await this.graphql<{ issueCreate: { success: boolean; issue?: RawDetail } }>(`mutation Create($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { ${DETAIL} } } }`, { input });
    if (!r.issueCreate.success || !r.issueCreate.issue) throw new LinearError("Linear didn't create the issue", 400);
    return detailOf(r.issueCreate.issue);
  }

  async updateIssue(id: string, input: Record<string, unknown>): Promise<LinearTicketDetail> {
    const r = await this.graphql<{ issueUpdate: { success: boolean; issue?: RawDetail } }>(`mutation Update($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success issue { ${DETAIL} } } }`, { id, input });
    if (!r.issueUpdate.success || !r.issueUpdate.issue) throw new LinearError("Linear didn't update the issue", 400);
    return detailOf(r.issueUpdate.issue);
  }

  async comment(issueId: string, body: string): Promise<{ id: string; url: string }> {
    const r = await this.graphql<{ commentCreate: { success: boolean; comment?: { id: string; url: string } } }>('mutation Comment($input: CommentCreateInput!) { commentCreate(input: $input) { success comment { id url } } }', {
      input: { issueId, body },
    });
    if (!r.commentCreate.success || !r.commentCreate.comment) throw new LinearError("Linear didn't post the comment", 400);
    return r.commentCreate.comment;
  }

  /** Shows a link (a pull request, a doc) in the issue's sidebar; linking the same URL again updates it. */
  async attach(issueId: string, url: string, title: string): Promise<void> {
    const r = await this.graphql<{ attachmentLinkURL: { success: boolean } }>('mutation Attach($issueId: String!, $url: String!, $title: String) { attachmentLinkURL(issueId: $issueId, url: $url, title: $title) { success } }', {
      issueId,
      url,
      title,
    });
    if (!r.attachmentLinkURL.success) throw new LinearError("Linear didn't attach the link", 400);
  }

  /** Fetches an image from `https://uploads.linear.app` using the office's Linear key. */
  async image(rawUrl: string): Promise<ImageResult> {
    const start = linearUploadUrl(rawUrl);
    if (!start) return { status: 400, error: 'Only https://uploads.linear.app links can be loaded through Linear' };
    let current = start;
    let res: Response | undefined;
    for (let hop = 0; hop <= MAX_IMAGE_REDIRECTS; hop++) {
      const sameOrigin = new URL(current).origin === UPLOAD_ORIGIN;
      try {
        res = await this.fetchImpl(current, {
          headers: {
            ...(sameOrigin ? { authorization: this.auth } : {}),
            accept: 'image/avif,image/webp,image/png,image/svg+xml,image/*;q=0.8,*/*;q=0.5',
          },
          redirect: 'manual',
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch (err) {
        const e = err as Error & { cause?: { code?: string } };
        if (e.name === 'TimeoutError') return { status: 504, error: 'Linear took too long to send that image' };
        const why = e.cause?.code ?? e.message;
        return { status: 502, error: this.redact(`Couldn't reach Linear (${why}).`) };
      }
      if (res.status >= 300 && res.status < 400) {
        void res.body?.cancel().catch(() => {});
        const loc = res.headers.get('location');
        if (!loc || hop === MAX_IMAGE_REDIRECTS) return { status: 502, error: 'Linear redirected that image too many times' };
        let next: URL;
        try {
          next = new URL(loc, current);
        } catch {
          return { status: 502, error: 'Linear sent a broken redirect for that image' };
        }
        if (next.protocol !== 'https:' || next.username || next.password) return { status: 502, error: 'Linear redirected that image to an unsafe address' };
        current = next.href;
        continue;
      }
      break;
    }
    const r = res!;
    if (r.status === 401 || r.status === 403) {
      void r.body?.cancel().catch(() => {});
      return { status: r.status, error: "Linear didn't allow the office's key to read that image" };
    }
    if (r.status === 404) {
      void r.body?.cancel().catch(() => {});
      return { status: 404, error: 'That image is no longer in Linear' };
    }
    if (r.status === 429) {
      void r.body?.cancel().catch(() => {});
      return { status: 429, error: 'Linear is rate limiting the office. Try again in a moment.' };
    }
    if (!r.ok) {
      void r.body?.cancel().catch(() => {});
      return { status: 502, error: `Linear answered ${r.status}` };
    }
    let type = (r.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (type === 'text/html' || type === 'application/xhtml+xml') {
      void r.body?.cancel().catch(() => {});
      return { status: 415, error: "That Linear link isn't an image" };
    }
    if (Number(r.headers.get('content-length')) > IMAGE_MAX_BYTES) {
      void r.body?.cancel().catch(() => {});
      return { status: 413, error: `That image is over ${IMAGE_MAX_BYTES / 1024 / 1024} MB` };
    }
    const chunks: Buffer[] = [];
    let size = 0;
    try {
      const reader = r.body?.getReader();
      if (reader) {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.length;
          if (size > IMAGE_MAX_BYTES) {
            await reader.cancel().catch(() => {});
            return { status: 413, error: `That image is over ${IMAGE_MAX_BYTES / 1024 / 1024} MB` };
          }
          chunks.push(Buffer.from(value));
        }
      }
    } catch {
      return { status: 502, error: 'Linear stopped sending the image halfway' };
    }
    const body = Buffer.concat(chunks);
    if (!body.length) return { status: 502, error: 'Linear sent an empty image' };
    if (!type.startsWith('image/')) {
      const sniffed = sniffImage(body);
      if (!sniffed) return { status: 415, error: `That Linear link isn't an image${type ? ` (it's ${type})` : ''}` };
      type = sniffed;
    }
    return { type, body };
  }
}
