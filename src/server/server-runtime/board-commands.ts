import type { ClientMsg, ServerMsg } from '../../shared/protocol.js';
import type { Floor } from '../floor.js';
import { Engine } from '../rust-engine.js';
import type { Client, SendTo, ToastLevel } from './client.js';
type BoardCommand = Extract<ClientMsg, { t: `gh.${string}` | `pipelines.${string}` }>;
type Plan = (BoardCommand & { notice?: string }) | { error: string; response?: ServerMsg };
const board = new Engine('dispatch');

export const createBoardCommands =
  ({ floorOf, sendTo, toastFloor }: { floorOf(c: Client): Floor | undefined; sendTo: SendTo; toastFloor(floor: Floor | undefined, text: string, level?: ToastLevel): void }) =>
  (c: Client, msg: BoardCommand, here: () => Floor | undefined, settle: (error?: string) => void = () => {}, finishReadOrRefusal?: (error?: string) => void) => {
    const floor = msg.t === 'gh.refresh' ? floorOf(c) : here();
    const pipelines = floor?.pipelines.state;
    const plan = board.call<Plan>('board', {
      message: msg,
      who: c.peer.name,
      active: !!floor,
      forge: floor?.board.forge,
      runs: msg.t === 'pipelines.rerun' || msg.t === 'pipelines.cancel' ? pipelines?.runs.map(({ id, workflow, number, branch }) => ({ id, workflow, number, branch })) : undefined,
      workflows: msg.t === 'pipelines.run' ? pipelines?.workflows.map(({ id, name }) => ({ id, name })) : undefined,
      defaultBranch: pipelines?.defaultBranch,
    });
    if ('error' in plan) {
      finishReadOrRefusal?.(plan.error);
      if (plan.response) sendTo(c, plan.response);
      return;
    }
    if (!floor) return finishReadOrRefusal?.('No active floor');
    const complete = (message: ServerMsg, error?: string) => {
      sendTo(c, message);
      settle(error);
      if (!error && plan.notice) toastFloor(floor, plan.notice);
    };
    switch (plan.t) {
      case 'gh.refresh':
      case 'pipelines.refresh':
        void (plan.t === 'gh.refresh' ? floor.board : floor.pipelines).refresh().then(() => finishReadOrRefusal?.());
        break;
      case 'gh.merge':
        void floor.board.merge(plan.number, plan.method, plan.deleteBranch, plan.auto === true).then((error) => {
          complete({ t: 'gh.merged', number: plan.number, error }, error);
          if (!error && !plan.auto) floor.merged(plan.number);
        });
        break;
      case 'gh.comment':
        void floor.board.comment(plan.kind, plan.number, plan.body).then((r) => complete({ t: 'gh.commented', kind: plan.kind, number: plan.number, ...r }, r.comment ? undefined : (r.error ?? 'Not commented')));
        break;
      case 'gh.close':
        void floor.board
          .close(plan.kind, plan.number, { comment: plan.comment, reason: plan.reason ?? 'completed', deleteBranch: plan.deleteBranch === true })
          .then((error) => complete({ t: 'gh.closed', kind: plan.kind, number: plan.number, error }, error));
        break;
      case 'gh.labels':
        void floor.board.setLabels(plan.kind, plan.number, plan.add, plan.remove).then((r) => complete({ t: 'gh.labeled', kind: plan.kind, number: plan.number, ...r }, r.labels ? undefined : (r.error ?? 'No labels changed')));
        break;
      case 'pipelines.detail':
        void floor.pipelines.detail(plan.id).then(
          (detail) => (finishReadOrRefusal?.(), sendTo(c, { t: 'pipelines.detail', id: plan.id, detail })),
          (err: Error) => (finishReadOrRefusal?.(err.message), sendTo(c, { t: 'pipelines.detail', id: plan.id, error: err.message })),
        );
        break;
      case 'pipelines.rerun':
      case 'pipelines.cancel': {
        const action = plan.t === 'pipelines.rerun' ? 'rerun' : 'cancel';
        void (plan.t === 'pipelines.rerun' ? floor.pipelines.rerun(plan.id, plan.failed) : floor.pipelines.cancel(plan.id)).then((error) => complete({ t: 'pipelines.done', action, id: plan.id, error }, error));
        break;
      }
      case 'pipelines.run':
        void floor.pipelines.run(plan.workflow, plan.ref, plan.inputs ?? {}).then((error) => complete({ t: 'pipelines.done', action: 'run', error }, error));
        break;
    }
  };
