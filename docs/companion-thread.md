# Companion thread design

**Implemented spec · web/Mac companion and the shared Android/iOS Thread screen.** A live Thread reads as one calm, continuous document. Nothing on screen disappears, comes back, changes kind or jumps. Words appear as the model writes them, and the status line only says what is true. The server decides what there is to show; the clients draw it.

## The page

From top to bottom: the prompt, its **turn row**, steps and commentary in the order they happened, what is still being written, the **live line**, then the end of the page.

| Part | What it is |
| --- | --- |
| Prompt | A content-width bubble on the right with left-aligned text, at most 80% of the reading column (90% when the pane is under 560 px). A prompt with only pictures has no empty bubble. Long prompts are clamped with **Show all**. |
| Turn row | One line under the prompt with a hairline: `Working for 12s`, later `Worked for 26s`. It is the one disclosure for everything the turn did. |
| Steps | One quiet line each: a verb and its subject, with paths and commands in mono. Panels are for output, diffs and decisions. A chevron means there is something to open. |
| Commentary and answer | Plain Markdown on the same left edge. Both stay visible when the turn folds. |
| Live line | The last thing in the transcript, one fixed-height line: what the worker is doing now. |

Touch targets are at least 44 px (48 dp on Android). Text size, width, spacing, theme and motion settings apply to every part.

## What the server sends

Types: `src/shared/thread-live.ts`, `src/shared/thread-presentation/types.ts`. `THREAD_MODEL_VERSION` names the presentation's shape; a client that gets another version asks for a reload.

### One frame, one message

A pushed `thread.snapshot` or `thread.delta` carries `live`, computed from the same page. `thread.live` goes alone only when nothing but the live state changed. A client applies entries and live state together, in one paint. Replies to a `thread.read` carry no live state, but the office sends it again right after one, so a client that missed an update is whole again. `live.after` names the newest entry the state was computed for, so a client holds back a state that doesn't fit its page. When none that fits has come after 1.5 s, an update went missing: the web companion then drops the text that was still being written, keeps only the glyph while the worker works, and asks for the transcript again every 5 s.

### What is still being written

```ts
type ThreadPending = { id: string; kind: 'thinking' | 'text'; text: string; since: number; until?: number };
pending?: ThreadPending[];                             // oldest first
landed?: Record<string, string>;                       // id here → entry id, for the rest of the turn
prompt?: { id: string; text: string; since: number };  // on its way to the transcript
```

- An `id` holds from the block's first character until it lands, whatever its text becomes.
- `until` marks a finished block that isn't saved yet. It stays pending until the message that carries its entry, and that same message names it in `landed`. No message has it in both places or in neither.
- A finished line is never rewritten. Only the last line of an open block can change.
- Blocks stand in the order they were written. A block that landed is never offered again.
- A thought counts from the end of the record before it until it stops growing. Its saved entry gets the same time (`WorkerThreadReader.timed`), so `Thought for 3s` stays the same as it lands. A thought nobody watched is timed from the session file, which also counts what the model wrote after it in the same message.
- `prompt` is what a worker was hired, forked or woken with. It is there from the first frame, before a session exists (`thread.live` then has no `sessionId`), and lands like a block. While one is on its way, `SessionStart` leaves the worker `working`. A prompt sent to a resting worker is shown the same way, about half a second before Droid has it on record; if Droid doesn't start on it within 5 s, it goes again. Commands (`/`, `!`) and messages with pictures wait for the record.

**Where the text comes from.** Droid saves a message only when it is complete, but paints it to its terminal about four times a second. `src/server/thread-screen/` reads the terminal and its scrollback back into Markdown: `rows.ts` keeps the rows, `blocks.ts` finds the thoughts and replies of the current turn, `markdown.ts` rebuilds paragraphs, lists, tables, fences, quotes, emphasis and links, and `pending.ts` gives blocks their identity by their order in the turn, never by their words. Tool output, hook rows, side chats and earlier turns are never blocks. Something that covers, clears or reflows the terminal takes nothing back. A block is matched only with what its own turn saved: an entry that was there before the block first showed is the same one only word for word, so a reply that starts like an earlier one keeps growing. The session file stays the only source of saved text. When the last client leaves, the office lets go of the terminal's rows and keeps the turn's blocks and ids for the next one. Reading never writes to the terminal, resizes it or changes the worker.

