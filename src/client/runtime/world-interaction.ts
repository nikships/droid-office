import * as THREE from 'three';
import { DESK_BY_ID, FLOOR, LOFT, SEATING_BY_ID, SLAB, WALL_HEIGHT, seatPlace, type SeatDef, type SeatPlace } from '../../shared/layout';
import { botLine, orchestratorWorker } from '../mission';
import { PHASE_WORD, missionTeamLine, orchestratorAwake, orchestratorPhase } from '../mission-office';
import type { CarriedIssue, GhIssue, GongWhy, WorkerInfo } from '../../shared/protocol';
import { ciForFloor } from '../../shared/factory-ci';
import { wikiShelfLine } from '../../shared/factory-wiki';
import { isAsleep, isBusy, workerActivity } from '../../shared/status';
import type { Net } from '../net';
import { type store, type words, workerForPull } from '../state';
import { type PlayerController, isTyping } from '../player';
import type { buildOffice, DeskView, InteractKind, Interactable } from '../world/office';
import type { Person, Worker, Stage } from '../world/character';
import type { Hands } from '../world/hands';
import type { BoardSpot } from '../world/board-layout';
import { stopOrchestrator } from '../ui/orchestrator';
import { TEAM_MARK, teamStanding, teamSummary } from '../../shared/team';
import { GUN_TRICKS } from '../world/gun-motion';
import { WAND_SPELLS } from '../world/wand-motion';
import type { Confetti, Area } from '../world/confetti';
import type { Hanger } from '../hanging';
import type { OfficeSound } from '../sound';
import { $, h, clip, closeAllModals, modalOpen, onModalChange, readingNow, toast, STATUS_LABEL, type Child } from '../ui/dom';
import { orchestratorIcon } from '../ui/icons';
import { openOfficeShell } from '../ui/terminal';
import { workerRepos } from '../ui/repos';
import { worktreePref } from '../ui/prompt';
import { issuePrompt, openBoard } from '../ui/boards';
import { openTicket } from '../ui/jira';
import { openLinearTicket } from '../ui/linear';
import { creditsNote } from '../../shared/factory-sessions';
import { openIssue } from '../ui/pull';
import { isLive, pipelinePolicy, stateWord } from '../../shared/pipelines';
import { cloudLine } from '../ui/factory-cloud';
import { sshWhere } from '../../shared/factory-cloud';
import { rememberedChoice } from '../ui/models';
import { officeFull } from '../world/machine';
import { gridSummary } from '../world/whiteboard-wall';
import { wallSummary } from '../world/factory-computers';
import { openWhiteboard } from '../ui/whiteboard';
import { trackTitle } from '../../shared/jukebox';
import { EMOTES, EMOTE_BY_ID, EmoteBucket, type EmoteId } from '../../shared/emotes';
import { EmoteWheel } from '../ui/emotes';
import type { AutomationKey } from '../automation';
import { firstVisibleIntersection } from '../world/picking';
import type { mountWallBoards } from './wall-boards';
import type { createSidearm } from './sidearm';
import type { createWorkerScene } from './worker-scene';
import type { createNavigation } from './navigation';
import type { createOfficeWindows } from './office-windows';
import type { createWorkerActions } from './worker-actions';

export interface WorldInteractionHost {
  store: typeof store;
  words: typeof words;
  net: Net;
  player: PlayerController;
  camera: THREE.PerspectiveCamera;
  canvas: HTMLCanvasElement;
  office: ReturnType<typeof buildOffice>;
  hands: Hands;
  me: Person;
  confetti: Confetti;
  sound: OfficeSound;
  hanger: Hanger;
  sidearm: ReturnType<typeof createSidearm>;
  navigation: Pick<ReturnType<typeof createNavigation>, 'roof' | 'upTop' | 'climber' | 'floorThere' | 'usable' | 'grabLadder' | 'walking' | 'stopWalking'>;
  workers: Pick<
    ReturnType<typeof createWorkerActions>,
    | 'openShell'
    | 'promptAtDesk'
    | 'openWorkerTerminal'
    | 'hireAtDesk'
    | 'openWorkerChanges'
    | 'resumeWorker'
    | 'killWorker'
    | 'pullRequestFor'
    | 'showBot'
    | 'showOrchestrator'
    | 'openOrchestratorTerminal'
    | 'boardActions'
    | 'officeIsFull'
    | 'hire'
  >;
  workerScene: Pick<ReturnType<typeof createWorkerScene>, 'workerViews' | 'anyWorker' | 'focusTeam'>;
  wallBoards: Pick<ReturnType<typeof mountWallBoards>, 'issuesTex' | 'pipelinesTex' | 'computeWall' | 'renderIssuesBoard' | 'floorGithubRepo' | 'floorWhiteboard' | 'wallCard'>;
  windows: ReturnType<typeof createOfficeWindows>;
  readonly trip: boolean;
  showJukebox(): void;
  renderWake(): void;
}

