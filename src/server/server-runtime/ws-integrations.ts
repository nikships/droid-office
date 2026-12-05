import { str } from './validation.js';
import type { WsDomain } from './ws-types.js';

import type { ClientTransport, ToastAll, OfficeFactory } from './runtime-types.js';
import type { Setup } from '../setup/index.js';
import type { Subscriptions } from '../subscriptions/index.js';
import type { GeminiConnection } from '../gemini-connection.js';
import type { Benchmarks } from '../benchmarks.js';
import type { Upgrader } from '../upgrade.js';

interface IntegrationsDependencies {
  transport: Pick<ClientTransport, 'sendTo'>;
  factory: OfficeFactory;
  gemini: GeminiConnection;
  flushWakeHolds: () => void;
  benchmarks: Benchmarks;
  setup: Setup;
  subscriptions: Subscriptions;
  upgrader: Upgrader;
  toastAll: ToastAll;
}

export function createIntegrationsHandler({ transport: { sendTo }, factory, gemini, flushWakeHolds, benchmarks, setup, subscriptions, upgrader, toastAll }: IntegrationsDependencies) {
  const handleIntegrations: WsDomain = (action, msg) => {
    const { c, who, done, refuse, stop, defer } = action;
    switch (msg.t) {
      case 'factory.connect':
      case 'factory.disconnect':
      case 'factory.refresh':
      case 'factory.watch':
        factory.message(c.id, who, msg, (reply) => sendTo(c, reply));
        break;
      case 'gemini.connect':
        void gemini.connect(str(msg.key, 512), who, (reply) => sendTo(c, reply)).catch(() => sendTo(c, { t: 'gemini.setup', ok: false, error: 'Gemini connection check failed.' }));
        break;
      case 'gemini.disconnect': {
        const err = gemini.disconnect();
        if (err) return stop(err);
        flushWakeHolds();
        toastAll(`${who} disconnected Gemini Decisions`);
        done();
        break;
      }
      case 'gemini.check':
        void gemini.check((reply) => sendTo(c, reply)).catch(() => sendTo(c, { t: 'gemini.setup', ok: false, error: 'Gemini connection check failed.' }));
        break;
      case 'gemini.wakeFilter': {
        if (typeof msg.on !== 'boolean') return stop('Send {"on": true} or {"on": false}.');
        const err = gemini.setWakeFilterOn(msg.on);
        if (err) return stop(err);
        if (!msg.on) flushWakeHolds();
        done();
        break;
      }
      case 'benchmarks.connect':
      case 'benchmarks.refresh': {
        const isConnect = msg.t === 'benchmarks.connect';
        const pending = isConnect ? benchmarks.connect(str(msg.key, 512), who) : benchmarks.refresh();
        void pending
          .then((error) => {
            sendTo(c, { t: 'benchmarks.setup', ok: !error, ...(error ? { error } : {}) });
            if (!error && isConnect) toastAll(`${who} connected Artificial Analysis benchmarks`);
          })
          .catch(() => sendTo(c, { t: 'benchmarks.setup', ok: false, error: 'Artificial Analysis check failed.' }));
        break;
      }
      case 'benchmarks.disconnect': {
        const err = benchmarks.disconnect();
        if (err) return stop(err);
        done();
        break;
      }
      case 'setup.check':
        setup.message(who, msg);
        subscriptions.message(who, { t: 'subscriptions.refresh' });
        break;
      case 'setup.droid.install':
      case 'setup.droid.signIn':
      case 'setup.droid.signInCancel':
      case 'setup.onboarded':
        setup.message(who, msg);
        break;
      case 'subscriptions.proxy':
      case 'subscriptions.connect':
      case 'subscriptions.connectCancel':
      case 'subscriptions.disconnect':
      case 'subscriptions.provider':
      case 'subscriptions.models':
      case 'subscriptions.refresh':
        subscriptions.message(who, msg);
        break;
      case 'upgrade.check':
        void upgrader.check();
        break;
      case 'upgrade.start':
        defer();
        void upgrader.start(who).then(
          (err) => {
            if (err) return refuse(err);
            toastAll(`${who} is upgrading the office — it restarts when the new version is built`);
            done();
          },
          (err: unknown) => refuse(err instanceof Error ? err.message : 'The upgrade could not start.'),
        );
        break;
    }
    action.unanswered();
  };
  return handleIntegrations;
}
