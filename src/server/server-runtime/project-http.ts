import type { IncomingMessage, ServerResponse } from 'node:http';
import { applyProjectCanvas, parseCanvasRequest } from '../../shared/project-canvas.js';
import type { Project } from '../../shared/projects.js';
import { isAgentEffort } from '../../shared/protocol.js';
import { DROID_MODEL_MAX } from '../agents.js';
import { checkProjectReview, invalidateDependents, type ProjectAgents } from '../project-agents.js';
import { readJsonObj, send } from './http-utils.js';

function field(value: unknown, name: string, max = 20000): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error(`Enter ${name} (up to ${max} characters).`);
  return value.trim();
}

function lead(agents: ProjectAgents, floorId: string, worker: unknown, { model, effort }: Record<string, unknown>, save: (team: Pick<Project, 'leadId' | 'members'>) => Project) {
  const id = worker == null ? undefined : field(worker, 'a worker', 128);
  if (id) return agents.withLead(floorId, id, undefined, save);
  if (effort !== undefined && !isAgentEffort(effort)) throw new Error('Choose a valid lead effort.');
  return agents.withLead(floorId, undefined, { model: model === undefined ? undefined : field(model, 'a lead model', DROID_MODEL_MAX), effort }, save);
}

function edit(store: ProjectAgents['store'], p: Project, body: Record<string, unknown>) {
  const { type } = body;
  if (typeof type !== 'string') throw new Error('Choose a project action.');
  const working = p.status === 'active' || p.status === 'review';
  const requireState = (ok: boolean) => {
    if (!ok) throw new Error('This action is unavailable in the current project state.');
  };
  requireState(p.archived === (type === 'restore'));
  let kind = type;
  let text = type;
  let workerId: string | undefined;
  switch (type) {
    case 'rename':
      text = p.name = field(body.name, 'a name', 160);
      break;
    case 'archive':
      p.archived = true;
      if (working) p.status = 'paused';
      break;
    case 'restore':
      p.archived = false;
      break;
    case 'pause':
      requireState(working);
      p.status = 'paused';
      break;
    case 'resume':
      requireState(p.status === 'paused');
      p.status = 'active';
      break;
    case 'reopen':
      requireState(p.status === 'accepted');
      p.status = 'active';
      break;
    case 'accept':
      requireState(p.status === 'review');
      checkProjectReview(p);
      p.status = 'accepted';
      break;
    case 'revise':
      requireState(p.status === 'review');
      text = field(body.text, 'the requested changes');
      p.status = 'active';
      break;
    case 'goal':
      requireState(working);
      if (body.name !== undefined) p.name = field(body.name, 'a name', 160);
      text = p.goal = field(body.goal, 'a goal');
      p.goalRevision++;
      p.status = 'active';
      for (const m of p.members) {
        if (m.status !== 'paused') m.status = 'working';
        delete m.evidence;
      }
      break;
    case 'assign': {
      requireState(working);
      const m = p.members.find((member) => member.workerId === body.workerId);
      if (!m) throw new Error('Select a specialist on this project.');
      workerId = m.workerId;
      text = m.assignment = field(body.assignment, 'an assignment');
      m.revision = (m.revision ?? 1) + 1;
      m.status = 'working';
      delete m.evidence;
      invalidateDependents(p, workerId);
      p.status = 'active';
      break;
    }
    case 'message':
    case 'requestUpdate':
      requireState(working);
      text = type === 'message' ? field(body.text, 'a message') : 'Update the project workspace with current progress, evidence, risks and next steps.';
      if (type === 'message') p.status = 'active';
      break;
    case 'restoreCanvas':
    case 'canvas': {
      requireState(working);
      const action = type === 'restoreCanvas' ? { kind: 'restore', revision: body.canvasRevision } : parseCanvasRequest(body.action);
      if (!action || !p.canvas) throw new Error('Invalid canvas action');
      text = applyProjectCanvas(p, action, type === 'restoreCanvas' ? store.canvas(p.id, body.canvasRevision) : undefined);
      if (action.kind !== 'restore') p.status = 'active';
      if (type === 'canvas') kind = action.kind;
      break;
    }
    default:
      throw new Error('Unknown project action');
  }
  p.history.push({ at: Date.now(), kind, text, ...(workerId ? { workerId } : {}) });
}

export async function projectRequest(agents: ProjectAgents, req: IncomingMessage, res: ServerResponse, path: string) {
  const { store } = agents;
  const root = path === '/api/projects';
  try {
    if (req.method === 'GET' && root) {
      const etag = store.etag;
      if (req.headers['if-none-match'] === etag) {
        res.writeHead(304, { etag }).end();
        return;
      }
      return send(res, 200, { projects: store.list() }, { etag });
    }
    if (req.method === 'GET') {
      const history = /^\/api\/projects\/([^/]+)\/history\/(\d+)$/.exec(path);
      if (history) {
        const text = store.historyText(history[1], Number(history[2]));
        return text === undefined ? send(res, 404, { error: 'History entry not found' }) : send(res, 200, { text });
      }
      const match = /^\/api\/projects\/([^/]+)\/canvases\/(\d+)$/.exec(path);
      const canvas = match && store.canvas(match[1], Number(match[2]));
      return canvas ? send(res, 200, canvas) : send(res, 404, { error: 'Canvas not found' });
    }
    if (req.method !== 'POST') return send(res, 405, { error: 'Use POST' });
    const body = await readJsonObj(req, 512 * 1024);
    if (!body) return send(res, 400, { error: 'Send JSON' });
    if (root) {
      const floorId = field(body.floorId, 'a floor', 128);
      const goal = field(body.goal, 'a goal');
      const name = body.name ? field(body.name, 'a name', 160) : goal.split('\n')[0]!.slice(0, 80);
      const project = await lead(agents, floorId, body.leadId, body, (team) => store.create({ floorId, goal, name, ...team }));
      agents.start(project);
      return send(res, 200, { project: store.get(project.id) });
    }
    const before = store.get(path.slice('/api/projects/'.length));
    if (!before) return send(res, 404, { error: 'Project not found' });
    if (body.revision !== before.revision) return send(res, 409, { error: 'Project changed. Refresh and try again.' });
    let after: Project;
    if (body.type === 'replaceLead') {
      if (before.archived || (before.status !== 'active' && before.status !== 'review')) throw new Error('This action is unavailable in the current project state.');
      after = await lead(agents, before.floorId, body.workerId, body, (next) =>
        store.update(before.id, (p) => {
          p.status = 'active';
          p.history.push({ kind: 'replaceLead', workerId: next.leadId, text: `Replaced ${p.leadId} with ${next.leadId}`, at: Date.now() });
          p.leadId = next.leadId;
          p.members.push(...next.members);
        }),
      );
    } else after = store.update(before.id, (p) => edit(store, p, body));
    const event = after.history.at(-1)!;
    if (event.kind === 'message' || event.kind === 'requestUpdate') agents.message(after, event.text);
    else if (!['rename', 'restore', 'restoreCanvas'].includes(event.kind)) agents.changed(before, after);
    return send(res, 200, { project: store.get(after.id) });
  } catch (error) {
    if (error instanceof Error && !('code' in error)) return send(res, 400, { error: error.message });
    return send(res, 500, { error: 'Could not persist project. Check available disk space and permissions.' });
  }
}
