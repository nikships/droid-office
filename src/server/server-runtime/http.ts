import { realpath } from 'node:fs/promises';
import type http from 'node:http';
import type { Config } from '../config.js';
import { serveDeepLinkBounce } from '../deep-links.js';
import { Engine } from '../rust-engine.js';
import type { HostUpdateCommand } from '../../shared/host-update.js';
import type { PairedDevice, PairingState } from '../../shared/devices.js';
import type { ChatOwnerProfile } from '../../shared/floor-chat.js';
import type { ChatProfile } from '../chat-profile.js';
import { isGuestRequest, isLocalRequest, lanAllowed, lanTokenOk, reboundLoopback } from '../lan.js';
import type { DevicesStore } from '../devices.js';
import type { WebCompanion } from '../web-companion.js';
import type { TailnetHttps } from '../tailnet-https.js';
import type { HostUpdates } from '../host-updates.js';
import type { GitHubRelease } from '../github-releases.js';
import type { HotReload } from '../hot-reload.js';
import { officeStatus } from '../office-status.js';
import { orchestratorNeedsOwner, ORCHESTRATOR_ID, type MissionControlState } from '../../shared/mission-control.js';
import { VOICE_LOCAL_MODELS, type VoiceAddProviderResponse, type VoiceApiError, type VoiceLocalModel, type VoiceProvidersResponse, type VoiceSettingsResponse, type VoiceTestPhraseResponse } from '../../shared/voice-settings.js';
import { hireSessions } from '../hire-sessions.js';
import type { WorkerInfo } from '../../shared/protocol.js';
import type { Floor } from '../floor.js';
import type { ImageProxy } from '../image-proxy.js';
import type { Orchestrator } from '../orchestrator.js';
import type { WorkerManager } from '../workers.js';
import type { RemoteMcp } from '../remote-mcp-http.js';
import type { createDroidModelCatalogue } from '../droid-models.js';
import type { createDroidCommandCatalogue } from '../droid-commands.js';
import type { Client } from './client.js';
import type { createFloorHttp } from './floor-http.js';
import type { createGuestHttp } from './guest-http.js';
import { readBody, sameOrigin, send, sendSandboxed, statusRequest } from './http-utils.js';
type HttpContext = {
  access(req: http.IncomingMessage, url: URL): { ok: boolean; device?: PairedDevice; header?: boolean; unpaired?: boolean; rebound?: boolean };
  ownPage(req: http.IncomingMessage): boolean;
  officeCard(): { name: string; version: string };
  pairingState(): Promise<PairingState>;
  setCompanion(on: boolean): void;
  forgetDevice(id: string): boolean;
  refuseHttp(res: http.ServerResponse, api: boolean, unpaired?: boolean): void;
  serveFile(res: http.ServerResponse, file: string, cache: boolean | 'revalidate', req?: http.IncomingMessage): void;
  publicFile(p: string): string | undefined;
  serveIndex(res: http.ServerResponse, req: http.IncomingMessage): void;
  cfg: Config;
  lanToken: string;
  devices: DevicesStore;
  companion: WebCompanion;
  clients: Map<string, Client>;
  floors: Map<string, Floor>;
  orchestrator: Orchestrator;
  missionState(): MissionControlState;
  remoteMcp(): RemoteMcp | undefined;
  tailnetHttps(): TailnetHttps;
  deepLinkBase(): string | undefined;
  toastAll(text: string): void;
  hostUpdates: HostUpdates;
  androidRelease(): Promise<GitHubRelease>;
  hotReload: HotReload;
  reloadScript: string;
  availableDroidModels: ReturnType<typeof createDroidModelCatalogue>['get'];
  droidCommands: ReturnType<typeof createDroidCommandCatalogue>;
  workersOf(id: string): WorkerManager | undefined;
  images: ImageProxy;
  serveCard(req: http.IncomingMessage, res: http.ServerResponse, rest: string): Promise<void>;
  floorRequest: ReturnType<typeof createFloorHttp>;
  guestOwnerRequest: ReturnType<typeof createGuestHttp>['ownerRequest'];
  chatProfile: ChatProfile;
  voice: {
    settings(): VoiceSettingsResponse;
    change(value: unknown): VoiceSettingsResponse | VoiceApiError;
    providers(): Promise<VoiceProvidersResponse>;
    setup(description: string, device?: string, local?: VoiceLocalModel): Promise<VoiceAddProviderResponse | VoiceApiError>;
    test(value: unknown, signal: AbortSignal): Promise<VoiceTestPhraseResponse | VoiceApiError>;
  };
};
type Bot = { webhookUrl: string; webhookToken?: string };
type Effect =
  | { kind: 'send'; status: number; body: unknown; headers?: Record<string, string> }
  | { kind: 'refuse'; api: boolean; unpaired?: boolean }
  | { kind: 'update'; command: HostUpdateCommand }
  | { kind: 'pair'; device: unknown; browser: boolean }
  | { kind: 'unpair' | 'forget'; id: string }
  | { kind: 'companion' | 'https' | 'switchRemote'; on: boolean }
  | { kind: 'guest'; manage: 'full' | 'limited' }
  | { kind: 'saveProfile'; data: ChatOwnerProfile }
  | { kind: 'bot'; id: string; name: string; action: 'add' | 'set-grok-bot' | 'test-webhook' | 'rotate' | 'revoke' | 'add-key' | 'revoke-key'; grokBot?: Bot | null; key: string }
  | { kind: 'voiceChange' | 'voiceTest'; data: unknown }
  | { kind: 'voiceSetup'; description: string; model?: VoiceLocalModel }
  | { kind: 'reload'; enabled: boolean | null }
  | { kind: 'sessions'; dir: string; cwd: string | null; limit: number; offset: number; library: boolean; crew: boolean; q: string; resolve: boolean; recent: boolean }
  | { kind: 'commands'; worker: string; hasWorker: boolean; floor: string }
  | { kind: 'floor'; own: boolean; owner: boolean }
  | { kind: 'hello' | 'release' | 'pairing' | 'profile' | 'remote' | 'status' | 'settings' | 'providers' | 'script' | 'reloadState' | 'models' | 'image' | 'file' };
