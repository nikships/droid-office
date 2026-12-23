import { generateLabel, type LabelRequest } from './factory/sdk/label.js';
export type { LabelRequest, LabelReply } from './factory/sdk/label.js';

// Always run in the isolated label HOME, with session sync, tools and hooks disabled.
const controller = new AbortController();
process.once('disconnect', () => controller.abort());
process.once('message', async (request: LabelRequest) => {
  const reply = await generateLabel(request, controller.signal);
  if (process.connected) {
    process.send?.(reply);
    process.disconnect?.();
  }
});
