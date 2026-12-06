import { OFFICE_SHELL_ID } from '../../shared/office-shell';
import type { ServerMsg } from '../../shared/protocol';
import type { Net } from '../net';
import { removedFloorNotice, standSpot } from '../arrival';
import { type store, connectWhiteboard, lastFloor, lastSpot } from '../state';
import type { PlayerController } from '../player';
import type { OfficeSound } from '../sound';
import { $, toast } from '../ui/dom';
import { runCommand } from '../automation';
import { openTerminalFor, openTerminalStreams, routeTerminalMessage } from '../ui/terminal';
import { changesLogFor, openChangesFor, routeChangesMessage } from '../ui/changes';
import { routeWorktreeMessage } from '../ui/prompt';
import { routeJiraMessage } from '../ui/jira';
import { routePullMessage } from '../ui/pull';
import { routePipelinesMessage } from '../ui/pipelines';
import { restarting, showRestarting, showUpgraded } from '../ui/upgrade';
import { routeElevatorMessage } from '../ui/elevator';
import { routeFolderMessage } from '../ui/folder-browser';
import { routeFloorMenuMessage } from '../ui/floormenu';
import { routeWhiteboardMessage } from '../ui/whiteboard';
import type { createWorkerScene } from './worker-scene';
import type { createFloorTravel } from './floor-travel';
import type { OfficeAutomation } from '../automation';
import type { createNavigation } from './navigation';
import type { createWorkerActions } from './worker-actions';
import type { createWorldInteraction } from './world-interaction';
import type { createHudDock } from './hud-dock';

export interface OfficeConnectionHost {
  net: Net;
  store: typeof store;
  sound: OfficeSound;
  player: PlayerController;
  floorTravel: ReturnType<typeof createFloorTravel>;
  navigation: Pick<ReturnType<typeof createNavigation>, 'upTop' | 'builtFloors' | 'syncStack' | 'placeAt' | 'placeInCar'>;
  workers: Pick<ReturnType<typeof createWorkerActions>, 'followWorkerLink' | 'openWorkerTerminal'>;
  workerScene: Pick<ReturnType<typeof createWorkerScene>, 'anyWorker' | 'workerViews' | 'departures' | 'casualties' | 'visitors' | 'shotWorkers' | 'sentHome'>;
  world: Pick<ReturnType<typeof createWorldInteraction>, 'carrying' | 'setCarrying' | 'gongRang'>;
  hud: Pick<ReturnType<typeof createHudDock>, 'renderProject' | 'refresh'>;
  automation(): OfficeAutomation;
  renderWake(): void;
}

