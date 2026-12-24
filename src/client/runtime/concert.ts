import type * as THREE from 'three';
import type { PlayerController } from '../player';
import { modalOpen, toast } from '../ui/dom';
import { afterglow, doors, download, pauseMenu, stageHud, type ConcertId, type Programme, type StageHud } from '../ui/concert';
import type { Host, Sound } from '../world/concert/act';
import type { Input } from '../world/concert/body';
import type { Show } from '../world/concert/director';
import { air, heard } from '../world/concert/heard';
import type { Footing } from '../world/concert/venue';

export type ConcertHost = {
  /** What the show is built with. Read when the doors open, so it has whoever works here now. */
  stage(): Omit<Host, 'sound'>;
  player: PlayerController;
  /** The office's own camera. A place in the live office moves it. */
  camera: THREE.PerspectiveCamera;
  /** Whether the owner is standing in the office with nothing in their hands and nowhere to be. */
  free(): boolean;
  /** Frees their hands and gets them out of their chair. */
  standUp(): void;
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
};

/** The recording and the frame clock disagree by a few milliseconds all the time. Past this it is a real jump. */
const ADRIFT = 0.12;
const OFFICE_FOV = 55;
const PARKED = () => undefined;

type Live = {
  programme: Programme;
  show: Show;
  audio: HTMLAudioElement;
  hud: StageHud;
  setList: readonly { title: string; at: number }[];
  clock: { currentTime: number };
  /** Whether the show is what stopped the song. */
  menu: boolean;
  locked: boolean;
  release(): void;
};

/** Runs a concert in the office: builds it while the owner works, then takes their body into it and brings it back. */
export function createConcert(host: ConcertHost) {
  const { player, camera } = host;
  let opening: AbortController | null = null;
  let live: Live | null = null;
  let presses = 0;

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
    if (opening || live) return;
    const controller = (opening = new AbortController());
    const { signal } = controller;
    const { title } = programme;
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
    host.standUp();
    const { onClick, onPress } = player;
    player.rig = PARKED;
    player.onPress = null;
    player.onClick = () => void presses++;
    presses = 0;
    show.appear({ at: player.pos, yaw: player.camYaw });
    live = {
      programme,
      show,
      audio,
      hud,
      setList,
      clock,
      menu: false,
      locked: player.locked,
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
      if (!live) return;
      leave(false);
      toast(`Couldn’t play ${programme.title}. Try again from the jukebox.`, 'warn');
    });
    document.addEventListener('visibilitychange', hidden);
    host.setAudio(audio);
    host.changed();
    host.renderWake();
  }

  /** Back to the day job, from wherever in the office the show left them. */
  function leave(ended: boolean) {
    if (!live) return;
    const { show, programme, release } = live;
    live = null;
    document.removeEventListener('visibilitychange', hidden);
    const home = inOffice(show);
    if (home) player.pos.copy(show.body.pos);
    camera.fov = OFFICE_FOV;
    camera.updateProjectionMatrix();
    release();
    if (!home) afterglow();
    host.setAudio(null);
    host.wind(0, 0);
    if (ended) host.keepsake(programme.id);
    host.changed();
    host.renderWake();
  }

  const inOffice = (show: Show) => show.here.act.scene === host.stage().office?.scene;
  const hidden = () => document.hidden && pause();

  function pause() {
    if (!live || live.menu || modalOpen()) return;
    const here = live;
    here.menu = true;
    pauseMenu({
      title: here.programme.title,
      at: here.audio.currentTime,
      setList: here.setList,
      hud: here.hud,
      jump(index) {
        here.audio.currentTime = here.clock.currentTime = here.setList[index].at + 0.01;
        here.show.appear();
        host.renderWake();
      },
      leave: () => leave(false),
      closed: () => void (here.menu = false),
    });
  }

  /** The song plays exactly while nothing covers the show. */
  function follow({ audio, clock }: Live, dt: number) {
    const covered = modalOpen();
    if (covered !== audio.paused && !audio.ended) {
      if (covered) audio.pause();
      else
        void audio.play().catch((error: Error) => {
          // Some browsers want one more click before they make a sound.
          if (error.name === 'NotAllowedError') pause();
        });
    }
    const heard = audio.currentTime;
    if (covered || heard === 0) return void (clock.currentTime = heard);
    const next = clock.currentTime + dt * audio.playbackRate;
    clock.currentTime = Math.abs(heard - next) > ADRIFT ? heard : next + (heard - next) * (1 - Math.exp(-3 * dt));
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
    get title() {
      return live?.programme.title;
    },
    get show() {
      return live?.show;
    },
    moving: () => !!live && !live.audio.paused,
    pause,
    leave: () => (opening ? opening.abort() : leave(false)),
    /** Goes straight to a place, by its number in the set list. */
    jump(index: number) {
      if (!live) return;
      live.audio.currentTime = live.clock.currentTime = live.setList[index].at + 0.01;
      live.show.appear();
    },
    /** Runs after the player took their input for the frame, and before anything reads the camera. */
    step(dt: number) {
      if (!live) return;
      const { show, audio, clock, hud } = live;
      // Esc gives the pointer back without the page hearing the key.
      if (live.locked && !player.locked) pause();
      live.locked = player.locked;
      follow(live, dt);
      input.ahead = Number(player.holding('KeyW')) - Number(player.holding('KeyS'));
      input.right = Number(player.holding('KeyD')) - Number(player.holding('KeyA'));
      input.run = player.holding('ShiftLeft', 'ShiftRight');
      input.jump = player.holding('Space');
      input.down = player.holding('KeyC');
      input.yaw = player.camYaw;
      input.pitch = player.lookPitch;
      show.step(audio.paused ? 0 : Math.min(dt, 0.1), input, presses);
      presses = 0;
      if (audio.paused) host.wind(0, 0);
      else {
        const { rush, from } = air(show.body);
        host.wind(rush, from);
        for (const { kind, strength } of heard(show.body)) host.sound(kind, strength, show.body.footing);
      }
      player.camYaw = show.body.yaw;
      hud.update(clock.currentTime, show.here.slot.title, show.prompt);
      if (!inOffice(show)) return;
      show.body.see(camera);
      camera.updateProjectionMatrix();
    },
    draw: () => live?.show.draw(),
    /** Whether a key was the show's to answer. Emotes stay the office's. */
    key(event: KeyboardEvent): boolean {
      if (!live) return false;
      if (event.code === 'Escape') pause();
      else if (event.code === 'KeyL' && !event.repeat) live.hud.toggleWords();
      else return false;
      return true;
    },
  };
}
export type ConcertRuntime = ReturnType<typeof createConcert>;
