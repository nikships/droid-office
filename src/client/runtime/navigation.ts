import type * as THREE from 'three';
import { DESK_BY_ID, ELEVATOR, ELEVATOR_CAR, FLOOR, LADDER, SLAB, WALL_HEIGHT, inElevator, roofDrop, streetBelow, type DeskDef } from '../../shared/layout';
import { ORCHESTRATOR_SPOT, missionStand } from '../mission-office';
import type { FloorInfo } from '../../shared/protocol';
import type { store } from '../state';
import type { PlayerController } from '../player';
import { Climber, type Arrival, type Grip, type Way } from '../climb';
import type { buildOffice, Collider, Interactable } from '../world/office';
import { propScene } from '../world/props';
import { buildRooftop, type Rooftop } from '../world/rooftop';
import { ROOF } from '../../shared/rooftop';
import type { Sky } from '../world/sky';
import type { Gallery } from '../world/gallery';
import type { Hanger } from '../hanging';
import type { OfficeSound } from '../sound';
import { closeAllModals, toast } from '../ui/dom';
import { deskApproach, type ApproachPose } from '../approach';
import { facingToward, pitchToward, type CameraPose } from '../automation';
import { wayTo } from '../walkto';
import { installElevatorPanels } from '../world/elevator-panels';
import { installRoofPlanters } from '../world/rooftop-planter';
import { installCityFacades } from '../world/city-facades';

export interface NavigationHost {
  store: typeof store;
  player: PlayerController;
  camera: THREE.PerspectiveCamera;
  scene: THREE.Scene;
  office: ReturnType<typeof buildOffice>;
  gallery: Gallery;
  sky: Sky;
  sound: OfficeSound;
  hanger: Hanger;
  readonly trip: boolean;
  travel(floor: string, how: Grip, at: Arrival): void;
  standUp(): void;
  invalidateHint(): void;
  noOutline(root: THREE.Object3D): void;
  skipHiddenMatrixWorld(root: THREE.Object3D): void;
  renderWake(): void;
}

