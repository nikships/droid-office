import { WebSocket } from 'ws';
import { MAX_REPOS, type RepoSource } from '../workers.js';
import { formatBlockingSteerWarning } from '../worker-queue.js';
import { OFFICE_SHELL_ID } from '../../shared/office-shell.js';
import { AUTO_DESK, isAgentEffort } from '../../shared/protocol.js';
import { nextFreeSeat } from '../../shared/layout.js';
import { forgeWords } from '../../shared/floors.js';
import type { GuestNamed } from '../../shared/guest-policy.js';
import { str, num, imageIds } from './validation.js';
import type { WsDomain } from './ws-types.js';
import { CLEANUPS, MODEL_MAX, issueNumber } from './ws-validation.js';

import type { Floor } from '../floor.js';
import type { ClientTransport, Warn, FloorOf, WorkerFloor, WorkersOf, OfficeFactory, GuestGate, ToastFloor } from './runtime-types.js';
import type { WorkerThreadReader } from '../worker-thread.js';
import type { ThreadWatchHub } from '../thread-watch.js';
import type { Answers } from '../answers.js';
import type { ComputerHires } from './computer-hires.js';
import type { WorkerRouting } from './ws-worker-routing.js';
import type { createThreadActions } from './ws-thread-actions.js';

interface WorkersDependencies {
  transport: Pick<ClientTransport, 'sendTo'>;
  routing: Pick<WorkerRouting, 'worker' | 'takeIssue' | 'withFreshBase' | 'attachTerminal'>;
  warn: Warn;
  toastFloor: ToastFloor;
  floorOf: FloorOf;
  workerFloor: WorkerFloor;
  workersOf: WorkersOf;
  floors: Map<string, Floor>;
  computerHires: ComputerHires;
  cloud: NonNullable<OfficeFactory['cloud']>;
  guestGate: GuestGate;
  answers: Answers;
  threadWatches: ThreadWatchHub;
  workerThreads: WorkerThreadReader;
  threadActions: ReturnType<typeof createThreadActions>;
}

