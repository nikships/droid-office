import type { DaemonPermissionOutcome, DaemonPromptReplyPayload, ThreadInteractivePrompt } from '../../../shared/daemon';
import type { Net } from '../../net';
import { h, toast } from '../dom';
import { icon } from '../icons';
import { markdown } from '../markdown';
import type { ThreadContext } from './types';

export interface PromptCardDeps {
  net: Net;
  ctx: ThreadContext;
  onShown?: () => void;
}

export interface PromptCardController {
  element: HTMLElement;
  isShowing(): boolean;
  paint(): void;
  dispose(): void;
}

interface AskDraft {
  /** Selected option strings per question index. */
  selected: Map<number, Set<string>>;
  /** Custom "Other" text per question index. */
  other: Map<number, string>;
}

interface SpecDraft {
  mode: 'view' | 'edit' | 'feedback';
  editedPlan: string;
  feedback: string;
}

interface PickDraft {
  search: string;
  selectedIds: Set<string>;
}

/**
 * Native inline interactive prompt cards anchored above the Thread composer.
 * Handles `ask_user`, `exit_spec_mode`, `pick_options`, and `tool_permission` RPC prompts
 * from `live.prompt` without bouncing the user to Raw TTY.
 */
export function mountPromptCard(deps: PromptCardDeps): PromptCardController {
  const { net, ctx } = deps;
  const host = h('section.wt-prompt-card-host', { 'aria-label': 'Interactive prompt', hidden: true });

  let currentRequestId = '';
  let sending = false;
  let errorText = '';
  let askDraft: AskDraft = { selected: new Map(), other: new Map() };
  let specDraft: SpecDraft = { mode: 'view', editedPlan: '', feedback: '' };
  let pickDraft: PickDraft = { search: '', selectedIds: new Set() };
  let lastRenderKey = '';

  const sendReply = async (prompt: ThreadInteractivePrompt, payload: DaemonPromptReplyPayload) => {
    if (sending || ctx.readOnly) return;
    sending = true;
    errorText = '';
    render(prompt);
    const kind = prompt.kind === 'exit_spec_mode' || prompt.kind === 'tool_permission' ? 'permission' : prompt.kind;
    const res = await net.request({
      t: 'worker.daemon.prompt_reply',
      workerId: ctx.worker().id,
      promptRequestId: prompt.requestId,
      kind,
      payload,
    });
    sending = false;
    if (!res.ok) {
      errorText = res.error ?? 'Could not submit response.';
      toast(errorText, 'warn');
      render(prompt);
    }
  };

  const resetDraftFor = (prompt: ThreadInteractivePrompt) => {
    currentRequestId = prompt.requestId;
    sending = false;
    errorText = '';
    if (prompt.kind === 'ask_user') {
      askDraft = { selected: new Map(), other: new Map() };
    } else if (prompt.kind === 'exit_spec_mode') {
      specDraft = { mode: 'view', editedPlan: prompt.plan, feedback: '' };
    } else if (prompt.kind === 'pick_options') {
      pickDraft = { search: prompt.initialSearch ?? '', selectedIds: new Set(prompt.preselectedIds) };
    }
  };

  // ---- 1. AskUser Card -------------------------------------------------------------------------
  const renderAskUser = (prompt: Extract<ThreadInteractivePrompt, { kind: 'ask_user' }>): HTMLElement => {
    const canSubmit = () =>
      prompt.questions.every((q) => {
        const picked = askDraft.selected.get(q.index);
        const other = (askDraft.other.get(q.index) ?? '').trim();
        return (picked && picked.size > 0) || other.length > 0;
      });

    const submitBtn = h(
      'button.btn.accent.sm',
      {
        type: 'button',
        disabled: ctx.readOnly || sending || !canSubmit(),
        onclick: () => {
          const answers = prompt.questions.map((q) => {
            const picked = [...(askDraft.selected.get(q.index) ?? [])];
            const other = (askDraft.other.get(q.index) ?? '').trim();
            if (other) picked.push(other);
            return { index: q.index, question: q.question, answer: picked.join(', ') };
          });
          void sendReply(prompt, { kind: 'ask_user', answers });
        },
      },
      sending ? h('span.spinner', { 'aria-hidden': 'true' }) : icon('check', 13),
      h('span', {}, sending ? 'Submitting…' : 'Submit Answers'),
    );

    const cancelBtn = h(
      'button.btn.ghost.sm',
      {
        type: 'button',
        disabled: ctx.readOnly || sending,
        onclick: () => void sendReply(prompt, { kind: 'ask_user', cancelled: true }),
      },
      'Cancel',
    );

    const syncSubmit = () => {
      submitBtn.disabled = ctx.readOnly || sending || !canSubmit();
    };

    const questionNodes = prompt.questions.map((q, qIdx) => {
      const picked = askDraft.selected.get(q.index) ?? new Set<string>();
      askDraft.selected.set(q.index, picked);
      const otherVal = askDraft.other.get(q.index) ?? '';
      const multi = !!q.multiSelect;
      const optionBtns: HTMLButtonElement[] = [];

      const updateOptionVisuals = () => {
        optionBtns.forEach((btn, i) => {
          const on = picked.has(q.options[i]);
          btn.classList.toggle('is-selected', on);
          btn.setAttribute('aria-checked', String(on));
        });
        syncSubmit();
      };

      const optList = h(
        'div.wt-prompt-options',
        { role: multi ? 'group' : 'radiogroup', 'aria-label': q.question },
        ...q.options.map((opt, i) => {
          const desc = q.optionDescriptions?.[i];
          const selected = picked.has(opt);
          const btn = h(
            'button.wt-prompt-option',
            {
              type: 'button',
              role: multi ? 'checkbox' : 'radio',
              'aria-checked': String(selected),
              class: selected ? 'is-selected' : '',
              disabled: ctx.readOnly || sending,
              onclick: () => {
                if (multi) {
                  if (picked.has(opt)) picked.delete(opt);
                  else picked.add(opt);
                } else {
                  picked.clear();
                  picked.add(opt);
                  askDraft.other.set(q.index, '');
                  otherInput.value = '';
                }
                updateOptionVisuals();
              },
            },
            h('span.wt-prompt-opt-indicator', { class: multi ? 'is-check' : 'is-radio', 'aria-hidden': 'true' }),
            h('span.wt-prompt-opt-text', {}, h('strong', {}, opt), desc ? h('small', {}, desc) : null),
          );
          optionBtns.push(btn);
          return btn;
        }),
      );

      const otherInput = h('input.input.wt-prompt-other', {
        type: 'text',
        value: otherVal,
        disabled: ctx.readOnly || sending,
        placeholder: multi ? 'Or add a custom answer…' : 'Other (custom answer)…',
        'aria-label': `Custom answer for ${q.question}`,
      });
      otherInput.addEventListener('input', () => {
        askDraft.other.set(q.index, otherInput.value);
        if (!multi && otherInput.value.trim()) {
          picked.clear();
          updateOptionVisuals();
        } else {
          syncSubmit();
        }
      });

      return h(
        'div.wt-prompt-question',
        {},
        h(
          'div.wt-prompt-q-head',
          {},
          q.topic ? h('span.wt-prompt-chip', {}, q.topic) : null,
          prompt.questions.length > 1 ? h('span.wt-prompt-step', {}, `${qIdx + 1} / ${prompt.questions.length}`) : null,
          multi ? h('span.wt-prompt-hint-tag', {}, 'Select all that apply') : null,
        ),
        h('p.wt-prompt-q-text', {}, q.question),
        q.options.length ? optList : null,
        otherInput,
      );
    });

    return h(
      'div.wt-prompt-card.is-ask',
      {},
      h(
        'div.wt-prompt-head',
        {},
        h('span.wt-prompt-badge', {}, icon('message', 13), h('span', {}, `${ctx.worker().name} is asking`)),
        prompt.questions.length > 1 ? h('span.wt-prompt-count', {}, `${prompt.questions.length} questions`) : null,
      ),
      prompt.context ? h('p.wt-prompt-context', {}, prompt.context) : null,
      h('div.wt-prompt-questions.stack', {}, ...questionNodes),
      errorText ? h('p.note.bad', { role: 'alert' }, errorText) : null,
      ctx.readOnly ? h('p.note.info', {}, 'View only: only the owner can answer.') : h('div.wt-prompt-actions', {}, cancelBtn, submitBtn),
    );
  };

  // ---- 2. ExitSpecMode Plan Approval Card ------------------------------------------------------
  const renderExitSpec = (prompt: Extract<ThreadInteractivePrompt, { kind: 'exit_spec_mode' }>): HTMLElement => {
    const submitSpec = (selectedOption: DaemonPermissionOutcome, extra?: { comment?: string; editedSpecContent?: string }) => {
      void sendReply(prompt, { kind: 'permission', selectedOption, ...extra });
    };

    let bodyNode: HTMLElement;
    let actionNodes: HTMLElement[];

    if (specDraft.mode === 'edit') {
      const editor = h('textarea.input.wt-spec-editor', {
        rows: 10,
        disabled: ctx.readOnly || sending,
        'aria-label': 'Edit specification plan',
      });
      editor.value = specDraft.editedPlan;
      editor.addEventListener('input', () => {
        specDraft.editedPlan = editor.value;
      });
      bodyNode = h('div.wt-spec-edit-wrap', {}, editor);
      actionNodes = [
        h(
          'button.btn.ghost.sm',
          {
            type: 'button',
            disabled: sending,
            onclick: () => {
              specDraft.mode = 'view';
              render(prompt);
            },
          },
          'Back to Preview',
        ),
        h(
          'button.btn.accent.sm',
          {
            type: 'button',
            disabled: ctx.readOnly || sending,
            onclick: () => submitSpec('proceed_edit', { editedSpecContent: specDraft.editedPlan }),
          },
          icon('check', 13),
          h('span', {}, sending ? 'Submitting…' : 'Save & Approve Plan'),
        ),
      ];
    } else if (specDraft.mode === 'feedback') {
      const fbInput = h('textarea.input.wt-spec-feedback', {
        rows: 3,
        placeholder: 'Describe what to revise in the plan…',
        disabled: ctx.readOnly || sending,
        'aria-label': 'Revision feedback',
      });
      fbInput.value = specDraft.feedback;
      const sendFbBtn = h(
        'button.btn.accent.sm',
        {
          type: 'button',
          disabled: ctx.readOnly || sending || !specDraft.feedback.trim(),
          onclick: () => submitSpec('cancel', { comment: specDraft.feedback.trim() }),
        },
        icon('arrowUp', 13),
        h('span', {}, sending ? 'Sending…' : 'Send Feedback'),
      );
      fbInput.addEventListener('input', () => {
        specDraft.feedback = fbInput.value;
        sendFbBtn.disabled = ctx.readOnly || sending || !specDraft.feedback.trim();
      });
      bodyNode = h('div.wt-spec-feedback-wrap.stack.tight', {}, h('div.wt-spec-plan.wt-spec-plan-compact', {}, markdown(prompt.plan)), fbInput);
      actionNodes = [
        h(
          'button.btn.ghost.sm',
          {
            type: 'button',
            disabled: sending,
            onclick: () => {
              specDraft.mode = 'view';
              render(prompt);
            },
          },
          'Back',
        ),
        sendFbBtn,
      ];
    } else {
      bodyNode = h('div.wt-spec-plan', {}, markdown(prompt.plan));
      actionNodes = [
        h(
          'button.btn.ghost.sm',
          {
            type: 'button',
            disabled: ctx.readOnly || sending,
            onclick: () => submitSpec('cancel'),
          },
          'Cancel',
        ),
        h(
          'button.btn.sm',
          {
            type: 'button',
            disabled: ctx.readOnly || sending,
            onclick: () => {
              specDraft.mode = 'feedback';
              render(prompt);
            },
          },
          'Revise with Feedback',
        ),
        h(
          'button.btn.sm',
          {
            type: 'button',
            disabled: ctx.readOnly || sending,
            onclick: () => {
              specDraft.mode = 'edit';
              render(prompt);
            },
          },
          icon('pencil', 12),
          h('span', {}, 'Edit Plan'),
        ),
        h(
          'button.btn.sm',
          {
            type: 'button',
            disabled: ctx.readOnly || sending,
            onclick: () => submitSpec('proceed_once'),
          },
          'Proceed Once',
        ),
        h(
          'button.btn.accent.sm',
          {
            type: 'button',
            disabled: ctx.readOnly || sending,
            onclick: () => submitSpec('proceed_auto_run'),
          },
          sending ? h('span.spinner', { 'aria-hidden': 'true' }) : icon('sparkles', 13),
          h('span', {}, sending ? 'Starting…' : 'Approve & Build'),
        ),
      ];
    }

    return h(
      'div.wt-prompt-card.is-spec',
      {},
      h('div.wt-prompt-head', {}, h('span.wt-prompt-badge', {}, icon('sparkles', 13), h('span', {}, 'Specification Ready')), prompt.planPath ? h('span.wt-prompt-path', { title: prompt.planPath }, prompt.planPath) : null),
      prompt.title ? h('h3.wt-spec-title', {}, prompt.title) : null,
      bodyNode,
      errorText ? h('p.note.bad', { role: 'alert' }, errorText) : null,
      ctx.readOnly ? h('p.note.info', {}, 'View only: only the owner can approve this specification.') : h('div.wt-prompt-actions.wrap', {}, ...actionNodes),
    );
  };

  // ---- 3. PickOptions Card ---------------------------------------------------------------------
  const renderPickOptions = (prompt: Extract<ThreadInteractivePrompt, { kind: 'pick_options' }>): HTMLElement => {
    const searchInput = h('input.input.wt-pick-search', {
      type: 'search',
      value: pickDraft.search,
      placeholder: 'Filter options…',
      'aria-label': `Filter ${prompt.title}`,
      disabled: ctx.readOnly || sending,
    });
    const listWrap = h('div.wt-pick-list', { role: prompt.multi ? 'group' : 'radiogroup', 'aria-label': prompt.title });
    const submitBtn = h(
      'button.btn.accent.sm',
      {
        type: 'button',
        disabled: ctx.readOnly || sending || !pickDraft.selectedIds.size,
        onclick: () => void sendReply(prompt, { kind: 'pick_options', selectedIds: [...pickDraft.selectedIds] }),
      },
      sending ? h('span.spinner', { 'aria-hidden': 'true' }) : icon('check', 13),
      h('span', {}, sending ? 'Submitting…' : 'Confirm'),
    );

    const paintRows = () => {
      const q = pickDraft.search.trim().toLowerCase();
      const matched = q ? prompt.rows.filter((r) => r.label.toLowerCase().includes(q) || (r.detail?.toLowerCase().includes(q) ?? false)) : prompt.rows;
      if (!matched.length) {
        listWrap.replaceChildren(h('p.wt-pick-empty', {}, prompt.emptyText || 'No matching options.'));
      } else {
        listWrap.replaceChildren(
          ...matched.map((row) => {
            const on = pickDraft.selectedIds.has(row.id);
            return h(
              'button.wt-prompt-option.wt-pick-row',
              {
                type: 'button',
                role: prompt.multi ? 'checkbox' : 'radio',
                'aria-checked': String(on),
                class: on ? 'is-selected' : '',
                disabled: ctx.readOnly || sending,
                onclick: () => {
                  if (prompt.multi) {
                    if (pickDraft.selectedIds.has(row.id)) pickDraft.selectedIds.delete(row.id);
                    else pickDraft.selectedIds.add(row.id);
                  } else {
                    pickDraft.selectedIds.clear();
                    pickDraft.selectedIds.add(row.id);
                  }
                  submitBtn.disabled = ctx.readOnly || sending || !pickDraft.selectedIds.size;
                  paintRows();
                },
              },
              h('span.wt-prompt-opt-indicator', { class: prompt.multi ? 'is-check' : 'is-radio', 'aria-hidden': 'true' }),
              h('span.wt-prompt-opt-text', {}, h('strong', {}, row.label), row.detail ? h('small', {}, row.detail) : null),
            );
          }),
        );
      }
    };

    searchInput.addEventListener('input', () => {
      pickDraft.search = searchInput.value;
      paintRows();
    });
    paintRows();

    return h(
      'div.wt-prompt-card.is-pick',
      {},
      h('div.wt-prompt-head', {}, h('span.wt-prompt-badge', {}, icon('layers', 13), h('span', {}, prompt.title))),
      prompt.hint ? h('p.wt-prompt-context', {}, prompt.hint) : null,
      prompt.rows.length > 5 ? searchInput : null,
      listWrap,
      errorText ? h('p.note.bad', { role: 'alert' }, errorText) : null,
      ctx.readOnly
        ? h('p.note.info', {}, 'View only: only the owner can choose.')
        : h('div.wt-prompt-actions', {}, h('button.btn.ghost.sm', { type: 'button', disabled: sending, onclick: () => void sendReply(prompt, { kind: 'pick_options', cancelled: true }) }, 'Cancel'), submitBtn),
    );
  };

  // ---- 4. Tool Permission Card -----------------------------------------------------------------
  const renderPermission = (prompt: Extract<ThreadInteractivePrompt, { kind: 'tool_permission' }>): HTMLElement => {
    const reply = (selectedOption: DaemonPermissionOutcome) => void sendReply(prompt, { kind: 'permission', selectedOption });
    return h(
      'div.wt-prompt-card.is-permission',
      {},
      h('div.wt-prompt-head', {}, h('span.wt-prompt-badge', {}, icon('lock', 13), h('span', {}, 'Permission Required')), h('span.wt-prompt-chip', {}, prompt.toolName)),
      prompt.summary ? h('p.wt-prompt-context', {}, prompt.summary) : null,
      prompt.filePath ? h('div.wt-perm-path', { title: prompt.filePath }, icon('file', 13), h('code', {}, prompt.filePath)) : null,
      prompt.command ? h('pre.wt-perm-cmd', {}, prompt.command) : null,
      errorText ? h('p.note.bad', { role: 'alert' }, errorText) : null,
      ctx.readOnly
        ? h('p.note.info', {}, 'View only: only the owner can approve tool execution.')
        : h(
            'div.wt-prompt-actions.wrap',
            {},
            h('button.btn.ghost.sm', { type: 'button', disabled: sending, onclick: () => reply('cancel') }, 'Cancel'),
            h('button.btn.sm', { type: 'button', disabled: sending, onclick: () => reply('proceed_auto_run') }, 'Auto-run'),
            h('button.btn.sm', { type: 'button', disabled: sending, onclick: () => reply('proceed_always') }, 'Always Allow'),
            h(
              'button.btn.accent.sm',
              { type: 'button', disabled: sending, onclick: () => reply('proceed_once') },
              sending ? h('span.spinner', { 'aria-hidden': 'true' }) : icon('check', 13),
              h('span', {}, sending ? 'Approving…' : 'Approve Once'),
            ),
          ),
    );
  };

  const render = (prompt: ThreadInteractivePrompt) => {
    let card: HTMLElement;
    if (prompt.kind === 'ask_user') card = renderAskUser(prompt);
    else if (prompt.kind === 'exit_spec_mode') card = renderExitSpec(prompt);
    else if (prompt.kind === 'pick_options') card = renderPickOptions(prompt);
    else card = renderPermission(prompt);
    host.replaceChildren(card);
  };

  const paint = () => {
    const prompt = ctx.liveView()?.prompt;
    const show = !!prompt && ctx.active() && ctx.connected();
    const wasHidden = host.hidden;
    host.hidden = !show;
    if (!show || !prompt) {
      if (currentRequestId) {
        currentRequestId = '';
        lastRenderKey = '';
        host.replaceChildren();
      }
      return;
    }
    const isNew = prompt.requestId !== currentRequestId;
    if (isNew) resetDraftFor(prompt);
    const key = `${prompt.requestId}:${prompt.kind}:${ctx.readOnly}:${sending}:${errorText}`;
    if (key !== lastRenderKey || isNew) {
      lastRenderKey = key;
      render(prompt);
    }
    if (wasHidden || isNew) {
      deps.onShown?.();
      requestAnimationFrame(() => host.scrollIntoView({ block: 'nearest' }));
    }
  };

  return {
    element: host,
    isShowing: () => !host.hidden,
    paint,
    dispose: () => {
      host.replaceChildren();
    },
  };
}