What a terminal can't tell, until the saved text arrives:

- Heading levels: every heading is `##`. The Thread draws the first three levels alike, so nothing shrinks when the level becomes known.
- Droid paints inline code and bold with the same bytes, so the words decide (`isCode`): their shape, whether the conversation has quoted them or shown them on a line of their own (`quoted.ts`), and the code they follow in a list. Over 20,000 words from saved replies, about one in thirty was guessed wrong by shape alone; it is corrected when the message is saved.
- After a change of width, rows are read again once Droid has drawn them at the new one.
- A tab in code is eight spaces, and a link is `text (address)`.
- Short blocks often appear whole, and a reply's last words can come with the saved message.
- Droid never saves a reply that was stopped. It stays on the page until the next prompt.

Cloud workers send no `pending`: their entries grow in place from Factory's own stream. Factory records no turn outcomes, so a prompt after a call without a result starts a new turn, unless that result still comes: then the prompt steered it.

### One phase

`phase: { kind, label }` is the live line's text and the only place that says what the worker does. It says only what is true as the message leaves. It is absent once the turn is over, in the same message as its outcome. `threadLivePhase` picks the first that applies:

| Kind | Evidence | Label |
| --- | --- | --- |
| `blocked` | A question, approval or spec waits for the owner | `Waiting for your answer`, `Needs approval`, `Awaiting review`, `Needs your input` |
| `operation` | Worktree setup, compaction, a model retry, an owed wake | `Setting up its worktree`, `Compacting conversation`, `Retry 2 · Rate limited`, `Waiting for background work` |
| `reply` | A text block is growing | `Writing reply` |
| `tool` | A named call is running | `Reading package.json`, `Writing hello.md`, `Running thread label tests` |
| `thinking` | A thought is growing, or the spinner says Thinking, nothing runs and no reply stands last | `Thinking` |
| `working` | Droid plans, or a Script runs that has called nothing yet | `Planning next steps`, `Running a script` |
| `working` | Busy, with nothing to name | `Working`, the **wordless** phase: clients draw only the glyph |

A finished thought or reply is no evidence. After a finished reply the line stays wordless until a call runs or a new thought is painted: Droid's spinner says Thinking whenever it waits for the model, and a plan update has no row and no phase. The call that is named is the one that has run longest, so the label holds while others come and go beside it, and it is always one that still runs. The line never counts the others: the rows above account for each of them. While Droid waits for a Script (`WaitFor`), its running call is named. `AskUser` and `ExitSpecMode` block from the moment the call is on record, before their hook arrives.

`src/server/thread-phase.ts` steadies it by delaying words on their way in, never on their way out:

- A call is named once it has run for 400 ms, so one that is over sooner only shows in its row. An unseen thought waits 250 ms, `Planning next steps` and `Running a script`, which are mostly over within two seconds, after 2.5 s. Growing text, a painted thought, an operation and a wait on the owner don't wait.
- When words stop being true, the same message names what is true by then, or goes wordless, however briefly they showed. A call that has ended is never said to run.
- A call counts from its own start. One that takes over from another call waits its 400 ms from then on: calls that ran side by side end in quick succession, and the line would only flick through their names.

The hub publishes again when a label comes due.

The turn is over at its outcome record, even while hooks keep the process busy. A stopped turn is over even while background work is still winding down. An idle worker that owes an automatic wake is still working; a detached process alone does not keep it so.

### Stop

Both clients stop a turn with `worker.interrupt`. The server lets a message that is still being typed go through first, presses Escape and waits up to 2 s for Droid to rest. Droid then puts the waiting steers together in its own input box and keeps the queued messages in a queue it never sends, so the next prompt would be glued to them. The server takes them all back (`src/server/worker-runtime/undelivered.ts`):

- It accounts for every row of Droid's box and queue with the messages it typed there, counting repeats and the rows Droid hides behind `+3 more`. Only when every item is known does it empty both, one input line at a time until the screen shows the box empty. Otherwise it leaves them alone and tells whoever pressed Stop. A draft the owner typed in the terminal is never one of them. After an Escape in the terminal itself, the next prompt clears the box the same way first.
- What it keeps is the sender's own text and picture ids, never the hints and file paths added for Droid.
- One Stop runs at a time per worker. A second one joins it, and both get the same result.

