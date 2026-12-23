import type http from 'node:http';
import type { Floor } from '../floor.js';
import type { Orchestrator } from '../orchestrator.js';
import type { WorkerManager } from '../workers.js';
import type { createDroidModelCatalogue } from '../droid-models.js';
import type { createDroidCommandCatalogue } from '../droid-commands.js';
import { CARD_ROUTE } from '../whiteboard.js';
import type { GuestAudit } from '../guest-audit.js';
import type { GuestFunnel } from '../guest-funnel.js';
import { guestTokenOf, type GuestGrant, type GuestLinks } from '../guest-links.js';
import { ORCHESTRATOR_ID } from '../../shared/mission-control.js';
import {
  GUEST_AUDIT_PAGE_MAX,
  GUEST_LINKS_MAX,
  GUEST_UNAVAILABLE_TEXT,
  guestShareUrl,
  type GuestAuditTarget,
  type GuestHello,
  type GuestLinkCreated,
  type GuestLinksState,
  type GuestManage,
  type GuestRefusal,
  type GuestTargetFloor,
  type GuestUnavailableReason,
} from '../../shared/guest-links.js';
import { guestFacts, guestPolicy } from '../guest-policy.js';
import { guestWorld } from './guest-gate.js';
import type { createFloorHttp } from './floor-http.js';
import { readJsonObj, send, serveCardFrom, str } from './http-utils.js';
const REFUSAL_STATUS: Record<GuestUnavailableReason, number> = { unavailable: 401, expired: 410, revoked: 410, disabled: 403 };
export function refuseGuest(res: http.ServerResponse, reason: GuestUnavailableReason, retryAfterMs?: number) {
  const body: GuestRefusal = { ok: false, reason, error: GUEST_UNAVAILABLE_TEXT[reason] };
  return send(res, retryAfterMs ? 429 : REFUSAL_STATUS[reason], body, retryAfterMs ? { 'retry-after': String(Math.ceil(retryAfterMs / 1000)) } : {});
}
type GuestHttpContext = {
  serveFile(res: http.ServerResponse, file: string, cache: boolean | 'revalidate', req?: http.IncomingMessage): void;
  publicFile(p: string): string | undefined;
  guestLinks: GuestLinks;
  guestAudit: GuestAudit;
  guestFunnel(): GuestFunnel;
  floors: Map<string, Floor>;
  orchestrator: Orchestrator;
  workersOf(id: string): WorkerManager | undefined;
  availableDroidModels: ReturnType<typeof createDroidModelCatalogue>['get'];
  droidCommands: ReturnType<typeof createDroidCommandCatalogue>;
  floorRequest: ReturnType<typeof createFloorHttp>;
};
type Refused = { route: 'error'; status: number; error: string };
type Route = Refused | { route: 'asset'; cache: boolean | 'revalidate' } | { route: 'card' } | { route: 'dashboard' } | { route: 'authenticate'; query: boolean };
type Decision =
  | Refused
  | { route: 'chat'; mutation: boolean }
  | { route: 'hello' }
  | { route: 'models' }
  | { route: 'workerCommands' }
  | { route: 'floorCommands' }
  | { route: 'floor'; mutation: boolean; audit?: { action: 'upload' | 'whiteboard'; detail: string } };
