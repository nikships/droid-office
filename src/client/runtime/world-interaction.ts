import * as THREE from 'three';
import { SEATING_BY_ID } from '../../shared/layout';
import { orchestratorAwake } from '../mission-office';
import type { CarriedIssue, GhIssue, GongWhy } from '../../shared/protocol';
import { isAsleep, isBusy } from '../../shared/status';
import { isTyping } from '../player';
import type { Interactable } from '../world/office';
import type { BoardSpot } from '../world/board-layout';
import { stopOrchestrator } from '../ui/orchestrator';
import { $, closeAllModals, modalOpen, onModalChange, readingNow, toast } from '../ui/dom';
import { openOfficeShell } from '../ui/terminal';
import { worktreePref } from '../ui/prompt';
import { issuePrompt, openBoard } from '../ui/boards';
import { openTicket } from '../ui/jira';
import { openLinearTicket } from '../ui/linear';
import { openIssue } from '../ui/pull';
import { rememberedChoice } from '../ui/models';
import { openWhiteboard } from '../ui/whiteboard';
import type { AutomationKey } from '../automation';
import type { Hint, WorldInteractionHost } from './world-interaction/types';
import { aimedAt, cantTakeCard, CROSSHAIR, freePlace, noteUnder, pickProximityTarget, runUnder as runUnderAim, spotUnder } from './world-interaction/targeting';
import { carryHint, climbHint, gunHint, hangHint, hintFor } from './world-interaction/hints';
import { burstOver as burstOverConfetti, ceilingOver, CONFETTI_DENSITY, floorArea, triggerDanceParty, triggerGongRang } from './world-interaction/celebration';
import { createEmoteControls } from './world-interaction/emotes';

export type { WorldInteractionHost } from './world-interaction/types';

/** Owns the player's in-world target, prompts and hand interactions. */
export function createWorldInteraction(host: WorldInteractionHost) {
  const { store, net, player, canvas, hands, me, confetti, sound, hanger, sidearm, navigation, showJukebox, renderWake } = host;
  const { climber, usable, grabLadder, stopWalking } = navigation;
  const { openShell, promptAtDesk, openWorkerTerminal, hireAtDesk, openWorkerChanges, resumeWorker, killWorker, pullRequestFor, showBot, showOrchestrator, openOrchestratorTerminal, boardActions, officeIsFull, hire } = host.workers;
  const { focusTeam } = host.workerScene;
  const { issuesTex, pipelinesTex, renderIssuesBoard } = host.wallBoards;
  const { showElevator, showComputers, showPipelines, showCi, showBookshelf } = host.windows;
  const { holsterGun, shotCharge, clearChargeFeedback, cancelShotCharge, fireGun } = sidearm;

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

  // ---- Sitting ----------------------------------------------------------------------------------------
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
    const place = freePlace(seat, player.pos);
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

  // ---- The gong & celebrations ----------------------------------------------------------------------
  let lastHit = 0;
  /** E at the gong. The office rings it for everyone on the floor, you included (see gongRang). */
  function hitGong() {
    const now = performance.now();
    if (now - lastHit < 500) return;
    lastHit = now;
    net.send({ t: 'gong' });
  }

  const burstOver = (deskId: string, n: number) => burstOverConfetti(confetti, deskId, n);
  const danceParty = () => triggerDanceParty(host);

  /** When the gong was last struck. The swing is part of the render pace (see render-pace.ts). */
  let gongStruckAt = 0;
  function gongRang(why: GongWhy, pr?: number) {
    gongStruckAt = performance.now();
    triggerGongRang(host, why, pr);
  }

  // ---- Interaction targeting & hint -----------------------------------------------------------------
  let target: Interactable | null = null;
  let hintKey = '';

  const pickTarget = () => pickProximityTarget(player.pos, usable);

  function applyHint(el: HTMLElement, hint: Hint, keyStr = hint.k) {
    if (keyStr === hintKey) return;
    hintKey = keyStr;
    el.replaceChildren(...hint.parts);
    el.classList.remove('hidden');
  }

  function renderHint() {
    const el = $('hint');
    if (hanger.active && !modalOpen()) return applyHint(el, hangHint(hanger));
    if (climber.active && !modalOpen()) {
      const hint = climbHint(navigation);
      if (hint) applyHint(el, hint);
      return;
    }
    if (sidearm.gunOut && !modalOpen()) return applyHint(el, gunHint(sidearm));
    if ((!target && !carrying) || modalOpen()) {
      // Still up after a redraw was asked for (hintKey cleared) just as you walked away from it, too.
      if (hintKey || !el.classList.contains('hidden')) {
        el.classList.add('hidden');
        hintKey = '';
      }
      return;
    }
    const ctx = { host, aimedNote, aimedSpot, aimedRun };
    const hint = carrying ? carryHint(carrying, target, ctx) : hintFor(target!, ctx);
    applyHint(el, hint, `${target?.kind}${target?.deskId ?? ''}|${carrying?.issue ?? ''}|${hint.k}`);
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

  // ---- Reaching out & emotes ------------------------------------------------------------------------
  /** Plays the reach on your hands and your character. */
  function reach() {
    hands.reach();
    me.reach();
  }

  const { emote, emoteWheel, emoteKey } = createEmoteControls(host);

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

  // ---- Clicking the world: use what's under the crosshair -------------------------------------------
  const raycaster = new THREE.Raycaster();
  const runUnder = (aim: { it: Interactable; hit: THREE.Intersection } | null) => runUnderAim(aim, host);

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
      const aim = aimedAt(raycaster, host, CROSSHAIR);
      target = aim?.near ? aim.it : mySeat();
      if (aim?.near) {
        aimedNote = noteUnder(aim, host);
        aimedSpot = spotUnder(aim, host);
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
