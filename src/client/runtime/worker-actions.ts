import { BEANBAGS, DESK_BY_ID, DESKS, nextFreeSeat, type DeskDef } from '../../shared/layout';
import { repoChoices as otherRepos } from '../../shared/floors';
import { ORCHESTRATOR_ID } from '../../shared/mission-control';
import { missionWorker } from '../mission';
import { orchestratorAwake, orchestratorWaiting } from '../mission-office';
import type { AgentEffort, GhIssue, WorkerInfo } from '../../shared/protocol';
import { isAsleep } from '../../shared/status';
import type { Net } from '../net';
import type { store } from '../state';
import type { PlayerController } from '../player';
import type { buildOffice } from '../world/office';
import { openBot, openOrchestrator } from '../ui/mission-control';
import { askNotifyPermission, notifyPermission } from '../notify';
import { linkStep, parseWorkerLink, type WorkerLink } from '../worker-link';
import { toast } from '../ui/dom';
import { onOpenTeammate, openTerminal, type TerminalFind } from '../ui/terminal';
import { openSearch } from '../ui/search';
import { openChanges } from '../ui/changes';
import { openRepoPulls, workerRepos } from '../ui/repos';
import { openPrompt, confirmDialog, sendHomeDialog, lostWorktreeDialog } from '../ui/prompt';
import { openPull } from '../ui/pull';
import { openAsk } from '../ui/ask';
import { hireCloud, openCloudWindow, runsOnPicker, sendCloudHome } from '../ui/factory-cloud';
import { cloudBadge, sshSendHomeCopy, sshWhere } from '../../shared/factory-cloud';
import type { SettingsPane } from '../ui/settings';
import { officePrompt } from '../ui/prompts';
import { forgeVars } from '../../shared/prompts';
import { INCLUDE_FILE, SETUP_FILE, describeSetup } from '../../shared/worktree-setup';
import { officeFull, pressureNote } from '../world/machine';
import type { Settings } from '../state';

export interface WorkerActionsHost {
  store: typeof store;
  net: Net;
  player: PlayerController;
  settings: Settings;
  office: ReturnType<typeof buildOffice>;
  readonly firstWelcome: boolean;
  readonly trip: boolean;
  switchFloor(floor: string): void;
  anyWorker(id: string): WorkerInfo | undefined;
  plainFloor(): boolean;
  goToDesk(deskId: string): void;
  pickUp(issue: GhIssue): void;
  showSettings(pane?: SettingsPane): void;
}

