import * as THREE from 'three';
import type { PlayerController } from '../player';
import { modalOpen, toast } from '../ui/dom';
import { doors, download, pauseMenu, stageHud, type ConcertId, type Programme, type StageHud } from '../ui/concert';
import type { Host, Sound } from '../world/concert/act';
import type { Input } from '../world/concert/body';
import type { Show } from '../world/concert/director';
import { air, heard } from '../world/concert/heard';
import type { Footing } from '../world/concert/venue';
import { canStand, type Checked } from './cloakroom';

export type ConcertHost = {
  /** What the show is built with. Read when the doors open, so it has whoever works here now. */
  stage(): Omit<Host, 'sound'>;
  player: PlayerController;
  /** The office's own camera. A place in the live office moves it. */
  camera: THREE.PerspectiveCamera;
  /** Whether the owner is on their feet or in a chair in the office, with nowhere to be. */
  free(): boolean;
  /** Frees their hands and gets them out of their chair, until the show hands them back. */
  checkIn(): Checked;
  setAudio(audio: HTMLAudioElement | null): void;
  /** Something they do that can be heard over the song. */
  sound(kind: Sound, strength?: number, footing?: Footing): void;
  /** The air going past them, 0 to 1, and which ear is into it. */
  wind(rush: number, from: number): void;
  /** Leaves something of the show on the jukebox. */
  keepsake(id: ConcertId): void;
  renderWake(): void;
  /** A show started or stopped. */
  changed(): void;
  /** Workers who can't go on without an answer, longest first. */
  waiting(): readonly { id: string; name: string }[];
  /** Opens the terminal of a worker. The show holds still behind it. */
  answer(id: string): void;
  /** Milliseconds the graphics card took for a whole frame lately, or null while nobody knows. */
  gpuMs(): number | null;
};

/** The recording and the frame clock disagree by a few milliseconds all the time. Past this it is a real jump. */
const ADRIFT = 0.12;
const OFFICE_FOV = 55;
const PARKED = () => undefined;
/** Seconds the office's own camera takes to settle where the show left the owner's eyes. */
const LANDS = 0.6;

type Live = {
  programme: Programme;
  show: Show;
  audio: HTMLAudioElement;
  hud: StageHud;
  setList: readonly { title: string; at: number }[];
  clock: { currentTime: number };
  checked: Checked;
  menu: boolean;
  locked: boolean;
  /** The browser wants a click before it plays anything. */
  blocked: boolean;
  /** On the way back to the office, and whether the song had come to its end. */
  leaving: { ended: boolean; volume: number } | null;
  release(): void;
};

