import type { PaneHost, PaneMode } from './types';
import type { WorkerThread } from '../ui/worker-thread';
import { lines } from './screen';
import { canAnswer, sameMenu, workerMenu, type Menu } from '../../shared/asks';
import { pendingQuestions, questionPresentation, replySummary } from '../../shared/ask-question';
import { draftKey } from '../browser-session';
import { isDaemonRuntime, isHandingOff } from '../daemon-rpc';
import { store } from '../state';
import { h, toast } from '../ui/dom';
import { icon } from '../ui/icons';
import type { QuestionDraft, QuestionReply, openQuestionWorkspace } from '../ui/question-workspace';
import { WHITEBOARD_PANE_ID } from '../dashboard-workspace';
export function createPaneQuestion(host: PaneHost, question: HTMLElement, stage: HTMLElement, works: boolean, tty: boolean, workerId: () => string, currentMode: () => PaneMode | '', currentThread: () => WorkerThread | undefined) {
  let shownMenu: Menu | undefined;
  let questionKey = '';
  let questionDraft: QuestionDraft = { text: '' };
  let questionWorkspace: ReturnType<typeof openQuestionWorkspace> | undefined;
  /** What this pane sent for the questionnaire being asked, by position, for the workspace's step bar. */
  let series = { key: '', answers: {} as Record<number, string> };
  let answered = false;
  let questionReplying = false;
  let answerSettleTimer: number | undefined;
  function reset(next: string) {
    shownMenu = undefined;
    questionKey = '';
    questionDraft = { text: next && next !== WHITEBOARD_PANE_ID ? host.read(draftKey(host.floor(), `${next}:answer`)) : '' };
    series = { key: '', answers: {} };
    answered = false;
    questionReplying = false;
    clearTimeout(answerSettleTimer);
    answerSettleTimer = undefined;
    question.hidden = true;
    question.replaceChildren();
  }
  function paintQuestion(review = false) {
    const id = workerId();
    const mode = currentMode();
    const w = id ? host.worker(id) : undefined;
    if (!w || mode === 'empty' || !mode) return;
    // Native daemon workers render all interactive prompts inline via PromptCard.
    if (isDaemonRuntime(w) || isHandingOff(w)) {
      if (questionWorkspace) questionWorkspace.close();
      question.hidden = true;
      question.replaceChildren();
      return;
    }
    const settling = questionReplying || answerSettleTimer !== undefined;
    if (w.status !== 'needs_input' && question.hidden && !shownMenu && !questionWorkspace && !settling) return;
    const screen = lines(w.id);
    const next = canAnswer(w, screen) ? workerMenu(w, screen) : undefined;
    if (w.status !== 'needs_input') {
      shownMenu = undefined;
      answered = false;
    }
    // The workspace follows the questionnaire: after an answer, or when the owner hasn't started on the
    // shown question (it was answered in the terminal), the next menu replaces it. A started draft waits.
    const untouched = !questionDraft.text.trim() && questionDraft.choices === undefined;
    if ((!shownMenu && next) || review || (next && !questionReplying && !sameMenu(shownMenu, next) && (answered || untouched))) {
      shownMenu = next;
      answered = false;
      questionDraft.choices = undefined;
    }
    const current = sameMenu(shownMenu, next);
    const entries = currentThread()?.entries() ?? [];
    const asked = JSON.stringify(pendingQuestions(entries, w.ask).map((q) => [q.question, q.options]));
    if (asked !== series.key) series = { key: asked, answers: {} };
    const display = shownMenu && questionPresentation(shownMenu, entries, w.ask);
    const supported = !shownMenu?.multiSelect || store.workerAnswerMultiSelect;
    const live = host.live();
    const enabled = live && supported && current && !host.busy(w.id) && !answered && !questionReplying;
    const qs = shownMenu && { menu: shownMenu, entries, ask: w.ask, answers: series.answers, hasReview: !w.cloud, enabled, supported, sending: questionReplying, answered, current, connected: live };
    if (qs) questionWorkspace?.update(qs);
    else if (questionWorkspace && !settling) questionWorkspace.close();
    const key = JSON.stringify([shownMenu, display, current, supported, live, host.busy(w.id), answered, questionReplying, settling, w.status, mode]);
    if (key === questionKey) return;
    questionKey = key;
    question.hidden = !shownMenu && w.status !== 'needs_input';
    if (mode !== 'thread' && question.nextElementSibling !== stage) stage.before(question);
    if (!shownMenu) {
      if (settling) {
        question.replaceChildren(h('div.dash-question-card.quiet', { role: 'status' }, h('p', {}, questionReplying ? 'Sending your answer…' : 'Answer sent. Waiting for the worker’s next move.')));
        return;
      }
      question.replaceChildren(
        h(
          'div.dash-question-card.quiet',
          {},
          h('span.dash-question-icon', {}, icon('alert', 16)),
          h(
            'p',
            {},
            h('b', {}, works ? `${w.name} needs you. ` : `${w.name} is waiting for an answer. `),
            !works
              ? 'The owner answers it.'
              : w.cloud
                ? 'The office can’t answer this one from here: open its Factory session.'
                : !tty
                  ? 'This CLI dialog can’t be answered from a shared view. The owner answers it in the terminal.'
                  : mode === 'thread'
                    ? 'This CLI dialog cannot be answered safely here. Open TTY to continue.'
                    : 'Its screen has no menu the companion can answer safely. Answer it in the terminal below.',
          ),
        ),
      );
      return;
    }
    const menu = shownMenu;
    const intended = host.floor();
    const reply = async (value: QuestionReply, answerMenu: Menu) => {
      if (!host.live() || questionReplying || answered || !host.usable(w.id, intended)) return;
      questionReplying = true;
      questionKey = '';
      paintQuestion();
      const error = await host.action({ t: 'worker.answer', workerId: w.id, menu: answerMenu, ...value }, w.id, intended, 'Answer sent.');
      if (workerId() !== w.id || host.floor() !== intended) return;
      questionReplying = false;
      clearTimeout(answerSettleTimer);
      answerSettleTimer = undefined;
      if (error) {
        toast(error, 'warn');
      } else {
        const sent = questionPresentation(answerMenu, currentThread()?.entries() ?? [], w.ask);
        if (sent.position) series.answers = { ...series.answers, [sent.position]: replySummary(sent, value) };
        answered = true;
        // The timer owns the settling window; the wall clock may not have reached its deadline.
        answerSettleTimer = window.setTimeout(() => {
          answerSettleTimer = undefined;
          questionKey = '';
          paintQuestion();
        }, 3000);
        questionDraft.text = '';
        questionDraft.choices = undefined;
        host.remember(draftKey(intended, `${w.id}:answer`), '');
      }
      questionKey = '';
      paintQuestion();
    };
    question.replaceChildren(
      h(
        'div.dash-question-card',
        {},
        h('div.dash-question-top', {}, h('span.eyebrow', {}, works ? `${w.name} needs your answer` : `${w.name} is asking`), answered ? h('span.pill.done', {}, 'Sent') : null),
        h('h3.dash-question-preview', {}, display?.question ?? menu.question ?? 'Choose an answer'),
        h(
          'div.dash-question-summary',
          {},
          menu.review
            ? 'Review and submit your answers to continue'
            : `${display?.position ? `Question ${display.position} of ${display.total} · ` : ''}${menu.multiSelect ? 'Select all that apply' : 'Select one answer'} · ${menu.choices.length} options`,
        ),
        !works
          ? h('p.note.info', {}, 'View only: the owner answers this one.')
          : h(
              'button.btn.accent',
              {
                type: 'button',
                disabled: !live || questionReplying,
                onclick: () => {
                  if (questionWorkspace || !qs) return;
                  void import('../ui/question-workspace').then(({ openQuestionWorkspace }) => {
                    if (questionWorkspace || !qs) return;
                    questionWorkspace = openQuestionWorkspace({
                      name: w.name,
                      state: qs,
                      draft: questionDraft,
                      onDraft: () => host.remember(draftKey(intended, `${w.id}:answer`), questionDraft.text),
                      reply,
                      review: () => {
                        questionKey = '';
                        paintQuestion(true);
                      },
                      // A cloud worker has no terminal to fall back on.
                      raw: w.cloud || !tty ? undefined : () => host.setView(w.id, 'terminal'),
                      onClose: () => {
                        questionWorkspace = undefined;
                      },
                    });
                  });
                },
              },
              answered ? 'View answer status' : menu.review ? 'Review answers' : 'Answer questions',
            ),
        questionReplying
          ? h('p.note.info', {}, 'Sending your answer…')
          : answered
            ? h('p.note.info', {}, 'Answer sent. Waiting for the worker’s next move.')
            : !current
              ? h('p.note.warn', {}, 'The question changed or was answered elsewhere. Your text is kept; look at the current question before sending anything.')
              : null,
        !current && next
          ? h(
              'button.btn',
              {
                type: 'button',
                onclick: () => {
                  questionKey = '';
                  paintQuestion(true);
                },
              },
              'Show the current question',
            )
          : null,
      ),
    );
  }
  return { reset, paint: paintQuestion, close: () => questionWorkspace?.close() };
}
