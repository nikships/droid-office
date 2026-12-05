import { withToken } from '../../token';
import { guestCountText, linkEnded, transportView, type ShareState } from '../guest-links-model';

export type Fail = { ok: false; status: number; error: string };
export type Reply<T> = { ok: true; data: T } | Fail;

/** One line about sharing for Settings, or why it can't say. */
export function shareSummary(state: ShareState | string): string {
  if (typeof state === 'string') return state;
  const active = state.links.filter((l) => !linkEnded(l)).length;
  const transport = transportView(state.on, state.transport);
  return `${state.on ? transport.pill : 'Off'} · ${active ? `${active} active link${active === 1 ? '' : 's'}` : 'no active links'} · ${guestCountText(state.guests).toLowerCase()}`;
}

/** The sharing state for Settings' row. */
export async function shareState(): Promise<ShareState | string> {
  try {
    const res = await fetch(withToken('/api/guest-links'), { credentials: 'same-origin', cache: 'no-store' });
    if (!res.ok) return ((await res.json().catch(() => ({}))) as { error?: string }).error || 'Could not read the share links.';
    return (await res.json()) as ShareState;
  } catch {
    return 'Could not reach the office.';
  }
}

export async function call<T>(method: 'GET' | 'PUT' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<Reply<T>> {
  try {
    const res = await fetch(withToken(path), {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
    const data = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) return { ok: false, status: res.status, error: data?.error || `Request failed (${res.status})` };
    return { ok: true, data };
  } catch {
    return { ok: false, status: 0, error: 'Could not reach the office.' };
  }
}