type OwnerRoute = Refused | { route: 'audit' } | { route: 'state' } | { route: 'revoke' | 'update'; id: string } | { route: 'body' };
type OwnerDecision = Refused | { route: 'toggle'; enabled: boolean } | { route: 'create' };
export function createGuestHttp(ctx: GuestHttpContext) {
  const { guestLinks, guestAudit, floors, orchestrator, workersOf, availableDroidModels, droidCommands, floorRequest, serveFile, publicFile } = ctx;
  const world = guestWorld(floors, (f, id) => f.everyone().find((w) => w.id === id));
  const floorOfWorker = (workerId: string): Floor | undefined => {
    for (const f of floors.values()) if (f.everyone().some((w) => w.id === workerId)) return f;
    return undefined;
  };
  const auditTarget = (workerId: string, floorId: string | undefined): GuestAuditTarget => {
    if (workerId === ORCHESTRATOR_ID) return { kind: 'missionControl' };
    const floor = (floorId ? floors.get(floorId) : undefined) ?? (workerId ? floorOfWorker(workerId) : undefined);
    const worker = workerId ? floor?.everyone().find((w) => w.id === workerId) : undefined;
    if (worker && floor) return { kind: 'worker', floorId: floor.id, floorName: floor.def.name, workerId: worker.id, workerName: worker.name };
    return { kind: 'floor', ...(floor ? { floorId: floor.id, floorName: floor.def.name } : {}) };
  };
  const guestCardFloor = (grant: GuestGrant | undefined, floorId: string): boolean => guestPolicy<boolean>('card', { grant, floor: floorId, open: floors.has(floorId), links: grant ? undefined : guestLinks.list() });
  const guestRequest = async (req: http.IncomingMessage, res: http.ServerResponse) => {
    void (res.setHeader('x-content-type-options', 'nosniff'), res.setHeader('referrer-policy', 'no-referrer'));
    try {
      let url: URL;
      let p: string;
      try {
        void ((url = new URL(req.url ?? '/', 'http://x')), (p = decodeURIComponent(url.pathname)));
      } catch {
        return send(res, 400, { error: 'Bad request' });
      }
      const method = req.method ?? 'GET';
      const route = guestPolicy<Route>('route', { path: p, method, raw: url.pathname });
      if (route.route === 'card') {
        if (!guestLinks.on) return refuseGuest(res, 'disabled');
        let grant: GuestGrant | undefined;
        if (guestTokenOf(req, url, true)) {
          const gate = guestLinks.authenticate(req, url, true);
          if (!gate.ok) return refuseGuest(res, gate.reason, gate.retryAfterMs);
          grant = gate.grant;
        }
        return await serveCardFrom(req, res, floors, url.pathname.slice(CARD_ROUTE.length), (id) => guestCardFloor(grant, id));
      }
      res.setHeader('x-frame-options', 'DENY');
      if (route.route === 'error') return send(res, route.status, { error: route.error });
      if (route.route === 'asset') {
        const file = publicFile(p);
        return file ? serveFile(res, file, route.cache, req) : send(res, 404, { error: 'Not found' });
      }
      if (route.route === 'dashboard') {
        const file = publicFile('/dashboard.html');
        return file ? serveFile(res, file, false, req) : send(res, 503, { error: 'This office is updating. Try again in a minute.' });
      }
      const gate = guestLinks.authenticate(req, url, route.query);
      if (!gate.ok) return refuseGuest(res, gate.reason, gate.retryAfterMs);
      const { grant } = gate;
      const workerId = str(url.searchParams.get('worker'), 32);
      const floorId = url.searchParams.get('floor');
      const repo = url.searchParams.get('repo');
      const decision = guestPolicy<Decision>('authorize', {
        path: p,
        method,
        grant,
        world: guestFacts(world, [grant.workerId, workerId], [floorId, repo]),
        worker: url.searchParams.has('worker') ? workerId : undefined,
        floor: floorId,
        repo,
        name: str(url.searchParams.get('name'), 120),
      });
      if (decision.route === 'error') return send(res, decision.status, { error: decision.error });
      if (decision.route === 'chat') return await floorRequest(req, res, p, url, () => decision.mutation);
      if (decision.route === 'hello') return send(res, 200, { ok: true, session: grant.session } satisfies GuestHello);
      if (decision.route === 'models') {
        try {
          const { models, defaultModel, defaultReasoningEffort } = await availableDroidModels();
          return send(res, 200, { models, defaultModel, defaultReasoningEffort });
        } catch {
          return send(res, 502, { error: 'Could not load Droid models' });
        }
      }
      if (decision.route === 'workerCommands') {
        const folder = workerId === ORCHESTRATOR_ID ? orchestrator.cwd : workersOf(workerId)?.agentFolder(workerId);
        return folder ? send(res, 200, { commands: await droidCommands.get(folder) }) : send(res, 404, { error: 'No such worker' });
      }
      if (decision.route === 'floorCommands') {
        const floor = floorId && floors.get(floorId);
        return floor ? send(res, 200, { commands: await droidCommands.get(floor.dir) }) : send(res, 404, { error: 'No such floor' });
      }
      const { mutation, audit } = decision;
      if (audit) {
        const target = auditTarget(workerId, floorId ?? undefined);
        res.once('finish', () => {
          if (res.statusCode < 300) guestAudit.record({ grant, target, ...audit });
        });
      }
      return await floorRequest(
        req,
        res,
        p,
        url,
        () => mutation,
        () => false,
      );
    } catch (err) {
      console.error(err);
      if (!res.headersSent) send(res, 500, { error: 'Something went wrong' });
    }
  };
  const targets = (): GuestTargetFloor[] =>
    [...floors.values()].map((f) => ({
      id: f.id,
      name: f.def.name,
      workers: f
        .everyone()
        .filter((w) => w.kind !== 'shell')
        .map((w) => ({ id: w.id, name: w.name })),
    }));
  const state = (manage: GuestManage = 'full'): GuestLinksState => ({ manage, on: guestLinks.on, transport: ctx.guestFunnel().state(), links: guestLinks.list(), guests: guestLinks.liveCount(), max: GUEST_LINKS_MAX, targets: targets() });
  const ownerRequest = async (req: http.IncomingMessage, res: http.ServerResponse, p: string, url: URL, manage: GuestManage) => {
    const method = req.method ?? 'GET';
    const route = guestPolicy<OwnerRoute>('owner', { path: p, method, manage });
    if (route.route === 'error') return send(res, route.status, { error: route.error });
    if (route.route === 'audit') {
      const limit = Number(url.searchParams.get('limit') ?? 50);
      return send(res, 200, guestAudit.read({ before: str(url.searchParams.get('before'), 64) || undefined, limit: Number.isFinite(limit) ? Math.min(GUEST_AUDIT_PAGE_MAX, limit) : 50 }));
    }
    if (route.route === 'revoke' || route.route === 'update') {
      const { id } = route;
      if (route.route === 'update') {
        const body = await readJsonObj(req, 4096);
        if (!body) return send(res, 400, { error: 'Send JSON' });
        const updated = guestLinks.updateFloors(id, body.floorIds);
        return !updated.ok ? send(res, updated.status, { error: updated.error }) : (console.log(`  🔗  Share link “${updated.link.label}” updated`), send(res, 200, state(manage)));
      }
      const label = guestLinks.get(id)?.label;
      return !guestLinks.revoke(id) ? send(res, 404, { error: 'No such active share link' }) : (console.log(`  🔗  Share link “${label}” revoked`), send(res, 200, state(manage)));
    }
    if (route.route === 'state') return send(res, 200, state(manage));
    const body = await readJsonObj(req, 4096);
    if (!body) return send(res, 400, { error: 'Send JSON' });
    const { locked, reason } = ctx.guestFunnel().state();
    const origin = ctx.guestFunnel().origin();
    const decision = guestPolicy<OwnerDecision>('owner', { path: p, method, manage, body, enabled: guestLinks.on, origin, locked, reason });
    if (decision.route === 'error') return send(res, decision.status, { error: decision.error });
    if (decision.route === 'toggle') {
      const on = decision.enabled;
      return guestLinks.setOn(on), await ctx.guestFunnel().set(on), console.log(`  🔗  External sharing is ${on ? 'on' : 'off'}`), send(res, 200, state(manage));
    }
    const made = guestLinks.create({ label: body.label, preset: body.preset, floorId: body.floorId, floorIds: body.floorIds, workerId: body.workerId, expiry: body.expiry ?? 'never' });
    if (!made.ok) return send(res, made.status, { error: made.error });
    return console.log(`  🔗  Share link “${made.link.label}” created`), send(res, 200, { link: made.link, url: guestShareUrl(origin!, made.token), state: state(manage) } satisfies GuestLinkCreated);
  };
  return { guestRequest, ownerRequest };
}
