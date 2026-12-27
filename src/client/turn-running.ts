/** What the page knows about the worker's turn at one paint. */
export type TurnSigns = {
  /** The worker's status. It trails the turn at both ends: hooks can keep a worker busy after its turn is over. */
  busy: boolean;
  /** The Thread shows a turn that hasn't settled, or the live line names a phase. */
  shown: boolean;
  /** A turn is on its way: a prompt was sent and the office hasn't started on it yet. */
  coming: boolean;
};
const COMING_MS = 4000;
/** Whether the controls are those of a running turn: on from the moment it is asked for until the Thread settles it, once each. */
export class TurnRunning {
  private seen = false;
  private over = false;
  private comingUntil = 0;
  constructor(public running: boolean) {}
  /** A prompt was just accepted. */
  expect(now: number): void {
    void ((this.comingUntil = now + COMING_MS), (this.running = true));
  }
  step({ busy, shown, coming }: TurnSigns, now: number): boolean {
    const due = coming || now < this.comingUntil;
    if (shown) void ((this.seen = true), (this.over = false), (this.comingUntil = 0));
    else if (this.seen) void ((this.seen = false), (this.over = busy));
    else if (!busy) this.over = false;
    return (this.running = shown || due || (busy && !this.over));
  }
  reset(running: boolean): void {
    void ((this.seen = false), (this.over = false), (this.comingUntil = 0), (this.running = running));
  }
}