type PublicRoute =
  | { kind: 'redirect'; location: string }
  | { kind: 'static'; cache: boolean | 'revalidate' }
  | { kind: 'card'; rest: string }
  | { kind: 'open'; scheme: 'http' | 'https' }
  | { kind: 'dashboard'; index: boolean }
  | { kind: 'gate' | 'pairGate' };
const protocol = new Engine('dispatch');
export function createHttpHandler(ctx: HttpContext) {
  const {
    cfg,
    lanToken,
    devices,
    companion,
    clients,
    floors,
    orchestrator,
    missionState,
    deepLinkBase,
    toastAll,
    hostUpdates,
    androidRelease,
    hotReload,
    reloadScript,
    availableDroidModels,
    droidCommands,
    workersOf,
    images,
    serveCard,
    floorRequest,
    guestOwnerRequest,
    access,
    ownPage,
    officeCard,
    pairingState,
    setCompanion,
    forgetDevice,
    refuseHttp,
    serveFile,
    publicFile,
    serveIndex,
    voice,
  } = ctx;
  const servePublic = (res: http.ServerResponse, req: http.IncomingMessage, p: string, cache: boolean | 'revalidate') => {
    const file = publicFile(p);
    if (file) serveFile(res, file, cache, req);
    else res.writeHead(404).end();
  };
  return async (req: http.IncomingMessage, res: http.ServerResponse) => {
    if (isGuestRequest(req)) return send(res, 404, { error: 'Not found' });
    try {
      let url: URL;
      let p: string;
      try {
        void ((url = new URL(req.url ?? '/', 'http://x')), (p = decodeURIComponent(url.pathname)));
      } catch {
        return send(res, 400, { error: 'Bad request' });
      }
      const request = { path: p, rawPath: url.pathname, method: req.method, local: isLocalRequest(req), rebound: reboundLoopback(req), tls: !!cfg.tls };
      const page = protocol.call<PublicRoute>('http', request);
      switch (page.kind) {
        case 'redirect':
          return void res.writeHead(302, { location: page.location + url.search, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }).end();
        case 'static':
          return servePublic(res, req, p, page.cache);
        case 'card':
          return await serveCard(req, res, page.rest);
        case 'open':
          return serveDeepLinkBounce(req, res, req.url ?? p, page.scheme, deepLinkBase());
        case 'dashboard': {
          const file = publicFile('/dashboard.html');
          if (!file) return send(res, 503, { error: 'Companion bundle missing. Rebuild or update Droid Office.' });
          return page.index ? serveIndex(res, req) : serveFile(res, file, false, req);
        }
      }
      const pairing = page.kind === 'pairGate';
      const gate: ReturnType<typeof access> = pairing ? { ok: false } : access(req, url);
      const same = sameOrigin(req, cfg);
      const params = url.searchParams;
      const remote = p === '/api/remote-mcp' && gate.ok ? ctx.remoteMcp() : undefined;
      const plan = protocol.call<(Effect | { kind: 'read'; limit: number; route: string }) & { seen?: string }>('http', {
        ...request,
        gate,
        client: params.get('client'),
        sameOrigin: same,
        origin: !!req.headers.origin,
        ownPage: gate.ok && (ownPage?.(req) ?? false),
        statusRequest: statusRequest(req),
        companion: companion.on,
        remote: !!remote,
        ...(pairing ? { allowed: lanAllowed(req, url, lanToken), tokenOk: lanTokenOk(params.get('t'), lanToken) } : {}),
        ...(p === '/api/hire/sessions' || p === '/api/agents/droid/commands'
          ? {
              query: Object.fromEntries(['worker', 'floor', 'offset', 'limit', 'library', 'scope', 'cwd', 'q', 'crew'].map((k) => [k, params.get(k)])),
              dir: gate.ok && p === '/api/hire/sessions' ? floors.get(params.get('floor') ?? '')?.dir : undefined,
            }
          : {}),
      });
      if (plan.seen) devices.seen(plan.seen);
      const effect: Effect =
        plan.kind === 'read'
          ? protocol.call('body', {
              route: plan.route,
              raw: await readBody(req, plan.limit).catch(() => null),
              sameOrigin: same,
              companion: companion.on,
              httpsDisabled: cfg.tailnetHttps === false,
              models: VOICE_LOCAL_MODELS.map((m) => m.id),
            })
          : plan;
      switch (effect.kind) {
        case 'send':
          return send(res, effect.status, effect.body, effect.headers);
        case 'refuse':
          return refuseHttp(res, effect.api, effect.unpaired);
        case 'pair': {
          const paired = devices.pair(effect.device, effect.browser ? 'browser' : undefined);
          if (!paired) return send(res, 409, { error: 'Too many devices are paired with this office. Forget one in ⚙️ Settings → Phone & web first.' });
          void (console.log(`  📱 ${paired.device.name} paired with the office`), toastAll(`📱 ${paired.device.name} paired with the office`));
          return send(res, 200, { deviceId: paired.device.id, token: paired.token, office: officeCard(), ...(effect.browser ? { device: paired.device } : {}) });
        }
        case 'update':
          try {
            return send(res, 200, await hostUpdates.request(effect.command));
          } catch (err) {
            return send(res, 409, { error: (err as Error).message });
          }
        case 'hello':
          return send(res, 200, { ok: true, office: officeCard(), ...(gate.device ? { deviceId: gate.device.id } : {}) });
        case 'release':
          try {
            return send(res, 200, await androidRelease());
          } catch (err) {
            return send(res, 502, { error: `The office couldn't read the newest release from GitHub: ${(err as Error).message}` });
          }
        case 'unpair':
          return forgetDevice(effect.id), send(res, 200, { ok: true });
        case 'pairing':
          return send(res, 200, await pairingState());
        case 'companion':
          setCompanion(effect.on);
          return send(res, 200, await pairingState());
        case 'https':
          await ctx.tailnetHttps().set(effect.on);
          return send(res, 200, await pairingState());
        case 'forget':
          return forgetDevice(effect.id) ? send(res, 200, await pairingState()) : send(res, 404, { error: 'No such phone' });
        case 'guest':
          return await guestOwnerRequest(req, res, p, url, effect.manage);
        case 'profile':
          return send(res, 200, ctx.chatProfile.get());
        case 'saveProfile':
          ctx.chatProfile.set(effect.data);
          for (const floor of floors.values()) floor.chat.ownerChanged();
          return send(res, 200, effect.data);
        case 'remote':
          return send(res, 200, await remote!.refresh());
        case 'switchRemote':
          return send(res, 200, await remote!.set(effect.on));
        case 'bot': {
          const { action, id, name, grokBot, key } = effect;
          try {
            switch (action) {
              case 'add':
                return send(res, 200, remote!.add(name, grokBot ?? undefined));
              case 'set-grok-bot':
                return send(res, 200, remote!.setGrokBot(id, grokBot ?? null));
              case 'test-webhook': {
                const { state, result } = await remote!.testWebhook(id);
                return result.ok ? send(res, 200, state) : send(res, 502, { error: result.error ?? 'Webhook test failed', state });
              }
              case 'rotate':
                return send(res, 200, remote!.rotate(id));
              case 'revoke':
                return send(res, 200, remote!.revoke(id));
              case 'add-key':
                return send(res, 200, remote!.addKey(id, name));
              case 'revoke-key':
                return send(res, 200, remote!.revokeKey(id, key));
              default:
                throw new Error('Invalid bot action');
            }
          } catch (err) {
            return send(res, 409, { error: (err as Error).message });
          }
        }
        case 'status': {
          const ownerDevs = [...clients.values()].filter((c) => !c.guest).map((c) => ({ device: c.device, phone: !!c.phoneSizes }));
          return send(
            res,
            200,
            officeStatus(
              [...floors.values()].map((f) => ({ id: f.id, name: f.def.name, workers: f.everyone() })),
              ownerDevs,
              orchestratorNeedsOwner(missionState()) ? [orchestrator.info!] : [],
            ),
          );
        }
        case 'settings':
          return send(res, 200, voice.settings());
        case 'providers':
          return send(res, 200, await voice.providers());
        case 'voiceChange': {
          const result = voice.change(effect.data);
          return send(res, 'error' in result ? 400 : 200, result);
        }
        case 'voiceTest': {
          const cancel = new AbortController();
          res.once('close', () => cancel.abort());
          const result = await voice.test(effect.data, cancel.signal);
          return cancel.signal.aborted ? undefined : send(res, 'error' in result ? 400 : 200, result);
        }
        case 'voiceSetup': {
          const result = await voice.setup(effect.description, gate.device?.id, effect.model);
          return send(res, 'error' in result ? 400 : 200, result);
        }
        case 'script':
          return res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }), res.end(reloadScript);
        case 'reloadState':
          return send(res, 200, hotReload.state());
        case 'reload': {
          const error = effect.enabled === null ? hotReload.rebuild() : await hotReload.setEnabled(effect.enabled);
          return error ? send(res, 400, { error }) : send(res, 200, hotReload.state());
        }
        case 'sessions': {
          const { dir, library, crew, q, recent, offset, limit } = effect;
          const cwd = effect.cwd ?? undefined;
          // The CLI records physical paths even when a floor was opened through a symlink.
          const dirs = library ? [...floors.values()] : [{ dir }];
          const paths = new Map(await Promise.all(dirs.map(async ({ dir }) => [dir, await realpath(dir).catch(() => dir)] as const)));
          const physical = paths.get(dir);
          const workers = new Map<string, WorkerInfo>();
          for (const f of floors.values()) for (const worker of f.workers.list()) if (worker.sessionId && !worker.remote) workers.set(worker.sessionId, worker);
          const alias = cwd && effect.resolve ? paths.get(cwd) : undefined;
          const page = await hireSessions.list({ cwd, alias, q, offset, limit, recent, library, crew, workers });
          for (const folder of page.folders ?? []) if (folder.cwd === dir || folder.cwd === physical) folder.onFloor = true;
          if (physical !== dir) page.sessions = page.sessions.map((s) => (s.cwd === physical ? { ...s, onFloor: true } : s));
          const aliases = Object.fromEntries([...paths].filter(([dir, path]) => dir !== path).map(([dir, path]) => [path, dir]));
          return send(res, 200, library ? { ...page, aliases } : page);
        }
        case 'models':
          try {
            const { models, defaultModel, defaultReasoningEffort } = await availableDroidModels();
            return send(res, 200, { models, defaultModel, defaultReasoningEffort });
          } catch {
            return send(res, 502, { error: 'Could not load Droid models' });
          }
        case 'commands': {
          const { worker: workerId, hasWorker, floor } = effect;
          const folder = hasWorker ? (workerId === ORCHESTRATOR_ID ? orchestrator.cwd : workerId ? workersOf(workerId)?.agentFolder(workerId) : undefined) : floors.get(floor)?.dir;
          return !folder ? send(res, 404, { error: hasWorker ? 'No such worker' : 'No such floor' }) : send(res, 200, { commands: await droidCommands.get(folder) });
        }
        case 'image': {
          const r = await images.get(params.get('url') ?? '');
          return 'error' in r ? send(res, r.status, { error: r.error }) : sendSandboxed(res, r.type, r.body, 'private, max-age=3600');
        }
        case 'floor':
          return await floorRequest(
            req,
            res,
            p,
            url,
            () => effect.own,
            () => effect.owner,
            true,
          );
        case 'file': {
          const file = publicFile(p);
          if (file) return serveFile(res, file, false, req);
          return void res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
        }
      }
    } catch (err) {
      console.error(err);
      if (!res.headersSent) send(res, 500, { error: 'Internal error' });
    }
  };
}
