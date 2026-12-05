import * as THREE from 'three';
import { SLAB, seatPlace, type SeatDef, type SeatPlace } from '../../../shared/layout';
import type { GhIssue, WorkerInfo } from '../../../shared/protocol';
import { isAsleep } from '../../../shared/status';
import type { InteractKind, Interactable } from '../../world/office';
import type { BoardSpot } from '../../world/board-layout';
import { firstVisibleIntersection } from '../../world/picking';
import type { AimedHit, WorldInteractionHost } from './types';

export const CROSSHAIR = new THREE.Vector2(0, 0);

/** How close (meters from your eyes) you must be to use each kind of thing. */
export const REACH: Record<InteractKind, number> = {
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

/** The free place on a seat nearest you. */
export function freePlace(seat: SeatDef, playerPos: { x: number; z: number }): SeatPlace | null {
  let best: SeatPlace | null = null;
  let bestD = Infinity;
  for (let i = 0; i < seat.places.length; i++) {
    const place = seatPlace(seat, i);
    const d = Math.hypot(place.x - playerPos.x, place.z - playerPos.z);
    if (d < bestD) {
      best = place;
      bestD = d;
    }
  }
  return best;
}

/** Nearest usable interactable on the player's current elevation. */
export function pickProximityTarget(playerPos: { x: number; y: number; z: number }, usable: () => Interactable[][]): Interactable | null {
  // Everything you can use is upstairs; down on the street you're under it all.
  if (playerPos.y < -SLAB - 1) return null;
  let best: Interactable | null = null;
  let bestD = Infinity;
  for (const list of usable()) {
    for (const it of list) {
      if (it.off) continue;
      // Up on the loft, or down underneath it.
      if (Math.abs((it.y ?? 0) - playerPos.y) > 1.5) continue;
      const d = Math.hypot(it.x - playerPos.x, it.z - playerPos.z);
      if (d < it.radius && d < bestD) {
        best = it;
        bestD = d;
      }
    }
  }
  return best;
}

/** What the ray through `ndc` lands on first, whether it is within reach (plus `slack` meters), and where it hit. */
export function aimedAt(raycaster: THREE.Raycaster, host: Pick<WorldInteractionHost, 'camera' | 'navigation' | 'office'>, ndc: THREE.Vector2, slack = 0): AimedHit | null {
  const { roof, upTop } = host.navigation;
  raycaster.setFromCamera(ndc, host.camera);
  const prevFar = raycaster.far;
  raycaster.far = Math.min(prevFar, MAX_REACH + slack + 0.01);
  let hit: THREE.Intersection | null;
  try {
    hit = firstVisibleIntersection(raycaster, upTop && roof ? roof.pickables : [host.office.group]);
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
  return { it, near: hit.point.distanceTo(host.camera.position) <= REACH[it.kind] + slack, hit };
}

/** The issue whose note on the issues board an aim lands on, or null (bare cork, the frame, anything else). */
export function noteUnder(aim: { it: Interactable; hit: THREE.Intersection } | null, host: Pick<WorldInteractionHost, 'office' | 'wallBoards' | 'store'>): GhIssue | null {
  if (aim?.it.kind !== 'issues' || aim.hit.object !== host.office.boardMeshes.issues || !aim.hit.uv) return null;
  const n = host.wallBoards.issuesTex.noteAt(aim.hit.uv);
  return n === undefined ? null : (host.store.issues.items.find((i) => i.number === n) ?? null);
}

/** The tab or Jira card on the issues board an aim lands on, or null. */
export function spotUnder(aim: { it: Interactable; hit: THREE.Intersection } | null, host: Pick<WorldInteractionHost, 'office' | 'wallBoards'>): BoardSpot | null {
  if (aim?.it.kind !== 'issues' || aim.hit.object !== host.office.boardMeshes.issues || !aim.hit.uv) return null;
  return host.wallBoards.issuesTex.spotAt(aim.hit.uv) ?? null;
}

/** The run on the Pipelines board an aim lands on, or undefined. */
export function runUnder(aim: { it: Interactable; hit: THREE.Intersection } | null, host: Pick<WorldInteractionHost, 'office' | 'wallBoards'>): number | undefined {
  if (aim?.it.kind !== 'actions' || aim.hit.object !== host.office.boardMeshes.actions || !aim.hit.uv) return undefined;
  return host.wallBoards.pipelinesTex.runAt(aim.hit.uv);
}

/** Why the worker at a desk can't be handed an issue card right now, or '' when it can. */
export function cantTakeCard(w: WorkerInfo): string {
  if (w.kind === 'shell') return `${w.name} is a shell, not an agent`;
  if (w.lost) return `${w.name}'s worktree was deleted — press E at its desk to fix it`;
  if (isAsleep(w.status)) return `${w.name} is asleep — press R to resume first`;
  if (w.status === 'needs_input') return `${w.name} is waiting on an answer — open the terminal first`;
  return '';
}
