import type { WorkerInfo } from '../../../shared/protocol';
import type { Net } from '../../net';
import { h, openModal, toast } from '../dom';
import { icon } from '../icons';

export interface HandoffOptions {
  net: Net;
  worker: WorkerInfo;
  to: 'pty' | 'daemon';
  onSuccess?: () => void;
}

/**
 * Confirmation modal for bidirectional runtime handoff (`daemon <-> pty`).
 * Automatically handles `code: 'busy'` responses by prompting "Worker is mid-turn — Interrupt & Switch?"
 * and resending with `interrupt: true`.
 */
export function openRuntimeHandoffModal(opts: HandoffOptions): void {
  const { net, worker, to, onSuccess } = opts;
  const toPty = to === 'pty';
  let busyMode = false;
  let sending = false;

  const heading = h('h2', {}, toPty ? 'Switch to Raw TTY?' : 'Switch to Native Thread?');
  const copy = h(
    'p.wt-handoff-copy',
    {},
    toPty
      ? 'This closes the native daemon session and resumes `droid --resume` in a local PTY terminal. Instant native controls (Model, Spec, Context, MCP) pause until you switch back.'
      : 'This stops the local PTY terminal and reattaches the session directly to the native daemon runtime with full instant controls and inline prompts.',
  );
  const busyCallout = h('div.note.warn.hidden', { role: 'status' });
  const errNote = h('p.note.bad.hidden', { role: 'alert' });
  const cancelBtn = h('button.btn.ghost', { type: 'button', onclick: () => modal.close() }, 'Cancel');
  const confirmBtn = h('button.btn.accent', { type: 'button' }, icon(toPty ? 'terminal' : 'sparkles', 13), h('span', {}, toPty ? 'Switch to Raw TTY' : 'Switch to Native'));

  const content = h(
    'div.modal.sm.wt-handoff-modal',
    { role: 'dialog', 'aria-label': toPty ? 'Switch to Raw TTY' : 'Switch to Native Thread' },
    h('header', {}, h('div.titles', {}, heading, h('p.sub', {}, worker.name))),
    h('div.body.stack', {}, copy, busyCallout, errNote),
    h('footer', {}, h('span.grow'), cancelBtn, confirmBtn),
  );

  const modal = openModal(content, {
    size: 'sm',
    doing: toPty ? 'handing off to Raw TTY' : 'returning to Native Thread',
    escCloses: () => !sending,
    backdropCloses: false,
  });

  const setBusyPrompt = (detail?: string) => {
    busyMode = true;
    heading.textContent = 'Worker is mid-turn';
    busyCallout.textContent = detail ? `${detail} Interrupt the active turn and switch now?` : 'Worker is mid-turn — Interrupt & Switch?';
    busyCallout.classList.remove('hidden');
    errNote.classList.add('hidden');
    confirmBtn.replaceChildren(icon('bolt', 13), h('span', {}, 'Interrupt & Switch'));
  };

  const runHandoff = async (interrupt: boolean) => {
    if (sending) return;
    sending = true;
    errNote.classList.add('hidden');
    cancelBtn.disabled = true;
    confirmBtn.disabled = true;
    confirmBtn.replaceChildren(h('span.spinner', { 'aria-hidden': 'true' }), h('span', {}, toPty ? 'Switching to Raw TTY…' : 'Switching to Native…'));

    const res = await net.request({ t: 'worker.handoff', workerId: worker.id, to, ...(interrupt ? { interrupt: true } : {}) }, 45_000);
    sending = false;
    cancelBtn.disabled = false;
    confirmBtn.disabled = false;

    if (res.ok) {
      modal.close();
      toast(toPty ? `${worker.name} switched to Raw TTY.` : `${worker.name} switched to Native Thread.`, 'info');
      onSuccess?.();
      return;
    }

    if (res.code === 'busy' && !interrupt) {
      setBusyPrompt(res.error);
      return;
    }

    errNote.textContent = res.error ?? 'Runtime handoff failed.';
    errNote.classList.remove('hidden');
    confirmBtn.replaceChildren(icon(busyMode ? 'bolt' : toPty ? 'terminal' : 'sparkles', 13), h('span', {}, busyMode ? 'Interrupt & Switch' : toPty ? 'Switch to Raw TTY' : 'Switch to Native'));
  };

  confirmBtn.addEventListener('click', () => void runHandoff(busyMode));
}
