import * as THREE from 'three';
import type { EmoteId } from '../../shared/emotes';
import { JUKEBOX } from '../../shared/layout';
import type { ConcertDriver, ConcertPhase, Steering } from '../concert-automation';
import { STEP, type PlayerController } from '../player';
import { modalOpen, toast } from '../ui/dom';
import { download, type HintId, pauseMenu, stageHud, type ConcertId, type Programme, type StageHud } from '../ui/concert';
import { doors, handBack } from '../ui/concert-ticket';
import { readStorage, writeStorage } from '../ui/kit';
import type { Given, Sound } from '../world/concert/act';
import type { Input } from '../world/concert/body';
import type { Show } from '../world/concert/director';
import { air, heard, whence } from '../world/concert/heard';
import { bearing, PARTY } from '../world/concert/owner';
import { promptText, samePrompt } from '../world/concert/prompt';
import type { Footing } from '../world/concert/venue';
import { canStand, type Checked, SAME_SPOT } from './cloakroom';
import { pictureTime } from './concert-clock';
import { frontOfHouse, type FrontHost } from './concert-front';
import { answers, Hints, Prompts, READ } from './concert-hints';
import { memories, Tally } from './concert-tally';
import type { FrameLoopHost } from './frame-loop';

export type ConcertHost = FrontHost & {
  /** What the show is built with. Read when the doors open, so it has whoever works here now. */
  stage(): Omit<Given, 'sound'>;
  player: PlayerController;
  /** The office's own camera. A place in the live office moves it. */
  camera: THREE.PerspectiveCamera;
  /** Whether the owner is on their feet or in a chair in the office, with nowhere to be. */
  free(): boolean;
  /** Frees their hands and gets them out of their chair, until the show hands them back. */
  checkIn(): Checked;
  setAudio(audio: HTMLAudioElement | null): void;
  /** Something they do that can be heard over the song. */
  sound(kind: Sound, strength?: number, footing?: Footing, from?: { pan: number; far: number }): void;
  /** Makes what a show is going to be heard with, while it is being built. */
  tune(id: ConcertId, signal: AbortSignal): Promise<void>;
  /** Shuts up everything `sound` started, tails and all. */
  hush(): void;
  /** How much is between them and what they hear, 0 to 1. */
  muffle(much: number): void;
  /** The air going past them, 0 to 1, and which ear is into it. */
  wind(rush: number, from: number): void;
  /** Leaves something of the show in the office. */
  keepsake(id: ConcertId): void;
  renderWake(): void;
  /** A show started or stopped. */
  changed(id: ConcertId | null, ended?: boolean): void;
  /** Capture the office's graphics once per ticket, not once per frame. */
  saveGraphics(): (entered: boolean) => void;
  stopDoors(): void;
  report(error: unknown, where: { show: ConcertId; place: string; time: number }): void;
  /** Questions and unread finishes, longest waiting first. */
  waiting(): readonly { id: string; name: string; status: 'needs_input' | 'done'; waitingSince?: number }[];
  /** Opens the terminal of a worker. The show holds still behind it. */
  answer(id: string): void;
  /** Milliseconds the graphics card took for a whole frame lately, or null while nobody knows. */
  gpuMs(): number | null;
};

const OFFICE_FOV = 55;
const PARKED = () => undefined;
/** Seconds the office's own camera takes to settle where the show left the owner's eyes. */
const LANDS = 0.6;

/** Metres from the jukebox within which its lamps are worth every frame. */
const SEEN = 9;
/** Seconds into the song before anybody is told what they could do. */
const SETTLED = 5;
/** Seconds somebody has to stay for their ticket to be worth handing back, and how long they are home before it is. */
const STAYED = 20;
const HANDED = 1100;
const KNOWN = 'droid-office.concert-hints';

/** A show on its way. `waiting` once it is ready and the owner is not. `beat` is one of its own, in seconds. */
type Opening = { programme: Programme; controller: AbortController; waiting: boolean; ticket: ReturnType<typeof doors>; beat: number; restore(entered: boolean): void; place: string; time: number };
type Live = {
  programme: Programme;
  show: Show;
  audio: HTMLAudioElement;
  hud: StageHud;
  setList: readonly { id: string; title: string; at: number }[];
  clock: { currentTime: number };
  checked: Checked;
  pitch: number;
  ticket: Opening['ticket'];
  restore: Opening['restore'];
  walked: boolean;
  menu: { close(): void } | null;
  locked: boolean;
  /** The browser wants a click before it plays anything. */
  blocked: boolean;
  /** On the way back to the office, and whether the song had come to its end. */
  leaving: { ended: boolean; volume: number } | null;
  /** The number on their ticket. */
  number: number;
  tally: Tally;
  hints: Hints;
  prompts: Prompts;
  release(): void;
};