/** Owns the player's in-world target, prompts and hand interactions. */
export function createWorldInteraction(host: WorldInteractionHost) {
  const { store, words, net, player, camera, canvas, office, hands, me, confetti, sound, hanger, sidearm, navigation, showJukebox, renderWake } = host;
  const { climber, floorThere, usable, grabLadder, stopWalking } = navigation;
  const { openShell, promptAtDesk, openWorkerTerminal, hireAtDesk, openWorkerChanges, resumeWorker, killWorker, pullRequestFor, showBot, showOrchestrator, openOrchestratorTerminal, boardActions, officeIsFull, hire } = host.workers;
  const { workerViews, anyWorker, focusTeam } = host.workerScene;
  const { issuesTex, pipelinesTex, computeWall, renderIssuesBoard, floorGithubRepo, floorWhiteboard, wallCard } = host.wallBoards;
  const { showElevator, showComputers, showPipelines, showCi, showBookshelf } = host.windows;
  const { arms, gunMotion, wandMotion, holsterGun, gunTrick, wandSpell, shotCharge, clearChargeFeedback, cancelShotCharge, fireGun } = sidearm;

  /** The issue card in your hands, taken off this floor's issues board, or null. */
  let carrying: CarriedIssue | null = null;
  /** `note` is the issue note you're pointing at on the issues board, if any (see aimedNote); `spot` the tab or Jira card (see aimedSpot). */
  function interact(target: Interactable | null, key: AutomationKey, note = aimedNote, spot = aimedSpot) {
    if (!target) return;
    if (target.kind !== 'issues') {
      note = null;
      spot = null;
    }
    if (key === 'E' && carrying && dropCard(target, carrying, note)) return;
    if (useSpot(spot, key)) return;
    if (target.kind === 'desk' && target.deskId) {
      const w = store.workerAtDesk(target.deskId);
      if (key === 'B' && !w) return openShell(target.deskId);
      if (key === 'P') return promptAtDesk(target.deskId);
      if (key === 'E') return w ? openWorkerTerminal(w.id) : hireAtDesk(target.deskId);
      if (key === 'C' && w) return openWorkerChanges(w.id);
      if (key === 'R' && w && isAsleep(w.status)) return resumeWorker(w);
      if (key === 'X' && w) return killWorker(w.id);
      if (key === 'O' && w) return pullRequestFor(w);
      return;
    }
    if (target.kind === 'orchestrator') return useOrchestrator(key);
    if (target.kind === 'bot' && target.agentId) {
      if (key === 'E') showBot(target.agentId);
      return;
    }
    // A note on the issues board: E takes it straight off the cork, O opens it to read first.
    if (note && key === 'E') return pickUp(note);
    if (note && key === 'O') return openIssue(note, net, boardActions());
    if (key !== 'E') return;
    if (openPane(target, aimedRun)) return;
    if (target.kind === 'seat' && target.seatId) useSeat(target.seatId);
    else if (target.kind === 'gong') hitGong();
    else if (target.kind === 'ladder') grabLadder();
  }

  /** At the Orchestrator: E talks to it, O opens its terminal, X stops its turn. */
  function useOrchestrator(key: AutomationKey) {
    if (key === 'E') return showOrchestrator();
    if (key === 'O') return openOrchestratorTerminal();
    const w = orchestratorAwake(store.missionControl);
    if (key === 'X' && w && isBusy(w.status)) stopOrchestrator(net, w.name);
  }

  /** Opening a pane is safe from across the room; physical controls still need a nearby E. */
  function openPane(target: Interactable, runId?: number): boolean {
    if (target.off) return false;
    if (target.kind === 'elevator') showElevator();
    else if (target.kind === 'issues') openBoard('issues', net, boardActions(), issuesTex.tab);
    else if (target.kind === 'pulls') openBoard('pulls', net, boardActions());
    else if (target.kind === 'computers') showComputers();
    else if (target.kind === 'actions') showPipelines(runId !== undefined ? { runId } : {});
    else if (target.kind === 'ci') showCi();
    else if (target.kind === 'whiteboard') openWhiteboard(net);
    else if (target.kind === 'jukebox') showJukebox();
    else if (target.kind === 'bookshelf') showBookshelf();
    else if (target.kind === 'decor' && target.decorId) hanger.view(target.decorId);
    else return false;
    return true;
  }

  // ---- Carrying an issue card ------------------------------------------------------------------------
  function setCarrying(card: CarriedIssue | null) {
    if ((card?.issue ?? 0) === (carrying?.issue ?? 0)) return;
    if (card) holsterGun(true);
    carrying = card;
    me.carry(card);
    hands.carry(card);
    renderIssuesBoard();
    hintKey = '';
  }

  /** ✋ in an issue's window, or E at its note on the board: its card comes off the board and into your hands. */
  function pickUp(it: GhIssue) {
    closeAllModals();
    if (carrying?.issue === it.number) return;
    if (carrying) toast(`📌 #${carrying.issue} went back on the board`);
    setCarrying({ issue: it.number, title: it.title });
    sound.paper();
    toast(`✋ You took #${it.number} off the board: take it to an empty desk or a worker and press E`);
  }

  /** Q, or E at the issues board: the card goes back where it came from. */
  function putBack() {
    if (!carrying) return;
    toast(`📌 #${carrying.issue} is back on the board`);
    setCarrying(null);
    sound.paper();
  }

  /**
   * E with a card in your hands: an empty desk hires a worker for the issue (with the prompt 🤖 Hand
   * to a worker uses), an agent at a desk gets it as its next prompt, and the issues board takes it back (or swaps it for the `note` you point at there). False when it's none
   * of those, so E does what it always does there.
   */
  function dropCard(it: Interactable, card: CarriedIssue, note: GhIssue | null): boolean {
    if (it.kind === 'issues') {
      if (note) pickUp(note);
      else putBack();
      return true;
    }
    const prompt = issuePrompt({ number: card.issue, title: card.title });
    if (it.kind !== 'desk' || !it.deskId) return false;
    const w = store.workerAtDesk(it.deskId);
    const why = w ? cantTakeCard(w) : '';
    if (why) toast(why, 'warn');
    else if (w) {
      net.send({ t: 'worker.prompt', workerId: w.id, prompt, issue: card.issue });
      putDown();
    } else if (!officeIsFull()) {
      const { model, effort } = rememberedChoice(`desk:${it.deskId}`);
      hire(it.deskId, prompt, !!store.project?.branch && worktreePref(), model, effort, card.issue);
      putDown();
    }
    return true;
  }

  /** The card left your hands for a desk (the office says who took it). */
  function putDown() {
    setCarrying(null);
    sound.paper();
  }

  /** Why the worker at a desk can't be handed an issue card right now, or '' when it can. */
  function cantTakeCard(w: WorkerInfo): string {
    if (w.kind === 'shell') return `${w.name} is a shell, not an agent`;
    if (w.lost) return `${w.name}'s worktree was deleted — press E at its desk to fix it`;
    if (isAsleep(w.status)) return `${w.name} is asleep — press R to resume first`;
    if (w.status === 'needs_input') return `${w.name} is waiting on an answer — open the terminal first`;
    return '';
  }

  // ---- Sitting ----------------------------------------------------------------------------------------
  /** The free place on a seat nearest you. */
  function freePlace(seat: SeatDef): SeatPlace | null {
    let best: SeatPlace | null = null;
    let bestD = Infinity;
    for (let i = 0; i < seat.places.length; i++) {
      const place = seatPlace(seat, i);
      const d = Math.hypot(place.x - player.pos.x, place.z - player.pos.z);
      if (d < bestD) {
        best = place;
        bestD = d;
      }
    }
    return best;
  }

  /** E at a seat: sit down on it. Sitting there already, get up (or open the shell, in the boss's chair). */
  function useSeat(seatId: string) {
    const seat = SEATING_BY_ID.get(seatId);
    if (!seat) return;
    if (player.seat?.seatId === seatId) {
      if (seat.shell) openOfficeShell(net);
      else standUp();
      return;
    }
    sitOn(seatId);
  }

  /** Sits down on a free place on a seat. */
  function sitOn(seatId: string): boolean {
    const seat = SEATING_BY_ID.get(seatId);
    if (!seat) return false;
    const place = freePlace(seat);
    if (!place) {
      toast(`No room on that ${seat.label.replace(/^\S+ /, '').toLowerCase()} right now`, 'warn');
      return false;
    }
    player.sit(place);
    me.sit(place.hips);
    return true;
  }

  function standUp() {
    player.stand();
    gotUp();
  }

  /** On your feet again, by E or by walking off. */
  function gotUp() {
    me.sit(null);
  }
  player.onStand = gotUp;

  /** What you're sitting on, so it's what E is about unless you're looking at something else. */
  function mySeat(): Interactable | null {
    const id = player.seat?.seatId;
    return (id && usable()[0].find((it) => it.kind === 'seat' && it.seatId === id)) || null;
  }

  // ---- The gong -------------------------------------------------------------------------------------
  let lastHit = 0;
  /** E at the gong. The office rings it for everyone on the floor, you included (see gongRang). */
  function hitGong() {
    const now = performance.now();
    if (now - lastHit < 500) return;
    lastHit = now;
    net.send({ t: 'gong' });
  }

  /** Where confetti comes from over a desk: above the worker's head. */
  function burstOver(deskId: string, n: number) {
    const d = DESK_BY_ID.get(deskId);
    if (d) confetti.burst(d.x, 2.3, d.z, n);
  }

  /** Where a worker at `desk` climbs up to dance, in the frame of whatever it sits or stands in. */
  function stageOf(desk: DeskView, model: Worker): Stage {
    const seat = model.root.parent!;
    seat.updateWorldMatrix(true, false);
    desk.stage.updateWorldMatrix(true, false);
    const m = seat.matrixWorld.clone().invert().multiply(desk.stage.matrixWorld);
    const pos = new THREE.Vector3();
    const turn = new THREE.Quaternion();
    m.decompose(pos, turn, new THREE.Vector3());
    const ahead = new THREE.Vector3(0, 0, 1).applyQuaternion(turn);
    return { pos, yaw: Math.atan2(ahead.x, ahead.z) };
  }

  /** A pull request merged: every worker awake on the floor gets up on its desk and dances. */
  function danceParty() {
    for (const [id, v] of workerViews) {
      const desk = office.desks.get(v.deskId);
      if (desk && !isAsleep(store.workers.get(id)?.status ?? 'offline')) v.model.dance(stageOf(desk, v.model));
    }
  }

  /** Where confetti rains from downstairs over (x, z): the ceiling, or under the loft, the underside of its floor. */
  function ceilingOver(x: number, z: number): number {
    const loft = x > LOFT.minX && x < LOFT.maxX && z > LOFT.minZ && z < LOFT.maxZ;
    return loft ? LOFT.y - 0.35 : WALL_HEIGHT - 0.1;
  }
  /** Confetti a square meter of floor gets when a pull request merges. */
  const CONFETTI_DENSITY = 3.5;
  const floorArea = (a: Area) => (a.maxX - a.minX) * (a.maxZ - a.minZ);

  /** When the gong was last struck. The swing is part of the render pace (see render-pace.ts). */
  let gongStruckAt = 0;

  /** Someone hit the gong, or a pull request merged (a dance party under a confetti rain). */
  function gongRang(why: GongWhy, pr?: number) {
    gongStruckAt = performance.now();
    office.gong.strike(why === 'hit' ? 0.7 : 1);
    sound.gong(why);
    const top = office.gong.top;
    if (why === 'merged') {
      // Confetti rains down all over the floor, and pops over the desk the PR came from while its worker's still there.
      confetti.rain(FLOOR, floorArea(FLOOR) * CONFETTI_DENSITY, 3, ceilingOver);
      confetti.rain(LOFT, floorArea(LOFT) * CONFETTI_DENSITY, 3, () => LOFT.y + LOFT.height - 0.1);
      const it = store.pulls.items.find((p) => p.number === pr);
      const w = pr === undefined ? undefined : workerForPull(store.workers.values(), it ?? { number: pr, headRefName: '' });
      if (w && workerViews.has(w.id)) burstOver(w.deskId, 220);
      else confetti.burst(top.x, top.y, top.z, 220);
      danceParty();
    }
  }

  // ---- Interaction targeting & hint -----------------------------------------------------------------
  let target: Interactable | null = null;
  let hintKey = '';

  function pickTarget(): Interactable | null {
    // Everything you can use is upstairs; down on the street you're under it all.
    if (player.pos.y < -SLAB - 1) return null;
    let best: Interactable | null = null;
    let bestD = Infinity;
    for (const list of usable()) {
      for (const it of list) {
        if (it.off) continue;
        // Up on the loft, or down underneath it.
        if (Math.abs((it.y ?? 0) - player.pos.y) > 1.5) continue;
        const d = Math.hypot(it.x - player.pos.x, it.z - player.pos.z);
        if (d < it.radius && d < bestD) {
          best = it;
          bestD = d;
        }
      }
    }
    return best;
  }

  function key(k: string, label: string) {
    return h('span', {}, h('span.key', {}, k), label);
  }

  /** Secondary text in the hint bar. */
  function aside(text: string) {
    return h('span', { style: 'opacity:.75;font-weight:600' }, text);
  }

  interface Hint {
    /** Changes whenever the hint needs redrawing. */
    k: string;
    parts: (HTMLElement | string)[];
  }

  function renderHint() {
    const el = $('hint');
    if (hanger.active && !modalOpen()) return renderHangHint(el);
    if (climber.active && !modalOpen()) return renderClimbHint(el);
    if (sidearm.gunOut && !modalOpen()) return renderGunHint(el);
    if ((!target && !carrying) || modalOpen()) {
      // Still up after a redraw was asked for (hintKey cleared) just as you walked away from it, too.
      if (hintKey || !el.classList.contains('hidden')) {
        el.classList.add('hidden');
        hintKey = '';
      }
      return;
    }
    const hint = carrying ? carryHint(carrying, target) : hintFor(target!);
    const k = `${target?.kind}${target?.deskId ?? ''}|${carrying?.issue ?? ''}|${hint.k}`;
    if (k === hintKey) return;
    hintKey = k;
    el.replaceChildren(...hint.parts);
    el.classList.remove('hidden');
  }

  /** What the hint bar says about the thing you're facing. */
  function hintFor(it: Interactable): Hint {
    const title = (text: string) => h('span.title', {}, text);
    const board = (name: string): Hint => ({ k: '', parts: [title(name), key('E', 'Open')] });
    switch (it.kind) {
      case 'desk':
        return it.deskId ? deskHint(it.deskId) : { k: '', parts: [] };
      case 'issues':
        if (aimedSpot?.kind === 'tab') {
          const label = aimedSpot.tab === 'jira' ? `🎫 Jira · ${store.jiraBoard?.epic ?? 'epic'}` : aimedSpot.tab === 'linear' ? `◆ Linear · ${store.linearBoard?.team ?? 'team'}` : `📌 ${words().site} issues`;
          return { k: `tab:${aimedSpot.tab}:${issuesTex.tab}`, parts: issuesTex.tab === aimedSpot.tab ? [title(label), aside('showing')] : [title(label), key('E', 'Show it')] };
        }
        if (aimedSpot?.kind === 'ticket') {
          const ticketKey = aimedSpot.key;
          if (issuesTex.tab === 'linear') {
            const t = store.linearBoard?.items.find((x) => x.identifier === ticketKey);
            return { k: `ticket:${ticketKey}`, parts: [title(clip(`◆ ${ticketKey} ${t?.title ?? ''}`, 60)), key('E', 'Read it'), ...(t?.worker ? [aside(`with ${t.worker.name}`)] : [])] };
          }
          const t = store.jiraBoard?.items.find((x) => x.key === ticketKey);
          return { k: `ticket:${ticketKey}`, parts: [title(clip(`🎫 ${ticketKey} ${t?.summary ?? ''}`, 60)), key('E', 'Read it')] };
        }
        if (issuesTex.tab === 'jira') return board(`🎫 Jira · ${store.jiraBoard?.epic ?? 'epic'}`);
        if (issuesTex.tab === 'linear') return board(`◆ Linear · ${store.linearBoard?.team ?? 'team'}`);
        if (aimedNote) return { k: String(aimedNote.number), parts: [title(clip(`📌 #${aimedNote.number} ${aimedNote.title}`, 60)), key('E', 'Take it'), key('O', 'Read it')] };
        return issuesTex.hasNotes ? { k: 'notes', parts: [title('📌 Issues board'), key('E', 'Open'), aside('or point at a note to take it')] } : board('📌 Issues board');
      case 'pulls':
        return board('🔀 Pull request board');
      case 'ci': {
        const ci = store.factory.ci;
        const n = ciForFloor(ci, floorGithubRepo()).workflows.length;
        const about = !store.factory.connection.connected ? 'connect Factory first' : n ? `${n} Droid workflow${n === 1 ? '' : 's'}` : ci.fetchedAt ? 'no Droid workflows yet' : '';
        return { k: about, parts: [title('🏭 CI automations'), about ? aside(about) : '', key('E', 'Open')] };
      }
      case 'whiteboard': {
        const board = floorWhiteboard();
        const card = wallCard();
        const sum = board && gridSummary(board);
        const about = card ? clip(card.title || 'Untitled', 40) : sum ? (sum.changed ? `${sum.cards} · ${sum.changed} changed` : board.cards.length ? sum.cards : 'nothing on it yet') : '';
        return { k: about, parts: [title('🗒️ Whiteboard'), about ? aside(about) : '', key('E', 'Open')] };
      }
      case 'computers': {
        const about = computeWall.view ? wallSummary(computeWall.view) : '';
        return { k: about, parts: [title('🖥️ Compute wall'), aside(about), key('E', 'Open the Computers')] };
      }
      case 'actions': {
        const p = store.pipelines;
        const run = aimedRun !== undefined ? p.runs.find((r) => r.id === aimedRun) : undefined;
        if (run) return { k: `run:${run.id}:${run.state}`, parts: [title(clip(`🚀 ${run.workflow} #${run.number} · ${run.title}`, 60)), aside(stateWord(run)), key('E', 'Open the run')] };
        const live = p.runs.filter((r) => isLive(r.state)).length;
        const about = p.error ? "can't read the runs" : live ? `${live} running or waiting` : p.runs.length ? 'all quiet' : '';
        return { k: about, parts: [title(pipelinePolicy(store.project?.forge).copy.hint), about ? aside(about) : '', key('E', 'Open')] };
      }
      case 'gong':
        return { k: '', parts: [title('🎉 Merge gong'), aside('rings when a PR merges'), key('E', 'Bang it')] };
      case 'jukebox': {
        const j = store.jukebox;
        const what = j.on ? trackTitle(j) : '';
        return { k: `${j.on}|${what}`, parts: [title('🎵 Jukebox'), aside(j.on ? `♪ ${clip(what, 40)}` : 'off'), key('E', j.on ? 'Change the song' : 'Put on a song')] };
      }
      case 'bookshelf': {
        const wiki = store.factory.connection.connected && store.floor ? wikiShelfLine(store.factory.wiki.floors[store.floor]) : '';
        return { k: wiki, parts: [title('📚 Bookshelf'), aside(wiki ? `the project's docs · ${wiki}` : "the project's docs"), key('E', 'Read the docs')] };
      }
      case 'elevator': {
        const f = store.currentFloor();
        const n = store.floors.length;
        return { k: `${f?.name}|${n}`, parts: [title('🛗 Elevator'), f ? aside(`${f.name} · ${n} floor${n === 1 ? '' : 's'}`) : '', key('E', n > 1 ? 'Choose a floor' : 'Floors & projects')] };
      }
      case 'decor': {
        const d = store.decor.find((x) => x.id === it.decorId);
        return { k: `${d?.title}|${d?.by}`, parts: [title(`🖼️ ${d?.title || 'A picture'}`), d ? aside(`hung by ${d.by}`) : '', key('E', 'Look closer')] };
      }
      case 'seat': {
        const seat = SEATING_BY_ID.get(it.seatId ?? '');
        if (!seat) return { k: '', parts: [] };
        if (player.seat?.seatId === seat.id) {
          if (seat.shell) return { k: `${seat.id}|sitting|shell`, parts: [title(seat.label), aside('sitting'), key('E', 'Open the shell'), key('W A S D', 'Get up')] };
          return { k: `${seat.id}|sitting`, parts: [title(seat.label), aside('sitting'), key('E', 'Get up')] };
        }
        const full = !freePlace(seat);
        return { k: `${seat.id}|${full}`, parts: [title(seat.label), seat.shell ? aside('shell on the laptop') : '', full ? aside('no room') : key('E', 'Sit down')] };
      }
      case 'orchestrator':
        return orchestratorHint();
      case 'bot':
        return botHint(it.agentId ?? '');
      case 'ladder': {
        const up = floorThere(1)?.name;
        const down = floorThere(-1)?.name;
        const where = [up && `⬆ ${up}`, down && `⬇ ${down}`].filter(Boolean).join(' · ');
        return { k: where, parts: [title('🪜 Ladder'), aside(where || 'no other floors yet'), key('E', 'Climb on')] };
      }
    }
  }

  /** At the Orchestrator: what it's doing and its team, and E, O and X. */
  function orchestratorHint(): Hint {
    const mc = store.missionControl;
    const title = (...parts: Child[]) => h('span.title', {}, ...parts);
    if (!mc) return { k: 'none', parts: [title(orchestratorIcon(13, { animated: false }), 'Orchestrator'), aside('restart the office to get one')] };
    const phase = orchestratorPhase(mc);
    if (phase === 'off') return { k: 'off', parts: [title(orchestratorIcon(13, { animated: false }), 'Orchestrator · off'), aside('directs workers on every floor'), key('E', 'Turn it on')] };
    if (phase === 'blocked') return { k: `blocked|${mc.orchestrator.blocked}`, parts: [title(orchestratorIcon(13, { animated: false }), "Orchestrator · can't start"), aside(clip(mc.orchestrator.blocked ?? '', 56)), key('E', 'See why')] };
    const w = orchestratorWorker(mc)!;
    const started = !!orchestratorAwake(mc);
    const busy = isBusy(w.status);
    const doing = phase === 'fresh' ? 'ready for a task anywhere in the building' : clip(workerActivity(w) ?? w.task?.name ?? '', 48);
    const team = missionTeamLine(mc.orchestrator.team) ?? '';
    return {
      k: ['orch', w.name, phase, doing, team, busy].join('|'),
      parts: [
        title(orchestratorIcon(13, { animated: phase === 'working' }), `${w.name} · ${PHASE_WORD[phase]}`),
        doing ? aside(doing) : '',
        team ? aside(team) : '',
        key('E', busy ? 'Steer or queue' : 'Prompt'),
        started ? key('O', 'Terminal') : '',
        busy ? key('X', 'Stop') : '',
      ],
    };
  }

  /** At an external bot: what it last reported, and its team. */
  function botHint(id: string): Hint {
    const b = store.missionControl?.bots.find((x) => x.worker.id === id);
    if (!b) return { k: '', parts: [] };
    const team = missionTeamLine(b.team) ?? '';
    const doing = clip(botLine(b), 48);
    return { k: ['bot', id, b.worker.name, b.worker.status, doing, team].join('|'), parts: [h('span.title', {}, `🤖 ${b.worker.name} · external`), aside(doing), team ? aside(team) : '', key('E', 'Details')] };
  }

  /** With an issue card in your hands: what E does with it here, and how to put it back. */
  function carryHint(card: CarriedIssue, it: Interactable | null): Hint {
    const parts = (...mid: (HTMLElement | string)[]) => [h('span.title', {}, `🗂️ #${card.issue} in hand`), ...mid, key('Q', 'Put it back')];
    if (it?.kind === 'issues') return aimedNote ? { k: String(aimedNote.number), parts: parts(key('E', `Swap it for #${aimedNote.number}`)) } : { k: '', parts: parts(key('E', 'Pin it back up')) };
    if (it?.kind === 'desk' && it.deskId) {
      const w = store.workerAtDesk(it.deskId);
      if (!w) return { k: '', parts: parts(key('E', 'Hire a worker for it')) };
      const why = cantTakeCard(w);
      return { k: w.id + w.status + why, parts: parts(why ? aside(why) : key('E', `Hand it to ${w.name}`)) };
    }
    // Anything else works as usual, card in hand.
    if (it) {
      const rest = hintFor(it);
      return { k: rest.k, parts: parts(...rest.parts) };
    }
    return { k: '', parts: parts(aside('take it to an empty desk or a worker')) };
  }

  function deskHint(deskId: string): Hint {
    const w = store.workerAtDesk(deskId);
    if (!w) {
      const m = store.machine;
      const full = officeFull(m);
      return {
        k: `${full}|${m.workers}|${m.limit}|${!!m.pressure}`,
        parts: [
          h('span.title', {}, `${DESK_BY_ID.get(deskId)!.label} · empty`),
          ...(full
            ? [h('span.cost', {}, `🚫 Office full · ${m.workers} of ${m.limit} workers`)]
            : [m.pressure ? h('span.cost', { title: `This machine is under pressure: ${m.pressure}` }, '⚠️ Machine under pressure') : '', key('E', 'Hire a worker'), key('P', 'Hire with a task'), key('B', 'Shell')]),
        ],
      };
    }
    if (w.lost && w.worktree) {
      return {
        k: `lost|${w.id}|${w.lost.branch}`,
        parts: [h('span.title', {}, `${w.name} · 🌿 worktree deleted`), aside('deleted outside droid-office'), key('E', 'Fix it'), key('X', 'Send home')],
      };
    }
    if (w.cloud) {
      const doing = w.cloud.error ? `⚠️ ${clip(w.cloud.error, 48)}` : w.activity ? clip(w.activity, 48) : '';
      const credits = creditsNote(store.factory.sessions, w.sessionId);
      return {
        k: `cloud|${w.id}|${w.status}|${doing}|${cloudLine(w)}|${credits}`,
        parts: [
          h('span.title', {}, `${w.name} · ${STATUS_LABEL[w.status]}`),
          credits ? h('span.cost', { title: 'Factory credits its Droid session (and its subagents) used' }, credits) : '',
          aside(cloudLine(w)),
          doing ? aside(doing) : '',
          key('E', 'Open'),
          key('P', 'Prompt'),
          key('X', 'Send home'),
        ],
      };
    }
    const doing = w.activity ? clip(w.activity, 48) : '';
    const team = teamNote(w);
    const credits = creditsNote(store.factory.sessions, w.sessionId);
    if (w.ssh) {
      const remote = `☁ SSH ${sshWhere(w.ssh)}`;
      return {
        k: `ssh|${w.id}|${w.status}|${remote}|${doing}|${team}|${credits}`,
        parts: [
          h('span.title', {}, `${w.name} · ${STATUS_LABEL[w.status]}`),
          credits ? h('span.cost', { title: 'Factory credits its Droid session (and its subagents) used' }, credits) : '',
          aside(remote),
          team ? aside(team) : '',
          doing ? aside(doing) : '',
          key('E', 'Open terminal'),
          isAsleep(w.status) ? key('R', 'Resume') : key('P', 'Prompt'),
          key('X', 'Send home'),
        ],
      };
    }
    const shell = w.kind === 'shell';
    const repos = w.repos?.length ? workerRepos(w) : [];
    const prs = repos.filter((r) => r.pr).length;
    const prHint = repos.length && prs ? key('O', `${prs} of ${repos.length} PRs`) : w.pr ? key('O', `PR #${w.pr.number}`) : w.prOpening ? aside(`⏳ Opening ${repos.length ? 'PRs' : 'PR'}…`) : '';
    return {
      k: `${w.status}${w.id}${w.pr?.number ?? ''}${repos.length}:${prs}${w.prOpening ? '!' : ''}${doing}${team}${credits}`,
      parts: [
        h('span.title', {}, `${w.name} · ${STATUS_LABEL[w.status]}`),
        credits ? h('span.cost', { title: 'Factory credits its Droid session (and its subagents) used' }, credits) : '',
        team ? aside(team) : '',
        doing ? aside(doing) : '',
        key('E', 'Open terminal'),
        key('C', 'Changes'),
        isAsleep(w.status) ? key('R', shell ? 'Restart' : 'Resume') : key('P', shell ? 'Run command' : 'Prompt'),
        prHint,
        key('X', 'Send home'),
      ],
    };
  }

  /**
   * The hint's word on a worker's team: what its markings say ("Team lead", "Ada's team · Follower",
   * "Ada's team · Lead has left") with the team's emblem, and how a lead's subagents are doing.
   */
  function teamNote(w: WorkerInfo): string {
    const standing = teamStanding(w, anyWorker);
    const summary = teamSummary(store.teamOf(w.id));
    if (standing) return [`${TEAM_MARK[standing.badge.emblem]} ${standing.label}`, summary].filter(Boolean).join(' · ');
    const lead = w.lead ? anyWorker(w.lead) : undefined;
    if (lead) return `🧭 ${lead.name}'s subagent`;
    return summary ?? '';
  }

  /** The spells on 1–5 as the hint and the wheel name them: Lumos is Nox while it's lit. */
  function wandSpells() {
    return WAND_SPELLS.map((x) => (x.id === 'lumos' && sidearm.lumos ? { ...x, emoji: '🌑', label: 'Nox' } : x));
  }
  /** The tricks (with the gun) or spells (with the wand) on 1–6, in key order. */
  const armMoves = (): readonly { id: string; emoji: string; label: string }[] => (sidearm.drawnArm === 'wand' ? wandSpells() : GUN_TRICKS);

  /** The gun (or the wand) out: fire it, or put it back. */
  function renderGunHint(el: HTMLElement) {
    const wand = sidearm.drawnArm === 'wand';
    const now = wand ? wandMotion.doing : gunMotion.doing;
    const doing = now === 'cast' ? { id: 'cast', emoji: '✨', label: 'Casting' } : armMoves().find((x) => x.id === now);
    const k = `gun|${doing?.id ?? ''}|${sidearm.drawnArm}|${sidearm.lumos}`;
    if (k === hintKey) return;
    hintKey = k;
    const a = arms();
    const title = doing ? `${doing.emoji} ${doing.label}` : wand && sidearm.lumos ? '🪄 Wand · 💡 Lumos' : a.name;
    el.replaceChildren(h('span.title', {}, title), key('Click', a.fire), key('Hold', 'Charge'), key(wand ? '1–5' : '1–6', wand ? 'Spells' : 'Tricks'), key('7', a.away));
    el.classList.remove('hidden');
  }
  /** On the ladder: which way it goes from here, and how to get off. */
  function renderClimbHint(el: HTMLElement) {
    const title = (text: string) => h('span.title', {}, text);
    const l = climber.ladder;
    if (!l) return;
    const up = floorThere(1)?.name;
    const down = floorThere(-1)?.name;
    const atFloor = l.y < 0.4 && l.y > -0.05;
    const busy = l.waiting || l.auto;
    const k = `ladder|${up}|${down}|${atFloor}|${busy}`;
    const parts = busy
      ? [title('🪜 Climbing…')]
      : [title('🪜 On the ladder'), up ? key('W', `Up to ${up}`) : aside('top floor'), key('S', down ? `Down to ${down}` : atFloor ? 'Step off' : 'Down'), key('E', atFloor ? 'Step off' : 'Let go')];
    if (k === hintKey) return;
    hintKey = k;
    el.replaceChildren(...parts);
    el.classList.remove('hidden');
  }

  function renderHangHint(el: HTMLElement) {
    const spot = hanger.spot;
    const k = `hang|${hanger.moving}|${spot ? spot.ok : '-'}`;
    if (k === hintKey) return;
    hintKey = k;
    const title = !spot ? '🖼️ Aim at a wall' : !spot.ok ? "🚫 Something's in the way" : hanger.moving ? '🖼️ Moving a picture' : '🖼️ Hanging a picture';
    el.replaceChildren(h('span.title', {}, title), key('Click', 'Hang'), key('Scroll', 'Size'), key('Esc', 'Cancel'));
    el.classList.remove('hidden');
  }

  let crossKey = '';
  const finePointer = window.matchMedia('(pointer: fine)').matches;
  function renderCrosshair() {
    const show = !modalOpen();
    const free = show && finePointer && player.canLock && !player.locked;
    const k = `${show}|${!!target}|${free}|${relookOnKey}|${sidearm.gunOut}`;
    if (k === crossKey) return;
    crossKey = k;
    const el = $('crosshair');
    el.classList.toggle('hidden', !show);
    el.classList.toggle('on', !!target);
    el.classList.toggle('armed', sidearm.gunOut);
    el.classList.toggle('free', free);
    el.querySelector('.look-hint')!.textContent = relookOnKey ? 'Press a key or click to look around' : 'Click to look around';
  }

  // ---- Reaching out ---------------------------------------------------------------------------------
  /** Plays the reach on your hands and your character. */
  function reach() {
    hands.reach();
    me.reach();
  }

  // ---- Emotes ---------------------------------------------------------------------------------------
  /** One emote at a time, so mashing the keys doesn't stack animations on your character. */
  const emoteLimit = new EmoteBucket();
  let emoteWarnedAt = 0;
  /** Plays an emote on your character and your hands. */
  function emote(id: EmoteId) {
    const now = performance.now();
    if (!emoteLimit.take(now)) {
      if (now - emoteWarnedAt > 3000) {
        emoteWarnedAt = now;
        toast('Easy there, one emote at a time', 'warn');
      }
      return;
    }
    me.emote(id);
    hands.emote(id);
    popEmoji(id);
  }
  /** Number `i` on the keys (0 for 1) and round the wheel: a trick with the gun out, else an emote. */
  function emoteOrTrick(i: number) {
    if (sidearm.gunOut && sidearm.drawnArm === 'wand') {
      const spell = WAND_SPELLS[i];
      if (spell) wandSpell(spell.id);
      return;
    }
    if (sidearm.gunOut) return gunTrick(GUN_TRICKS[i].id);
    emote(EMOTES[i].id);
  }
  const emoteWheel = new EmoteWheel(
    emoteOrTrick,
    (open) => (player.mouseLook = !open),
    () => (sidearm.gunOut ? { title: sidearm.drawnArm === 'wand' ? 'Spell' : 'Trick', items: [...armMoves()] } : { title: 'Emote', items: EMOTES }),
  );
  $('hud').append(emoteWheel.el);

  /** In first person you can't see the emoji over your head, so it pops up on the screen instead. */
  function popEmoji(id: EmoteId) {
    const e = EMOTE_BY_ID.get(id)!;
    document.querySelector('.emote-pop')?.remove();
    const el = h('div.emote-pop', { style: `--secs:${e.seconds}s`, 'aria-hidden': 'true' }, e.emoji);
    el.addEventListener('animationend', () => el.remove());
    $('hud').append(el);
  }

  /**
   * G opens the emote wheel (hold it and point, or tap it and click); 1–6 play one straight away.
   * With the gun out they're its tricks instead.
   */
  function emoteKey(e: KeyboardEvent): boolean {
    if (e.code === 'KeyG') {
      if (!e.repeat) emoteWheel.press();
      return true;
    }
    if (e.code === 'Escape' && emoteWheel.isOpen) {
      emoteWheel.close();
      return true;
    }
    const n = /^(?:Digit|Numpad)([1-6])$/.exec(e.code);
    if (!n) return false;
    emoteWheel.close();
    // A held key doesn't machine-gun tricks: each press is one.
    if (!(sidearm.gunOut && e.repeat)) emoteOrTrick(Number(n[1]) - 1);
    return true;
  }

  function use(it: Interactable | null, key: AutomationKey, note = aimedNote, spot = aimedSpot) {
    if (!it) return;
    reach();
    interact(it, key, note, spot);
  }

  /** Keys while hanging a picture. Walking works as usual. */
  function hangingKey(code: string): boolean {
    switch (code) {
      case 'Escape':
      case 'KeyF':
        hanger.cancel();
        return true;
      case 'KeyE':
      case 'Enter':
        reach();
        hanger.place();
        return true;
      case 'BracketLeft':
      case 'Minus':
        hanger.resize(-1);
        return true;
      case 'BracketRight':
      case 'Equal':
        hanger.resize(1);
        return true;
    }
    return false;
  }

  /**
   * Set when closing the last window may not have given you the mouse back, so the next key you press
   * takes it instead (a key counts for the browser, where the Esc that closed the window doesn't).
   */
  let relookOnKey = false;
  /** Whether the last thing you pressed was a mouse button rather than a key (see backToGame). Captured, before a window acts on it. */
  let pressedMouse = false;
  function mountControls() {
    window.addEventListener('pointerdown', () => (pressedMouse = true), true);
    window.addEventListener('keydown', () => (pressedMouse = false), true);
    onModalChange((open) => {
      player.enabled = !open;
      player.clearKeys();
      // Reading off the bookshelf: an open book in your hands, and your character's.
      const reading = readingNow();
      me.read(reading);
      hands.read(reading);
      // Opening something on an errand is stopping there.
      if (open && navigation.walking && !host.trip) stopWalking();
      if (open) {
        emoteWheel.close();
        // A phone has no mouse to take back afterwards.
        if (finePointer) player.yieldMouse();
        else player.unlock();
        $('hint').classList.add('hidden');
      } else {
        // A tick later, so closing one window to open the next (Settings → character) doesn't grab the mouse in between.
        setTimeout(backToGame, 0);
      }
      hintKey = '';
    });
    document.addEventListener('pointerlockchange', () => {
      if (player.locked) relookOnKey = false;
    });
  }

  /** Once the last window is closed, the game has the keyboard again and the mouse. */
  function backToGame() {
    if (modalOpen()) return;
    if (!isTyping()) canvas.focus({ preventScroll: true });
    if (!player.canLock || player.hasMouse) return;
    // The browser lets a page re-capture the mouse it let go of itself (see yieldMouse), even on Esc
    // (which it doesn't count as a click or key), and any time after a click, like one on ✕. When it
    // won't (nothing of yours opened the window, or a stricter browser), the next key you press does.
    // Closed with a click (Send home, ✕), the view waits for the hand that clicked to come to rest.
    player.lock(pressedMouse);
    relookOnKey = true;
  }

  // ---- Clicking the world: use what's under the crosshair ----------
  const raycaster = new THREE.Raycaster();
  const CROSSHAIR = new THREE.Vector2(0, 0);
  /** How close (meters from your eyes) you must be to use each kind of thing. */
  const REACH: Record<InteractKind, number> = {
    desk: 4.5,
    issues: 9,
    pulls: 9,
    actions: 9,
    ci: 9,
    whiteboard: 9,
    computers: 9,
    decor: 9,
    elevator: 4.5,
    gong: 3.5,
    jukebox: 4,
    seat: 3,
    ladder: 3,
    bookshelf: 4,
    // Up on its plinth, and on the screen over the table.
    orchestrator: 7,
    bot: 4,
  };
  const MAX_REACH = Math.max(...Object.values(REACH));
  /** What the ray through `ndc` lands on first, whether it is within reach (plus `slack` meters), and where it hit. */
  function aimedAt(ndc: THREE.Vector2, slack = 0): { it: Interactable; near: boolean; hit: THREE.Intersection } | null {
    const { roof, upTop } = navigation;
    raycaster.setFromCamera(ndc, camera);
    const prevFar = raycaster.far;
    raycaster.far = Math.min(prevFar, MAX_REACH + slack + 0.01);
    let hit: THREE.Intersection | null;
    try {
      hit = firstVisibleIntersection(raycaster, upTop && roof ? roof.pickables : [office.group]);
    } finally {
      raycaster.far = prevFar;
    }
    if (!hit) return null;
    let it: Interactable | undefined;
    let shown = true;
    for (let o: THREE.Object3D | null = hit.object; o; o = o.parent) {
      if (!o.visible) shown = false;
      it ??= o.userData.interact as Interactable | undefined;
    }
    if (!shown || !it) return null; // a wall, the floor… is in the way
    return { it, near: hit.point.distanceTo(camera.position) <= REACH[it.kind] + slack, hit };
  }

  /** The issue whose note on the issues board an aim lands on, or null (bare cork, the frame, anything else). */
  function noteUnder(aim: { it: Interactable; hit: THREE.Intersection } | null): GhIssue | null {
    if (aim?.it.kind !== 'issues' || aim.hit.object !== office.boardMeshes.issues || !aim.hit.uv) return null;
    const n = issuesTex.noteAt(aim.hit.uv);
    return n === undefined ? null : (store.issues.items.find((i) => i.number === n) ?? null);
  }

  /** The tab or Jira card on the issues board an aim lands on, or null. */
  function spotUnder(aim: { it: Interactable; hit: THREE.Intersection } | null): BoardSpot | null {
    if (aim?.it.kind !== 'issues' || aim.hit.object !== office.boardMeshes.issues || !aim.hit.uv) return null;
    return issuesTex.spotAt(aim.hit.uv) ?? null;
  }

  /** E on a tab or Jira card on the issues board: switch to the tab, or open the ticket. False for anything else. */
  function useSpot(spot: BoardSpot | null, key: AutomationKey): boolean {
    if (!spot || (key !== 'E' && key !== 'O')) return false;
    if (spot.kind === 'tab') {
      if (key !== 'E') return false;
      if (issuesTex.tab !== spot.tab) {
        issuesTex.setTab(spot.tab);
        renderIssuesBoard();
        sound.paper();
      }
      return true;
    }
    if (issuesTex.tab === 'linear') {
      const lt = store.linearBoard?.items.find((x) => x.identifier === spot.key);
      if (!lt) return false;
      openLinearTicket(lt, boardActions());
      return true;
    }
    const t = store.jiraBoard?.items.find((x) => x.key === spot.key);
    if (!t) return false;
    openTicket(t, boardActions());
    return true;
  }

  /** The run on the Pipelines board an aim lands on, or undefined. */
  function runUnder(aim: { it: Interactable; hit: THREE.Intersection } | null): number | undefined {
    if (aim?.it.kind !== 'actions' || aim.hit.object !== office.boardMeshes.actions || !aim.hit.uv) return undefined;
    return pipelinesTex.runAt(aim.hit.uv);
  }

  /** The note on the issues board under the crosshair, which E takes. */
  let aimedNote: GhIssue | null = null;
  /** The run on the Pipelines board under the crosshair, which E opens. */
  let aimedRun: number | undefined;
  /** The tab or Jira card on the issues board under the crosshair. */
  let aimedSpot: BoardSpot | null = null;

  player.onPress = () => {
    if (modalOpen() || emoteWheel.isOpen || !sidearm.gunOut) return false;
    shotCharge.begin(performance.now());
    renderWake();
    return true;
  };
  player.onRelease = () => {
    const shot = shotCharge.release(performance.now());
    clearChargeFeedback();
    if (!shot || !sidearm.gunOut || modalOpen() || emoteWheel.isOpen) return cancelShotCharge();
    fireGun(shot.superShot);
  };
  player.onCancelPress = cancelShotCharge;

  player.onClick = () => {
    if (modalOpen()) return;
    if (emoteWheel.isOpen) return emoteWheel.click();
    // Armed primary input fires on release instead.
    if (sidearm.gunOut) return;
    if (hanger.active) {
      reach();
      hanger.place();
      return;
    }
    // Reach out even at nothing, like poking the air.
    reach();
    if (target) interact(target, 'E');
  };

  /** Resolve the new frame's target before updating the hints and board hover state. */
  function updateTarget() {
    aimedNote = null;
    aimedSpot = null;
    aimedRun = undefined;
    if (modalOpen() || hanger.active || climber.active) target = null;
    else {
      const aim = aimedAt(CROSSHAIR);
      target = aim?.near ? aim.it : mySeat();
      if (aim?.near) {
        aimedNote = noteUnder(aim);
        aimedSpot = spotUnder(aim);
        aimedRun = runUnder(aim);
      }
    }
    focusTeam(target);
    issuesTex.lift(aimedNote?.number ?? null);
    issuesTex.hover(aimedSpot);
    pipelinesTex.hover(aimedRun ?? null);
    renderHint();
    renderCrosshair();
  }

  return {
    get carrying() {
      return carrying;
    },
    get target() {
      return target;
    },
    get relookOnKey() {
      return relookOnKey;
    },
    get gongStruckAt() {
      return gongStruckAt;
    },
    invalidateHint: () => {
      hintKey = 'stale';
    },
    standUp,
    setCarrying,
    pickUp,
    putBack,
    mySeat,
    pickTarget,
    reach,
    use,
    updateTarget,
    mountControls,
    hangingKey,
    emoteKey,
    emote,
    emoteWheel,
    raycaster,
    crosshair: CROSSHAIR,
    runUnder,
    openPane,
    gongRang,
    burstOver,
    danceParty,
    ceilingOver,
    confettiDensity: CONFETTI_DENSITY,
    floorArea,
  };
}