/** Owns desk actions, worker windows and links, and requests assigned from boards. */
export function createWorkerActions(host: WorkerActionsHost) {
  const { store, net, player, settings, office, switchFloor, anyWorker, plainFloor, goToDesk, pickUp, showSettings } = host;
  /** The free desk nearest you, for hiring from the palette. A bean bag counts once it's out. */
  function nearestFreeDesk(): DeskDef | undefined {
    let best: DeskDef | undefined;
    let bestD = Infinity;
    for (const d of [...DESKS, ...BEANBAGS]) {
      if (store.workerAtDesk(d.id)) continue;
      if (d.beanbag && office.interactables.find((it) => it.deskId === d.id)?.off !== false) continue;
      const dist = Math.hypot(d.x - player.pos.x, d.z - player.pos.z);
      if (dist < bestD) {
        best = d;
        bestD = dist;
      }
    }
    return best;
  }

  function freeDesk(): string | null {
    // Prefer the empty desk nearest to you; when they're all taken, the bean bag that's out.
    let best: string | null = null;
    let bestD = Infinity;
    for (const d of DESKS) {
      if (store.workerAtDesk(d.id)) continue;
      const dist = Math.hypot(d.x - player.pos.x, d.z - player.pos.z);
      if (dist < bestD) {
        bestD = dist;
        best = d.id;
      }
    }
    return best ?? nextFreeSeat((id) => !!store.workerAtDesk(id))?.id ?? null;
  }

  let askedToNotify = false;

  /** The office is at its worker limit: says so, and says yes (the office would refuse the hire anyway). */
  function officeIsFull(): boolean {
    const m = store.machine;
    if (!officeFull(m)) return false;
    toast(`🚫 The office is at its limit of ${m.limit} worker${m.limit === 1 ? '' : 's'} — send one home before hiring another`, 'warn');
    return true;
  }

  function hire(deskId: string, prompt?: string, worktree = false, model?: string, effort?: AgentEffort, issue?: number, repos?: string[], images?: string[], linear?: string) {
    const sent = net.send({ t: 'worker.spawn', deskId, prompt, worktree, model, effort, issue, linear, repos: repos?.length ? repos : undefined, images: images?.length ? images : undefined });
    // The moment notifications start to matter: ask once (it has to come from a key press or click).
    if (settings.notify && notifyPermission() === 'default' && !askedToNotify) {
      askedToNotify = true;
      void askNotifyPermission();
    }
    return sent;
  }

  /** The building's other projects a new worker can work in too, each in a worktree of its own (see WorkerInfo.repos). */
  function repoChoices(): { id: string; name: string }[] {
    return otherRepos(store.floors, store.floor);
  }

  function openShell(deskId: string) {
    if (officeIsFull()) return;
    net.send({ t: 'worker.spawn', deskId, kind: 'shell' });
  }

  function promptAtDesk(deskId: string) {
    const w = store.workerAtDesk(deskId);
    const desk = DESK_BY_ID.get(deskId)!;
    if (!w) {
      if (officeIsFull()) return;
      openPrompt({
        title: `✨ New task at ${desk.label}`,
        subtitle: 'A fresh worker will sit down and start on this right away. Pick its model below.',
        warning: pressureNote(store.machine),
        submitLabel: 'Hire & start',
        modelOption: true,
        worktreeOption: !store.currentFloor()?.home && !!store.project?.branch,
        floor: store.floor ?? undefined,
        imagesOption: true,
        deskId,
        repoOptions: repoChoices(),
        runsOn: runsOnPicker(),
        onCloud: (text, o) => hireCloud(net, deskId, text, o),
        onSubmit: (text, o) => hire(deskId, text, o.worktree, o.model, o.effort, undefined, o.repos, o.images),
      });
    } else if (w.cloud) {
      openCloudWindow(net, w.id);
    } else if (w.lost) {
      fixLostWorktree(w);
    } else if (isAsleep(w.status)) {
      toast(`${w.name} is asleep — press R to resume first`, 'warn');
    } else if (w.kind === 'shell') {
      openPrompt({
        title: `🐚 Run in ${w.name}`,
        placeholder: 'npm run dev',
        submitLabel: 'Run ▶',
        recall: false,
        onSubmit: (text) => net.send({ t: 'worker.prompt', workerId: w.id, prompt: text }),
      });
    } else {
      openPrompt({
        title: `💬 Prompt ${w.name}`,
        subtitle: w.status === 'working' ? `${w.name} is busy — your message will be queued in their input box.` : undefined,
        floor: store.floor ?? undefined,
        workerId: w.id,
        imagesOption: !w.ssh,
        onSubmit: (text, o) => net.send({ t: 'worker.prompt', workerId: w.id, prompt: text, images: o.images.length ? o.images : undefined }),
      });
    }
  }

  function hireAtDesk(deskId: string) {
    const desk = DESK_BY_ID.get(deskId)!;
    if (officeIsFull()) return;
    openPrompt({
      title: `✨ Hire a worker at ${desk.label}`,
      subtitle: 'Pick its model. You can start with an empty prompt and send work later.',
      warning: pressureNote(store.machine),
      placeholder: 'Optional first task…',
      submitLabel: 'Hire & start',
      allowEmpty: true,
      modelOption: true,
      worktreeOption: !store.currentFloor()?.home && !!store.project?.branch,
      floor: store.floor ?? undefined,
      imagesOption: true,
      deskId,
      repoOptions: repoChoices(),
      runsOn: runsOnPicker(),
      onCloud: (text, o) => hireCloud(net, deskId, text, o),
      onSubmit: (text, o) => hire(deskId, text || undefined, o.worktree, o.model, o.effort, undefined, o.repos, o.images),
    });
  }

  /** The hire window at the nearest free desk, with a task to write this repository's worktree setup and open a pull request. */
  function hireForWorktreeSetup() {
    const desk = nearestFreeDesk();
    if (!desk) return toast('Every desk on this floor is taken — send a worker home first', 'warn');
    if (officeIsFull()) return;
    const now = store.worktreeSetup ? describeSetup(store.worktreeSetup.resolved) : 'runs what the office detects from its lockfiles';
    openPrompt({
      title: `🌿 Set up worktrees at ${desk.label}`,
      subtitle: 'A worker writes this repository’s worktree setup, tests it, and opens a pull request with it. Pick its model, edit the task if you like, then hire.',
      warning: pressureNote(store.machine),
      initial: officePrompt('worktree.setup', { file: SETUP_FILE, include: INCLUDE_FILE, now, ...forgeVars(store.project?.forge) }),
      submitLabel: 'Hire & start',
      modelOption: true,
      worktreeOption: true,
      worktreeChecked: true,
      floor: store.floor ?? undefined,
      imagesOption: true,
      deskId: desk.id,
      onSubmit: (text, o) => hire(desk.id, text, o.worktree, o.model, o.effort, undefined, o.repos, o.images),
    });
  }

  function killWorker(id: string) {
    const w = store.workers.get(id);
    if (!w) return;
    if (w.cloud) return sendCloudHome(net, w);
    if (w.ssh) {
      confirmDialog(`Send ${w.name} home?`, sshSendHomeCopy(w.name, w.ssh), 'Send home', () => net.send({ t: 'worker.kill', workerId: id }));
      return;
    }
    const where = DESK_BY_ID.get(w.deskId)?.label ?? 'the desk';
    const session = w.kind === 'shell' ? 'shared shell' : 'Droid session';
    if (w.worktree) {
      // A worker with its own worktree: choose what becomes of the worktree and its branch.
      sendHomeDialog({
        workerId: id,
        name: w.name,
        where,
        worktree: w.worktree,
        repos: w.repos?.length ? [w.worktree.path.split(/[\\/]/).pop() ?? 'its own', ...w.repos.map((r) => r.name)] : undefined,
        ask: () => net.send({ t: 'worker.worktree', workerId: id }),
        onConfirm: (cleanup) => net.send({ t: 'worker.kill', workerId: id, cleanup }),
      });
      return;
    }
    const body = `This stops the ${session} at ${where} for everyone and frees the desk.`;
    confirmDialog(`Send ${w.name} home?`, body, 'Send home', () => net.send({ t: 'worker.kill', workerId: id }));
  }
  function resumeWorker(w: WorkerInfo) {
    if (w.lost) return fixLostWorktree(w);
    if (!w.sessionId && w.kind !== 'shell') toast(`${w.name} has no saved Droid session — starting a fresh one`, 'warn');
    net.send({ t: 'worker.resume', workerId: w.id });
  }

  /**
   * Anything done with a worker whose worktree was deleted outside droid-office (see WorkerInfo.lost):
   * it can't work there, so this says so and offers to put the folder back, everyone's at once when
   * more are lost, or to send it home.
   */
  function fixLostWorktree(w: WorkerInfo) {
    if (!w.lost || !w.worktree) return;
    const others = [...store.workers.values()].filter((o) => o.lost && o.id !== w.id);
    lostWorktreeDialog({
      name: w.name,
      worktree: w.worktree,
      lost: w.lost,
      workspace: w.repos?.length ? w.worktree.path.replace(/[\\/][^\\/]*$/, '') : undefined,
      others: others.map((o) => o.name),
      openTerminal: isAsleep(w.status) ? undefined : () => openTerminal(net, w.id, () => openWorkerChanges(w.id)),
      rebuild: (all) => {
        toast(all ? `Rebuilding ${others.length + 1} worktrees…` : `Rebuilding ${w.name}'s worktree…`);
        net.send({ t: 'worker.rebuild', workerId: w.id, all });
      },
      sendHome: () => killWorker(w.id),
    });
  }

  /** O at a desk: see the worker's existing pull requests. */
  function pullRequestFor(w: WorkerInfo) {
    if (w.cloud || w.ssh) return;
    if (w.repos?.length) return pullRequestsFor(w);
    const pr = w.pr;
    if (!pr) return;
    const it = store.pulls.items.find((p) => p.number === pr.number);
    if (it) openPull(it, net, boardActions());
    else window.open(pr.url, '_blank', 'noopener');
  }

  function pullRequestsFor(w: WorkerInfo) {
    if (!workerRepos(w).some((r) => r.pr)) return;
    openRepoPulls(w.id, {
      openPull: (number, url) => {
        const it = store.pulls.items.find((p) => p.number === number);
        if (it) openPull(it, net, boardActions());
        else window.open(url, '_blank', 'noopener');
      },
      changes: (repo) => openWorkerChanges(w.id, repo),
    });
  }

  /** A worker a link asked to open (`#worker=<id>&floor=<id>`, see worker-link.ts) until the office has it here. */
  let linkedWorker = takeWorkerLink();

  /** Reads a worker link from the address and takes it off, so a reload doesn't open the terminal again. */
  function takeWorkerLink(): WorkerLink | undefined {
    const link = parseWorkerLink(location.hash);
    if (link) history.replaceState(history.state, '', location.pathname + location.search);
    return link;
  }

  // The Mac app's menu bar sets the hash of a page that is already open.
  window.addEventListener('hashchange', () => {
    const link = takeWorkerLink();
    if (!link) return;
    linkedWorker = link;
    followWorkerLink();
  });

  /** Opens the linked worker's terminal, after a floorTravel.trip to its floor when it's on another one. */
  function followWorkerLink() {
    const link = linkedWorker;
    if (!link || host.firstWelcome || host.trip) return;
    const step = linkStep(link, { floor: store.floor, hasWorker: (id) => !!anyWorker(id), hasFloor: (id) => store.floors.some((f) => f.id === id) });
    // The floor's arrival (floor.enter) comes back here.
    if (step === 'go' && link.floor) return switchFloor(link.floor);
    linkedWorker = undefined;
    if (step === 'open') openWorkerTerminal(link.worker);
    else toast('👋 That worker is no longer in the office', 'warn');
  }

  /** Opening a sleeping worker's terminal wakes it, so there's nothing to press first. */
  function openWorkerTerminal(id: string, find?: TerminalFind) {
    if (id === ORCHESTRATOR_ID) return openOrchestratorTerminal(find);
    if (!store.workers.has(id) && missionWorker(store.missionControl, id)) return showBot(id);
    const w = store.workers.get(id);
    if (!w) return;
    if (w.cloud) return openCloudWindow(net, id);
    if (w.lost) return fixLostWorktree(w);
    if (isAsleep(w.status)) resumeWorker(w);
    openTerminal(net, id, () => openWorkerChanges(id), find);
  }
  onOpenTeammate((id) => openWorkerTerminal(id));

  /** The Orchestrator's terminal, from any floor. Before its first prompt, or asleep, there's no session to show: its prompt box wakes it. */
  function openOrchestratorTerminal(find?: TerminalFind) {
    if (!orchestratorAwake(store.missionControl)) return showOrchestrator();
    openTerminal(net, ORCHESTRATOR_ID, undefined, find);
  }

  /** E at the Orchestrator, M, the ☰ menu or the palette: its prompt box, or what stops it. */
  function showOrchestrator() {
    openOrchestrator(net, { terminal: () => openOrchestratorTerminal(), settings: (pane = 'orchestrator') => showSettings(pane) });
  }

  /** M from anywhere: the Orchestrator's terminal while it waits on you, else its prompt box. */
  function orchestratorKey() {
    if (orchestratorWaiting(store.missionControl)) openOrchestratorTerminal();
    else showOrchestrator();
  }

  /** E at a bot at the table: its card, whose team rows open a subagent here or after a ride to its floor. */
  function showBot(id: string) {
    openBot(id, {
      openMember: (m) => {
        if (m.floor === store.floor) return openWorkerTerminal(m.id);
        linkedWorker = { worker: m.id, floor: m.floor };
        followWorkerLink();
      },
    });
  }

  /** 🔎 every terminal; a terminal line opens that terminal right at it. */
  function showSearch() {
    openSearch(openWorkerTerminal);
  }

  /** What the worker changed: changed files, diff, commit / discard / open a PR; `repo` for another floor's repository it works in. */
  function openWorkerChanges(id: string, repo?: string) {
    const w = store.workers.get(id);
    if (!w) return;
    if (w.cloud || w.ssh) return toast(cloudKeyNote(w), 'warn');
    if (w.lost) return fixLostWorktree(w);
    if (plainFloor()) return toast('This floor is a plain folder, not a git checkout, so there are no changes to show', 'warn');
    openChanges(net, id, () => openWorkerTerminal(id), repo);
  }

  /** A prompt from the boards goes to a new worker at a free desk, or to one already at a desk. With `issue`, that worker takes the issue, as with a carried card; with `linear`, that Linear ticket. */
  function sendToWorker(title: string, text: { context?: string; initial?: string }, issue?: number, linear?: string) {
    const desk = freeDesk();
    const awake = [...store.workers.values()].filter((w) => (w.kind === 'agent' || (w.kind === 'cloud' && !w.cloud?.error)) && !isAsleep(w.status));
    if (!desk && !awake.length) {
      toast('Every desk and bean bag is taken — send a worker home first', 'warn');
      return;
    }
    openAsk({
      title,
      ...text,
      newDesk: desk ? DESK_BY_ID.get(desk)!.label : undefined,
      workers: awake.map((w) => ({ id: w.id, name: w.name, color: w.color, status: w.status, cloud: !!w.cloud, ssh: !!w.ssh })),
      worktreeOption: !store.currentFloor()?.home && !!store.project?.branch,
      modelOption: true,
      repoOptions: repoChoices(),
      floor: store.floor ?? undefined,
      onSubmit: (prompt, to, worktree, model, effort, repos, images) => {
        if (to) net.send({ t: 'worker.prompt', workerId: to, prompt, issue, linear, images: images?.length ? images : undefined });
        else if (desk) hire(desk, prompt, worktree, model, effort, issue, repos, images, linear);
      },
    });
  }

  function boardActions() {
    return {
      assign: (prompt: string, title: string, issue?: number, linear?: string) => sendToWorker(`🤖 ${title}`, { initial: prompt }, issue, linear),
      ask: (context: string, title: string) => sendToWorker(`✍️ ${title}`, { context }),
      goToDesk,
      pickUp,
    };
  }

  /** Why the office doesn't do something of a local worker's to a cloud one: its session isn't on this machine. */
  function cloudKeyNote(w: WorkerInfo): string {
    return `${w.name} works on ${w.cloud ? cloudBadge(w.cloud) : w.ssh ? `☁ ${sshWhere(w.ssh)}` : 'a Factory computer'}, not in a checkout here: ask it to commit and open the pull request itself`;
  }

  return {
    nearestFreeDesk,
    officeIsFull,
    hire,
    openShell,
    promptAtDesk,
    hireAtDesk,
    hireForWorktreeSetup,
    killWorker,
    resumeWorker,
    pullRequestFor,
    followWorkerLink,
    clearLinkedWorker: () => {
      linkedWorker = undefined;
    },
    openWorkerTerminal,
    openOrchestratorTerminal,
    showOrchestrator,
    orchestratorKey,
    showBot,
    showSearch,
    openWorkerChanges,
    boardActions,
  };
}