/** Runs a concert in the office: builds it while the owner works, then takes their body into it and brings it back. */
export function createConcert(host: ConcertHost) {
  const { player, camera } = host;
  let opening: Opening | null = null;
  let live: Live | null = null;
  /** The last build, until it has let go of everything. One that is called off only stops at its next breath. */
  let clearing: Promise<void> = Promise.resolve();
  let presses = 0;
  let steering: Steering | null = null;
  const front = frontOfHouse(host);
  let waved = false;
  /** What is left between where the show had the owner's eyes and where the office has them. */
  const landing = { from: new THREE.Vector3(), fov: 0, left: 0 };

  async function build(mine: Opening, soft: boolean, clock: { currentTime: number }, onProgress: (done: number, of: number) => void) {
    const { id } = mine.programme;
    const { signal } = mine.controller;
    const [{ prepareShow, RUNNING_ORDER }, { timeOfBar, timeOfBeat }] = await (id === 'bliss'
      ? Promise.all([import('../world/bliss/show'), import('../world/bliss/score')])
      : Promise.all([import('../world/whitepill/show'), import('../world/whitepill/score')]));
    signal.throwIfAborted();
    mine.beat = timeOfBeat(1) - timeOfBeat(0);
    // Nothing is heard of the rehearsal, whatever a place does in it.
    const sound: Given['sound'] = (kind, strength, at) => {
      if (!live || live.leaving || (live.show.lingers ? document.hidden || modalOpen() : live.audio.paused)) return;
      const { body } = live.show;
      host.sound(kind, strength, body.footing, at && whence(body, at));
    };
    const show = await prepareShow({ ...host.stage(), sound }, clock, {
      soft,
      signal,
      onProgress,
      onFailure(place, time) {
        mine.place = place;
        mine.time = time;
      },
    });
    return { show, setList: RUNNING_ORDER.filter(({ title }) => title).map(({ id, title, from }) => ({ id, title, at: Math.max(0, timeOfBar(from)) })) };
  }

  async function open(programme: Programme, soft: boolean) {
    const { title } = programme;
    if (opening || live) return void toast(opening?.programme.title === title ? `${title} is already on its way` : `One show at a time. ${(opening ?? live)?.programme.title} is first.`);
    const before = clearing;
    clearing = sell(programme, soft, before);
    await clearing;
  }
  /** They changed their mind. The room is theirs again at once, whatever the build still has to put away. */
  function callOff() {
    if (!opening) return;
    opening.controller.abort();
    opening.ticket.remove();
    opening = null;
    front.shut();
  }

  async function sell(programme: Programme, soft: boolean, before: Promise<void>) {
    const controller = new AbortController();
    const { signal } = controller;
    const friends = host.stage().workers.slice(0, PARTY);
    const ticket = doors(
      programme,
      friends.map(({ name }) => name),
      () => callOff(),
    );
    const mine: Opening = { programme, controller, waiting: false, ticket, beat: 0.46, restore: host.saveGraphics(), place: 'building', time: 0 };
    opening = mine;
    const audio = new Audio();
    audio.preload = 'auto';
    let url = '';
    let show: Show | undefined;
    let building: ReturnType<typeof build> | undefined;
    const release = () => {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      URL.revokeObjectURL(url);
      show?.dispose();
    };
    try {
      front.feed(performance.now());
      await before;
      signal.throwIfAborted();
      const clock = { currentTime: 0 };
      const progress = (done: number, of: number) => {
        if (signal.aborted) return;
        ticket.stage(done, of);
        if (host.free()) front.feed(performance.now());
      };
      building = build(mine, soft, clock, progress).then((built) => {
        show = built.show;
        return built;
      });
      // Nobody waits for a whole show to be built round a recording that turns out not to play.
      const recorded = download(programme.recording, signal, ticket.sound).then((blob) => {
        signal.throwIfAborted();
        return new Promise((resolve, reject) => {
          audio.addEventListener('loadedmetadata', resolve, { once: true });
          audio.addEventListener('error', () => reject(audio.error), { once: true });
          audio.src = url = URL.createObjectURL(blob);
        });
      });
      const [{ setList }, , captions] = await Promise.all([building, recorded, programme.captions?.(soft), host.tune(programme.id, signal)]);
      // They may be in a terminal, or on the roof. The band waits.
      if (!host.free()) ticket.say('Ready when you are back in the room');
      while (!host.free()) {
        mine.waiting = true;
        await new Promise((resolve) => setTimeout(resolve, 200));
        signal.throwIfAborted();
      }
      signal.throwIfAborted();
      ticket.punch();
      front.open();
      begin(mine, show!, audio, stageHud(programme, captions), setList, clock, release);
    } catch (error) {
      const entered = live?.audio === audio;
      if (opening === mine) fail(error);
      if (entered) return;
      // The build only stops at its next breath. Until then whoever is next in line has to wait.
      await building?.catch(() => undefined);
      release();
      return;
    }
    opening = null;
  }

  function begin({ programme, ticket, restore }: Opening, show: Show, audio: HTMLAudioElement, hud: StageHud, setList: Live['setList'], clock: Live['clock'], release: () => void) {
    const eyes = camera.position.clone();
    const { onClick, onPress, rig, lookPitch: pitch } = player;
    const checked = host.checkIn();
    live = {
      programme,
      restore,
      ticket,
      pitch,
      show,
      audio,
      hud,
      setList,
      clock,
      checked,
      walked: false,
      menu: null,
      locked: player.locked,
      blocked: false,
      leaving: null,
      number: ticket.number,
      tally: new Tally(),
      hints: new Hints(new Set(readStorage<HintId[]>(KNOWN, [])), (known) => writeStorage(KNOWN, known)),
      prompts: new Prompts(),
      release() {
        document.removeEventListener('visibilitychange', hidden);
        window.removeEventListener('blur', pause);
        player.rig = rig;
        player.onPress = onPress;
        player.onClick = onClick;
        hud.remove();
        release();
      },
    };
    player.rig = PARKED;
    player.onPress = null;
    player.onClick = () => void presses++;
    presses = 0;
    steering = null;
    known.clear();
    for (const { id, status, waitingSince } of host.waiting()) known.set(id, { status, waitingSince });
    clock.currentTime = show.opens;
    show.enter(checked, eyes);
    audio.addEventListener('ended', () => live?.audio === audio && leave(true));
    audio.addEventListener('error', () => {
      if (live?.audio === audio && !live.leaving) fail(audio.error);
    });
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('blur', pause);
    host.setAudio(audio);
    host.changed(programme.id);
    host.renderWake();
  }

  /** A partial step cannot be replayed safely. Never ask the broken place to carry the owner home. */
  function fail(error: unknown) {
    const on = live;
    const current = on ?? opening;
    if (!current) return;
    const { programme, restore, ticket } = current;
    const where = { show: programme.id, place: 'show' in current ? current.show.here.slot.id : current.place, time: 'clock' in current ? current.clock.currentTime : current.time };
    live = null;
    opening?.controller.abort();
    opening = null;
    console.error('concert', where, error);
    ticket.remove();
    front.shut();
    host.stopDoors();
    restore(!!on);
    if (on) {
      landing.left = 0;
      waved = false;
      on.menu?.close();
      player.clearKeys();
      on.checked.back(on.checked.at, on.checked.yaw, on.pitch);
      camera.fov = OFFICE_FOV;
      camera.updateProjectionMatrix();
      player.updateCamera();
      host.hush();
      host.setAudio(null);
      host.changed(null);
      on.release();
    }
    host.renderWake();
    toast(`${programme.title} ${on ? 'stopped' : 'couldn’t start'}, but you can try again at the jukebox.`, 'warn');
    host.report(error, where);
  }

  /** Back to the day job. The office opens up around them where they were, or where they stand if they are in it. */
  function leave(ended: boolean) {
    if (!live || live.leaving) return;
    const { show, checked, audio, hud } = live;
    const { body } = show;
    const stood = body.pos.clone();
    if (!body.grounded) stood.y = player.groundBelow(stood.x, stood.z, stood.y + STEP);
    // The last ride can be inside the real office. Leaving it early is not choosing to stay where it put them.
    const finished = ended || show.lingers;
    const stay = inOffice(show) && (finished || live.walked || stood.distanceTo(checked.at) < SAME_SPOT) && Math.abs(body.size - 1) < 0.1 && canStand(player, stood);
    host.hush();
    live.prompts.clear();
    // It is part of the office the show opens on to.
    if (ended) host.keepsake(live.programme.id);
    show.exit(stay ? null : checked, ended);
    // The recording can finish before the owner is done playing. Keep the pause menu and worker calls live.
    if (show.lingers) hud.encore(true);
    else {
      live.leaving = { ended: finished, volume: audio.volume };
      hud.leave();
      front.leave(!stay);
    }
    host.renderWake();
  }
  function arrived() {
    if (!live) return;
    const { show, programme, checked, release, tally, number, leaving } = live;
    const { body } = show;
    const friends = show.friends.flatMap(({ name }) => name ?? []);
    show.see(camera);
    live = null;
    checked.back(body.pos, body.yaw, body.pitch);
    landing.from.copy(camera.position);
    landing.fov = camera.fov - OFFICE_FOV;
    landing.left = LANDS;
    release();
    player.updateCamera();
    landing.from.sub(camera.position);
    host.setAudio(null);
    host.wind(0, 0);
    if (tally.outing.time > STAYED)
      setTimeout(() => {
        handBack(programme, number, memories(tally.outing, friends, programme.threw));
        host.doorCue('tear');
      }, HANDED);
    host.changed(null, leaving?.ended ?? show.lingers);
    host.renderWake();
  }
  function land(dt: number) {
    if (landing.left <= 0) return;
    landing.left = Math.max(0, landing.left - dt);
    const k = THREE.MathUtils.smoothstep(landing.left / LANDS, 0, 1);
    camera.position.addScaledVector(landing.from, k);
    camera.fov = OFFICE_FOV + landing.fov * k;
    camera.updateProjectionMatrix();
    host.renderWake();
  }

  const inOffice = (show: Show) => show.here.act.scene === host.stage().office?.scene;
  const hidden = () => document.hidden && pause();

  function pause() {
    if (!live || live.leaving) return;
    const here = live;
    // Nothing draws in a hidden tab, so nothing would get round to it.
    here.audio.pause();
    host.hush();
    if (here.menu || modalOpen()) return;
    here.menu = pauseMenu({
      title: here.programme.title,
      blocked: here.blocked,
      at: here.audio.currentTime,
      setList: here.setList,
      hud: here.hud,
      jump,
      leave: () => leave(false),
      closed: () => void (here.menu = null),
    });
  }

  /** Goes straight to a moment of the song, and to where its place starts them. */
  function seek(time: number) {
    if (!live || live.leaving) return;
    live.audio.currentTime = live.clock.currentTime = Math.min(time + 0.01, live.audio.duration - 0.1);
    if (live.show.lingers) live.hud.encore(false);
    live.show.appear();
    live.walked = false;
    host.hush();
    live.prompts.clear();
    host.renderWake();
  }
  /** By its number in the set list. */
  const jump = (index: number) => live?.setList[index] && seek(live.setList[index].at);

  /** The song plays exactly while nothing covers the show. Returns the seconds of it that went by. */
  function follow(on: Live, dt: number): number {
    const { audio, clock, leaving } = on;
    if (leaving) {
      // It goes on until it has shrunk past their ears.
      audio.volume = leaving.volume * (1 - THREE.MathUtils.smoothstep(on.show.left, 0.18, 0.6));
      if (!leaving.ended) clock.currentTime += dt;
      return dt;
    }
    const covered = document.hidden || modalOpen();
    if (on.show.lingers) {
      if (covered) return 0;
      clock.currentTime += dt;
      return dt;
    }
    if (clock.currentTime < 0 && !covered) {
      clock.currentTime = Math.min(0, clock.currentTime + dt);
      return dt;
    }
    if (covered !== audio.paused && !audio.ended) {
      if (covered) void (audio.pause(), host.hush());
      else
        void audio.play().then(
          () => void (on.blocked = false),
          (error: Error) => {
            // Some browsers want one more click before they make a sound.
            if (error.name !== 'NotAllowedError' || live !== on) return;
            on.blocked = true;
            pause();
          },
        );
    }
    if (covered || audio.paused || audio.seeking) return 0;
    const before = clock.currentTime;
    clock.currentTime = pictureTime(before, audio.currentTime, dt, audio.playbackRate);
    // Move the body by the same interval as the ground it stands on.
    return Math.max(0, clock.currentTime - before);
  }

  /** Only new calls get the quiet line. A worker already waiting can finish or ask again between looks. */
  const known = new Map<string, { status: string; waitingSince?: number }>();
  function calls() {
    const waiting = host.waiting();
    for (const [id, was] of known) if (!waiting.some((w) => w.id === id && w.status === was.status && w.waitingSince === was.waitingSince)) known.delete(id);
    const fresh = waiting.filter(({ id }) => !known.has(id));
    const questions = fresh.filter((w) => w.status === 'needs_input');
    return questions.length ? questions : fresh;
  }
  let looked = 0;
  function watch(hud: StageHud) {
    const now = performance.now();
    if (now - looked < 500) return;
    looked = now;
    const waiting = calls();
    hud.wanted(
      waiting.map(({ name }) => name),
      waiting[0]?.status === 'done',
    );
  }

  const phase = (): ConcertPhase => {
    if (!live) return opening ? (opening.waiting ? 'waiting' : 'building') : 'off';
    if (live.leaving) return 'leaving';
    if (modalOpen()) return 'paused';
    return live.clock.currentTime < 0 ? 'opening' : 'playing';
  };
  const sight = new THREE.Vector3();
  /** The show in the hands of a script. */
  const driver = (programmes: Record<ConcertId, () => Programme>): ConcertDriver => ({
    state() {
      const on = live;
      const { body, here, ahead } = on?.show ?? {};
      return {
        show: (on ?? opening)?.programme.id ?? null,
        phase: phase(),
        blocked: !!on?.blocked,
        time: on ? on.clock.currentTime : null,
        place: here ? { id: here.slot.id, title: here.slot.title } : null,
        prompt: promptText(on?.prompts.showing ?? null),
        owner: body ? { x: body.pos.x, y: body.pos.y, z: body.pos.z, yaw: body.yaw, pitch: body.pitch, size: body.size, speed: body.velocity.length(), mode: body.mode, grounded: body.grounded, riding: body.riding } : null,
        seam: ahead ?? null,
        gpuMs: on ? host.gpuMs() : null,
        places: on ? on.setList.map((place) => ({ ...place })) : [],
      };
    },
    open: (id, soft) => open(programmes[id](), soft),
    seek,
    steer: (next) => void (steering = next),
    focus() {
      if (!live) return { yaw: player.camYaw, pitch: player.lookPitch };
      const { here, cue } = live.show;
      here.act.focus(cue, sight, here.owner);
      const eyes = here.owner.eye;
      return { yaw: bearing(eyes, sight), pitch: Math.atan2(sight.y - eyes.y, Math.hypot(sight.x - eyes.x, sight.z - eyes.z)) };
    },
    look({ yaw, pitch }) {
      player.camYaw = yaw;
      player.lookPitch = THREE.MathUtils.clamp(pitch, -1.45, 1.45);
      host.renderWake();
    },
    press: () => void presses++,
    pause,
    resume: () => live?.menu?.close(),
    leave: quit,
  });

  function quit() {
    if (opening) callOff();
    else leave(false);
  }

  /** Whether the jukebox is doing something they could be watching. */
  const lit = () => !!opening && Math.hypot(player.pos.x - JUKEBOX.x, player.pos.z - JUKEBOX.z) < SEEN && host.free();
  let glowing = false;
  /** Around a show, and between them. */
  function idle(dt: number) {
    if (opening) front.building(opening.programme.title, opening.ticket.ready, opening.waiting, opening.beat, dt);
    glowing = front.rest(dt);
    land(dt);
  }
  /** What they have found out, and what they could still be told. */
  function learn({ show, hints, prompts, clock, leaving }: Live, dt: number) {
    const { body } = show;
    const did: HintId[] = [];
    const afoot = body.mode === 'walk' && body.grounded && !body.riding;
    const flying = body.mode === 'fly' && body.flying && !body.riding;
    if (afoot && body.moving) did.push('move');
    if (body.running && afoot) did.push('run');
    if (body.cues.some(({ kind }) => kind === 'jump')) did.push('jump');
    if (flying && (input.jump || input.down)) did.push('fly');
    if (show.doing.did?.kind === 'throw') did.push('throw');
    if (waved) did.push('emote');
    waved = false;
    const busy = !!leaving || !!prompts.showing || clock.currentTime < SETTLED || show.here.act.hints === false;
    return hints.step({ afoot, moving: body.moving, flying, busy, did }, dt);
  }

  const input: Input = { ahead: 0, right: 0, run: false, jump: false, down: false, yaw: 0, pitch: 0 };
  return {
    open,
    contextLost() {
      if (live || opening) fail(new Error('WebGL context lost'));
    },
    /** The GPU query also covers the hands and the final composite, outside show.draw. */
    frame(draw: FrameLoopHost['drawFrame']): FrameLoopHost['drawFrame'] {
      return (dt, t, frame) => {
        try {
          draw(dt, t, frame);
        } catch (error) {
          if (!live && !opening) throw error;
          fail(error);
        }
      };
    },
    get live() {
      return !!live;
    },
    get opening() {
      return !!opening;
    },
    /** What the next frames have to live with: what the last ones cost the graphics card, and when two places are next in one frame. */
    get load() {
      return { gpuMs: host.gpuMs(), seam: live?.show.ahead ?? null };
    },
    get title() {
      return live?.programme.title;
    },
    get show() {
      return live?.show;
    },
    moving: () => (!!live && (!live.audio.paused || !modalOpen())) || landing.left > 0 || glowing || lit(),
    pause,
    leave: quit,
    driver,
    /** Goes straight to a place, by its number in the set list. */
    jump,
    /** One of the office's emotes. */
    emoted(id: EmoteId) {
      if (!live) return;
      waved = true;
      live.tally.emote();
      live.show.emote(id);
    },
    /** Runs after the player took their input for the frame, and before anything reads the camera. */
    step(dt: number) {
      if (!live) return idle(dt);
      const { show, clock, audio, hud, programme, setList, tally, prompts } = live;
      // Esc gives the pointer back without the page hearing the key.
      if (live.locked && !player.locked) pause();
      live.locked = player.locked;
      const went = Math.min(follow(live, dt), 0.1);
      input.ahead = steering?.ahead ?? Number(player.holding('KeyW')) - Number(player.holding('KeyS'));
      input.right = steering?.right ?? Number(player.holding('KeyD')) - Number(player.holding('KeyA'));
      input.run = steering?.run ?? player.holding('ShiftLeft', 'ShiftRight');
      input.jump = steering?.jump ?? player.holding('Space');
      input.down = steering?.down ?? player.holding('KeyC');
      input.yaw = player.camYaw;
      input.pitch = player.lookPitch;
      show.step(went, input, presses);
      const here = inOffice(show);
      if (!here) live.walked = false;
      else if (went && show.body.moving && !show.body.riding) live.walked = true;
      presses = 0;
      if (!went || live.leaving) host.wind(0, 0);
      else {
        host.muffle(show.here.act.venue(show.cue, show.here.owner).muffled ?? 0);
        const { rush, from } = air(show.body);
        host.wind(rush, from);
        for (const { kind, strength } of heard(show.body)) host.sound(kind, strength, show.body.footing);
      }
      player.camYaw = show.body.yaw;
      const n = setList.findIndex(({ id }) => id === show.here.slot.id);
      if (clock.currentTime > 0 && !live.leaving) tally.step(show.body, show.here.slot.id, show.doing.did, went);
      if (live.leaving || show.lingers) front.homeward(programme.title, show.left);
      else front.counting(programme.title, show.cue.beat);
      const prompt = prompts.step(
        show.prompt,
        () => clock.currentTime + READ <= audio.duration && show.asksFor(READ),
        (shown) => answers(shown, input, samePrompt(shown, show.answered)),
        went,
      );
      hud.update(clock.currentTime, { title: show.here.slot.title, n: n + 1, of: setList.length }, prompt, learn(live, went));
      watch(hud);
      if (show.left >= 1) return arrived();
      if (!here) return;
      show.see(camera);
      camera.updateProjectionMatrix();
    },
    draw: (percent?: number) => live?.show.draw(percent),
    /** Whether a key was the show's to answer. Emotes stay the office's. */
    key(event: KeyboardEvent): boolean {
      if (!live) return false;
      if (event.code === 'Escape') pause();
      else if (event.code === 'KeyL' && !event.repeat) live.hud.toggleWords();
      else if (event.code === 'KeyN' && !event.repeat && !live.leaving) {
        const next = calls()[0] ?? host.waiting().find((w) => w.status === 'needs_input');
        if (next) host.answer(next.id);
      } else return false;
      return true;
    },
  };
}
export type ConcertRuntime = ReturnType<typeof createConcert>;
