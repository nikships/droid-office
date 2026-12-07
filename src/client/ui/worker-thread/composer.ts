import { PROMPT_MAX } from '../../../shared/prompts';
import { canQueueSlash, nativeCopy, nativeLimits, slashOf, slashRefusal } from '../../../shared/slash-commands';
import { isAsleep, isBusy } from '../../../shared/status';
import { threadPrompts } from '../../../shared/thread-turns';
import { isDaemonRuntime, isHandingOff } from '../../daemon-rpc';
import type { Net } from '../../net';
import { recallPrompt } from '../../prompt-recall';
import { store } from '../../state';
import { attachComposerAssist } from '../composer-assist';
import { h } from '../dom';
import { icon } from '../icons';
import { promptImages } from '../images';
import { insertQuote } from '../thread-compose';
import { attachQuoteReply } from '../thread-md-quote';
import type { DaemonControlsController } from './controls';
import { mountQueuePanel } from './queue-panel';
import type { ThreadContext } from './types';

export interface ComposerDeps {
  net: Net;
  ctx: ThreadContext;
  daemonControls: DaemonControlsController;
  isPromptShowing: () => boolean;
  openMcp: (tab?: 'mcp' | 'skills') => void;
  openContext: () => void;
  sidePanel: HTMLElement;
  isSideOpen: () => boolean;
  closeSide: () => Promise<void>;
  openLimits: () => void;
  openCopy: () => void;
  onSubmitted: () => void;
  updateControls: () => void;
}

export interface ComposerController {
  form: HTMLFormElement;
  input: HTMLTextAreaElement;
  paintQueue: () => void;
  paintSettings: () => void;
  paintSlash: () => void;
  syncScope: () => void;
  loadSlash: () => void;
  setDraft: (text: string, focus?: boolean) => void;
  updateControls: () => void;
  dropZone: (zone: HTMLElement, mark?: HTMLElement) => void;
  attachQuote: (root: HTMLElement) => void;
  dispose: () => void;
}

const shortcut = (key: string, label: string) => h('span.wt-shortcut', {}, h('span.key', {}, key), label);

