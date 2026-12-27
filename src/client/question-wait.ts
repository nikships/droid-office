/** How long the message box waits for a question's card before it gives way without one. */
export const CARD_WAIT_MS = 1600;
/**
 * When the message box makes way for a question. The worker asks a moment before its card can be drawn, and goes on
 * a moment after the card has left, so the two trade places by the card and not by the worker's status.
 */
export class QuestionWait {
  private since: number | undefined;
  private seen = false;
  /** True while the question has the place of the message box. */
  step(asking: boolean, card: boolean, now: number): boolean {
    if (!asking) return void ((this.since = undefined), (this.seen = false)), card;
    this.since ??= now;
    this.seen ||= card;
    return card || (!this.seen && now - this.since >= CARD_WAIT_MS);
  }
  /** A card may still come. */
  get coming(): boolean {
    return this.since !== undefined && !this.seen;
  }
}
