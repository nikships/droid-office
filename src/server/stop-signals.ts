import { Engine } from './rust-engine.js';
export function onStopSignals(shutdown: (keepWorkers: boolean) => Promise<void>, exit: (code: number) => void = (code) => process.exit(code)) {
  const runtime = new Engine('runtime');
  const stop = (signal: NodeJS.Signals) => {
    const plan = runtime.call<{ exit: number } | { keep: boolean; line: string; delay: number } | null>('signal', signal);
    if (!plan) return;
    if ('exit' in plan) return exit(plan.exit);
    for (const stream of [process.stdout, process.stderr]) stream.on('error', () => {});
    console.log(plan.line);
    void shutdown(plan.keep).finally(() => setTimeout(() => exit(0), plan.delay));
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, stop);
}