/** Routes socket messages and owns the first welcome and reconnect state. */
export function mountOfficeConnection(host: OfficeConnectionHost) {
  const { net, store, sound, player, floorTravel, navigation, world, renderWake } = host;
  const { takenAway, setPlace, arrive, noticeWaiting } = floorTravel;
  const { builtFloors, syncStack, placeAt, placeInCar } = navigation;
  const { followWorkerLink, openWorkerTerminal } = host.workers;
  const { anyWorker, workerViews, departures, casualties, visitors, shotWorkers, sentHome } = host.workerScene;
  const { setCarrying, gongRang } = world;
  let firstWelcome = true;
  /** The server version this page was loaded with. */
  let bootVersion = '';
  let upgradePhase = '';

  connectWhiteboard((msg) => net.send(msg));
  net.onStatus((up) => {
    $('conn').classList.toggle('hidden', up);
    store.whiteboard.status(up);
  });
  /** WebSocket messages that only update DOM windows, RPC callbacks, or other floors' state, never the 3D scene. */
  const NO_SCENE_WAKE = new Set<ServerMsg['t']>([
    'term.data',
    'term.snapshot',
    'thread.snapshot',
    'thread.delta',
    'thread.live',
    'worker.rewound',
    'worker.daemon.context',
    'worker.daemon.compacted',
    'worker.daemon.rewind_info',
    'worker.daemon.rewound',
    'worker.daemon.mcp_list',
    'worker.daemon.mcp_tools',
    'worker.daemon.mcp_auth',
    'worker.daemon.skills_list',
    'worker.daemon.commands_list',
    'action.result',
    'pong',
    'building.worker',
    'building.remove',
    'building.pulls',
    'floor.branches',
    'floor.repos',
    'floor.folders',
    'floor.added',
    'projectsDir',
    'worker.worktree',
    'worktreeSetup',
    'changes',
    'changes.diff',
    'gh.merged',
    'gh.commented',
    'gh.closed',
    'gh.labeled',
    'pipelines.detail',
    'pipelines.done',
    'jira.setup',
    'factory.setup',
    'gemini',
    'gemini.setup',
    'whiteboard.pinged',
    'whiteboard.renderer',
    'toast',
    'upgrade',
    'leaveOnMerge',
    'subagents',
    'models.hidden',
    'workerLabels',
    'prompts',
    'setup',
  ]);

  // Decoded Kitty images arrive after the WebSocket handler, but still need a prompt draw.
  store.on('screens', (workerId) => {
    if (!navigation.upTop && workerId && (workerId === OFFICE_SHELL_ID || workerViews.has(workerId))) renderWake();
  });

  net.onMessage((msg) => {
    // The floor you asked to come back to (see Net.connect), to tell if the office put you somewhere else.
    const wasOn = msg.t === 'welcome' ? (store.floor ?? lastFloor()) : null;
    if (msg.t === 'welcome' || msg.t === 'floor.enter') {
      departures.clear();
      casualties.clear();
      visitors.clear();
    }
    if (msg.t === 'worker.remove') (msg.shot ? shotWorkers : sentHome).add(msg.workerId);
    store.apply(msg);
    sentHome.clear();
    shotWorkers.clear();
    routeTerminalMessage(msg);
    routeChangesMessage(msg);
    routePullMessage(msg);
    routePipelinesMessage(msg);
    routeJiraMessage(msg);
    routeElevatorMessage(msg);
    routeFolderMessage(msg);
    routeFloorMenuMessage(msg);
    routeWhiteboardMessage(msg);
    switch (msg.t) {
      case 'worker.open':
        openWorkerTerminal(msg.workerId);
        break;
      case 'welcome': {
        // A few pings, to line this page's clock up with the office's for the jukebox.
        for (let i = 0; i < 5; i++) setTimeout(() => net.send({ t: 'ping', at: performance.now() }), 200 + i * 500);
        if (firstWelcome) {
          firstWelcome = false;
          // Where the office put you: back in the spot you left (if there's still room there), or in the elevator car.
          setPlace();
          syncStack();
          const spot = standSpot(
            msg.arrival,
            (x, y, z) => player.blockedAt(x, z, y),
            builtFloors().findIndex((f) => f.id === msg.arrival.floor),
          );
          if (spot) {
            placeAt(spot);
            arrive('back');
          } else {
            placeInCar(msg.arrival.at);
            arrive();
          }
          const notice = removedFloorNotice(msg.arrival, wasOn, lastSpot(), store.floor);
          if (notice) toast(notice, 'warn');
        } else if (store.floor && store.floor !== wasOn) {
          // Back after the office restarted, but not on your floor: it went while the office was down.
          takenAway();
          if (world.carrying) setCarrying(null);
          arrive();
          const notice = removedFloorNotice(msg.arrival, wasOn, lastSpot(), store.floor);
          if (notice) toast(notice, 'warn');
        } else if (!store.floor) arrive();
        // After a reconnect the server has forgotten which terminal we had open.
        const openId = openTerminalFor();
        const following = changesLogFor();
        if (openId === OFFICE_SHELL_ID) net.send({ t: 'shell.attach' });
        else if (openId && store.worker(openId)) {
          const stream = openTerminalStreams() || following === openId;
          net.send({ t: 'worker.attach', workerId: openId, ...(stream ? {} : { stream: false }) });
        }
        const watching = openChangesFor();
        if (watching && store.workers.has(watching.workerId)) net.send({ t: 'changes.watch', ...watching });
        if (following && following !== openId && store.workers.has(following)) net.send({ t: 'worker.attach', workerId: following });
        host.hud.renderProject();
        host.hud.refresh();
        // Back from a restart on another version: this page's code is stale, so load the new one.
        if (!bootVersion) bootVersion = msg.version;
        else if (msg.version !== bootVersion || restarting()) showUpgraded(msg.upgrade);
        upgradePhase = msg.upgrade.phase;
        followWorkerLink();
        break;
      }
      case 'floor.enter':
        // A trip of yours keeps the shell window: it is this floor's shell now. Being taken away closes it.
        if (floorTravel.trip && openTerminalFor() === OFFICE_SHELL_ID) net.send({ t: 'shell.attach' });
        // Not a trip of yours: the floor you were on was taken off the building, and the elevator took you away.
        if (!floorTravel.trip) takenAway();
        if (floorTravel.trip?.how === 'switch' && msg.arrival.at) {
          const at = msg.arrival.at;
          player.pos.set(at.x, at.y, at.z);
          player.vy = 0;
        }
        // The card belongs to the board downstairs (or up): the office already put it back there.
        if (world.carrying) {
          toast(`📌 #${world.carrying.issue} stayed behind on the other floor's board`);
          setCarrying(null);
        }
        arrive();
        followWorkerLink();
        break;
      case 'floors':
        noticeWaiting();
        break;
      case 'worker.worktree':
        routeWorktreeMessage(msg);
        break;
      case 'toast': {
        if (msg.level === 'error') sound.ding('error');
        const el = toast(msg.text, msg.level);
        const id = msg.workerId;
        // About a worker on this floor or a building agent (a subagent hired, a report back): a click opens its terminal.
        if (id && anyWorker(id)) {
          el.classList.add('link');
          el.title = 'Open its terminal';
          el.addEventListener('click', () => openWorkerTerminal(id));
        }
        break;
      }
      case 'upgrade':
        if (msg.state.phase === 'restarting') showRestarting(msg.state, net);
        if (msg.state.phase === 'failed' && upgradePhase === 'building') {
          toast(`The upgrade failed, so the office stays on ${msg.state.current?.sha ?? 'this version'}`, 'error');
          sound.ding('error');
        }
        upgradePhase = msg.state.phase;
        break;
      case 'gong':
        gongRang(msg.why, msg.pr);
        break;
      case 'automation.run': {
        const { id } = msg;
        runCommand(host.automation(), msg.cmd, msg.args).then(
          (value) => net.send({ t: 'automation.result', id, ok: true, value }),
          (err: unknown) => net.send({ t: 'automation.result', id, ok: false, error: err instanceof Error ? err.message : String(err) }),
        );
        break;
      }
    }
    // The terminal canvas updates on its own. Everything that changes the 3D picture draws promptly.
    if (msg.t !== 'screen' && !NO_SCENE_WAKE.has(msg.t)) {
      renderWake();
    }
  });

  return {
    get firstWelcome() {
      return firstWelcome;
    },
    get hasWelcome() {
      return !!bootVersion;
    },
  };
}
