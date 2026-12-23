import { api, answer, respond, type Reply } from './api.js';
import type http from 'node:http';
import path from 'node:path';
import type { Floor } from '../floor.js';
import type { Orchestrator } from '../orchestrator.js';
import type { WorkerThreadReader } from '../worker-thread.js';
import type { mountFactory } from '../factory/index.js';
import { ORCHESTRATOR_ID } from '../../shared/mission-control.js';
import { DROP_MAX_BYTES } from '../../shared/drops.js';
import { CHAT_BATCH_BYTES, CHAT_BATCH_MAX, CHAT_FILE_BYTES, CHAT_LIMITS_TEXT } from '../../shared/floor-chat.js';
import { loopbackHost } from '../lan.js';
import { DROP_IMAGE_ID } from '../thread-images.js';
import { isPrivateMachinePath, ThreadWorkspace } from '../thread-workspace.js';
import { openTerminalFile, TerminalPaths } from '../terminal-paths.js';
import type { createWhiteboardRuntime } from './whiteboard.js';
import { imageIds, readBody, readBytes, readUpload, repoOf, send, sendSandboxed, str } from './http-utils.js';
export const isFloorHttpPath = (path: string, method: string | undefined): boolean => api.call('floorPath', { path, method });
type Route =
  | { kind: 'skip' | 'attachment' | 'paths' | 'open' | 'preview' | 'image' | 'files' | 'file' | 'drop' | 'prompt' | 'changes' | 'ticket' | 'whiteboard'; delete: boolean; image: boolean }
  | { kind: 'factory'; rest: string }
  | { kind: 'github'; command: 'labels' | 'pull' | 'issue' | 'diff'; number: number }
  | { kind: 'send'; reply: Reply };
