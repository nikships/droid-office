import type { AskUserPromptQuestion, DaemonPermissionOutcome, DaemonPromptReplyPayload, ThreadInteractivePrompt } from '../../../shared/daemon';
import { isDaemonRuntime } from '../../daemon-rpc';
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
  step: number;
  selected: Map<number, Set<string>>;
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

function clampStep(step: number, total: number): number {
  if (total <= 0) return 0;
  return Math.max(0, Math.min(total - 1, step));
}

function isInteractiveInputTarget(target: EventTarget | null): boolean {
  if (!target || typeof (target as HTMLElement).tagName !== 'string') return false;
  const tag = (target as HTMLElement).tagName.toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (target as HTMLElement).isContentEditable === true;
}

/**
 * Native inline interactive prompt cards anchored above the Thread composer.
 * Handles `ask_user`, `exit_spec_mode`, `pick_options`, and `tool_permission` RPC prompts
 * from `live.prompt` with Luminous dark-capsule chrome and sequential multi-question stepping.
 */
export function mountPromptCard(deps: PromptCardDeps): PromptCardController {
  const { net, ctx } = deps;
  const host = h('section.wt-prompt-card-host', { 'aria-label': 'Interactive prompt', hidden: true });

  let currentRequestId = '';
  let sending = false;
  let errorText = '';
  let askDraft: AskDraft = { step: 0, selected: new Map(), other: new Map() };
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
      askDraft = { step: 0, selected: new Map(), other: new Map() };
    } else if (prompt.kind === 'exit_spec_mode') {
      specDraft = { mode: 'view', editedPlan: prompt.plan, feedback: '' };
    } else if (prompt.kind === 'pick_options') {
      pickDraft = { search: prompt.initialSearch ?? '', selectedIds: new Set(prompt.preselectedIds) };
    }
  };

  const wrapInShell = (kind: ThreadInteractivePrompt['kind'], card: HTMLElement): HTMLElement =>
    h(
      'div.wt-prompt-card-shell',
      {
        'data-prompt-kind': kind,
        'data-lumen-state': sending ? 'submitting' : 'asking',
      },
      card,
    );

  // ---- 1. AskUser Sequential Luminous Card -----------------------------------------------------
  const renderAskUser = (prompt: Extract<ThreadInteractivePrompt, { kind: 'ask_user' }>): HTMLElement => {
    const questions = prompt.questions;
    const total = questions.length;
    askDraft.step = clampStep(askDraft.step, total);

    const questionAnswered = (q: AskUserPromptQuestion): boolean => {
      const picked = askDraft.selected.get(q.index);
      const other = (askDraft.other.get(q.index) ?? '').trim();
      return Boolean((picked && picked.size > 0) || other.length > 0);
    };

    const answerSummary = (q: AskUserPromptQuestion): string => {
      const parts = [...(askDraft.selected.get(q.index) ?? [])];
      const other = (askDraft.other.get(q.index) ?? '').trim();
      if (other) parts.push(other);
      return parts.join(', ');
    };

    const answeredCount = (): number => questions.reduce((n, q) => n + (questionAnswered(q) ? 1 : 0), 0);
    const allAnswered = (): boolean => total > 0 && questions.every(questionAnswered);

    const firstUnansweredPos = (afterPos = -1): number => {
      for (let offset = 1; offset <= total; offset++) {
        const pos = (afterPos + offset + total) % total;
        if (!questionAnswered(questions[pos])) return pos;
      }
      return -1;
    };

    const submitAll = () => {
      if (ctx.readOnly || sending || !allAnswered()) return;
      const answers = questions.map((q) => ({
        index: q.index,
        question: q.question,
        answer: answerSummary(q),
      }));
      void sendReply(prompt, { kind: 'ask_user', answers });
    };

    // Header counters
    const stepFractionEl = h('span.wt-prompt-count', { 'aria-live': 'polite' });
    const answeredBadgeEl = h('span.wt-prompt-answered-pill');
    const progressFillEl = h('div.wt-q-progress-fill');

    // Stepper pills (when multi-question)
    const stepButtons: HTMLButtonElement[] = [];
    const stepperEl =
      total > 1
        ? h(
            'div.wt-q-stepper',
            { role: 'tablist', 'aria-label': 'Questions' },
            ...questions.map((q, idx) => {
              const btn = h(
                'button.wt-q-step',
                {
                  type: 'button',
                  role: 'tab',
                  'data-step': idx,
                  disabled: sending,
                  onclick: () => goToStep(idx),
                },
                h('span.wt-q-step-num', {}, String(idx + 1)),
                h('span.wt-q-step-label', {}, q.topic?.trim() || `Q${idx + 1}`),
              ) as HTMLButtonElement;
              stepButtons.push(btn);
              return btn;
            }),
          )
        : null;

    const progressTrack = total > 1 ? h('div.wt-q-progress', { 'aria-hidden': 'true' }, progressFillEl) : null;
    const bodyEl = h('div.wt-q-body');

    // Footer action controls
    const cancelBtn = h(
      'button.btn.ghost.sm.wt-prompt-cancel',
      {
        type: 'button',
        disabled: ctx.readOnly || sending,
        onclick: () => void sendReply(prompt, { kind: 'ask_user', cancelled: true }),
      },
      'Cancel',
    );

    const prevBtn = h(
      'button.btn.sm.wt-prompt-prev',
      {
        type: 'button',
        disabled: sending || askDraft.step <= 0,
        'aria-label': 'Previous question',
        onclick: () => goToStep(askDraft.step - 1),
      },
      icon('back', 13),
      h('span', {}, 'Back'),
    ) as HTMLButtonElement;

    const jumpUnansweredBtn = h(
      'button.btn.ghost.sm.wt-prompt-unanswered',
      {
        type: 'button',
        hidden: true,
        onclick: () => {
          const target = firstUnansweredPos(askDraft.step);
          if (target >= 0) goToStep(target);
        },
      },
      '',
    ) as HTMLButtonElement;

    const nextLabelEl = h('span', {}, 'Next');
    const nextBtn = h(
      'button.btn.sm.wt-prompt-next',
      {
        type: 'button',
        disabled: sending,
        onclick: () => goToStep(askDraft.step + 1),
      },
      nextLabelEl,
      icon('arrow', 13),
    ) as HTMLButtonElement;

    const submitText = total > 1 ? 'Submit Answers' : 'Submit';
    const submitBtn = h(
      'button.btn.accent.sm.wt-prompt-submit',
      {
        type: 'button',
        disabled: ctx.readOnly || sending || !allAnswered(),
        onclick: submitAll,
      },
      sending ? h('span.spinner', { 'aria-hidden': 'true' }) : icon('check', 13),
      h('span', {}, sending ? 'Submitting…' : submitText),
    ) as HTMLButtonElement;

    // Live interactive references for the active step so selection/typing doesn't recreate inputs
    let activeOptionButtons: HTMLButtonElement[] = [];
    let activeOtherWrap: HTMLElement | undefined;
    let activeOtherInput: HTMLInputElement | undefined;

    const paintStepHeaderAndFooter = () => {
      const done = answeredCount();
      const ready = allAnswered();
      const curQ = questions[askDraft.step];
      const curDone = curQ ? questionAnswered(curQ) : false;

      if (total > 1) {
        stepFractionEl.textContent = `${askDraft.step + 1} of ${total}`;
        answeredBadgeEl.textContent = ready ? 'Ready to submit' : `${done}/${total} answered`;
        answeredBadgeEl.classList.toggle('is-complete', ready);
        progressFillEl.style.width = `${Math.round((done / total) * 100)}%`;

        stepButtons.forEach((btn, idx) => {
          const q = questions[idx];
          const active = idx === askDraft.step;
          const answered = questionAnswered(q);
          const preview = answered ? answerSummary(q) : '';
          btn.classList.toggle('is-active', active);
          btn.classList.toggle('is-answered', answered);
          btn.setAttribute('aria-selected', String(active));
          btn.setAttribute('data-answered', String(answered));
          const numEl = btn.querySelector('.wt-q-step-num');
          if (numEl) {
            if (answered) numEl.replaceChildren(icon('check', 11));
            else numEl.textContent = String(idx + 1);
          }
          btn.title = preview ? `${idx + 1}. ${q.topic || q.question} — ${preview}` : `${idx + 1}. ${q.topic || q.question}`;
        });

        prevBtn.disabled = ctx.readOnly || sending || askDraft.step <= 0;
        const onLast = askDraft.step >= total - 1;
        nextBtn.hidden = onLast;
        if (!onLast) {
          nextLabelEl.textContent = curDone ? 'Next' : 'Skip';
          nextBtn.classList.toggle('accent', curDone && !ready);
          nextBtn.classList.toggle('is-ready', curDone);
        }

        const showSubmit = onLast || ready;
        submitBtn.hidden = !showSubmit;
        submitBtn.disabled = ctx.readOnly || sending || !ready;

        const firstMissing = !ready && onLast ? firstUnansweredPos(askDraft.step) : -1;
        jumpUnansweredBtn.hidden = firstMissing < 0 || ctx.readOnly || sending;
        if (firstMissing >= 0) {
          jumpUnansweredBtn.textContent = `Answer Q${firstMissing + 1}`;
          jumpUnansweredBtn.title = `Jump to unanswered question ${firstMissing + 1}`;
        }
      } else {
        submitBtn.hidden = false;
        submitBtn.disabled = ctx.readOnly || sending || !ready;
      }

      if (activeOtherWrap && activeOtherInput) {
        activeOtherWrap.classList.toggle('is-filled', activeOtherInput.value.trim().length > 0);
      }
    };

    const paintActiveOptions = () => {
      const q = questions[askDraft.step];
      if (!q) return;
      const picked = askDraft.selected.get(q.index) ?? new Set<string>();
      activeOptionButtons.forEach((btn, idx) => {
        const on = picked.has(q.options[idx]);
        btn.classList.toggle('is-selected', on);
        btn.setAttribute('aria-checked', String(on));
        const indicator = btn.querySelector('.wt-prompt-opt-indicator');
        if (indicator) {
          if (on) indicator.replaceChildren(icon('check', 10));
          else indicator.replaceChildren();
        }
      });
      paintStepHeaderAndFooter();
    };

    const toggleOption = (q: AskUserPromptQuestion, opt: string) => {
      if (ctx.readOnly || sending) return;
      const picked = askDraft.selected.get(q.index) ?? new Set<string>();
      askDraft.selected.set(q.index, picked);
      if (q.multiSelect) {
        if (picked.has(opt)) picked.delete(opt);
        else picked.add(opt);
      } else {
        picked.clear();
        picked.add(opt);
        askDraft.other.set(q.index, '');
        if (activeOtherInput) activeOtherInput.value = '';
      }
      paintActiveOptions();
    };

    const renderActiveQuestion = (direction: -1 | 0 | 1 = 0) => {
      const q = questions[askDraft.step];
      if (!q) {
        bodyEl.replaceChildren(h('p.wt-prompt-context', {}, 'No questions provided.'));
        return;
      }

      const picked = askDraft.selected.get(q.index) ?? new Set<string>();
      askDraft.selected.set(q.index, picked);
      const otherVal = askDraft.other.get(q.index) ?? '';
      const multi = Boolean(q.multiSelect);
      activeOptionButtons = [];

      const optList = h(
        'div.wt-prompt-options',
        { role: multi ? 'group' : 'radiogroup', 'aria-label': q.question },
        ...q.options.map((opt, idx) => {
          const desc = q.optionDescriptions?.[idx];
          const selected = picked.has(opt);
          const indicator = h('span.wt-prompt-opt-indicator', { class: multi ? 'is-check' : 'is-radio', 'aria-hidden': 'true' });
          if (selected) indicator.append(icon('check', 10));

          const btn = h(
            'button.wt-prompt-option',
            {
              type: 'button',
              role: multi ? 'checkbox' : 'radio',
              'aria-checked': String(selected),
              'data-multi': String(multi),
              class: selected ? 'is-selected' : '',
              disabled: ctx.readOnly || sending,
              onclick: () => toggleOption(q, opt),
            },
            indicator,
            h('span.wt-prompt-opt-text', {}, h('strong', {}, opt), desc ? h('small', {}, desc) : null),
            idx < 9 ? h('span.wt-prompt-opt-key', { 'aria-hidden': 'true' }, String(idx + 1)) : null,
          ) as HTMLButtonElement;
          activeOptionButtons.push(btn);
          return btn;
        }),
      );

      const otherInput = h('input.input.wt-prompt-other', {
        type: 'text',
        value: otherVal,
        disabled: ctx.readOnly || sending,
        placeholder: q.options.length ? (multi ? 'Or add a custom note…' : 'Other — write your own answer…') : 'Type your answer…',
        'aria-label': `Custom answer for ${q.question}`,
      }) as HTMLInputElement;

      const otherWrap = h('label.wt-prompt-other-wrap', { class: otherVal.trim() ? 'is-filled' : '' }, h('span.wt-prompt-other-icon', { 'aria-hidden': 'true' }, icon('pencil', 13)), otherInput);
      activeOtherWrap = otherWrap;
      activeOtherInput = otherInput;

      otherInput.addEventListener('input', () => {
        askDraft.other.set(q.index, otherInput.value);
        if (!multi && otherInput.value.trim()) {
          picked.clear();
          paintActiveOptions();
        } else {
          paintStepHeaderAndFooter();
        }
      });

      otherInput.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
        event.preventDefault();
        if (total === 1) {
          if (allAnswered()) submitAll();
          return;
        }
        if (askDraft.step < total - 1) {
          goToStep(askDraft.step + 1);
          return;
        }
        if (allAnswered()) submitAll();
        else {
          const nextMissing = firstUnansweredPos(askDraft.step);
          if (nextMissing >= 0) goToStep(nextMissing);
        }
      });

      const stage = h(
        'div.wt-q-stage',
        {
          role: 'tabpanel',
          'data-step': askDraft.step,
          ...(direction !== 0 ? { 'data-dir': direction > 0 ? 'next' : 'prev' } : {}),
        },
        h('div.wt-prompt-q-head', {}, q.topic ? h('span.wt-prompt-chip', {}, q.topic) : null, h('span.wt-prompt-hint-tag', {}, multi ? 'Select all that apply' : 'Choose one')),
        h('h3.wt-prompt-q-text', {}, q.question),
        q.options.length ? optList : null,
        otherWrap,
      );

      bodyEl.replaceChildren(stage);
      bodyEl.scrollTop = 0;
      paintStepHeaderAndFooter();
    };

    const goToStep = (nextStep: number) => {
      const clamped = clampStep(nextStep, total);
      if (clamped === askDraft.step) return;
      const dir: -1 | 1 = clamped > askDraft.step ? 1 : -1;
      askDraft.step = clamped;
      renderActiveQuestion(dir);
      stepButtons[clamped]?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' });
    };

    const actionsEl = ctx.readOnly
      ? h('p.note.info', {}, 'View only: only the owner can answer.')
      : h(
          'div.wt-prompt-actions.is-ask-actions',
          {},
          h('div.wt-prompt-actions-left', {}, cancelBtn, jumpUnansweredBtn),
          total > 1 ? h('div.wt-prompt-actions-right', {}, prevBtn, nextBtn, submitBtn) : h('div.wt-prompt-actions-right', {}, submitBtn),
        );

    const card = h(
      'div.wt-prompt-card.is-ask',
      { tabindex: -1 },
      h(
        'div.wt-prompt-head',
        {},
        h(
          'div.wt-prompt-head-left',
          {},
          h('span.wt-prompt-badge', {}, h('span.wt-prompt-dot', { 'aria-hidden': 'true' }), h('span', {}, `${ctx.worker().name} asks`)),
          prompt.blocking === false ? h('span.wt-prompt-hint-tag', {}, 'Optional') : null,
        ),
        total > 1 ? h('div.wt-prompt-head-right', {}, stepFractionEl, answeredBadgeEl) : null,
      ),
      prompt.context ? h('p.wt-prompt-context', {}, prompt.context) : null,
      stepperEl,
      progressTrack,
      bodyEl,
      errorText ? h('p.note.bad', { role: 'alert' }, errorText) : null,
      actionsEl,
    );

    card.addEventListener('keydown', (event) => {
      if (ctx.readOnly || sending) return;
      const q = questions[askDraft.step];
      if (!q) return;

      if (event.key === 'ArrowLeft' && !isInteractiveInputTarget(event.target) && total > 1) {
        if (askDraft.step > 0) {
          event.preventDefault();
          goToStep(askDraft.step - 1);
        }
        return;
      }
      if (event.key === 'ArrowRight' && !isInteractiveInputTarget(event.target) && total > 1) {
        if (askDraft.step < total - 1) {
          event.preventDefault();
          goToStep(askDraft.step + 1);
        }
        return;
      }

      if (!event.metaKey && !event.ctrlKey && !event.altKey && !isInteractiveInputTarget(event.target)) {
        const digit = Number(event.key);
        if (Number.isInteger(digit) && digit >= 1 && digit <= 9 && digit <= q.options.length) {
          event.preventDefault();
          toggleOption(q, q.options[digit - 1]);
          return;
        }
      }

      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && allAnswered()) {
        event.preventDefault();
        submitAll();
      }
    });

    renderActiveQuestion(0);
    return card;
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
          'button.btn.accent.sm.wt-prompt-submit',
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
        'button.btn.accent.sm.wt-prompt-submit',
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
          'button.btn.accent.sm.wt-prompt-submit',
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
      h(
        'div.wt-prompt-head',
        {},
        h('span.wt-prompt-badge', {}, h('span.wt-prompt-dot', { 'aria-hidden': 'true' }), icon('sparkles', 13), h('span', {}, 'Specification Ready')),
        prompt.planPath ? h('span.wt-prompt-path', { title: prompt.planPath }, prompt.planPath) : null,
      ),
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
      'button.btn.accent.sm.wt-prompt-submit',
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
            const indicator = h('span.wt-prompt-opt-indicator', { class: prompt.multi ? 'is-check' : 'is-radio', 'aria-hidden': 'true' });
            if (on) indicator.append(icon('check', 10));
            return h(
              'button.wt-prompt-option.wt-pick-row',
              {
                type: 'button',
                role: prompt.multi ? 'checkbox' : 'radio',
                'aria-checked': String(on),
                'data-multi': String(prompt.multi),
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
              indicator,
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
      h('div.wt-prompt-head', {}, h('span.wt-prompt-badge', {}, h('span.wt-prompt-dot', { 'aria-hidden': 'true' }), icon('layers', 13), h('span', {}, prompt.title))),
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
      h('div.wt-prompt-head', {}, h('span.wt-prompt-badge', {}, h('span.wt-prompt-dot', { 'aria-hidden': 'true' }), icon('lock', 13), h('span', {}, 'Permission Required')), h('span.wt-prompt-chip', {}, prompt.toolName)),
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
              'button.btn.accent.sm.wt-prompt-submit',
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
    host.replaceChildren(wrapInShell(prompt.kind, card));
  };

  const paint = () => {
    const w = ctx.worker();
    const prompt = ctx.liveView()?.prompt;
    const allowRuntime = !w.runtime || isDaemonRuntime(w);
    const show = Boolean(prompt && ctx.active() && ctx.connected() && allowRuntime);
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
    const key = `${prompt.requestId}:${prompt.kind}:${ctx.readOnly}:${sending}:${errorText}:${w.name}`;
    if (key !== lastRenderKey || isNew) {
      lastRenderKey = key;
      render(prompt);
    }
    if (wasHidden || isNew) {
      deps.onShown?.();
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => host.scrollIntoView?.({ block: 'nearest' }));
      }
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