export function createWorkersHandler({
  transport: { sendTo },
  routing: { worker, takeIssue, withFreshBase, attachTerminal },
  warn,
  toastFloor,
  floorOf,
  workerFloor,
  workersOf,
  floors,
  computerHires,
  cloud,
  guestGate,
  answers,
  threadWatches,
  workerThreads,
  threadActions,
}: WorkersDependencies) {
  const handleWorkers: WsDomain = (action, msg) => {
    const { c, who, here, done, refuse, stop, defer, auditOutcome } = action;
    const { handleWorkerQueue, handleWorkerRewind, handleWorkerSetting, handleWorkerSide, handleWorkerHandoff, handleWorkerDaemon } = threadActions(action);
    switch (msg.t) {
      case 'worker.spawn': {
        const images = imageIds(msg.images);
        const floor = here();
        if (!floor) break;
        const kind = msg.kind === 'shell' ? 'shell' : 'agent';
        const model = msg.model === undefined ? undefined : str(msg.model, MODEL_MAX + 1);
        const effort = isAgentEffort(msg.effort) ? msg.effort : undefined;
        // A Droid CLI on a Factory computer, attached to this floor's ordinary PTY and hooks over SSH.
        const ssh = msg.ssh && typeof msg.ssh === 'object' ? msg.ssh : undefined;
        if (ssh) {
          if (kind === 'shell') return refuse('A shell runs on this machine: only a Droid can work on a Factory computer');
          if (images.length) return refuse('Pictures are not available to SSH workers yet');
          const wanted = str(msg.deskId, 32);
          if (!wanted || (wanted === AUTO_DESK && !floor.workers.pickSeat(nextFreeSeat))) return refuse('Every desk and bean bag on this floor is taken');
          const computerId = str(ssh.computerId, 128);
          if (computerId) {
            const conflict = computerHires.claim(computerId);
            if (conflict) return refuse(conflict);
          }
          defer();
          const body = {
            floor: floor.id,
            computerId: computerId || undefined,
            environmentId: typeof ssh.environmentId === 'string' ? ssh.environmentId : undefined,
            cwd: typeof ssh.cwd === 'string' ? ssh.cwd : undefined,
            model,
          };
          void cloud
            .prepareSsh(body)
            .then(async (target) => {
              if (typeof target === 'string') return refuse(target);
              const cleanup = async () => {
                const error = await cloud.releaseSsh(target).catch((err: unknown) => (err instanceof Error ? err.message : String(err)));
                if (error) toastFloor(floor, error, 'warn');
              };
              if (c.floor !== floor.id) {
                await cleanup();
                return done('The active floor changed before hiring. No worker was hired.');
              }
              // Pick AUTO_DESK after async preparation so concurrent hires never collide on one seat.
              const deskId = wanted === AUTO_DESK ? floor.workers.pickSeat(nextFreeSeat)?.id : wanted;
              if (!deskId) {
                await cleanup();
                return refuse('Every desk and bean bag on this floor is taken');
              }
              const conflict = computerHires.conflict(target.computerId);
              if (conflict) {
                await cleanup();
                return refuse(conflict);
              }
              const r = floor.workers.spawn(deskId, who, str(msg.prompt, 20000) || undefined, false, kind, model, effort, [], undefined, [], undefined, undefined, target);
              if (typeof r === 'string') {
                await cleanup();
                return refuse(r);
              }
              toastFloor(floor, `${who} hired ${r.name} on ${target.computerName} over SSH`, 'info', r.id);
              done(undefined, r.id);
            }, refuse)
            .finally(() => {
              if (computerId) computerHires.release(computerId);
            });
          break;
        }
        // On a Factory computer (factory/cloud.ts). A hire that fails leaves its pictures staged, as the hire route does.
        const where = msg.cloud && typeof msg.cloud === 'object' ? msg.cloud : undefined;
        if (where) {
          if (kind === 'shell') return refuse('A shell runs on this machine: only a Droid can work on a Factory computer');
          const wanted = str(msg.deskId, 32);
          const deskId = wanted === AUTO_DESK ? floor.workers.pickSeat(nextFreeSeat)?.id : wanted;
          if (!deskId) return refuse('Every desk and bean bag on this floor is taken');
          const computerId = str(where.computerId, 128);
          if (computerId) {
            const conflict = computerHires.claim(computerId);
            if (conflict) return refuse(conflict);
          }
          defer();
          const body = { floor: floor.id, deskId, computerId: computerId || undefined, environmentId: where.environmentId, cwd: where.cwd, prompt: msg.prompt, model, effort, images };
          void cloud
            .hire(body, who)
            .then((r) => (typeof r === 'string' ? refuse(r) : done(undefined, r.id)))
            .finally(() => {
              if (computerId) computerHires.release(computerId);
            });
          break;
        }
        // Other floors' projects to work in too, each in a worktree of its own.
        const repos: RepoSource[] = [];
        for (const id of Array.isArray(msg.repos) ? [...new Set(msg.repos.slice(0, MAX_REPOS + 1).map((x) => str(x, 64)))] : []) {
          const other = floors.get(id);
          if (!other || other === floor) {
            floor.workers.unstage(images);
            return refuse(other ? "The worker's own floor's project is already in its workspace" : 'That project is no longer in the building');
          }
          if (other.plain) {
            floor.workers.unstage(images);
            return refuse(`${other.def.name} is a plain folder, not a git checkout, so a worker can't have a worktree of it`);
          }
          repos.push({ floor: other.id, name: other.def.name, repo: other.def.repo, dir: other.dir });
        }
        const hire = () => {
          if (c.floor !== floor.id) {
            floor.workers.unstage(images);
            return done('The active floor changed before hiring. No worker was hired.');
          }
          // AUTO_DESK is picked here, after any fetch, so two quick hires never get the same desk.
          const wanted = str(msg.deskId, 32);
          const deskId = wanted === AUTO_DESK ? floor.workers.pickSeat(nextFreeSeat)?.id : wanted;
          if (!deskId) {
            floor.workers.unstage(images);
            return refuse('Every desk and bean bag on this floor is taken');
          }
          const r = floor.workers.spawn(deskId, who, str(msg.prompt, 20000) || undefined, msg.worktree === true, kind, model, effort, repos, undefined, images);
          floor.workers.unstage(images);
          const issue = kind === 'agent' ? issueNumber(msg.issue) : undefined;
          const across = repos.length ? ` across ${[floor.def.name, ...repos.map((x) => x.name)].join(' + ')}` : '';
          if (typeof r === 'string') refuse(r);
          else toastFloor(floor, kind === 'shell' ? `${who} opened a shell at a desk` : `${who} hired ${r.name}${issue ? ` for issue #${issue}` : r.prompt ? ' with a task' : ''}${kind === 'agent' ? across : ''}`, 'info', r.id);
          if (typeof r !== 'string') done(undefined, r.id);
          if (typeof r !== 'string' && issue) takeIssue(c, floor, issue);
        };
        // Every project it gets a worktree of starts from what's on the forge now, and so does an
        // agent in the checkout (see WorkerManager.fetchBase).
        const fresh = [floor, ...repos.map((x) => floors.get(x.floor)!)];
        const abortHire = () => {
          floor.workers.unstage(images);
          done('The office could not confirm the hire. Check the floor before trying again; it was not replayed.');
        };
        if (msg.worktree === true) {
          defer();
          withFreshBase(c, fresh, hire, false, abortHire);
        } else if (kind === 'agent') {
          defer();
          withFreshBase(c, floor, hire, true, abortHire);
        } else hire();
        break;
      }
      case 'worker.fork': {
        const w = worker(msg.workerId);
        if (!w) return done('No such worker');
        if ((msg.requestFloor ?? c.floor) !== w.floor.id) return refuse('Take the elevator to that worker’s floor before forking');
        defer();
        void w.floor.workers.fork(w.wid, who, str(msg.prompt, 20000) || undefined).then(
          (result) => {
            if (typeof result === 'string') return refuse(result);
            toastFloor(w.floor, `${who} forked ${w.info.name} into ${result.name}`, 'info', result.id, [w.info]);
            done(undefined, result.id);
          },
          (error: unknown) => refuse(error instanceof Error ? error.message : 'The office could not confirm the fork. Check the floor before trying again.'),
        );
        break;
      }
      case 'worker.resume': {
        const w = worker(msg.workerId);
        const error = w ? w.floor.workers.resume(w.wid) : 'No such worker';
        warn(c, error);
        done(error, w?.wid);
        break;
      }
      case 'worker.shoot': {
        const w = worker(msg.workerId);
        if (!w) break;
        const remote = w.info.ssh;
        const shot = w.floor.team.sendingHome(w.wid, 'owner', () => w.floor.workers.shoot(w.wid, msg.superShot === true));
        warn(c, shot);
        if (remote && msg.superShot === true && !shot)
          void cloud
            .releaseSsh(remote)
            .then((error) => {
              if (error) toastFloor(w.floor, error, 'warn', undefined, [w.info]);
            })
            .catch((error: unknown) => toastFloor(w.floor, error instanceof Error ? error.message : String(error), 'warn', undefined, [w.info]));
        break;
      }
      case 'worker.kill': {
        const w = worker(msg.workerId);
        if (!w) return done('No such worker');
        if ((msg.requestFloor ?? c.floor) !== w.floor.id) return refuse('Take the elevator to that worker’s floor before sending it home');
        const { floor, info } = w;
        // The worker leaves right away; its worktree is dealt with after that, and the outcome follows.
        const cleanup = floor.team.sendingHome(info.id, 'owner', () => floor.workers.kill(info.id, CLEANUPS.has(String(msg.cleanup)) ? msg.cleanup : undefined));
        // It leaves right away: `about` keeps the floors it worked in for guests' scope.
        toastFloor(floor, `${who} sent ${info.name} home`, 'info', undefined, [info]);
        defer();
        void cleanup.then(
          async ({ note, error }) => {
            if (note) toastFloor(floor, note, 'info', undefined, [info]);
            if (error) toastFloor(floor, error, 'warn', undefined, [info]);
            const remoteError = info.ssh ? await cloud.releaseSsh(info.ssh).catch((err: unknown) => (err instanceof Error ? err.message : String(err))) : undefined;
            if (remoteError) toastFloor(floor, remoteError, 'warn', undefined, [info]);
            done(error ?? remoteError, info.id);
          },
          async (error: unknown) => {
            const remoteError = info.ssh ? await cloud.releaseSsh(info.ssh).catch((err: unknown) => (err instanceof Error ? err.message : String(err))) : undefined;
            if (remoteError) toastFloor(floor, remoteError, 'warn', undefined, [info]);
            refuse(error instanceof Error ? error.message : (remoteError ?? 'The office could not confirm sending the worker home.'));
          },
        );
        break;
      }
      case 'worker.worktree': {
        const w = worker(msg.workerId);
        if (!w) break;
        void w.floor.workers.inspectWorktree(w.wid).then((state) => {
          if (state) sendTo(c, { t: 'worker.worktree', workerId: w.wid, state });
        });
        break;
      }
      case 'worker.rebuild': {
        const w = worker(msg.workerId);
        if (!w) break;
        const { floor } = w;
        // With `all`, every worker on the floor whose worktree was deleted, this one first; for a guest, only those its link sees.
        const ids = [
          w.wid,
          ...(msg.all === true
            ? floor.workers
                .list()
                .filter((x) => x.lost && x.id !== w.wid && guestGate.sees(c, x.id))
                .map((x) => x.id)
            : []),
        ];
        const settle = auditOutcome();
        void (async () => {
          const names: string[] = [];
          const rebuilt: GuestNamed[] = [];
          const notes: string[] = [];
          for (const id of ids) {
            const info = floor.workers.get(id);
            // Sent home meanwhile, or back already with one before it.
            if (!info || (id !== w.wid && !info.lost)) continue;
            const r = await floor.workers.rebuild(id);
            if (r.error) warn(c, r.error);
            else if (!r.rebuilt) sendTo(c, { t: 'toast', text: r.note ?? `${info.name}'s worktree is already there`, level: 'info' });
            else {
              names.push(info.name);
              rebuilt.push(info);
              if (r.note) notes.push(r.note);
            }
          }
          settle(names.length ? undefined : 'Nothing was rebuilt');
          if (!names.length) return;
          const whose = names.length === 1 ? `${names[0]}'s worktree` : `the worktrees of ${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
          toastFloor(floor, `🌿 ${who} rebuilt ${whose}${notes.length ? ` — ${notes.join('; ')}` : ''}`, 'info', undefined, rebuilt);
        })();
        break;
      }
      case 'worker.attach': {
        const wid = str(msg.workerId, 32);
        // Guests have no terminal stream: they open a worker for its Thread.
        if (msg.stream === false || c.guest) {
          if (workersOf(wid)?.open(wid, c.id, !c.guest)) {
            c.attached.add(wid);
            c.stale.delete(wid);
          }
          break;
        }
        const snap = attachTerminal(wid, c);
        if (snap) {
          c.attached.add(wid);
          c.stale.delete(wid);
          sendTo(c, { t: 'term.snapshot', workerId: wid, ...snap });
        }
        break;
      }
      case 'worker.detach': {
        const wid = str(msg.workerId, 32);
        c.attached.delete(wid);
        workerFloor(wid)?.workers.detach(wid, c.id);
        break;
      }
      case 'shell.attach': {
        const floor = here();
        const snap = floor?.shell.attach(c.id);
        if (!snap) break;
        c.attached.add(OFFICE_SHELL_ID);
        c.stale.delete(OFFICE_SHELL_ID);
        sendTo(c, { t: 'term.snapshot', workerId: OFFICE_SHELL_ID, ...snap });
        break;
      }
      case 'shell.detach':
        c.attached.delete(OFFICE_SHELL_ID);
        floorOf(c)?.shell.detach(c.id);
        break;
      case 'shell.input':
        if (c.attached.has(OFFICE_SHELL_ID)) floorOf(c)?.shell.write(str(msg.data, 64 * 1024));
        break;
      case 'shell.resize':
        if (c.attached.has(OFFICE_SHELL_ID)) floorOf(c)?.shell.resize(num(msg.cols), num(msg.rows));
        break;
      case 'worker.prompt': {
        const w = worker(msg.workerId);
        const images = imageIds(msg.images);
        if (msg.queue === true && msg.urgent === true) {
          w?.floor.workers.unstage(images);
          const err = 'Choose either queue: true (after turn) or urgent: true (interrupt and steer now), not both.';
          warn(c, err);
          return done(err, w?.wid);
        }
        const finishPrompt = (target: typeof w, err: string | undefined, infoText?: string, fallbackFloor = w?.floor) => {
          if (!err) (target?.floor ?? fallbackFloor)?.workers.unstage(images);
          warn(c, err);
          if (!err && infoText) sendTo(c, { t: 'toast', text: infoText, level: 'info' });
          done(err, target?.wid ?? w?.wid);
          const issue = target?.info.kind === 'agent' ? issueNumber(msg.issue) : undefined;
          if (target && !err && issue) {
            toastFloor(target.floor, `${who} handed issue #${issue} to ${target.info.name}`, 'info', target.info.id);
            takeIssue(c, target.floor, issue);
          }
        };
        if (msg.urgent === true) {
          if (!w) {
            finishPrompt(undefined, 'No such worker');
            break;
          }
          const wid = w.wid;
          const origFloor = w.floor;
          defer();
          void origFloor.workers.urgentPrompt(wid, str(msg.prompt, 20000), images).then(
            (res) => {
              const fresh = worker(wid);
              if (!fresh) return finishPrompt(undefined, res.error ?? 'That worker is no longer on this floor', undefined, origFloor);
              finishPrompt(fresh, res.error, res.interrupted ? `Interrupted ${fresh.info.name}'s running turn and delivered the urgent prompt` : undefined, origFloor);
            },
            () => finishPrompt(worker(wid), 'The urgent prompt could not be delivered.', undefined, origFloor),
          );
          break;
        }
        const blocking = w && msg.queue !== true && w.info.status === 'working' ? w.floor.workers.blockingTool(w.wid) : undefined;
        if (w?.floor.workers.daemonSession(w.wid)) {
          const wid = w.wid;
          const origFloor = w.floor;
          const infoText = blocking ? formatBlockingSteerWarning(w.info.name, blocking) : undefined;
          defer();
          void origFloor.workers.promptAsync(wid, str(msg.prompt, 20000), images, msg.queue === true).then(
            (err) => {
              const fresh = worker(wid);
              finishPrompt(fresh, err, infoText, origFloor);
            },
            (err: unknown) => finishPrompt(worker(wid), err instanceof Error ? err.message : 'The prompt could not be delivered.', undefined, origFloor),
          );
          break;
        }
        const err = w ? w.floor.workers.prompt(w.wid, str(msg.prompt, 20000), images, msg.queue === true) : 'No such worker';
        finishPrompt(w, err, blocking && w ? formatBlockingSteerWarning(w.info.name, blocking) : undefined);
        break;
      }
      case 'worker.answer': {
        const w = worker(msg.workerId);
        const expectedFloor = msg.requestFloor ?? c.floor;
        if (!w || expectedFloor !== w.floor.id) return done('That worker is no longer on this floor.');
        const hasChoice = typeof msg.choice === 'number';
        const hasChoices = Array.isArray(msg.choices);
        const hasText = typeof msg.text === 'string';
        if (msg.choices !== undefined && !hasChoices) return done('Send checkbox selections as numbered choices.');
        if (hasChoice ? hasChoices || hasText : !hasChoices && !hasText) return done('Send one choice, a checkbox selection, or a typed answer.');
        defer();
        const lines = () => w.floor.workers.screenLines(w.wid);
        void answers
          .answer(w.wid, msg.menu, hasChoice ? { choice: msg.choice } : { ...(hasChoices ? { choices: msg.choices } : {}), ...(hasText ? { text: str(msg.text, 20000) } : {}) }, {
            worker: () => w.floor.workers.get(w.wid),
            lines,
            menu: () => w.floor.workers.screenMenu(w.wid),
            write: (data) => w.floor.workers.write(w.wid, data),
            live: () => c.ws.readyState === WebSocket.OPEN && floors.get(w.floor.id) === w.floor && (msg.requestFloor ? msg.requestFloor === w.floor.id : c.floor === w.floor.id),
          })
          .then(
            (error) => done(error, w.wid),
            () => done('The answer could not be verified. Check the terminal.'),
          );
        break;
      }
      case 'worker.pr': {
        const w = worker(msg.workerId);
        if (!w) return done('No such worker');
        const { floor, wid } = w;
        defer();
        void floor.workers.openPr(wid, who).then(
          (r) => {
            if (typeof r === 'string') return refuse(r);
            done(r.failed.length ? r.failed.join('; ') : undefined, wid);
            const info = floor.workers.get(wid);
            const name = info?.name ?? 'the worker';
            const words = forgeWords(floor.board.forge);
            const [one] = r.prs;
            if (r.prs.length === 1 && one && !one.repo) toastFloor(floor, one.existed ? `${name}'s branch already has ${words.pr} ${words.ref(one.number)}` : `${who} opened ${words.pr} ${words.ref(one.number)} for ${name}`, 'info', wid);
            else {
              const list = r.prs.map((p) => `${p.repo} ${words.ref(p.number)}`).join(', ');
              toastFloor(floor, r.prs.every((p) => p.existed) ? `${name}'s ${words.pull}s are already open: ${list}` : `${who} opened ${name}'s ${words.pull}s: ${list}`, 'info', wid);
            }
            const dirty = r.prs.filter((p) => p.dirty);
            if (dirty.length)
              warn(c, `${name} still has uncommitted changes in ${dirty.some((p) => p.repo) ? `its worktree${dirty.length > 1 ? 's' : ''} of ${dirty.map((p) => p.repo).join(', ')}` : 'its worktree'} — they are not in the ${words.pr}`);
            for (const line of r.failed) warn(c, line);
            // Put it on the board now rather than at the next poll. A refresh already in flight
            // returns at once and can miss it, so look again shortly after.
            const own = r.prs.find((p) => !p.repo || p.repo === info?.worktree?.path.split(/[\\/]/).pop());
            void floor.board.refresh().then(() => {
              if (own && !floor.board.pulls.items.some((p) => p.number === own.number)) setTimeout(() => void floor.board.refresh(), 3000);
            });
            for (const x of info?.repos ?? []) void floors.get(x.floor)?.board.refresh();
          },
          (error: unknown) => refuse(error instanceof Error ? error.message : 'The office could not confirm the pull request.'),
        );
        break;
      }
      case 'thread.read': {
        const workerId = str(msg.workerId, 32);
        const request = str(msg.request, 128);
        const before = typeof msg.before === 'number' ? msg.before : undefined;
        const child = str(msg.child, 160) || undefined;
        const have = str(msg.have, 64) || undefined;
        const cloudOwner = cloud.find(workerId);
        const floor = workerFloor(workerId) ?? (cloudOwner ? floors.get(cloudOwner.floor.id) : undefined) ?? floorOf(c);
        const source = floor?.workers.threadSession(workerId);
        const reply = { t: 'thread.snapshot' as const, workerId, request, ...(before !== undefined ? { before } : {}), ...(child ? { child } : {}) };
        if (msg.before !== undefined && (before === undefined || !Number.isSafeInteger(before) || before < 0)) {
          sendTo(c, { ...reply, entries: [], hasMore: false, error: 'Invalid conversation page.' });
          break;
        }
        // A cloud worker's thread is its Factory session's messages (factory/cloud-thread.ts).
        const remote = !child && floor && cloudOwner?.floor.id === floor.id ? cloud.thread(workerId, before) : undefined;
        if (remote && floor) {
          const sessionId = cloudOwner?.info.sessionId;
          void remote.then((page) => {
            const still = cloud.find(workerId);
            if (floors.get(floor.id) !== floor || still?.info.sessionId !== sessionId) {
              sendTo(c, { ...reply, entries: [], hasMore: false, error: 'The active floor or worker session changed. Read the thread again.' });
              return;
            }
            const busy = Boolean(still && (still.info.status === 'working' || still.info.status === 'starting'));
            sendTo(c, threadWatches ? threadWatches.prepareReadReply(c.id, workerId, request, page, busy, { before, child, have }) : { ...reply, ...page });
          });
          break;
        }
        if (!source || !floor) {
          sendTo(c, { ...reply, entries: [], hasMore: false, error: 'Thread is available only for office-owned Droid workers with a session on this floor. Shells have no thread.' });
          break;
        }
        const busy = floor.workers.threadBusy(workerId);
        void (async () => {
          const selected = child ? await workerThreads.childSession(source, child) : source;
          if (!selected) {
            sendTo(c, { ...reply, entries: [], hasMore: false, error: 'That subagent conversation does not belong to this worker.' });
            return;
          }
          const page = await workerThreads.read(selected, before, busy);
          const current = floor.workers.threadSession(workerId);
          if (floors.get(floor.id) !== floor || current?.sessionId !== source.sessionId || current.cwd !== source.cwd) {
            sendTo(c, { ...reply, entries: [], hasMore: false, error: 'The active floor or worker session changed. Read the thread again.' });
            return;
          }
          sendTo(c, threadWatches ? threadWatches.prepareReadReply(c.id, workerId, request, page, busy, { before, child, have }) : { ...reply, ...page });
        })();
        break;
      }
      case 'thread.watch': {
        if (typeof msg.on !== 'boolean') return stop('Send {"on": true} or {"on": false}.');
        const workerId = str(msg.workerId, 32);
        if (workerId) {
          threadWatches?.watch(c.id, workerId, msg.on, str(msg.child, 160) || undefined, {
            have: str(msg.have, 64) || undefined,
          });
        }
        done(undefined, workerId || undefined);
        break;
      }
      case 'worker.queue': {
        const w = worker(msg.workerId);
        handleWorkerQueue(w ? { wid: w.wid, workers: w.floor.workers } : undefined, msg);
        break;
      }
      case 'worker.rewind': {
        const w = worker(msg.workerId);
        handleWorkerRewind(w ? { wid: w.wid, name: w.info.name, workers: w.floor.workers } : undefined, msg);
        break;
      }
      case 'worker.setting': {
        const w = worker(msg.workerId);
        handleWorkerSetting(w ? { wid: w.wid, workers: w.floor.workers } : undefined, msg);
        break;
      }
      case 'worker.side': {
        const w = worker(msg.workerId);
        handleWorkerSide(w ? { wid: w.wid, workers: w.floor.workers } : undefined);
        break;
      }
      case 'worker.interrupt': {
        // Droid's own cancel key (or daemon interruptSession RPC). A cloud worker's interrupt is answered by factory/cloud.ts above.
        const w = worker(msg.workerId);
        if (!w) return done('No such worker');
        if (w.info.kind !== 'agent') return done(`${w.info.name} is a shell: there is no turn to stop`);
        if (w.floor.workers.handingOff(w.wid)) return done(`${w.info.name} is switching runtimes. Try again in a moment.`);
        const ds = w.floor.workers.daemonSession(w.wid);
        if (ds) {
          defer();
          void ds.interrupt().then(
            () => done(undefined, w.wid),
            (err: unknown) => done(err instanceof Error ? err.message : String(err), w.wid),
          );
          break;
        }
        if (!w.floor.workers.write(w.wid, '\u001b')) return done(`${w.info.name} is not running. Nothing was stopped.`);
        done();
        break;
      }
      case 'worker.handoff': {
        const w = worker(msg.workerId);
        handleWorkerHandoff(w ? { wid: w.wid, workers: w.floor.workers } : undefined, msg);
        break;
      }
      case 'worker.daemon.settings':
      case 'worker.daemon.prompt_reply':
      case 'worker.daemon.queue':
      case 'worker.daemon.context':
      case 'worker.daemon.compact':
      case 'worker.daemon.rewind_info':
      case 'worker.daemon.rewind':
      case 'worker.daemon.mcp_list':
      case 'worker.daemon.mcp_toggle':
      case 'worker.daemon.mcp_tools':
      case 'worker.daemon.mcp_tool_toggle':
      case 'worker.daemon.mcp_auth':
      case 'worker.daemon.mcp_manage':
      case 'worker.daemon.skills_list':
      case 'worker.daemon.skill_toggle':
      case 'worker.daemon.commands_list':
      case 'worker.daemon.rename':
      case 'worker.daemon.kill_bg':
      case 'worker.daemon.retry_setup': {
        const w = worker(msg.workerId);
        handleWorkerDaemon(w ? { wid: w.wid, workers: w.floor.workers } : undefined, msg);
        break;
      }
      case 'term.input': {
        const f = c.attached.has(msg.workerId) ? workerFloor(msg.workerId) : undefined;
        if (!f) {
          done('Open this worker first. Nothing was typed.');
          break;
        }
        if (!f.workers.write(msg.workerId, str(msg.data, 64 * 1024))) done('This worker is not running. Nothing was typed.');
        else done();
        break;
      }
      case 'term.resize': {
        const w = c.attached.has(msg.workerId) ? worker(msg.workerId) : undefined;
        if (!w) break;
        const before = w.floor.workers.targetSize(w.wid) ?? { cols: w.info.cols, rows: w.info.rows };
        w.floor.workers.resize(w.wid, num(msg.cols), num(msg.rows));
        const after = w.floor.workers.targetSize(w.wid);
        if (after) c.phoneSizes?.resized(w.wid, before, after);
        break;
      }
    }
    action.unanswered();
  };
  return handleWorkers;
}
