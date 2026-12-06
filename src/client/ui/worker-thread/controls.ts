import { buildEffortOptions } from '../../../shared/effort-picker';
import { isAgentEffort, type AgentEffort } from '../../../shared/protocol';
import { contextUsagePercent, contextUsageTone, formatContextPillLabel, formatElapsedCompact, handoffLabel, isDaemonRuntime, isHandingOff, mcpSummaryTone } from '../../daemon-rpc';
import type { Net } from '../../net';
import { claimEscape, h, openModal, toast } from '../dom';
import { effortDial } from '../effort-dial';
import { EFFORT_LABEL } from '../effort-label';
import { icon } from '../icons';
import { droidCatalogue, modelBadgeNode, pickerModel, type DroidModelOption } from '../models';
import { modelPicker, type ModelPicker } from '../model-picker';
import { openContextPopover } from './context-popover';
import { openMcpDrawer } from './mcp-drawer';
import type { ThreadContext } from './types';

export interface DaemonControlsDeps {
  net: Net;
  ctx: ThreadContext;
}

export interface DaemonControlsController {
  /** Top utility bar for daemon workers (rename, context meter, MCP pill, BG processes, handoff banner). */
  topBar: HTMLElement;
  /** Instant composer toolbar controls (Spec/Auto pill, Model picker, Effort picker) + legacy fallback slot. */
  composerChips: HTMLElement[];
  paint(): void;
  dispose(): void;
}

/**
 * Native Daemon controls for Thread View:
 * - Top utility strip: session rename, context meter pill -> Breakdown/Compact modal,
 *   MCP status pill -> MCP & Skills drawer, Background Processes pill -> Kill popover,
 *   and Handoff transition spinner banner.
 * - Composer toolbar: instant Auto/Spec mode toggle, Model picker, and Effort picker
 *   (`worker.daemon.settings` on daemon workers, legacy `worker.setting` on PTY workers).
 */