The messages then wait with the worker, across restarts of the office, until a client says it has them:

```ts
{ t: 'worker.returned'; workerId: string; messages: { id: string; text: string; images?: string[] }[] }  // office → client, oldest first
{ t: 'worker.returned.taken'; workerId: string; ids: string[] }                                            // client → office
```

- They are offered to one client at a time that has the worker's Thread open and may message it, first to the one that pressed Stop. A client that leaves or disconnects before it answers passes them on. With nobody there they are offered when the Thread is next opened. A guest who may only look never gets them.
- `text` can be empty when a message was only pictures. `GET /api/prompt/image?floor=&worker=&id=` shows a picture that is waiting, with the same access as sending one.
- The office clears automatically generated notes without returning them. An agent's `office_worker_interrupt` gets the messages as a note.

### The turn row and its steps

```ts
{ kind: 'turn', id: 'turn:<turnId>', turnId, from, to, current, startedAt?, outcome?, durationMs?, label, steps, failed }
```

- It follows the prompt that starts the turn, from the turn's first moment on. A steer starts no other, nor does a queued message Droid takes in before the turn ends. Droid writes the turn's outcome first and then one for each of those prompts; only the first counts. A session opened again starts a new turn even when the last one has no outcome. A prompt that is still on its way has its turn row from the first moment, `Working` without a clock. The row keeps its place after its prompt has left the loaded window.
- Label: `Working` while current, then `Worked for 26s`, `Stopped after 12s` or `Turn failed after 3s`. The clock starts at `0s` and ticks once a second. It never goes back: where the record falls a moment short of what the clock already showed, the label keeps the larger time while it is on screen. It runs only while the Thread is in view and connected. Calls that were still running when the owner stopped their turn are cancelled and don't count as failed, even if Droid said more after starting them or only says that they were interrupted. Calls a crash left behind stay failed. Without a duration it is `Work details`; a settled turn with neither duration nor steps has no row.
- Duration is wall time from prompt to outcome, waits included. If either end is missing there is none; it is never guessed.
- `steps` counts what opening it reveals, steps after the answer included. `failed` counts incidents; a failed Script and the call that failed it are one.
- While the turn runs, steps are only ever added. Ids don't change and no group opens or closes itself.
- Commands in a row that say the same are one line with a count, `Read the tests × 4`, also while the turn runs. It opens to the single calls and counts the failed ones. The line takes the first call's place without a fade. While the reader has one of the calls open they stay apart. Repeating sequences (`Build → Test × 3`) and tasks are grouped only once the turn has settled.
- A thought is always a line of its own. It never merges into a group.
- A group's label counts finished calls in the past tense (`Read 2 files`). Until one has finished it is a plain name (`Read files`). The running call is the live line's to name. A failed call keeps its own mark in the opened list.
- A Script gets a row with its first call, or when it ends without any.
- `pinned` marks what stays visible under a folded turn: deliverables, pull requests and hand-offs. Failures are counted on the turn row, not pulled out.
- A file that existed is `modified`, with its real changed lines. A zero count is left out: `+4`, not `+4 −0`.

## What the clients draw

1. **Turn row.** It appears with the turn and never moves. While current it is open and only its clock changes. When the turn settles and finished work folds, all its steps close together in one motion with a soft start and landing: 240 ms, and up to 480 ms when more than that many pixels fold, so a tall turn doesn't rush past; commentary, the answer and pinned rows stay. A turn the reader has opened something in, or is reading, stays open. No chevron without steps. `4 failed` stands at its end.
2. **Live line.** One element for good. Its glyph never restarts. Words change one after the other: the old ones fade out in 80 ms, then the new ones fade in. Where a row comes in at the line's old place, its old words go without a fade, so the two never cross. The context follows on the same line. The wordless phase shows only the glyph, since the turn row says the rest. When it gets narrow the context gives way first, then the label is cut with an ellipsis. A wait on the owner stops its motion. With the reply's first words on screen it shows only its glyph: label and context are gone in that very frame. On Android commentary silences the line as an answer does, `Writing reply` is told only when those words take longer than 400 ms, and after a reply the line stays at its glyph until there is something else to say. At the end of the turn its words go at once and the glyph fades; its space stays.
   A question is its card: from the moment it is asked until it is answered there is no step row and no live line for it, and card, live line and message box change places in one motion. Until the card can be drawn the glyph and the message box stay as they are, and they are back the moment it leaves, whatever the worker's status says. After 1.5 s without a readable question a notice points to the terminal. The answer window stays open between the questions of a series and closes as soon as the last answer is accepted. Afterwards one row tells it: `Asked  Tabs or spaces? · Tabs`.