/** Runs a concert in the office: builds it while the owner works, then takes their body into it and brings it back. */
export function createConcert(host: ConcertHost) {
  const { player, camera } = host;
  let opening: { title: string; controller: AbortController } | null = null;
  let live: Live | null = null;
  let presses = 0;
  /** What is left between where the show had the owner's eyes and where the office has them. */
  const landing = { from: new THREE.Vector3(), fov: 0, left: 0 };

  async function build({ id }: Programme, soft: boolean, clock: { currentTime: number }, signal: AbortSignal, onProgress: (done: number, of: number) => void) {
    const [{ prepareShow, RUNNING_ORDER }, { timeOfBar }] = await (id === 'bliss'
      ? Promise.all([import('../world/bliss/show'), import('../world/bliss/score')])
      : Promise.all([import('../world/whitepill/show'), import('../world/whitepill/score')]));
    signal.throwIfAborted();
    // Nothing is heard of the rehearsal, whatever a place does in it.
    const sound: Host['sound'] = (kind, strength) => live && !live.audio.paused && host.sound(kind, strength, live.show.body.footing);
    const show = await prepareShow({ ...host.stage(), sound }, clock, { soft, signal, onProgress });
    return { show, setList: RUNNING_ORDER.map(({ title, from }) => ({ title, at: Math.max(0, timeOfBar(from)) })) };
  }

  async function open(programme: Programme, soft: boolean) {
    const { title } = programme;
    if (opening || live) return void toast(opening?.title === title ? `${title} is already on its way` : `One show at a time. ${opening?.title ?? live?.programme.title} is first.`);
    const controller = new AbortController();
    opening = { title, controller };
    const { signal } = controller;
    const ticket = doors(programme, () => controller.abort());
    const audio = new Audio();
    audio.preload = 'auto';
    let url = '';
    let show: Show | undefined;
    const release = () => {
      show?.dispose();
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      URL.revokeObjectURL(url);
    };
    try {
      const clock = { currentTime: 0 };
      const building = build(programme, soft, clock, signal, ticket.stage).then((built) => {
        show = built.show;
        return built;
      });
      const [{ setList }, blob, captions] = await Promise.all([building, download(programme.recording, signal, ticket.sound), programme.captions?.(soft)]);
      url = URL.createObjectURL(blob);
      await new Promise((resolve, reject) => {
        audio.addEventListener('loadedmetadata', resolve, { once: true });
        audio.addEventListener('error', () => reject(audio.error), { once: true });
        audio.src = url;
      });
      // They may be in a terminal, or on the roof. The band waits.
      if (!host.free()) ticket.say('Ready when you are back in the room');
      while (!host.free()) {
        await new Promise((resolve) => setTimeout(resolve, 200));
        signal.throwIfAborted();
      }
      signal.throwIfAborted();
      begin(programme, show!, audio, stageHud(programme, captions), setList, clock, release);
    } catch (error) {
      // Leaving while one half still loads must release the other.
      controller.abort();
      release();
      if (!signal.aborted || (error as Error).name !== 'AbortError') {
        console.warn('concert: could not start', error);
        toast(`Couldn’t play ${title}. Try again from the jukebox.`, 'warn');
      }
    } finally {
      ticket.remove();
      opening = null;
    }
  }

  function begin(programme: Programme, show: Show, audio: HTMLAudioElement, hud: StageHud, setList: Live['setList'], clock: Live['clock'], release: () => void) {
    const eyes = camera.position.clone();
    const checked = host.checkIn();
    const { onClick, onPress } = player;
    player.rig = PARKED;
    player.onPress = null;
    player.onClick = () => void presses++;
    presses = 0;
    known.clear();
    for (const { id } of host.waiting()) known.add(id);
    clock.currentTime = show.opens;
    show.enter(checked, eyes);
    live = {
      programme,
      show,
      audio,
      hud,
      setList,
      clock,
      checked,
      menu: false,
      locked: player.locked,
      blocked: false,
      leaving: null,
      release() {
        player.rig = null;
        player.onPress = onPress;
        player.onClick = onClick;
        hud.remove();
        release();
      },
    };
    audio.addEventListener('ended', () => leave(true));
    audio.addEventListener('error', () => {
      if (!live || live.leaving) return;
      leave(false);
      toast(`Couldn’t play ${programme.title}. Try again from the jukebox.`, 'warn');
    });
    document.addEventListener('visibilitychange', hidden);
    host.setAudio(audio);
    host.changed();
    host.renderWake();
  }

  /** Back to the day job. The office opens up around them where they were, or where they stand if they are in it. */
  function leave(ended: boolean) {
    if (!live || live.leaving) return;
    const { show, checked, audio, hud } = live;
    const { body } = show;
    const walked = inOffice(show) && body.grounded && canStand(player, body.pos);
    live.leaving = { ended, volume: audio.volume };
    hud.leave();
    show.exit(walked ? null : checked);
    host.renderWake();
  }
  function arrived() {
    if (!live) return;
    const { show, programme, checked, release, leaving } = live;
    const { body } = show;
    live = null;
    document.removeEventListener('visibilitychange', hidden);
    checked.back(body.pos, body.yaw, body.pitch);
    show.see(camera);
    landing.from.copy(camera.position);
    landing.fov = camera.fov - OFFICE_FOV;
    landing.left = LANDS;
    release();
    player.updateCamera();
    landing.from.sub(camera.position);
    host.setAudio(null);
    host.wind(0, 0);
    if (leaving?.ended) host.keepsake(programme.id);
    host.changed();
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
    if (here.menu || modalOpen()) return;
    here.menu = true;
    pauseMenu({
      title: here.programme.title,
      blocked: here.blocked,
      at: here.audio.currentTime,
      setList: here.setList,
      hud: here.hud,
      jump,
      leave: () => leave(false),
      closed: () => void (here.menu = false),
    });
  }

  function jump(index: number) {
    if (!live || live.leaving) return;
    const place = live.setList[index];
    if (!place) return;
    live.audio.currentTime = live.clock.currentTime = place.at + 0.01;
    live.show.appear();
    host.renderWake();
  }

  /** The song plays exactly while nothing covers the show. Returns the seconds of it that went by. */
  function follow(on: Live, dt: number): number {
    const { audio, clock, leaving } = on;
    if (leaving) {
      // It fades behind them, and the place goes on moving until it is out of sight.
      audio.volume = leaving.volume * Math.max(0, 1 - on.show.left * 1.3);
      if (!leaving.ended) clock.currentTime += dt;
      return dt;
    }
    const covered = modalOpen();
    if (clock.currentTime < 0 && !covered) {
      clock.currentTime = Math.min(0, clock.currentTime + dt);
      return dt;
    }
    if (covered !== audio.paused && !audio.ended) {
      if (covered) audio.pause();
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
    if (covered) return 0;
    const heard = audio.currentTime;
    if (heard === 0) return 0;
    const next = clock.currentTime + dt * audio.playbackRate;
    clock.currentTime = Math.abs(heard - next) > ADRIFT ? heard : next + (heard - next) * (1 - Math.exp(-3 * dt));
    return audio.paused ? 0 : dt;
  }

  /** Whoever starts to need the owner during the show gets one quiet line. Those already waiting had their chance. */
  const known = new Set<string>();
  let looked = 0;
  function watch(hud: StageHud) {
    const now = performance.now();
    if (now - looked < 500) return;
    looked = now;
    const waiting = host.waiting();
    for (const id of known) if (!waiting.some((w) => w.id === id)) known.delete(id);
    hud.wanted(waiting.filter(({ id }) => !known.has(id)).map(({ name }) => name));
  }

  const input: Input = { ahead: 0, right: 0, run: false, jump: false, down: false, yaw: 0, pitch: 0 };
  return {
    open,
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
    moving: () => (!!live && (!live.audio.paused || !modalOpen())) || landing.left > 0,
    pause,
    leave: () => (opening ? opening.controller.abort() : leave(false)),
    /** Goes straight to a place, by its number in the set list. */
    jump,
    /** Runs after the player took their input for the frame, and before anything reads the camera. */
    step(dt: number) {
      if (!live) return land(dt);
      const { show, clock, hud } = live;
      // Esc gives the pointer back without the page hearing the key.
      if (live.locked && !player.locked) pause();
      live.locked = player.locked;
      const went = Math.min(follow(live, dt), 0.1);
      input.ahead = Number(player.holding('KeyW')) - Number(player.holding('KeyS'));
      input.right = Number(player.holding('KeyD')) - Number(player.holding('KeyA'));
      input.run = player.holding('ShiftLeft', 'ShiftRight');
      input.jump = player.holding('Space');
      input.down = player.holding('KeyC');
      input.yaw = player.camYaw;
      input.pitch = player.lookPitch;
      show.step(went, input, presses);
      presses = 0;
      if (!went) host.wind(0, 0);
      else {
        const { rush, from } = air(show.body);
        host.wind(rush, from);
        for (const { kind, strength } of heard(show.body)) host.sound(kind, strength, show.body.footing);
      }
      player.camYaw = show.body.yaw;
      hud.update(clock.currentTime, show.here.slot.title, show.prompt);
      watch(hud);
      if (show.left >= 1) return arrived();
      if (!inOffice(show)) return;
      show.see(camera);
      camera.updateProjectionMatrix();
    },
    draw: () => live?.show.draw(),
    /** Whether a key was the show's to answer. Emotes stay the office's. */
    key(event: KeyboardEvent): boolean {
      if (!live) return false;
      if (event.code === 'Escape') pause();
      else if (event.code === 'KeyL' && !event.repeat) live.hud.toggleWords();
      else if (event.code === 'KeyN' && !event.repeat && !live.leaving) {
        const [next] = host.waiting();
        if (next) host.answer(next.id);
      } else return false;
      return true;
    },
  };
}
export type ConcertRuntime = ReturnType<typeof createConcert>;