export function mountDaemonControls(deps: DaemonControlsDeps): DaemonControlsController {
  const { net, ctx } = deps;
  let disposed = false;
  let catalogueModels: DroidModelOption[] = [];
  let catalogueLoaded = false;
  let settingsPending = false;

  // ---- Top Utility Strip -----------------------------------------------------------------------
  const titleText = h('span.wt-daemon-title-text');
  const renameBtn = h('button.btn.icon.sm.ghost.wt-daemon-rename', { type: 'button', title: 'Rename session', 'aria-label': 'Rename session', onclick: () => openRenameModal() }, icon('pencil', 12));
  const titleGroup = h('div.wt-daemon-title', {}, titleText, renameBtn);

  const ctxFill = h('span.wt-ctx-mini-fill');
  const ctxText = h('span.wt-ctx-pill-text');
  const ctxPill = h(
    'button.wt-daemon-pill.wt-ctx-pill',
    {
      type: 'button',
      title: 'Inspect context breakdown & compact session',
      hidden: true,
      onclick: () => {
        const w = ctx.worker();
        openContextPopover({ net, workerId: w.id, workerName: w.name, usage: ctx.liveView()?.context, readOnly: ctx.readOnly });
      },
    },
    icon('gauge', 12),
    ctxText,
    h('span.wt-ctx-mini-track', { 'aria-hidden': 'true' }, ctxFill),
  );

  const mcpDot = h('span.wt-mcp-pill-dot', { 'aria-hidden': 'true' });
  const mcpText = h('span.wt-mcp-pill-text', {}, 'MCP');
  const mcpPill = h(
    'button.wt-daemon-pill.wt-mcp-pill',
    {
      type: 'button',
      title: 'Manage MCP servers & skills',
      onclick: () => {
        const w = ctx.worker();
        openMcpDrawer({ net, workerId: w.id, workerName: w.name, readOnly: ctx.readOnly });
      },
    },
    mcpDot,
    icon('plug', 12),
    mcpText,
  );

  const bgText = h('span.wt-bg-pill-text');
  const bgPill = h(
    'button.wt-daemon-pill.wt-bg-pill',
    {
      type: 'button',
      title: 'Running background processes',
      hidden: true,
      onclick: () => openBgProcessesModal(),
    },
    h('span.spinner.wt-bg-spinner', { 'aria-hidden': 'true' }),
    bgText,
  );

  const handoffText = h('span.wt-handoff-banner-text');
  const handoffBanner = h('div.wt-handoff-banner', { role: 'status', hidden: true }, h('span.spinner', { 'aria-hidden': 'true' }), handoffText);
  const pillsRow = h('div.wt-daemon-pills', {}, titleGroup, h('div.wt-daemon-pills-end', {}, bgPill, ctxPill, mcpPill));
  const topBar = h('div.wt-daemon-bar', { hidden: true }, handoffBanner, pillsRow);

  // ---- Composer Controls: Spec/Auto Pill, Model Picker, Effort Picker --------------------------
  const specModeDot = h('span.wt-mode-dot', { 'aria-hidden': 'true' });
  const specModeLabel = h('span', {}, 'Auto');
  const specModeBtn = h(
    'button.wt-setting.wt-mode-toggle',
    {
      type: 'button',
      'aria-pressed': 'false',
      title: 'Toggle Auto / Spec mode',
      hidden: true,
      onclick: () => void toggleInteractionMode(),
    },
    specModeDot,
    specModeLabel,
  );

  // Legacy passive display slot (used for readOnly, cloud, or non-interactive fallback)
  const legacyModeChip = h('span.wt-setting.wt-mode', { hidden: true }, 'Spec');
  const legacyModelSlot = h('span.wt-model', { hidden: true });

  // Interactive Model Picker
  const picker: ModelPicker = modelPicker({
    label: 'Session model',
    models: [],
    small: true,
    onChange: (nextModelId) => {
      if (!nextModelId) return;
      void applyModelSetting(nextModelId);
    },
  });
  picker.element.classList.add('wt-daemon-model-trigger');
  const modelWrap = h('span.wt-daemon-model-wrap', { hidden: true }, picker.element);

  // Interactive Effort Picker button + anchored popover
  const effortBtn = h('button.wt-setting.wt-daemon-effort-btn', {
    type: 'button',
    'aria-haspopup': 'listbox',
    'aria-expanded': 'false',
    title: 'Change reasoning effort',
    hidden: true,
  });

  let effortPop: HTMLElement | null = null;
  let effortScrim: HTMLElement | null = null;
  let effortWithdraw: (() => void) | null = null;

  const closeEffortPop = (refocus = false) => {
    if (!effortPop) return;
    effortWithdraw?.();
    effortWithdraw = null;
    effortPop.remove();
    effortScrim?.remove();
    effortPop = null;
    effortScrim = null;
    effortBtn.setAttribute('aria-expanded', 'false');
    if (refocus) effortBtn.focus({ preventScroll: true });
  };

  const openEffortPop = () => {
    if (effortPop || effortBtn.disabled) return;
    const worker = ctx.worker();
    const live = ctx.liveView();
    const activeModelId = live?.settings?.model ?? worker.activeModel ?? worker.model;
    const activeEffortRaw = live?.settings?.reasoningEffort ?? worker.activeEffort ?? worker.effort;
    const activeEffort = isAgentEffort(activeEffortRaw) ? activeEffortRaw : undefined;
    const modelMeta = catalogueModels.find((m) => m.id === activeModelId);
    const { options } = buildEffortOptions(modelMeta?.supportedReasoningEfforts, EFFORT_LABEL);
    if (!options.length) return;

    const list = h(
      'div.wt-effort-pop-list',
      { role: 'listbox', 'aria-label': 'Reasoning effort' },
      ...options.map((opt) => {
        const selected = opt.value === activeEffort;
        return h(
          'button.wt-effort-pop-item',
          {
            type: 'button',
            role: 'option',
            'aria-selected': String(selected),
            class: selected ? 'on' : '',
            onclick: () => {
              closeEffortPop(true);
              void applyEffortSetting(opt.value);
            },
          },
          effortDial(opt.value),
          h('span.wt-effort-pop-label', {}, opt.label),
          selected ? icon('check', 12) : null,
        );
      }),
    );

    effortPop = h('div.wt-effort-pop', { role: 'dialog', 'aria-label': 'Reasoning effort' }, h('div.wt-effort-pop-title', {}, 'Reasoning Effort'), list);
    effortScrim = h('div.mp-scrim');
    effortScrim.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      closeEffortPop();
    });

    document.body.append(effortScrim, effortPop);
    const r = effortBtn.getBoundingClientRect();
    const popW = 186;
    const left = Math.min(Math.max(r.left, 12), window.innerWidth - popW - 12);
    const flip = window.innerHeight - r.bottom < 220 && r.top > 200;
    effortPop.style.left = `${left}px`;
    if (flip) {
      effortPop.style.bottom = `${window.innerHeight - r.top + 6}px`;
    } else {
      effortPop.style.top = `${r.bottom + 6}px`;
    }
    effortBtn.setAttribute('aria-expanded', 'true');
    effortWithdraw = claimEscape(effortBtn, () => {
      if (!effortPop) return false;
      closeEffortPop(true);
      return true;
    });
  };

  effortBtn.addEventListener('click', () => (effortPop ? closeEffortPop() : openEffortPop()));

  // Load Droid model catalogue lazily for instant model/effort pickers
  const ensureCatalogue = () => {
    if (catalogueLoaded) return;
    catalogueLoaded = true;
    void droidCatalogue()
      .then((cat) => {
        if (disposed) return;
        catalogueModels = cat.models;
        picker.setModels(cat.models.map(pickerModel));
        paint();
      })
      .catch(() => {
        catalogueLoaded = false;
      });
  };

  // ---- Actions ---------------------------------------------------------------------------------
  const toggleInteractionMode = async () => {
    const w = ctx.worker();
    if (!isDaemonRuntime(w) || ctx.readOnly || settingsPending || !ctx.connected()) return;
    const current = ctx.liveView()?.settings?.interactionMode;
    const next: 'auto' | 'spec' = current === 'spec' ? 'auto' : 'spec';
    settingsPending = true;
    paint();
    const res = await net.request({ t: 'worker.daemon.settings', workerId: w.id, interactionMode: next });
    if (disposed) return;
    settingsPending = false;
    if (!res.ok) toast(res.error ?? 'Could not switch interaction mode.', 'warn');
    paint();
  };

  const applyModelSetting = async (modelId: string) => {
    const w = ctx.worker();
    if (ctx.readOnly || settingsPending || !ctx.connected()) return;
    settingsPending = true;
    paint();
    const res = isDaemonRuntime(w) ? await net.request({ t: 'worker.daemon.settings', workerId: w.id, modelId }) : await net.request({ t: 'worker.setting', workerId: w.id, setting: 'model', value: modelId });
    if (disposed) return;
    settingsPending = false;
    if (!res.ok) toast(res.error ?? 'Could not switch model.', 'warn');
    paint();
  };

  const applyEffortSetting = async (effort: AgentEffort) => {
    const w = ctx.worker();
    if (ctx.readOnly || settingsPending || !ctx.connected()) return;
    settingsPending = true;
    paint();
    const res = isDaemonRuntime(w) ? await net.request({ t: 'worker.daemon.settings', workerId: w.id, reasoningEffort: effort }) : await net.request({ t: 'worker.setting', workerId: w.id, setting: 'effort', value: effort });
    if (disposed) return;
    settingsPending = false;
    if (!res.ok) toast(res.error ?? 'Could not update reasoning effort.', 'warn');
    paint();
  };

  const openRenameModal = () => {
    const w = ctx.worker();
    if (!isDaemonRuntime(w) || ctx.readOnly) return;
    const initial = w.task?.name ?? w.title ?? '';
    const input = h('input.input', { type: 'text', value: initial, maxlength: 120, placeholder: 'Session title…', 'aria-label': 'Session title' });
    const errNote = h('p.note.bad.hidden', { role: 'alert' });
    const cancelBtn = h('button.btn.ghost', { type: 'button', onclick: () => modal.close() }, 'Cancel');
    const saveBtn = h('button.btn.accent', { type: 'submit' }, 'Save Title');
    let saving = false;

    const form = h(
      'form.modal.sm.wt-rename-modal',
      { role: 'dialog', 'aria-label': 'Rename session' },
      h('header', {}, h('div.titles', {}, h('h2', {}, 'Rename Session'), h('p.sub', {}, w.name))),
      h('div.body.stack.tight', {}, h('div.field', {}, h('label', {}, 'Title'), input), errNote),
      h('footer', {}, h('span.grow'), cancelBtn, saveBtn),
    );
    const modal = openModal(form, { size: 'sm', doing: 'renaming session', escCloses: () => !saving });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (saving) return;
      const title = input.value.trim();
      if (!title) {
        errNote.textContent = 'Enter a session title.';
        errNote.classList.remove('hidden');
        return;
      }
      saving = true;
      saveBtn.disabled = true;
      errNote.classList.add('hidden');
      const res = await net.request({ t: 'worker.daemon.rename', workerId: w.id, title });
      saving = false;
      saveBtn.disabled = false;
      if (res.ok) {
        modal.close();
        toast('Session renamed.', 'info');
      } else {
        errNote.textContent = res.error ?? 'Could not rename session.';
        errNote.classList.remove('hidden');
      }
    });
    requestAnimationFrame(() => {
      input.focus();
      input.select();
    });
  };

  const openBgProcessesModal = () => {
    const w = ctx.worker();
    const listWrap = h('div.wt-bg-list.stack.tight');
    const killing = new Set<string>();
    let modalDisposed = false;

    const renderList = () => {
      const procs = ctx.liveView()?.backgroundProcesses ?? [];
      if (!procs.length) {
        listWrap.replaceChildren(h('div.empty-state', {}, h('b', {}, 'No background processes running'), h('p', {}, 'Long-running commands launched by this worker appear here.')));
        return;
      }
      listWrap.replaceChildren(
        ...procs.map((proc) => {
          const busy = killing.has(proc.id);
          const stopBtn = ctx.readOnly
            ? null
            : h(
                'button.btn.sm.danger',
                {
                  type: 'button',
                  disabled: busy,
                  onclick: async () => {
                    killing.add(proc.id);
                    renderList();
                    const res = await net.request({ t: 'worker.daemon.kill_bg', workerId: w.id, processId: proc.id });
                    if (modalDisposed) return;
                    killing.delete(proc.id);
                    if (!res.ok) toast(res.error ?? 'Could not stop process.', 'warn');
                    else toast('Stop signal sent to background process.', 'info');
                    renderList();
                  },
                },
                icon('square', 11),
                h('span', {}, busy ? 'Stopping…' : 'Stop'),
              );
          return h(
            'div.wt-bg-item',
            {},
            h(
              'div.wt-bg-main',
              {},
              h('code.wt-bg-cmd', { title: proc.command }, proc.command),
              h('div.wt-bg-meta', {}, h('span', {}, `Running ${formatElapsedCompact(proc.startedAt)}`), proc.pid ? h('span', {}, `· PID ${proc.pid}`) : null),
            ),
            stopBtn,
          );
        }),
      );
    };

    const content = h(
      'div.modal.wt-bg-modal',
      { role: 'dialog', 'aria-label': `${w.name} background processes` },
      h('header', {}, h('div.titles', {}, h('h2', {}, 'Background Processes'), h('p.sub', {}, w.name))),
      h('div.body', {}, listWrap),
      h('footer', {}, h('span.grow'), h('button.btn.ghost', { type: 'button', onclick: () => modal.close() }, 'Close')),
    );
    const modal = openModal(content, {
      doing: 'viewing background processes',
      onClose: () => {
        modalDisposed = true;
        clearInterval(ticker);
      },
    });
    renderList();
    const ticker = setInterval(() => {
      if (!modalDisposed) renderList();
    }, 1000);
  };

  // ---- Paint -----------------------------------------------------------------------------------
  let lastLegacyBadgeKey = '';
  let lastEffortKey = '';

  const paint = () => {
    const worker = ctx.worker();
    const live = ctx.liveView();
    const daemon = isDaemonRuntime(worker);
    const handingOff = isHandingOff(worker);
    const agent = worker.kind === 'agent';
    const connected = ctx.connected();

    // 1. Top Daemon Utility Bar
    topBar.hidden = !daemon && !handingOff;
    handoffBanner.hidden = !handingOff;
    pillsRow.hidden = !daemon;
    if (handingOff) {
      handoffText.textContent = handoffLabel(worker.runtime);
    }
    if (daemon) {
      const displayTitle = worker.task?.name ?? worker.title ?? 'Native session';
      titleText.textContent = displayTitle;
      titleText.title = displayTitle;
      renameBtn.hidden = ctx.readOnly;
      renameBtn.disabled = !connected;

      // Context Meter pill
      const usage = live?.context;
      ctxPill.hidden = !usage;
      if (usage) {
        const pct = contextUsagePercent(usage.usedTokens, usage.contextBudget);
        const tone = contextUsageTone(pct);
        ctxPill.dataset.tone = tone;
        ctxText.textContent = formatContextPillLabel(usage);
        ctxFill.style.width = `${pct}%`;
        ctxPill.title = `Context: ${usage.usedTokens.toLocaleString()} / ${usage.contextBudget.toLocaleString()} tokens (${pct}%) — click for breakdown & compaction`;
      }

      // MCP Status pill
      const mcp = live?.mcpSummary;
      const mcpTone = mcpSummaryTone(mcp);
      mcpPill.dataset.tone = mcpTone;
      mcpDot.dataset.tone = mcpTone;
      if (mcp) {
        mcpText.textContent = `MCP · ${mcp.connected}`;
        const issues = [mcp.needsAuth > 0 ? `${mcp.needsAuth} needs auth` : '', mcp.failing > 0 ? `${mcp.failing} failed` : ''].filter(Boolean).join(', ');
        mcpPill.title = issues ? `MCP Servers (${mcp.connected}/${mcp.total} connected · ${issues}) — click to manage` : `MCP Servers (${mcp.connected}/${mcp.total} connected) — click to manage`;
      } else {
        mcpText.textContent = 'MCP';
        mcpPill.title = 'Manage MCP servers & skills';
      }
      mcpPill.disabled = !connected;

      // Background Processes pill
      const bg = live?.backgroundProcesses ?? [];
      bgPill.hidden = bg.length === 0;
      if (bg.length > 0) {
        bgText.textContent = `${bg.length} running`;
        bgPill.title = `${bg.length} background process${bg.length === 1 ? '' : 'es'} running — click to view or stop`;
      }
    }

    // 2. Composer Controls
    const activeModel = live?.settings?.model ?? (agent ? (worker.activeModel ?? worker.model) : undefined);
    const activeEffortRaw = live?.settings?.reasoningEffort ?? (agent ? (worker.activeEffort ?? worker.effort) : undefined);
    const activeEffort = isAgentEffort(activeEffortRaw) ? activeEffortRaw : undefined;
    const isSpec = live?.settings?.interactionMode === 'spec';
    const interactive = !ctx.readOnly && agent && !ctx.cloud && (daemon || worker.runtime === 'pty');

    if (interactive) {
      ensureCatalogue();
      // Auto/Spec toggle is only supported instantaneously on daemon runtime
      specModeBtn.hidden = !daemon;
      specModeBtn.classList.toggle('is-spec', isSpec);
      specModeBtn.setAttribute('aria-pressed', String(isSpec));
      specModeLabel.textContent = isSpec ? 'Spec' : 'Auto';
      specModeBtn.disabled = !connected || settingsPending || handingOff;
      specModeBtn.title = isSpec ? 'Spec mode active — click to switch to Auto' : 'Auto mode — click to switch to Spec mode';

      legacyModeChip.hidden = daemon || !isSpec;
      legacyModelSlot.hidden = true;

      modelWrap.hidden = false;
      if (activeModel && picker.value() !== activeModel) picker.set(activeModel);
      picker.setDisabled(!connected || settingsPending || handingOff);

      const modelMeta = catalogueModels.find((m) => m.id === activeModel);
      const { options: effortOptions } = buildEffortOptions(modelMeta?.supportedReasoningEfforts, EFFORT_LABEL);
      effortBtn.hidden = !effortOptions.length;
      effortBtn.disabled = !connected || settingsPending || handingOff;
      const eKey = `${activeEffort ?? ''}:${effortOptions.length}`;
      if (eKey !== lastEffortKey) {
        lastEffortKey = eKey;
        effortBtn.replaceChildren(...(activeEffort ? [effortDial(activeEffort), h('span.wt-effort-btn-label', {}, EFFORT_LABEL[activeEffort])] : [h('span.wt-effort-btn-label', {}, 'Effort')]));
      }
    } else {
      specModeBtn.hidden = true;
      modelWrap.hidden = true;
      effortBtn.hidden = true;
      legacyModeChip.hidden = !isSpec;
      const bKey = JSON.stringify([activeModel, activeEffort]);
      if (bKey !== lastLegacyBadgeKey) {
        lastLegacyBadgeKey = bKey;
        const badge = agent ? modelBadgeNode(activeModel, activeEffort) : undefined;
        legacyModelSlot.hidden = !badge;
        legacyModelSlot.replaceChildren(...(badge ? [badge] : []));
      }
    }
  };

  return {
    topBar,
    composerChips: [specModeBtn, legacyModeChip, modelWrap, effortBtn, legacyModelSlot],
    paint,
    dispose: () => {
      disposed = true;
      picker.close();
      closeEffortPop();
    },
  };
}
