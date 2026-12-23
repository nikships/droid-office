import { Engine } from '../rust-engine.js';
import type http from 'node:http';
import path from 'node:path';
import type { Floor } from '../floor.js';
import type { Orchestrator } from '../orchestrator.js';
import type { WorkerThreadReader } from '../worker-thread.js';
import type { mountFactory } from '../factory/index.js';
import { ORCHESTRATOR_ID } from '../../shared/mission-control.js';
import { DROP_MAX_BYTES } from '../../shared/drops.js';
import { CHAT_ATTACHMENT_PATH, CHAT_BATCH_BYTES, CHAT_BATCH_MAX, CHAT_FILE_BYTES, CHAT_LIMITS_TEXT } from '../../shared/floor-chat.js';
import { loopbackHost } from '../lan.js';
import { DROP_IMAGE_ID } from '../thread-images.js';
import { isPrivateMachinePath, ThreadWorkspace } from '../thread-workspace.js';
import { openTerminalFile, TerminalPaths } from '../terminal-paths.js';
import type { createWhiteboardRuntime } from './whiteboard.js';
import { imageIds, readBody, readBytes, readUpload, repoOf, send, sendSandboxed, str } from './http-utils.js';
const dispatch = new Engine('dispatch');
export const isFloorHttpPath = (path: string, method: string | undefined): boolean => dispatch.call('floorPath', { path, method });
const policy = new Engine('building');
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
    const gate = <T = null>(details: Record<string, unknown> = {}) => policy.call<T | Refusal>('http.gate', { route: p, method: req.method, floor: !!floor, ...details });
    if (p === CHAT_ATTACHMENT_PATH) {
      if (!floor) return send(res, 404, { error: 'No such floor' });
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
            if (!policy.call<boolean>('http.batch', { sizes: files.map((f) => f.size), max: CHAT_BATCH_MAX, single: CHAT_FILE_BYTES, batch: CHAT_BATCH_BYTES })) return false;
            return floor.chat.stage(await Promise.all(files.map(async (file) => ({ name: str(file.name, 256), bytes: Buffer.from(await file.arrayBuffer()) }))));
          });
          if (result === undefined) return send(res, 429, { error: 'This floor is uploading other attachments. Try sending again.' });
          return result === null ? send(res, 400, { error: 'Choose at least one attachment.' }) : result === false ? send(res, 413, { error: CHAT_LIMITS_TEXT }) : send(res, 200, result);
        } catch {
          return send(res, 400, { error: 'Could not read the attachments.' });
        }
      }
      const file = floor.chat.attachment(url.searchParams.get('id') ?? '');
      if (!file) return send(res, 404, { error: 'This attachment is no longer available.' });
      res.writeHead(200, {
        'content-type': file.type,
        'content-disposition': `${file.meta.image ? 'inline' : 'attachment'}; filename="${file.meta.name}"`,
        'content-length': file.bytes.length,
        'cache-control': 'no-store',
        'content-security-policy': "default-src 'none'; sandbox",
        'x-content-type-options': 'nosniff',
        'cross-origin-resource-policy': 'same-origin',
      });
      return res.end(file.bytes);
    }
    if (p === '/api/term/paths' || p === '/api/term/path/open' || p === '/api/term/file') {
      const preview = p === '/api/term/file';
      const refusal = gate({ trusted: !preview && ownRequest(), site: req.headers['sec-fetch-site'] });
      if (refusal) return send(res, refusal.status, { error: refusal.error });
      const workerId = str(url.searchParams.get('worker'), 32);
      const owner = workerId === ORCHESTRATOR_ID ? orchestrator.workers : (workerFloor(workerId)?.workers ?? floor?.workers);
      const base = owner?.terminalContext(workerId);
      if (!base) return send(res, 404, { error: 'No local terminal workspace.' });
      const context = { ...base, root: workerId === ORCHESTRATOR_ID ? base.cwd : (workerFloor(workerId)?.def.dir ?? floor?.def.dir ?? base.cwd) };
      let candidates: string[];
      let cwdHint: unknown = url.searchParams.get('cwdHint');
      if (preview) candidates = [str(url.searchParams.get('path'), 4096)];
      else {
        let body: { paths: string[]; cwdHint?: unknown } | null;
        try {
          body = JSON.parse(await readBody(req, 64 * 1024));
        } catch (err) {
          return (err as Error).message === 'too large' ? send(res, 413, { error: 'That request is too large.' }) : send(res, 400, { error: 'Send JSON with paths.' });
        }
        candidates = body?.paths ?? [];
        cwdHint = body?.cwdHint;
      }
      const access = policy.call<TerminalAccess | Refusal>('http.terminal', { paths: candidates, open: p === '/api/term/path/open', ownerPage: ownPage() && loopbackHost(req.headers.host), owner: isOwner, cwdHint });
      if ('error' in access) return send(res, access.status, { error: access.error });
      const { local } = access;
      const paths = await terminalPaths.resolve(context, candidates, access);
      if (p === '/api/term/paths') return send(res, 200, { paths, local });
      const target = paths[0];
      if (!target) return send(res, 404, { error: 'File not found in the terminal workspace.' });
      if (p === '/api/term/path/open')
        try {
          const { revealed } = await openFile(target.path);
          return send(res, 200, revealed ? { ok: true, revealed: true } : { ok: true });
        } catch {
          return send(res, 500, { error: 'The default application could not open that file.' });
        }
      if (isPrivateMachinePath(target.path)) return send(res, 403, { error: 'Private files cannot be previewed.' });
      const [cwd, filename] = [path.dirname(target.path), path.basename(target.path)];
      if (url.searchParams.get('raw') === 'image') {
        const image = await threadWorkspace.readImage(cwd, filename);
        return 'error' in image ? send(res, image.status, { error: image.error }) : sendSandboxed(res, image.type, image.body);
      }
      const result = await threadWorkspace.readPreview(cwd, filename);
      return 'error' in result ? send(res, result.status, result) : send(res, 200, { ...result, path: target.displayPath ?? target.path });
    }
    if (p === '/api/thread/image' && req.method === 'GET') {
      const workerId = str(url.searchParams.get('worker'), 32);
      const id = str(url.searchParams.get('image'), 160);
      const owner = workerId === ORCHESTRATOR_ID ? orchestrator.workers : (floor?.workers ?? workerFloor(workerId)?.workers);
      const source = owner?.threadSession(workerId);
      const drop = DROP_IMAGE_ID.exec(id)?.[1];
      const image = !source ? undefined : drop ? owner?.dropPicture(workerId, drop) : await workerThreads.image(source, id);
      return image ? sendSandboxed(res, image.type, image.body, 'private, max-age=86400, immutable', false) : send(res, 404, { error: 'That picture is no longer in the conversation.' });
    }
    if ((p === '/api/thread/files' || p === '/api/thread/file') && req.method === 'GET') {
      const cwd = url.searchParams.has('worker') ? resolveThreadCwd(str(url.searchParams.get('worker'), 32), floor) : p === '/api/thread/files' ? floor?.dir : undefined;
      if (!cwd) return send(res, 404, { error: 'Workspace files are available only for local Droid workers.' });
      if (p === '/api/thread/files') {
        const r = await threadWorkspace.listFiles(cwd, str(url.searchParams.get('q'), 256));
        return 'error' in r ? send(res, r.status, { error: r.error }) : send(res, 200, r);
      }
      const relPath = str(url.searchParams.get('path'), 4096);
      if (url.searchParams.get('raw') === 'image') {
        const image = await threadWorkspace.readImage(cwd, relPath, { allowOutside: isOwner });
        return 'error' in image ? send(res, image.status, { error: image.error }) : sendSandboxed(res, image.type, image.body);
      }
      const r = await threadWorkspace.readPreview(cwd, relPath, { allowOutside: isOwner });
      return 'error' in r ? send(res, r.status, { error: r.error, ...(r.binary ? { binary: true } : {}) }) : send(res, 200, r);
    }
    if (p === '/api/term/drop') {
      const refusal = gate({ trusted: ownRequest() });
      if (refusal) return send(res, refusal.status, { error: refusal.error });
      const workerId = str(url.searchParams.get('worker'), 32);
      const mission = workerId === ORCHESTRATOR_ID;
      if (!floor && !mission) return send(res, 404, { error: 'No such floor' });
      const target = mission ? orchestrator.workers : floor?.workers;
      if (!target?.get(workerId)) return send(res, 404, { error: 'No such worker' });
      const body = await readUpload(req, res, DROP_MAX_BYTES, `That file is too big to drop into a terminal (${DROP_MAX_BYTES / 1024 / 1024} MB at most)`);
      if (!body) return;
      if (!mission && floor && floors.get(floor.id) !== floor) return send(res, 404, { error: 'The floor closed' });
      const [name, type] = [str(url.searchParams.get('name'), 256), str(req.headers['content-type'], 128)];
      try {
        const file = await target.drop(workerId, name, type, body);
        return file ? send(res, 200, { path: file }) : send(res, 500, { error: 'The office could not keep that file' });
      } catch {
        return send(res, 502, { error: 'The office could not transfer that file to the SSH worker' });
      }
    }
    if (p === '/api/prompt/image') {
      const refusal = gate({ trusted: ownRequest() });
      if (refusal) return send(res, refusal.status, { error: refusal.error });
      const stage = url.searchParams.get('worker') === ORCHESTRATOR_ID ? orchestrator.workers : floor?.workers;
      if (!stage) return send(res, 404, { error: 'No such floor' });
      if (req.method === 'DELETE') return stage.unstage(imageIds([url.searchParams.get('id')])), send(res, 200, {});
      const body = await readUpload(req, res, DROP_MAX_BYTES, `That picture is too big to send with a prompt (${DROP_MAX_BYTES / 1024 / 1024} MB at most)`);
      if (!body) return;
      if (floor && stage === floor.workers && floors.get(floor.id) !== floor) return send(res, 404, { error: 'The floor closed' });
      const id = stage.stageImage(str(url.searchParams.get('name'), 256), body);
      return id ? send(res, 200, { id }) : send(res, 415, { error: 'Only PNG, JPEG, GIF and WebP pictures can be sent with a prompt' });
    }
    if (p === '/api/changes/file') {
      const [workerId, file] = [str(url.searchParams.get('worker'), 32), str(url.searchParams.get('path'), 4096)];
      const side = url.searchParams.get('side');
      const refusal = gate({ worker: workerId, path: file, side });
      if (refusal) return send(res, refusal.status, { error: refusal.error });
      if (!floor) return send(res, 404, { error: 'No such floor' });
      if (!floor.workers.get(workerId)) return send(res, 404, { error: 'No such worker' });
      const r = await floor.changes.file(workerId, file, side as 'old' | 'new', repoOf(url.searchParams.get('repo')));
      return 'error' in r ? send(res, r.status, { error: r.error }) : sendSandboxed(res, r.type, r.body);
    }
    if (p.startsWith('/api/factory/')) {
      const r = await factory.registry.http(req.method ?? 'GET', p.slice('/api/factory'.length), url.searchParams, (limit) => readBody(req, limit), { trusted: ownRequest(), by: str(req.headers['x-droid-office-name'], 24) });
      return send(res, r.status, r.body);
    }
    if (p === '/api/jira/ticket' && req.method === 'GET') {
      if (!floor) return send(res, 404, { error: 'No such floor' });
      try {
        return send(res, 200, await floor.jira.detail(url.searchParams.get('key') ?? ''));
      } catch (err) {
        const status = (err as { status?: number }).status;
        return send(res, status === 400 || status === 403 || status === 404 ? status : 502, { error: (err as Error).message });
      }
    }
    if (p.startsWith('/api/whiteboard/')) return whiteboardRequest(req, res, p, url, floor, ownRequest());
    if (p.startsWith('/api/gh/') && req.method === 'GET') {
      const n = Number(url.searchParams.get('number'));
      if (p !== '/api/gh/labels' && (!Number.isSafeInteger(n) || n <= 0)) return send(res, 400, { error: 'Bad number' });
      if (!floor) return send(res, 404, { error: 'No such floor' });
      try {
        if (p === '/api/gh/labels') return send(res, 200, await floor.board.repoLabels());
        if (p === '/api/gh/pull') return send(res, 200, await floor.board.pullDetail(n));
        if (p === '/api/gh/issue') return send(res, 200, await floor.board.issueDetail(n));
        if (p === '/api/gh/pull/diff') return res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }), res.end(await floor.board.pullDiff(n));
      } catch (err) {
        return send(res, 502, { error: (err as Error).message });
      }
      return send(res, 404, { error: 'Not found' });
    }
  };
}
