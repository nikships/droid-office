/** Give different wordings of one action the same identity. Put it above the aim when the subject fills the lower half. */
export type Prompt = string | { text: string; action?: string; above?: boolean };

export const promptText = (prompt: Prompt | null) => (typeof prompt === 'string' ? prompt : (prompt?.text ?? null));
const action = (prompt: Prompt) => (typeof prompt === 'string' ? prompt : (prompt.action ?? prompt.text));
export const samePrompt = (a: Prompt | null, b: Prompt | null) => a !== null && b !== null && action(a) === action(b);