/** Composer textarea, paste chips, images/dropzone, slash/@file autocomplete, queue panel, Spec mark and model badge, and send/steer/queue/stop actions. */
export function mountThreadComposer(deps: ComposerDeps): ComposerController {
  const { net, ctx } = deps;
  const screen = ctx.cloud ? undefined : ctx.opts.screen;
  let sending = false;
  let stopping = false;

  // Keys go straight to the attached terminal, as Raw TTY types them: an office before term.input
  // confirmations would answer a confirmed send with a refusal after typing the keys anyway.
  const typeKeys = (data: string) => net.send({ t: 'term.input', workerId: ctx.worker().id, data });

  // ---- Composer, Slash Commands, and @file Workspace Mention Autocomplete ------------------------
  const input = h('textarea.wt-input', { rows: 1, maxlength: 20000, placeholder: `Reply to ${ctx.worker().name}…`, 'aria-label': `Message to ${ctx.worker().name}` });
  input.value = ctx.opts.draft;

  // Up and Down walk this conversation's prompts in the input, as Droid's prompt history does.
  let recallAt = -1;
  let recallDraft = '';
  const assist = attachComposerAssist({
    input,
    scope: () => {
      const worker = ctx.worker();
      return {
        floor: ctx.opts.floor,
        workerId: worker.id,
        slash: !ctx.cloud && worker.kind === 'agent',
        mentions: !ctx.cloud && worker.kind === 'agent' && !worker.lost,
      };
    },
    factoryConnected: () => store.factory.connection.connected && !store.factory.connection.rejected,
    onChange: (draft) => {
      recallAt = -1;
      ctx.opts.onDraft(draft);
      ctx.setTold('');
      deps.updateControls();
    },
  });
  const { mentionMenu, slashMenu, pasteChips } = assist;
  const draftText = () => assist.expand();

  const edited = () => {
    recallAt = -1;
    ctx.setTold('');
    assist.onInput();
    ctx.opts.onDraft(draftText());
    deps.updateControls();
  };
  input.addEventListener('input', edited);

  const recall = (event: KeyboardEvent): boolean => {
    if (event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) return false;
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return false;
    if (input.selectionStart !== input.selectionEnd) return false;
    const caret = input.selectionStart ?? input.value.length;
    // Right after a recall the caret sits at the end and the arrows keep walking; inside the text they move it.
    const browsing = recallAt >= 0 && caret === input.value.length;
    if (!browsing) {
      if (event.key === 'ArrowUp' && input.value.slice(0, caret).includes('\n')) return false;
      if (event.key === 'ArrowDown' && (recallAt < 0 || input.value.slice(caret).includes('\n'))) return false;
    }
    const prompts = threadPrompts(ctx.history.entries);
    if (!prompts.length) return false;
    if (recallAt < 0) recallDraft = input.value;
    const next = recallPrompt(prompts, recallAt, event.key === 'ArrowUp' ? 'up' : 'down', recallDraft);
    input.value = next.text;
    edited();
    recallAt = next.index;
    input.setSelectionRange(next.text.length, next.text.length);
    return true;
  };

  const queuePanel = mountQueuePanel({
    ctx,
    screen,
    onEditMessage: (text) => {
      input.value = text;
      edited();
      input.focus();
    },
    updateControls: deps.updateControls,
  });

  const images = promptImages(input, ctx.worker().id);
  const file = h('input.hidden', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp', multiple: true, 'aria-label': 'Choose pictures' });
  file.addEventListener('change', () => {
    images.add([...(file.files ?? [])]);
    file.value = '';
  });
  const attach = h('button.btn.icon.sm.ghost.wt-attach', { type: 'button', 'aria-label': 'Add files and images', title: 'Add files and images', onclick: () => file.click() }, icon('plus', 15));
  const paintSettings = () => {
    deps.daemonControls.paint();
  };

  let daemonCmdsWorker = '';
  let daemonCmdsAt = 0;
  let daemonCmdsInFlight = false;
  const loadSlashCommands = () => {
    const worker = ctx.worker();
    if (!isDaemonRuntime(worker)) {
      assist.setDaemonCommands(undefined);
      assist.loadSlash();
      return;
    }
    if (!ctx.connected() || ctx.disposed()) return;
    if (daemonCmdsWorker === worker.id && Date.now() - daemonCmdsAt < 60_000) return;
    if (daemonCmdsInFlight) return;
    daemonCmdsInFlight = true;
    const requestedFor = worker.id;
    void net
      .requestDaemon({ t: 'worker.daemon.commands_list', workerId: requestedFor }, 'worker.daemon.commands_list')
      .then((res) => {
        daemonCmdsInFlight = false;
        if (ctx.disposed() || ctx.worker().id !== requestedFor) return;
        if ('commands' in res && Array.isArray(res.commands)) {
          daemonCmdsWorker = requestedFor;
          daemonCmdsAt = Date.now();
          assist.setDaemonCommands(res.commands);
        } else {
          assist.setDaemonCommands(undefined);
          assist.loadSlash();
        }
      })
      .catch(() => {
        daemonCmdsInFlight = false;
      });
  };

  // While a turn runs, Send steers it (Droid reads the message now) and Queue holds it for after the turn.
  const queue = h('button.btn.sm.wt-queue', { type: 'button', title: 'Send once this turn is over', onclick: () => void submit(true) }, 'Queue');
  const sendLabel = h('span', {}, 'Send');
  const send = h('button.btn.sm.accent.wt-send', { type: 'submit' }, sendLabel, icon('arrowUp', 15));
  const stop = h('button.btn.sm.wt-stop', { type: 'button', 'aria-label': 'Stop turn', title: 'Cancel  Esc', onclick: () => stopTurn() }, h('span.wt-stop-symbol', { 'aria-hidden': true }), h('span.wt-stop-label', {}, 'Stop'));
  const hint = h('span.wt-send-hint');
  const box = h(
    'div.wt-compose-box',
    {},
    images.element,
    pasteChips,
    input,
    h('div.wt-compose-bar', {}, attach, ...deps.daemonControls.composerChips, deps.daemonControls.composerPills, hint, h('div.wt-send-buttons', {}, stop, queue, send)),
  );
  box.addEventListener('click', (event) => {
    if (!input.disabled && event.target instanceof Element && !event.target.closest('button, .pimgs, textarea')) input.focus();
  });
  const shell = h('div.wt-compose-shell', {}, box);
  const form = h('form.wt-composer', { 'data-lumen-state': 'idle', 'data-has-draft': 'false' }, mentionMenu, slashMenu, deps.sidePanel, file, queuePanel.element, shell);
  if (!ctx.readOnly) images.dropZone(form);

  const clearDraft = () => {
    input.value = '';
    recallAt = -1;
    ctx.opts.onDraft('');
    ctx.setTold('');
    assist.reset();
  };

  const submit = async (queueSend = false) => {
    if ((queueSend ? queue.disabled || queue.hidden : send.disabled) || sending) return;
    const worker = ctx.worker();
    const text = draftText().trim();
    const live = ctx.active() && !ctx.disposed() && !queueSend;
    if (live && nativeLimits(text, store.factory.connection.connected && !store.factory.connection.rejected)) {
      deps.openLimits();
      clearDraft();
      deps.updateControls();
      return;
    }
    if (live && !ctx.cloud && nativeCopy(text)) {
      deps.openCopy();
      clearDraft();
      deps.updateControls();
      return;
    }
    const daemon = isDaemonRuntime(worker);
    if (live && daemon) {
      const cmdName = text.trim().toLowerCase();
      if (cmdName === '/mcp' || cmdName === '/connectors') {
        deps.openMcp('mcp');
        clearDraft();
        deps.updateControls();
        return;
      }
      if (cmdName === '/skills') {
        deps.openMcp('skills');
        clearDraft();
        deps.updateControls();
        return;
      }
      if (cmdName === '/context') {
        deps.openContext();
        clearDraft();
        deps.updateControls();
        return;
      }
    }
    const dialog = !ctx.cloud && !daemon && ctx.opts.noTerminal && !queueSend ? slashOf(text)?.command : undefined;
    const refused = ctx.cloud
      ? undefined
      : dialog?.kind === 'tty'
        ? `/${dialog.name} opens one of Droid’s dialogs, which only its terminal shows. The owner can run it.`
        : slashRefusal(text, worker.name, isBusy(worker.status), assist.slashList(), queueSend);
    if (refused) {
      ctx.setTold(refused);
      deps.updateControls();
      return;
    }
    if (!text && !images.ids().length && !images.busy()) return input.focus();
    if (text.length > PROMPT_MAX) {
      ctx.setTold(`This message is ${text.length.toLocaleString('en-US')} characters, over the ${PROMPT_MAX.toLocaleString('en-US')}-character limit. Remove some pasted text.`);
      deps.updateControls();
      return;
    }
    const active = document.activeElement;
    const keepFocus = active === input || (active instanceof Node && form.contains(active));
    const restoreFocus = () => {
      if (keepFocus && !input.disabled && !form.hidden && input.isConnected && (!document.activeElement || document.activeElement === document.body || form.contains(document.activeElement))) {
        input.focus({ preventScroll: true });
      }
    };
    sending = true;
    deps.updateControls();
    await images.settled();
    const current = ctx.worker();
    if (ctx.disposed() || !ctx.active() || !ctx.connected() || current.status === 'needs_input' || ctx.opts.blocked?.()) {
      sending = false;
      deps.updateControls();
      restoreFocus();
      return;
    }
    const pendingGroup = isBusy(current.status) ? (queueSend || ctx.cloud ? 'queued' : 'steering') : undefined;
    // Without a loaded history fence, no old matching message can prove delivery when the screen reconciles the queue.
    const after = ctx.received() || !screen ? queuePanel.sequence() : Number.MAX_SAFE_INTEGER;
    const hasImage = images.ids().length > 0;
    const result = await ctx.opts.send({ t: 'worker.prompt', workerId: current.id, prompt: text, images: images.ids(), queue: queueSend });
    sending = false;
    if (!result) {
      if (pendingGroup) queuePanel.recordSent(text, hasImage, after, pendingGroup);
      images.take();
      clearDraft();
      if (ctx.history.historical) ctx.history.clear(ctx.worker().sessionId);
      deps.onSubmitted();
    }
    ctx.setError(result ?? '');
    deps.updateControls();
    // Droid answers most of its slash commands with a dialog, which only its terminal shows (PTY mode only).
    if (!result && !ctx.cloud && !isDaemonRuntime(current) && !queueSend && slashOf(text)?.command?.kind === 'tty') ctx.opts.raw?.();
    else restoreFocus();
  };

  const stopTurn = () => {
    if (stop.disabled) return;
    if (ctx.cloud || ctx.opts.interrupt || isDaemonRuntime(ctx.worker())) {
      stopping = true;
      deps.updateControls();
      void ctx.opts.send({ t: 'worker.interrupt', workerId: ctx.worker().id }).then((why) => {
        stopping = false;
        ctx.setTold(why ?? '');
        deps.updateControls();
      });
      return;
    }
    // Escape is the CLI's own cancel path, and requires the normal worker attachment.
    ctx.setTold(typeKeys('\u001b') ? '' : 'Disconnected. Nothing was sent.');
    deps.updateControls();
  };

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void submit();
  });

  input.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (sending) {
      if (event.key === 'Enter' && !event.shiftKey) event.preventDefault();
      return;
    }
    if (assist.handleKeydown(event)) return;
    if (recall(event)) {
      event.preventDefault();
      return;
    }
    const worker = ctx.worker();
    if (event.key === 'Escape' && !event.shiftKey && (deps.isSideOpen() || isBusy(worker.status))) {
      event.preventDefault();
      event.stopPropagation();
      // An open side chat takes Escape first, as it does in Droid.
      if (deps.isSideOpen()) void deps.closeSide();
      else stopTurn();
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void submit(!ctx.cloud && (event.ctrlKey || event.metaKey) && isBusy(worker.status));
    }
  });

  let wasThinking = false;
  let readyTimer: ReturnType<typeof setTimeout> | undefined;

  const updateControls = () => {
    const worker = ctx.worker();
    const broken = worker.cloud?.error;
    const blocked = ctx.opts.blocked?.();
    const handingOff = isHandingOff(worker);
    const promptShowing = deps.isPromptShowing();
    const allowed = !ctx.readOnly && ctx.active() && ctx.connected() && !ctx.disposed() && (ctx.opts.promptWakes || !isAsleep(worker.status)) && !worker.lost && !broken && !blocked && !handingOff;
    const waiting = worker.status === 'needs_input' || promptShowing;
    form.hidden = ctx.readOnly || waiting || !!blocked;
    input.disabled = !allowed || waiting;
    input.readOnly = sending;
    if (input.disabled || sending) {
      assist.paintSlash();
      assist.closeMention();
    }
    attach.disabled = input.disabled || sending;
    const busy = isBusy(worker.status);
    const thinking = busy || sending;
    const hasDraft = Boolean(input.value.trim() || images.ids().length);
    form.dataset.hasDraft = String(hasDraft);
    if (thinking) {
      if (readyTimer) {
        clearTimeout(readyTimer);
        readyTimer = undefined;
      }
      form.dataset.lumenState = 'thinking';
    } else if (wasThinking) {
      form.dataset.lumenState = 'ready';
      if (readyTimer) clearTimeout(readyTimer);
      readyTimer = setTimeout(() => {
        readyTimer = undefined;
        if (form.dataset.lumenState === 'ready') form.dataset.lumenState = 'idle';
      }, 320);
    } else if (!readyTimer) {
      form.dataset.lumenState = 'idle';
    }
    wasThinking = thinking;
    send.disabled = input.disabled || sending;
    send.hidden = (busy || waiting) && !hasDraft;
    // Factory holds a cloud worker's message until its turn is over: there's nothing to steer with.
    queue.hidden = !busy || ctx.cloud || !hasDraft;
    queue.disabled = input.disabled || sending || !canQueueSlash(draftText()) || queuePanel.busy();
    queue.title = 'Queue for after this turn  Ctrl+Enter';
    stop.hidden = !busy && !waiting;
    stop.disabled = !allowed || sending || stopping;
    const label = sending ? 'Sending…' : busy ? (ctx.cloud ? 'Queue' : 'Steer') : 'Send';
    sendLabel.textContent = label;
    send.classList.toggle('icon', !sending && !busy);
    send.setAttribute('aria-label', busy || sending ? label : 'Send message');
    send.title = busy ? (ctx.cloud ? `Sent to ${worker.name} once this turn is over` : `Steer ${worker.name} at its next step  ⏎`) : 'Send ⏎';
    const placeholder = () => {
      if (handingOff) return 'Switching runtime…';
      if (broken) return `${worker.name} can’t take messages`;
      if (waiting) return 'Respond to the questionnaire above...';
      if (!worker.sessionId && !ctx.opts.promptWakes) return 'Waiting for session...';
      if (ctx.introNow()) return `Tell ${worker.name} what you want done…`;
      if (busy) return 'Enter to steer  ·  Ctrl+Enter to queue';
      return 'Type your message...';
    };
    input.placeholder = placeholder();
    if (ctx.cloud || busy || isDaemonRuntime(worker)) hint.replaceChildren();
    else if (worker.kind === 'agent') hint.replaceChildren(shortcut('@', 'files'), shortcut('/', 'commands'));
    else hint.replaceChildren(shortcut('/', 'commands'));
  };

  let detachQuote: (() => void) | undefined;

  return {
    form,
    input,
    paintQueue: queuePanel.paint,
    paintSettings,
    paintSlash: () => assist.paintSlash(),
    syncScope: () => {
      daemonCmdsWorker = '';
      daemonCmdsAt = 0;
      assist.syncScope();
      loadSlashCommands();
    },
    loadSlash: () => loadSlashCommands(),
    setDraft: (text, focus = false) => {
      input.value = text;
      edited();
      if (focus) input.focus();
    },
    updateControls,
    dropZone: (zone, mark) => {
      if (!ctx.readOnly) images.dropZone(zone, mark);
    },
    attachQuote: (root) => {
      detachQuote = attachQuoteReply(
        root,
        (_quote, text) => {
          const next = insertQuote(input.value, input.selectionStart ?? input.value.length, input.selectionEnd ?? input.value.length, text);
          if (!next) return;
          input.value = next.value;
          input.focus();
          input.setSelectionRange(next.cursor, next.cursor);
          edited();
        },
        () => ctx.active() && !input.disabled && form.checkVisibility(),
      );
    },
    dispose: () => {
      if (readyTimer) clearTimeout(readyTimer);
      assist.dispose();
      detachQuote?.();
      images.discard();
    },
  };
}
