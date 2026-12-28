import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

type Account = { username: string; id: number; token: string };
export type GitLabRequest = {
  method?: 'POST' | 'PUT' | 'DELETE';
  fields?: Record<string, string | boolean | number | undefined>;
  paginate?: boolean;
  body?: object;
};

export class GitLabConnection {
  private file: string;
  private saved?: Account;
  private busy = false;
  constructor(dataDir: string) {
    this.file = path.join(dataDir, 'gitlab.json');
    try {
      const account = JSON.parse(readFileSync(this.file, 'utf8'));
      if (account.token && account.username && account.id) this.saved = account;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('Could not read GitLab connection');
    }
  }
  get username() {
    return this.saved?.username;
  }
  account(host: string) {
    return host === 'gitlab.com' ? this.saved : undefined;
  }
  async set(token: string): Promise<string | undefined> {
    if (this.busy) return 'GitLab connection is being updated.';
    this.busy = true;
    try {
      if (!token) {
        rmSync(this.file, { force: true });
        this.saved = undefined;
        return;
      }
      if (/\s/.test(token) || token.length > 2000) return 'Enter a GitLab.com personal access token.';
      const result = JSON.parse(await requestGitLab(token, 'graphql', { fields: { query: '{ currentUser { username id } }' } }, 15000));
      const user = result.data?.currentUser;
      const username = user?.username;
      const id = Number(user?.id?.split('/').pop());
      if (result.errors?.length || !username || !id) return 'GitLab rejected the token. Check its expiry and API permissions.';
      const account = { username, id, token };
      const tmp = `${this.file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(account), { mode: 0o600, flag: 'wx' });
      renameSync(tmp, this.file);
      this.saved = account;
    } catch (err) {
      return err instanceof GitLabError ? err.message : 'Could not update GitLab. Check the connection and office storage.';
    } finally {
      this.busy = false;
    }
  }
}

export class GitLabError extends Error {
  constructor(readonly status: number) {
    super(status === 401 || status === 403 ? 'GitLab rejected the token. Check its expiry and API permissions.' : `GitLab returned HTTP ${status}.`);
  }
}

export async function requestGitLab(token: string, route: string, options: GitLabRequest, timeout: number) {
  const { fields, method, paginate } = options;
  const graphql = route === 'graphql';
  const url = new URL(graphql ? 'https://gitlab.com/api/graphql' : `https://gitlab.com/api/v4/${route}`);
  const body = graphql ? { query: fields?.query, variables: Object.fromEntries(Object.entries(fields ?? {}).filter(([k]) => k !== 'query')) } : (options.body ?? fields);
  const signal = AbortSignal.timeout(timeout);
  const pages: unknown[] = [];
  for (;;) {
    const response = await fetch(url, {
      method: graphql ? 'POST' : method,
      headers: { 'PRIVATE-TOKEN': token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error',
      signal,
    });
    if (!response.ok) throw new GitLabError(response.status);
    if (!paginate) return response.text();
    pages.push(...((await response.json()) as unknown[]));
    const next = response.headers.get('x-next-page');
    if (!next) return JSON.stringify(pages);
    url.searchParams.set('page', next);
  }
}
