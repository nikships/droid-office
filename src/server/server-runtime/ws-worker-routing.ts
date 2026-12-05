import { WebSocket } from 'ws';
import type { Floor } from '../floor.js';
import { forgeWords } from '../../shared/floors.js';
import type { Client } from './client.js';
import { str } from './validation.js';

import type { ToastFloor, Warn, WorkerFloor, WorkersOf } from './runtime-types.js';

interface WorkerRoutingDependencies {
  warn: Warn;
  toastFloor: ToastFloor;
  floors: Map<string, Floor>;
  workersOf: WorkersOf;
  workerFloor: WorkerFloor;
}

export function createWorkerRouting({ warn, toastFloor, floors, workersOf, workerFloor }: WorkerRoutingDependencies) {
  /** A worker by id, with the floor it sits on. */
  const worker = (id: unknown) => {
    const wid = str(id, 32);
    const floor = workerFloor(wid);
    return floor ? { wid, floor, info: floor.workers.get(wid)! } : undefined;
  };
  /**
   * A worker took on issue `n` (an issue card dropped on its desk): assign it on GitHub or GitLab, which
   * moves it to In progress on the board.
   */
  const takeIssue = (c: Client, floor: Floor, n: number) => {
    void floor.board.claim(n).then((err) => warn(c, err && `Couldn't assign issue #${n} on ${forgeWords(floor.board.forge).site}: ${err}`));
  };

  /**
   * A worker took on a Linear ticket (Hand to a worker on the Linear tab, or autopilot's hire): it's
   * linked to the worker and moved to In Progress (see FloorLinear.take).
   */
  const takeLinear = (c: Client, floor: Floor, ref: string, w: { id: string; name: string }, auto: boolean) => {
    void floor.linear.take(ref, w, { auto }).then(({ ticket, error }) => {
      if (error) return warn(c, `Couldn't hand ${ref} to ${w.name} in Linear: ${error}`);
      if (ticket) toastFloor(floor, `◆ ${w.name} took ${ticket.identifier} in Linear: ${ticket.title}`, 'info', w.id);
    });
  };
  /**
   * Runs `go` once a worktree made on `floor` would start from what's on the forge now (see
   * Worktrees.fetch): right away when that was just fetched, else after a fetch, if `c` and the floor
   * are still there. With `checkout`, for a worker in the floor's checkout instead.
   */
  const withFreshBase = (c: Client, floor: Floor | Floor[], go: () => void, checkout = false, onAbort?: () => void) => {
    const all = Array.isArray(floor) ? floor : [floor];
    const fetching = all.map((f) => f.workers.fetchBase(checkout)).filter((p): p is Promise<void> => p !== undefined);
    if (!fetching.length) return go();
    void Promise.all(fetching).then(
      () => {
        if (c.ws.readyState !== WebSocket.OPEN || all.some((f) => floors.get(f.id) !== f)) {
          onAbort?.();
          return;
        }
        go();
      },
      () => onAbort?.(),
    );
  };

  /** Opens a worker's terminal for `c`. */
  /** A share link's guest streams a terminal without being the owner looking (workers.ts attach). */
  const attachTerminal = (wid: string, c: Client) => workersOf(wid)?.attach(wid, c.id, !c.guest);

  return { worker, takeIssue, takeLinear, withFreshBase, attachTerminal };
}

export type WorkerRouting = ReturnType<typeof createWorkerRouting>;