3. **Thinking.** **Folded** (default): the live line reads `Thinking` and the thought's latest sentence once there are 24 characters of it, or all of it, which stays for at least 1.6 s before the newest one takes over and is gone the moment the thought ends, and a finished thought becomes a `Thought for 3s` line. **Open**: the thought is an open row that grows. **Hidden**: only `Thinking`.
4. **Reply.** Growing text looks like a saved reply. New words come in at the display's frame rate and catch up within 250 ms, on word boundaries. Finished Markdown is not rebuilt, only the open end is read again. A table shows once it is written, or once four of its rows are known. Its columns are sized for those rows and keep that width (on the web until the pane changes its own), so a longer cell further down wraps and the rows above it stay as they are. Android gives them room to spare for longer words. When it lands, the same element becomes the saved row, and what is left is readable within 100 ms: its words come in at once, and room and fade take half the usual time. A tag that is not HTML, such as `<tool>` or `Array<string>`, is shown as written, in prompts and thoughts too. A message that never streamed appears whole with one 160 ms fade.
5. **Rows.** Kept and keyed. An update touches the text, state or count that changed, and leaves open state, focus, selection and inner scroll alone. A row fades in once, by opacity only, for 160 ms. What stands under the rows glides down first, and each line of text appears whole once there is room for it: the web fades it in over 100 ms, Android brings its words in at the pace of the reply. No edge ever runs through a line, nor does a shortened preview end in one. On a page that isn't full, a reply waits on Android until the step above it stands, so nothing pushes its first words down.
6. **Scroll.** One owner. While it follows the end, it closes the gap with a critically damped approach that never overshoots or turns back. On Android a reply that is being written opens its room at one speed, which follows the backlog slowly, keeps a third of a second in reserve while batches keep coming and brakes only where nothing more is known; the room is never more than two lines ahead of the words, and a reply that waits for the step above it takes none. Android sets off gently even when a large piece of a reply holds up the frame it lands in, and goes no faster than 2,700 dp a second. Any move up lets go at once, and only returning to the end or **Jump to latest** follows again. Otherwise the first visible row keeps its place through every update. Sending empties the message box, and a tall draft leaves room behind: the conversation holds still until the sent message fills it, for 1.5 s at most, instead of dropping and rising again. Other than that it never scrolls past the content.
7. **Composer.** Stop and Queue show exactly while the turn runs and change once at its end, in the same paint as the turn row. The panel of waiting messages opens for a steer only after 400 ms, since Droid often takes it sooner. A message leaves the panel in the paint that brings it to the transcript, even while the terminal still lists it. Messages a stopped turn never took go back into that worker's message box, above what is typed there, a blank line apart and with their pictures, as the panel closes. The client then answers `worker.returned.taken` with the ids it placed; a message whose pictures would pass the limit of 10 is not named and waits until there is room, and an id offered twice is confirmed again but not placed again. The todo bar is a plan, without a spinner of its own.
8. **Reduced motion.** No loops, fades, chases or paced text.
9. **Accessibility.** One polite live region speaks once per phase. Clock ticks and words are never announced. Disclosures are buttons with their state, and failure is told by text as well as colour.
10. At most one paint per displayed frame, however many messages arrive.

`Start a conversation` and `No messages yet` are only for a worker with neither prompt nor history.

**Context.** Cloud turns show estimated tokens used and the model's input limit. A local terminal supplies `context: N%`. Neither client derives it from billing totals. **Show context usage** adds a header meter with the last reading, also in TTY; it turns amber at 90%, hides while disconnected or asleep, and replaces the live line's percentage.

**Team activity** is an owner-only list under the live line: the lead's direct reports that are working, including the Orchestrator's on other floors. A question, compaction or retry takes priority over it. It stays after the lead rests and starts no clock.

## What stays the same around it

