import { monitorEventLoopDelay } from 'node:perf_hooks';
import { formatWithOptions } from 'node:util';
import type { EventInput, TelemetryStore } from './store.js';

export function observeDiagnostics(store: TelemetryStore, counts: () => { clients: number; statuses: string[] }, record: (input: EventInput) => void) {
  const delay = monitorEventLoopDelay();
  delay.enable();
  const timer = setInterval(() => {
    store.event('metrics', { ...counts(), ns: delay.percentile(99), rss: process.memoryUsage.rss() });
    delay.reset();
  }, 60_000).unref();
  const problem = (where: string, args: unknown[]): EventInput => {
    const error = args.find((v) => v instanceof Error) ?? new Error(where);
    const message = formatWithOptions({ depth: null, maxStringLength: null, maxArrayLength: null, customInspect: false }, ...args);
    return { src: 'server', surface: 'office', type: 'server.error', d: { where, name: error.name, message, stack: error.stack, args } };
  };
  const original = { error: console.error, warn: console.warn };
  for (const level of ['error', 'warn'] as const) {
    console[level] = (...args: unknown[]) => {
      original[level](...args);
      record(problem(args[0] === 'droid-office: unhandled rejection' ? 'unhandledRejection' : `console.${level}`, args));
    };
  }
  const fatal = (err: Error, origin: string) => store.fatal(problem(origin, [err]));
  const desktop = (value: unknown) => {
    store.event('desktop', value);
  };
  process.on('uncaughtExceptionMonitor', fatal);
  process.on('message', desktop);
  return () => {
    process.off('uncaughtExceptionMonitor', fatal);
    process.off('message', desktop);
    Object.assign(console, original);
    clearInterval(timer);
    delay.disable();
  };
}
