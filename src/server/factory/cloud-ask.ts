import { Engine } from '../rust-engine.js';
import type { Menu } from '../../shared/asks.js';
import type { AskedQuestion } from '../../shared/protocol.js';
export const ANSWER_MAX = 20_000;
export type CloudAskQuestion = { index: number; topic?: string; question: string; options: string[]; descriptions?: (string | undefined)[]; multiSelect: boolean };
export type CloudAsk = { requestId: string; toolCallId: string; questions: CloudAskQuestion[] };
export type AskReply = { choice?: number; choices?: number[]; text?: string };
const logic = new Engine('factory');
export function cloudAsk(requestId: unknown, params: unknown) {
  return logic.call<CloudAsk | null>('cloud.question.parse', { requestId, params }) ?? undefined;
}
export const askedQuestions = (ask: CloudAsk) => logic.call<AskedQuestion[]>('cloud.question.asked', ask);
export const askMenu = (q: CloudAskQuestion) => logic.call<Menu>('cloud.question.menu', q);
export function askAnswer(current: Menu | undefined, shown: Menu, reply: AskReply) {
  return logic.call<{ answer: string } | { error: string }>('cloud.question.answer', { current, shown, reply });
}