- The composer keeps its footprint, controls, order, draft, shortcuts and artwork. Decisions stay in their cards, not in the transcript.
- **Work between replies** folds finished turns (default) or shows every step. **Tool steps** shows Script statements or individual calls; on mobile this is **Group tool steps**. A row opened by hand stays as it was left.
- Preview, Send to Whiteboard, pull request links, Open thread and hand-offs work with the turn folded.
- Find, the pinned prompt, paging, selection, copy and export work on the original messages. Find opens the turn that holds a match. Hidden thoughts are not searched.
- Guest **Compact** folds replies, **Balanced** keeps them open and **Detailed** shows individual calls. No level gains a right to read or write.
- A steer never joins the work around it into one group. A disconnected or replaced session never speaks for the current one.

**Shared work.** Views of one conversation share the search for its file and for its Task children. The server reads up to eight sibling session headers at a time, keeps at most 4,096 and links a child only when both the calling session and the tool id match. A missing file is looked for again on the next read. On mobile, opening a worker on another floor keeps the loaded Thread and renews its subscription on arrival; the Orchestrator's spans the building. Editing a draft doesn't rebuild the queue or the task list.

## Gates

Measured on real turns, apart from the settle motion itself:

- flicker, blink, remount and dim: 0
- lines of text cut by an edge, table columns that jump sideways, cards shown for under 300 ms, and a bottom with neither message box nor card: 0
- collapse while the turn runs: 0; reversal while following: 0; jumps other than following: 0
- words on the live line that the raw facts contradict for over 200 ms (`truth`, which allows for their fade and the frame they wait for): 0
- frames over 34 ms: near 0 on an idle machine
- no frame without transcript text once there was any; after settling, the answer's last line stands above the composer and idle frames are identical

Record the web companion with `verify-droid-office`'s `scripts/thread.mjs --record` on a `launch.sh --companion` clone, then run `scripts/thread-motion.mjs` on the result. On Android compare consecutive frames of a screen recording. Cover a text-only answer, exploring, editing and a mixed turn; at 1440×900 and 1024×700; with Original and an artwork theme, reduced motion and large text.

`tests/thread-pending.test.ts` plays real recorded turns (`tests/fixtures/thread-terminal/`: terminal bytes and session records with their times) through the reader and tracker, and checks the rules above in every frame. `tests/thread-phase.test.ts` covers the steadying, and plays the facts of real turns (`tests/fixtures/thread-feed/`) to check every label against them. `tests/thread-turns.test.ts` covers the presentation. `tools/thread-fixture.mjs` writes the golden cases Android decodes (`android/core/src/androidHostTest/resources/thread-presentation-golden.json`). A change here extends them.

## Where it lives

| Concern | Shared / server | Web and Mac companion | Android and iOS (Compose) |
| --- | --- | --- | --- |
| Frames: page and live state together, revisions, rechecks | `src/server/thread-watch.ts`, `src/shared/thread-delta.ts` | `ui/worker-thread/sync.ts`, `ui/thread-live-view.ts` | `core/ThreadDelta.kt`, `core/ThreadFeed.kt` |
| Live state, pending blocks, prompt | `src/server/thread-live.ts`, `src/server/thread-screen/` | `ui/worker-thread/rows.ts`, `ui/thread-reveal.ts` | `core/ThreadLive.kt`, `core/ThreadReveal.kt`, `ui/worker/ThreadMessages.kt` |
| Phase | `threadLivePhase` in `src/shared/thread-live.ts`, `src/server/thread-phase.ts` | `ui/worker-thread/live-line.ts` | `core/ThreadLive.kt`, `ui/worker/ThreadMotion.kt` |
| Turn rows, steps, labels | `src/shared/thread-presentation/` (`turns.ts`, `activity.ts`, `tool-actions.ts`), `turnDuration` in `src/shared/thread-status.ts` | `ui/worker-thread/{turn-row,transcript}.ts`, `ui/thread-tool-activity.ts` | `core/ThreadPresentation.kt`, `core/ThreadTurns.kt`, `core/ThreadTurnLine.kt`, `ui/worker/ThreadCards.kt` |
| Whether Stop and Queue show | | `turn-running.ts` | `core/TurnRunning.kt` |
| Scroll | | `ui/thread-scroll.ts`, `ui/thread-lines.ts` | `core/ThreadScroll.kt`, `ui/worker/ThreadStage.kt` |
| Outcome and thinking times | `src/server/worker-thread.ts` | | |
| Preferences | | `ui/thread-view-prefs.ts` | Thread settings |
