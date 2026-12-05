import type * as THREE from 'three';
import type { BOARDS, DeskDef } from '../../../shared/layout';
import type { WallId } from '../../../shared/decor';
import type { FloorPalette } from '../../../shared/floors';
import type { NightParts } from '../outside';
import type { Elevator } from '../elevator';
import type { Gong } from '../gong';
import type { JukeboxView } from '../jukebox';
import type { ShelfWiki } from '../bookshelf';
import type { Stack } from '../stack';

export interface Collider {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  top: number;
  /** Underside, for things you walk beneath (the loft). Defaults to the floor. */
  bottom?: number;
  /** Only there to keep people out: its top isn't anything to land on, so confetti falls through it. */
  fence?: boolean;
}

export type InteractKind = 'desk' | 'issues' | 'pulls' | 'actions' | 'ci' | 'whiteboard' | 'decor' | 'elevator' | 'gong' | 'jukebox' | 'seat' | 'ladder' | 'bookshelf' | 'computers' | 'orchestrator' | 'bot';

/** Something you can use. Its scene object carries it as `userData.interact`, for clicking. */
export interface Interactable {
  kind: InteractKind;
  x: number;
  z: number;
  /** The floor it's on, when that's not the office floor (the loft's). */
  y?: number;
  radius: number;
  deskId?: string;
  decorId?: string;
  seatId?: string;
  /** A building agent in Mission Control (kind 'orchestrator' or 'bot'): its worker id. */
  agentId?: string;
  /** Put away for now (a bean bag nobody needs yet): can't be used. */
  off?: boolean;
}

/** A desk or bean bag: somewhere a worker sits. */
export interface DeskView {
  def: DeskDef;
  group: THREE.Group;
  /** The laptop goes in here: placed, turned and sized for this seat. */
  laptopAnchor: THREE.Object3D;
  /**
   * Where the worker's globe floats, in `group` space: beside the laptop, out from behind the card
   * over its head and the back of its chair, so it shows from across the room.
   */
  propSpot: THREE.Vector3;
  /** The worker goes in here, the same way. */
  seatAnchor: THREE.Object3D;
  /** Where the worker gets up to dance when a pull request merges: its feet, and the way it faces. */
  stage: THREE.Object3D;
  chair: THREE.Group;
  /** Shown while nobody is there: empty at a free seat. */
  vacancy: THREE.Group;
}

/** Mission Control's screens: the Orchestrator's over the table, the teams on the east wall, and the sign by the door. */
export interface MissionMounts {
  board: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  roster: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  sign: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
}

/** A door that opens by itself when someone comes up to it, and closes behind them. */
export interface Door {
  x: number;
  y: number;
  z: number;
  /** 0 shut, 1 wide open. */
  open: number;
  show(open: number): void;
  /** Stays shut: the exit door, seen from a floor above it. */
  locked?: boolean;
}

/** The materials and textures a floor paints in its own colors. */
export interface Looks {
  wall: THREE.MeshToonMaterial;
  trim: THREE.MeshToonMaterial;
  /** The polished floors, downstairs and up in the loft. */
  slabs: THREE.CanvasTexture[];
}

export type FixtureRecorder = (wall: WallId, u: number, y: number, w: number, h: number) => void;

export interface GitOnlyParts {
  objects: THREE.Object3D[];
  colliders: Collider[];
  spots: Interactable[];
}

export interface Office {
  group: THREE.Group;
  colliders: Collider[];
  interactables: Interactable[];
  /** Every seat by id: the desks and bean bags. */
  desks: Map<string, DeskView>;
  /**
   * Brings out the bean bags in `out` and puts the rest away. Returns the colliders of the ones that
   * just came out, in case someone is standing there.
   */
  setBeanbags(out: Set<string>): Collider[];
  /** What shows who is on this floor: every seat's worker, laptop, dance spot and vacancy, and the bean bags. */
  occupants: THREE.Object3D[];
  boardMeshes: Record<keyof typeof BOARDS, THREE.Mesh>;
  tvScreen: THREE.Mesh;
  /** The standard worker laptop mounted here shows the floor's shell. */
  bossLaptopAnchor: THREE.Object3D;
  bossChair: THREE.Group;
  /** The compute wall's three independently updated screens. */
  machineScreen: THREE.Mesh;
  fleetScreen: THREE.Mesh;
  proxyScreen: THREE.Mesh;
  /** What's already on the walls (boards, the TV, windows…), so pictures don't hang over it. */
  fixtures(): import('../../../shared/decor').WallRect[];
  /** Mission Control's screens, which world/mission-control.ts paints. */
  mission: MissionMounts;
  elevator: Elevator;
  /** The merge gong by the PR board. */
  gong: Gong;
  jukebox: JukeboxView;
  /** The bookshelf's AutoWiki volumes (world/bookshelf.ts). */
  setShelfWiki(state: ShelfWiki): void;
  setShelfModel(source: THREE.Object3D): boolean;
  /** The ceiling, the floor, and the ladder between the floors of the building. */
  stack: Stack;
  /** The sign over the elevator doors: which floor you're on. */
  setProjectName(name: string): void;
  /** Paints the walls, their trim and the floor in a floor's colors, so each project looks like itself. */
  setLook(p: FloorPalette): void;
  /**
   * A plain folder's floor (not a git checkout) puts away Issues, Pipelines, PR and CI boards.
   * Returns the
   * colliders that just came back, in case someone is standing there.
   */
  setPlain(plain: boolean): Collider[];
  /**
   * You're on floor `index` of a building `count` floors tall (0 is the bottom one): the rest of the
   * building goes up over you and down under you, the street that many storeys down, and only the
   * bottom floor has its exit door.
   */
  setLevel(index: number, count: number): void;
  /** Lights, windows and glass for the sky to change with the time of day and the weather. */
  night: NightParts;
  /** Freezes local matrices on static architecture and props once initial models are installed. */
  freezeStatics(extraDynamicSubtrees?: readonly THREE.Object3D[]): void;
  /** Animates the office; doors open for anyone in `people` who comes up to them. */
  update(t: number, dt: number, people: Iterable<{ x: number; y: number; z: number }>): void;
}
