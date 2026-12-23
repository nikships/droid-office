import { api, headers, answer, serveModels } from './api.js';
import type http from 'node:http';
import type { Floor } from '../floor.js';
import type { Orchestrator } from '../orchestrator.js';
import type { WorkerManager } from '../workers.js';
import type { createDroidModelCatalogue } from '../droid-models.js';
import type { createDroidCommandCatalogue } from '../droid-commands.js';
import { CARD_ROUTE } from '../whiteboard.js';
import type { GuestAudit } from '../guest-audit.js';
import type { GuestFunnel } from '../guest-funnel.js';
import { guestTokenOf, type GuestGrant, type GuestLinks, type GuestLinkInput } from '../guest-links.js';
import { ORCHESTRATOR_ID } from '../../shared/mission-control.js';
import { GUEST_AUDIT_PAGE_MAX, GUEST_LINKS_MAX, GUEST_UNAVAILABLE_TEXT, guestShareUrl, type GuestAuditTarget, type GuestLinkCreated, type GuestLinksState, type GuestManage, type GuestUnavailableReason } from '../../shared/guest-links.js';
import { guestFacts } from '../guest-policy.js';
import { guestWorld } from './guest-gate.js';
import type { createFloorHttp } from './floor-http.js';
import { readJsonObj, send, serveCardFrom, str } from './http-utils.js';
export function refuseGuest(res: http.ServerResponse, reason: GuestUnavailableReason, retryAfterMs?: number) {
  return answer(res, 'guest.refuse', { reason, message: GUEST_UNAVAILABLE_TEXT[reason], retryAfterMs });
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
type OwnerDecision = Refused | { route: 'toggle'; enabled: boolean } | { route: 'create'; input: GuestLinkInput };
export function createGuestHttp(ctx: GuestHttpContext) {
  const { guestLinks, guestAudit, floors, orchestrator, workersOf, availableDroidModels, droidCommands, floorRequest, serveFile, publicFile } = ctx;
  const world = guestWorld(floors, (f, id) => f.everyone().find((w) => w.id === id));
  const floorOfWorker = (workerId: string): Floor | undefined => {
    for (const f of floors.values()) if (f.everyone().some((w) => w.id === workerId)) return f;
    return undefined;
  };
  const auditTarget = (workerId: string, floorId: string | undefined): GuestAuditTarget => {
    if (workerId === ORCHESTRATOR_ID) return api.call('guest.target', { mission: true });
    const floor = (floorId ? floors.get(floorId) : undefined) ?? (workerId ? floorOfWorker(workerId) : undefined);
    const worker = workerId ? floor?.everyone().find((w) => w.id === workerId) : undefined;
    return api.call('guest.target', { floorId: floor?.id, floorName: floor?.def.name, workerId: worker?.id, workerName: worker?.name });
  };
  const guestCardFloor = (grant: GuestGrant | undefined, floorId: string): boolean => api.call<boolean>('guest.card', { grant, floor: floorId, open: floors.has(floorId), links: grant ? undefined : guestLinks.list() });
  const guestRequest = async (req: http.IncomingMessage, res: http.ServerResponse) => {
    headers(res, 'guest.headers');
    try {
      let url: URL;
      let p: string;
      try {
        void ((url = new URL(req.url ?? '/', 'http://x')), (p = decodeURIComponent(url.pathname)));
      } catch {
        return answer(res, 'bad');
      }
      const method = req.method ?? 'GET';
      const route = api.call<Route>('guest.route', { path: p, method, raw: url.pathname });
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
      headers(res, 'guest.frame');
      if (route.route === 'error') return send(res, route.status, { error: route.error });
      if (route.route === 'asset') {
        const file = publicFile(p);
        return file ? serveFile(res, file, route.cache, req) : answer(res, 'missing');
      }
      if (route.route === 'dashboard') {
        const file = publicFile('/dashboard.html');
        return file ? serveFile(res, file, false, req) : answer(res, 'guest.updating');
      }
      const gate = guestLinks.authenticate(req, url, route.query);
      if (!gate.ok) return refuseGuest(res, gate.reason, gate.retryAfterMs);
      const { grant } = gate;
      const workerId = str(url.searchParams.get('worker'), 32);
      const floorId = url.searchParams.get('floor');
      const repo = url.searchParams.get('repo');
      const decision = api.call<Decision>('guest.authorize', {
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
      if (decision.route === 'hello') return answer(res, 'guest.hello', grant.session);
      if (decision.route === 'models') return await serveModels(res, availableDroidModels);
      if (decision.route === 'workerCommands') {
        const folder = workerId === ORCHESTRATOR_ID ? orchestrator.cwd : workersOf(workerId)?.agentFolder(workerId);
        return folder ? send(res, 200, { commands: await droidCommands.get(folder) }) : answer(res, 'workerMissing');
      }
      if (decision.route === 'floorCommands') {
        const floor = floorId && floors.get(floorId);
        return floor ? send(res, 200, { commands: await droidCommands.get(floor.dir) }) : answer(res, 'floorMissing');
      }
      const { mutation, audit } = decision;
      if (audit) {
        const target = auditTarget(workerId, floorId ?? undefined);
        res.once('finish', () => {
          if (api.call<boolean>('guest.record', res.statusCode)) guestAudit.record({ grant, target, ...audit });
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
      if (!res.headersSent) answer(res, 'guest.internal');
    }
  };
  const state = (manage: GuestManage = 'full'): GuestLinksState =>
    api.call('guest.state', {
      manage,
      on: guestLinks.on,
      transport: ctx.guestFunnel().state(),
      links: guestLinks.list(),
      guests: guestLinks.liveCount(),
      max: GUEST_LINKS_MAX,
      floors: [...floors.values()].map((f) => ({ id: f.id, name: f.def.name, workers: f.everyone().map(({ id, name, kind }) => ({ id, name, kind })) })),
    });
  const ownerRequest = async (req: http.IncomingMessage, res: http.ServerResponse, p: string, url: URL, manage: GuestManage) => {
    const method = req.method ?? 'GET';
    const route = api.call<OwnerRoute>('guest.owner', { path: p, method, manage });
    if (route.route === 'error') return send(res, route.status, { error: route.error });
    if (route.route === 'audit') {
      const limit = Number(url.searchParams.get('limit') ?? 50);
      return send(res, 200, guestAudit.read(api.call('guest.audit', { before: str(url.searchParams.get('before'), 64), limit, max: GUEST_AUDIT_PAGE_MAX })));
    }
    if (route.route === 'revoke' || route.route === 'update') {
      const { id } = route;
      if (route.route === 'update') {
        const body = await readJsonObj(req, 4096);
        if (!body) return answer(res, 'guest.json');
        const updated = guestLinks.updateFloors(id, body.floorIds);
        return !updated.ok ? send(res, updated.status, { error: updated.error }) : (console.log(`  🔗  Share link “${updated.link.label}” updated`), send(res, 200, state(manage)));
      }
      const label = guestLinks.get(id)?.label;
      return !guestLinks.revoke(id) ? answer(res, 'guest.inactive') : (console.log(`  🔗  Share link “${label}” revoked`), send(res, 200, state(manage)));
    }
    if (route.route === 'state') return send(res, 200, state(manage));
    const body = await readJsonObj(req, 4096);
    if (!body) return answer(res, 'guest.json');
    const { locked, reason } = ctx.guestFunnel().state();
    const origin = ctx.guestFunnel().origin();
    const decision = api.call<OwnerDecision>('guest.owner', { path: p, method, manage, body, enabled: guestLinks.on, origin, locked, reason });
    if (decision.route === 'error') return send(res, decision.status, { error: decision.error });
    if (decision.route === 'toggle') {
      const on = decision.enabled;
      return guestLinks.setOn(on), await ctx.guestFunnel().set(on), console.log(`  🔗  External sharing is ${on ? 'on' : 'off'}`), send(res, 200, state(manage));
    }
    const made = guestLinks.create(decision.input);
    if (!made.ok) return send(res, made.status, { error: made.error });
    return console.log(`  🔗  Share link “${made.link.label}” created`), send(res, 200, { link: made.link, url: guestShareUrl(origin!, made.token), state: state(manage) } satisfies GuestLinkCreated);
  };
  return { guestRequest, ownerRequest };
}