type Refusal = { status: number; error: string };
type Upload = { multipart: boolean; limit: number };
type TerminalAccess = { local: boolean; allowOutside: boolean; cwdHint?: string };
type FloorHttpContext = {
  floors: Map<string, Floor>;
  orchestrator: Orchestrator;
  workerFloor(id: string): Floor | undefined;
  workerThreads: WorkerThreadReader;
  factory: ReturnType<typeof mountFactory>;
  whiteboardRequest: ReturnType<typeof createWhiteboardRuntime>['whiteboardRequest'];
  openFile?: typeof openTerminalFile;
};
export function createFloorHttp({ floors, orchestrator, workerFloor, workerThreads, factory, whiteboardRequest, openFile = openTerminalFile }: FloorHttpContext) {
  const threadWorkspace = new ThreadWorkspace();
  const terminalPaths = new TerminalPaths();
  const resolveThreadCwd = (workerId: string, floor: Floor | undefined) =>
    !workerId ? undefined : workerId === ORCHESTRATOR_ID ? orchestrator.cwd : (floor?.workers.agentFolder(workerId) ?? workerFloor(workerId)?.workers.agentFolder(workerId));
  return async (req: http.IncomingMessage, res: http.ServerResponse, p: string, url: URL, ownRequest: () => boolean, ownPage: () => boolean = () => false, isOwner = false) => {
    const floor = floors.get(url.searchParams.get('floor') ?? '');
    const route = api.call<Route>('floor.route', { path: p, method: req.method, floor: !!floor, number: Number(url.searchParams.get('number')), raw: url.searchParams.get('raw') });
    if (route.kind === 'send') return respond(res, route.reply);
    const gate = <T = null>(details: Record<string, unknown> = {}) => api.call<T | Refusal>('http.gate', { route: p, method: req.method, floor: !!floor, ...details });
    if (route.kind === 'attachment') {
      if (!floor) return answer(res, 'floorMissing');
      const contentType = req.headers['content-type'] ?? '';
      const access = gate<Upload | null>({ trusted: req.method === 'POST' && ownRequest(), contentType, single: CHAT_FILE_BYTES, batch: CHAT_BATCH_BYTES, size: Number(req.headers['content-length']), limitsText: CHAT_LIMITS_TEXT });
      if (access && 'error' in access) return send(res, access.status, { error: access.error });
      if (access) {
        const { multipart, limit } = access;
        try {
          const result = await floor.chat.upload(async () => {
            const bytes = await readBytes(req, limit);
            if (!multipart) return floor.chat.stage([{ name: str(url.searchParams.get('name'), 256), bytes }]).attachments[0];
            const form = await new Request('http://localhost', { method: 'POST', headers: { 'content-type': contentType }, body: new Uint8Array(bytes) }).formData();
            const files = form.getAll('file').filter((item): item is File => item instanceof File);
            if (!files.length || files.length !== [...form].length) return null;
            if (!api.call<boolean>('http.batch', { sizes: files.map((f) => f.size), max: CHAT_BATCH_MAX, single: CHAT_FILE_BYTES, batch: CHAT_BATCH_BYTES })) return false;
            return floor.chat.stage(await Promise.all(files.map(async (file) => ({ name: str(file.name, 256), bytes: Buffer.from(await file.arrayBuffer()) }))));
          });
          if (result) return send(res, 200, result);
          return answer(res, 'floor.upload', { result: result === undefined ? 'busy' : result === null ? 'empty' : 'limit', limitsText: CHAT_LIMITS_TEXT });
        } catch {
          return answer(res, 'floor.upload');
        }
      }
      const file = floor.chat.attachment(url.searchParams.get('id') ?? '');
      if (!file) return answer(res, 'floor.attachmentGone');
      res.writeHead(200, api.call<Record<string, string | number>>('floor.attachment', { type: file.type, image: !!file.meta.image, name: file.meta.name, length: file.bytes.length }));
      return res.end(file.bytes);
    }
    if (route.kind === 'paths' || route.kind === 'open' || route.kind === 'preview') {
      const preview = route.kind === 'preview';
      const refusal = gate({ trusted: !preview && ownRequest(), site: req.headers['sec-fetch-site'] });
      if (refusal) return send(res, refusal.status, { error: refusal.error });
      const workerId = str(url.searchParams.get('worker'), 32);
      const owner = workerId === ORCHESTRATOR_ID ? orchestrator.workers : (workerFloor(workerId)?.workers ?? floor?.workers);
      const base = owner?.terminalContext(workerId);
      if (!base) return answer(res, 'floor.terminalMissing');
      const context = { ...base, root: workerId === ORCHESTRATOR_ID ? base.cwd : (workerFloor(workerId)?.def.dir ?? floor?.def.dir ?? base.cwd) };
      let candidates: string[];
      let cwdHint: unknown = url.searchParams.get('cwdHint');
      if (preview) candidates = [str(url.searchParams.get('path'), 4096)];
      else {
        let body: { paths: string[]; cwdHint?: unknown } | null;
        try {
          body = JSON.parse(await readBody(req, 64 * 1024));
        } catch (err) {
          return answer(res, 'floor.terminalBody', (err as Error).message);
        }
        candidates = body?.paths ?? [];
        cwdHint = body?.cwdHint;
      }
      const access = api.call<TerminalAccess | Refusal>('http.terminal', { paths: candidates, open: route.kind === 'open', ownerPage: ownPage() && loopbackHost(req.headers.host), owner: isOwner, cwdHint });
      if ('error' in access) return send(res, access.status, { error: access.error });
      const { local } = access;
      const paths = await terminalPaths.resolve(context, candidates, access);
      if (route.kind === 'paths') return send(res, 200, { paths, local });
      const target = paths[0];
      if (!target) return answer(res, 'floor.fileMissing');
      if (route.kind === 'open')
        try {
          const { revealed } = await openFile(target.path);
          return answer(res, 'floor.opened', !!revealed);
        } catch {
          return answer(res, 'floor.openFailed');
        }
      if (isPrivateMachinePath(target.path)) return answer(res, 'floor.private');
      const [cwd, filename] = [path.dirname(target.path), path.basename(target.path)];
      if (route.image) {
        const image = await threadWorkspace.readImage(cwd, filename);
        return 'error' in image ? send(res, image.status, { error: image.error }) : sendSandboxed(res, image.type, image.body);
      }
      const result = await threadWorkspace.readPreview(cwd, filename);
      return 'error' in result ? send(res, result.status, result) : send(res, 200, { ...result, path: target.displayPath ?? target.path });
    }
    if (route.kind === 'image') {
      const workerId = str(url.searchParams.get('worker'), 32);
      const id = str(url.searchParams.get('image'), 160);
      const owner = workerId === ORCHESTRATOR_ID ? orchestrator.workers : (floor?.workers ?? workerFloor(workerId)?.workers);
      const source = owner?.threadSession(workerId);
      const drop = DROP_IMAGE_ID.exec(id)?.[1];
      const image = !source ? undefined : drop ? owner?.dropPicture(workerId, drop) : await workerThreads.image(source, id);
      return image ? sendSandboxed(res, image.type, image.body, 'private, max-age=86400, immutable', false) : answer(res, 'floor.pictureGone');
    }
    if (route.kind === 'files' || route.kind === 'file') {
      const cwd = url.searchParams.has('worker') ? resolveThreadCwd(str(url.searchParams.get('worker'), 32), floor) : route.kind === 'files' ? floor?.dir : undefined;
      if (!cwd) return answer(res, 'floor.notLocal');
      if (route.kind === 'files') {
        const r = await threadWorkspace.listFiles(cwd, str(url.searchParams.get('q'), 256));
        return 'error' in r ? send(res, r.status, { error: r.error }) : send(res, 200, r);
      }
      const relPath = str(url.searchParams.get('path'), 4096);
      if (route.image) {
        const image = await threadWorkspace.readImage(cwd, relPath, { allowOutside: isOwner });
        return 'error' in image ? send(res, image.status, { error: image.error }) : sendSandboxed(res, image.type, image.body);
      }
      const r = await threadWorkspace.readPreview(cwd, relPath, { allowOutside: isOwner });
      return 'error' in r ? answer(res, 'floor.threadError', r) : send(res, 200, r);
    }
    if (route.kind === 'drop') {
      const refusal = gate({ trusted: ownRequest() });
      if (refusal) return send(res, refusal.status, { error: refusal.error });
      const workerId = str(url.searchParams.get('worker'), 32);
      const mission = workerId === ORCHESTRATOR_ID;
      if (!floor && !mission) return answer(res, 'floorMissing');
      const target = mission ? orchestrator.workers : floor?.workers;
      if (!target?.get(workerId)) return answer(res, 'workerMissing');
      const body = await readUpload(req, res, DROP_MAX_BYTES, api.call<string>('floor.uploadLimit', { drop: true, max: DROP_MAX_BYTES }));
      if (!body) return;
      if (!mission && floor && floors.get(floor.id) !== floor) return answer(res, 'floorClosed');
      const [name, type] = [str(url.searchParams.get('name'), 256), str(req.headers['content-type'], 128)];
      try {
        const file = await target.drop(workerId, name, type, body);
        return answer(res, 'floor.drop', file);
      } catch {
        return answer(res, 'floor.dropFailed');
      }
    }
    if (route.kind === 'prompt') {
      const refusal = gate({ trusted: ownRequest() });
      if (refusal) return send(res, refusal.status, { error: refusal.error });
      const stage = url.searchParams.get('worker') === ORCHESTRATOR_ID ? orchestrator.workers : floor?.workers;
      if (!stage) return answer(res, 'floorMissing');
      if (route.delete) return stage.unstage(imageIds([url.searchParams.get('id')])), send(res, 200, {});
      const body = await readUpload(req, res, DROP_MAX_BYTES, api.call<string>('floor.uploadLimit', { drop: false, max: DROP_MAX_BYTES }));
      if (!body) return;
      if (floor && stage === floor.workers && floors.get(floor.id) !== floor) return answer(res, 'floorClosed');
      const id = stage.stageImage(str(url.searchParams.get('name'), 256), body);
      return answer(res, 'floor.stage', id);
    }
    if (route.kind === 'changes') {
      const [workerId, file] = [str(url.searchParams.get('worker'), 32), str(url.searchParams.get('path'), 4096)];
      const side = url.searchParams.get('side');
      const refusal = gate({ worker: workerId, path: file, side });
      if (refusal) return send(res, refusal.status, { error: refusal.error });
      if (!floor) return answer(res, 'floorMissing');
      if (!floor.workers.get(workerId)) return answer(res, 'workerMissing');
      const r = await floor.changes.file(workerId, file, side as 'old' | 'new', repoOf(url.searchParams.get('repo')));
      return 'error' in r ? send(res, r.status, { error: r.error }) : sendSandboxed(res, r.type, r.body);
    }
    if (route.kind === 'factory') {
      const r = await factory.registry.http(req.method ?? 'GET', route.rest, url.searchParams, (limit) => readBody(req, limit), { trusted: ownRequest(), by: str(req.headers['x-droid-office-name'], 24) });
      return send(res, r.status, r.body);
    }
    if (route.kind === 'ticket') {
      if (!floor) return answer(res, 'floorMissing');
      try {
        return send(res, 200, await floor.jira.detail(url.searchParams.get('key') ?? ''));
      } catch (err) {
        const status = (err as { status?: number }).status;
        return answer(res, 'floor.jira', { status, error: (err as Error).message });
      }
    }
    if (route.kind === 'whiteboard') return whiteboardRequest(req, res, p, url, floor, ownRequest());
    if (route.kind === 'github' && floor) {
      const n = route.number;
      try {
        if (route.command === 'labels') return send(res, 200, await floor.board.repoLabels());
        if (route.command === 'pull') return send(res, 200, await floor.board.pullDetail(n));
        if (route.command === 'issue') return send(res, 200, await floor.board.issueDetail(n));
        res.writeHead(200, api.call<Record<string, string>>('floor.diff'));
        return res.end(await floor.board.pullDiff(n));
      } catch (err) {
        return answer(res, 'floor.github', (err as Error).message);
      }
    }
  };
}
