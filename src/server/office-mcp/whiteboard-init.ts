import { toolPlan, type Explanation } from './native-tools.js';
import { AppError, initMarkdown } from '../whiteboard-apps.js';
import type { WhiteboardStore } from '../whiteboard.js';
import { workerAuthor } from '../whiteboard-agent.js';
import { ensureCardFolder } from '../whiteboard/card-files.js';
import { checkFileSource, sourceFields } from '../whiteboard/file-source.js';
import { officeError, officeResult, type OfficeMcpCaller } from './index.js';
import { printable } from './whiteboard-format.js';
export type InitArgs = { card: string; template?: 'app' | 'markdown'; title?: string; name?: string; present?: boolean; show?: boolean };
export type InitContext = {
  floor: { id: string; name: string; whiteboard: WhiteboardStore };
  caller: OfficeMcpCaller;
  cwd: string;
  apply: (ops: Record<string, unknown>[], extra?: Record<string, unknown>) => ReturnType<typeof officeResult>;
  deepLink: (card: string) => string | undefined;
  presented?: (result: ReturnType<typeof officeResult>) => Promise<ReturnType<typeof officeResult>>;
  queuePresent?: (floor: { id: string; name: string }, card: string, caller: { id: string; name: string; color: string }) => void;
};
export async function initCard(args: InitArgs, ctx: InitContext): Promise<ReturnType<typeof officeResult>> {
  const { caller, floor, cwd } = ctx;
  const plan = toolPlan<{ title: string; markdown: boolean; show: Record<string, unknown>[]; queue: boolean } | string>('board.init', {
    args,
    ssh: !!caller.worker.ssh,
    worker: caller.worker.id,
    building: caller.building,
    remote: !!caller.worker.remote,
    canQueue: !!ctx.queuePresent,
  });
  if (typeof plan === 'string') return officeError(plan);
  const { title, show } = plan;
  const folder = ensureCardFolder(cwd, caller.worker.id);
  const author = workerAuthor(caller.worker);
  if (plan.markdown) {
    let file: string;
    try {
      file = initMarkdown(folder, title, args.name);
    } catch (e) {
      return officeError(printable(e instanceof AppError ? e.message : `Couldn't write the Markdown file: ${(e as Error).message}`));
    }
    const checked = checkFileSource({ path: file }, cwd);
    if (typeof checked === 'string') return officeError(printable(checked));
    const result = ctx.apply([{ op: 'card.create', card: args.card, title, kind: 'html', content: { load: sourceFields(checked) } }, ...show], { card: args.card, path: file, ...(args.show ? { shown: true } : {}) });
    if (result.isError) return result;
    result.content.push({ type: 'text', text: toolPlan('board.fileNote', { file }) });
    return ctx.presented ? ctx.presented(result) : result;
  }
  let made: { dir: string; files: string[] };
  try {
    made = await floor.whiteboard.apps.init({ card: args.card, title, folder, name: args.name, author });
  } catch (e) {
    return officeError(printable(e instanceof AppError ? e.message : `Couldn't start the app card: ${(e as Error).message}`));
  }
  if (show.length) ctx.apply(show);
  if (plan.queue) ctx.queuePresent?.({ id: floor.id, name: floor.name }, args.card, { id: caller.worker.id, name: caller.worker.name, color: caller.worker.color });
  const result = toolPlan<Explanation>('board.app', { card: args.card, ...made, queue: plan.queue, show: args.show, deepLink: ctx.deepLink(args.card) });
  return officeResult(result.text, result.data);
}