/** Owns the rooftop, ladder and player placement, including interruptible walking errands. */
export function createNavigation(host: NavigationHost) {
  const { store, player, camera, scene, office, gallery, sky, sound, hanger, standUp, noOutline, skipHiddenMatrixWorld, renderWake } = host;
  /** Up on the roof: built the first time anyone goes up there. */
  let roof: Rooftop | null = null;
  function theRoof(): Rooftop {
    if (!roof) {
      roof = buildRooftop(office.night, roofFloors());
      const rooftopPlanter = propScene('rooftop-planter');
      if (rooftopPlanter) installRoofPlanters(rooftopPlanter, roof.group);
      const cityFacades = propScene('city-facades');
      if (cityFacades) installCityFacades(cityFacades, roof.group);
      const elevatorPanels = propScene('elevator-panels');
      if (elevatorPanels) installElevatorPanels(elevatorPanels, roof.elevator.group);
      roof.group.visible = false;
      scene.add(roof.group);
      noOutline(roof.group);
      skipHiddenMatrixWorld(roof.group);
    }
    return roof;
  }
  /** How many floors the roof stands on: every one that's built. */
  function roofFloors(): number {
    return Math.max(1, builtFloors().length);
  }
  /** Floors come and go: the roof goes up or down with them, and the street's that much further down from it. */
  function syncRoof() {
    if (!roof) return;
    const floors = roofFloors();
    roof.setFloors(floors);
    if (upTop) sky.setRoof(true, roofDrop(floors));
  }
  store.on('floors', syncRoof);
  /** Where you are now: up on the roof (true), or on a floor of the office. */
  let upTop = false;

  /** The floors of the building from the bottom up. */
  function builtFloors(): FloorInfo[] {
    return store.floors;
  }
  /** The floor above yours (1) or below it (-1), if there is one. */
  function floorThere(way: Way): FloorInfo | undefined {
    const floors = builtFloors();
    const i = floors.findIndex((f) => f.id === store.floor);
    return i < 0 ? undefined : floors[i + way];
  }
  const climber = new Climber(player, {
    floorThere: (way) => floorThere(way)?.name,
    travel: (way, how, at) => {
      const f = floorThere(way);
      if (f) host.travel(f.id, how, at);
      else climber.abort();
    },
    sound: (kind) => {
      if (kind === 'grab') sound.rung(true);
      else if (kind === 'rung') sound.rung();
      else if (kind === 'bonk') {
        sound.bonk();
        toast(`🔝 ${store.currentFloor()?.name ?? 'This'} is the top floor — the hatch won't budge`);
      }
    },
    done: () => {
      // Not '': that reads as "no hint shown", and the climbing hint would stay up.
      host.invalidateHint();
    },
  });
  /** How hard the view shakes after a shot, easing off to 0. */

  office.stack.onHatch = (where, open) => sound.hatch({ x: LADDER.x + 0.3, y: where === 'floor' ? 0 : WALL_HEIGHT, z: LADDER.z }, open);
  /** E at the ladder: onto it, facing the wall. */
  function grabLadder() {
    if (host.trip || climber.active) return;
    if (!floorThere(1) && !floorThere(-1)) return toast('No other floors yet — add a project in the elevator', 'warn');
    if (player.seat) standUp();
    if (hanger.active) hanger.cancel();
    if (errand) stopWalking();
    climber.grabLadder();
  }

  /**
   * The ladder goes where there are floors to go to from this one, and the building is as
   * tall as there are floors, with the street as far down as this one is up.
   */
  function syncStack() {
    const floors = builtFloors();
    const index = floors.findIndex((f) => f.id === store.floor);
    // Up on the roof there's no ladder to take: nothing above, nothing below.
    const up = store.floor === ROOF ? undefined : floors[index + 1]?.name;
    const down = index > 0 ? floors[index - 1]?.name : undefined;
    const count = index < 0 ? 1 : floors.length;
    const s = office.stack.state;
    if (s.index === Math.max(0, index) && s.count === count && s.up === up && s.down === down) return;
    office.stack.set({ index: Math.max(0, index), count, up, down });
    office.setLevel(Math.max(0, index), count);
    player.street = streetBelow(index);
  }
  store.on('floors', syncStack);

  /** In the car, facing out through the doors: where you are when you arrive on a floor. */
  function placeInCar(at?: { x: number; z: number }) {
    const spot = at && inElevator(at.x, at.z) ? at : { x: ELEVATOR.x, z: (ELEVATOR_CAR.minZ + ELEVATOR_CAR.maxZ) / 2 };
    placeAt({ x: spot.x, y: 0, z: spot.z, rotY: 0 });
  }

  /** On your feet at `at`, facing `rotY` and looking straight ahead. The elevator arrives this way, level, not at a desk's pitch. */
  function placeAt(at: { x: number; y: number; z: number; rotY: number }) {
    if (player.seat) standUp();
    player.pos.set(at.x, at.y, at.z);
    player.vy = 0;
    player.facing = at.rotY;
    player.camYaw = player.facing - Math.PI;
    player.lookPitch = -0.08;
  }

  /** What you can use where you are, and what's in the way of looking at it. */
  function usable(): Interactable[][] {
    return upTop && roof ? [roof.interactables] : [office.interactables, gallery.interactables];
  }
  // ---- Walking over to a spot -----------------------------------------------------------------------
  /** What you're on your way to from the command palette: where to stand, what it's called, the pose to arrive in and what to do there. */
  let errand: { at: { x: number; z: number }; what: string; pose?: ApproachPose; then: () => void; end?: (why: WalkEnd) => void } | null = null;
  type WalkEnd = 'arrived' | 'cancelled' | 'stuck';

  function stopWalking() {
    const e = errand;
    errand = null;
    player.stopWalking();
    e?.end?.('cancelled');
  }

  /** There: stop, and take the pose, pitch included. A desk arrives at DESK_LOOK_PITCH, not a fresh pitchToward. */
  function arrivedAt(pose: ApproachPose) {
    stopWalking();
    player.facing = pose.facing;
    player.camYaw = pose.facing - Math.PI;
    player.lookPitch = pose.lookPitch;
  }

  player.onPathEnd = (why) => {
    if (errand) return errandEnd(why);
  };

  /**
   * Walks you over to `at` on this floor and does `then` when you get there. Where there's no walking
   * to be done (up on the roof, riding the elevator, on the ladder) it just does it.
   * A key of yours takes over, and then it doesn't happen. `end` hears how the walk ended.
   */
  function walkThen(at: { x: number; y?: number; z: number }, what: string, then: () => void, pose?: ApproachPose, end?: (why: WalkEnd) => void) {
    const now = () => {
      then();
      end?.('arrived');
    };
    if (upTop || host.trip || climber.active) return now();
    closeAllModals();
    if (player.seat) standUp();
    if (hanger.active) hanger.cancel();
    if (errand) stopWalking();
    const to = { x: at.x, y: at.y ?? 0, z: at.z };
    const path = wayTo(player.pos, to);
    if (!path.length) return now();
    errand = { at, what, pose, then, end };
    toast(`🚶 Walking over to ${what}`);
    player.walkPath(path);
  }

  function errandEnd(why: WalkEnd) {
    const e = errand!;
    errand = null;
    if (why === 'cancelled') return e.end?.(why);
    if (why === 'stuck') toast(`🚧 Couldn't find a way over to ${e.what}, so here it is from where you are`, 'warn');
    else if (e.pose) arrivedAt(e.pose);
    else stopWalking();
    e.then();
    e.end?.(why);
  }

  /** Puts you in front of a desk, looking at it: the PR board's "Go to desk". */
  function goToDesk(deskId: string) {
    const desk = DESK_BY_ID.get(deskId);
    if (!desk) return;
    closeAllModals();
    standAt(desk);
    const w = store.workerAtDesk(deskId);
    toast(w ? `You're at ${desk.label}, ${w.name}'s desk` : `You're at ${desk.label}`);
  }

  /** Behind the worker, looking over their shoulder at the laptop. */
  function standAt(desk: DeskDef) {
    if (player.seat) standUp();
    if (hanger.active) hanger.cancel();
    if (climber.active) climber.abort();
    if (errand) stopWalking();
    const pose = deskApproach(desk);
    player.pos.set(pose.at.x, pose.at.y, pose.at.z);
    player.vy = 0;
    player.facing = pose.facing;
    player.camYaw = pose.facing - Math.PI;
    player.lookPitch = pose.lookPitch;
  }

  /** On your feet beside the Orchestrator, looking up at it. */
  function standAtOrchestrator() {
    if (player.seat) standUp();
    if (hanger.active) hanger.cancel();
    if (climber.active) climber.abort();
    if (errand) stopWalking();
    const pose = missionPose('orchestrator', ORCHESTRATOR_SPOT);
    player.pos.set(pose.at.x, pose.at.y, pose.at.z);
    player.vy = 0;
    aimAt(pose);
    renderWake();
  }

  /** Where you stand to talk to a building agent at (x, z), and how you look at it. */
  function missionPose(kind: 'orchestrator' | 'bot', spot: { x: number; z: number }): ApproachPose {
    const { at, face } = missionStand({ kind, x: spot.x, z: spot.z });
    return { at, face, facing: facingToward(at, face), lookPitch: pitchToward({ x: at.x, y: at.y + player.eyeHeight, z: at.z }, face), pitchFixed: false };
  }

  /** Faces the pose from where you stand. A desk keeps its pitch; anything else looks with pitchToward. */
  function aimAt(pose: ApproachPose) {
    if (pose.pitchFixed) {
      player.facing = pose.facing;
      player.camYaw = pose.facing - Math.PI;
      player.lookPitch = pose.lookPitch;
      player.updateCamera();
      return;
    }
    player.facing = facingToward(player.pos, pose.face);
    player.camYaw = player.facing - Math.PI;
    player.updateCamera();
    player.lookPitch = pitchToward(camera.position, pose.face);
    player.updateCamera();
  }

  function setCamera(pose: CameraPose) {
    player.camYaw = pose.camYaw;
    player.lookPitch = pose.lookPitch;
    player.facing = pose.camYaw + Math.PI;
    player.updateCamera();
    renderWake();
  }
  function recoverBelowFloor() {
    // Under an upstairs floor, inside the building, with no ladder or elevator carrying you:
    // there is nowhere down there to be. Put the player back above the slab.
    if (
      !upTop &&
      !host.trip &&
      !climber.active &&
      !hanger.active &&
      !player.seat &&
      store.floor &&
      player.pos.y < -SLAB - 0.05 &&
      player.pos.x > FLOOR.minX &&
      player.pos.x < FLOOR.maxX &&
      player.pos.z > FLOOR.minZ &&
      player.pos.z < FLOOR.maxZ &&
      builtFloors().findIndex((f) => f.id === store.floor) > 0
    ) {
      if (player.blockedAt(player.pos.x, player.pos.z, 0)) placeInCar();
      else placeAt({ x: player.pos.x, y: 0, z: player.pos.z, rotY: player.facing });
    }
  }

  /** Traffic is the thing you're looking at, not just the street outside the windows. */
  function trafficInView(): boolean {
    if (upTop) return true;
    const { x, y, z } = player.pos;
    if (y < -0.4) return true;
    return x < FLOOR.minX || x > FLOOR.maxX || z < FLOOR.minZ || z > FLOOR.maxZ;
  }

  /** Something solid just came out right where you're standing (on the office floor, not down in the garage): you end up on top of it. */
  function liftOnto(appeared: Collider[]) {
    const p = player.pos;
    for (const c of appeared) if (p.y > -0.1 && p.y < c.top && p.x > c.minX - 0.3 && p.x < c.maxX + 0.3 && p.z > c.minZ - 0.3 && p.z < c.maxZ + 0.3) p.y = c.top;
  }

  return {
    get roof() {
      return roof;
    },
    get upTop() {
      return upTop;
    },
    set upTop(value: boolean) {
      upTop = value;
    },
    get walking() {
      return !!errand;
    },
    builtFloors,
    theRoof,
    roofFloors,
    climber,
    floorThere,
    grabLadder,
    syncStack,
    placeInCar,
    placeAt,
    usable,
    walkThen,
    stopWalking,
    goToDesk,
    standAt,
    standAtOrchestrator,
    missionPose,
    aimAt,
    setCamera,
    recoverBelowFloor,
    trafficInView,
    liftOnto,
  };
}
