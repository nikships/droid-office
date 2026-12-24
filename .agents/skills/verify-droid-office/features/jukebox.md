# Jukebox concerts

WHITEPILL (3:54) and BLISS (WINDOWS XP) (3:01) each take over the selecting window for one track. Other windows, workers and the shared jukebox keep running. Their specs are [docs/whitepill.md](../../../../docs/whitepill.md) and [docs/bliss.md](../../../../docs/bliss.md).

## Sub-features

- `concert-entry` offers the three pills, the BLISS poster and Reduced motion above the ordinary player.
- `concert-load` fetches the recording and builds the stage only after a start, with progress, Cancel and a retry.
- `concert-player` pauses, seeks across named acts, switches Director/Crowd and Lyrics, and hides when idle.
- `concert-return` restores the controls and local music after Escape, Exit or the end. A natural end leaves a white pill (WHITEPILL) or a tuft of grass (BLISS) on the jukebox.

## How to get to it (user POV)

Approach the lounge jukebox and press **E**. The white pill starts WHITEPILL; **Yes** and **Also yes** start BLISS. Set **Reduced motion** first for a steadier view.

## Driving it with office-run.mjs

Preconditions: Use a clone with no dialogs open. Both recordings come with the office build.

- **Open.** Run `await js(async () => { await office.camera('first'); await office.goTo('jukebox'); await office.interact('E') })`. The white pill has focus, so Enter starts the show.
- **Pills.** `getByRole('button', { name: 'Blue pill' })` puts on a tune, `'Red pill'` answers with one line, and `/White pill/` starts WHITEPILL. `{ name: 'Yes: start BLISS', exact: true }` or `'Also yes: start BLISS'` starts the other show.
- **Load.** Expect zero MP3 requests before a start. To test cancelling and retrying, delay or abort `**/whitepill*.mp3` with `page.route`: Escape and Cancel must return to the lounge and nothing may start afterwards; an aborted download shows **Try again** with focus.
- **Ready.** Wait for `document.querySelector('.concert audio')` to exist and not be paused.
- **Seek.** Press Space to pause, then set `currentTime` on that audio element, or use `getByRole('slider', { name: 'Seek' }).fill('20.17')`. For WHITEPILL, 2 is the live office, 83 the first chorus, 95 the way into the pill, 121 the castle act, 160 the paper, 187 the landing, 214 the office again and 226 the pills inside pills. For BLISS, 2 is the live office, 12.8 the desk, 27 the rewind, 41.5 the grass, 58 the screen saver, 105 the city, 122 the hand, 142 the last window, 160 the hill and 175 the office again. ArrowLeft and ArrowRight step five seconds.
- **Views.** At 83 seconds, V joins the crowd and V again returns to the director's cut. L hides the lyrics. The overlay is empty at 150 and 187 seconds, where the field and the deck spell out the line.
- **End.** Seek WHITEPILL to 230.6 or BLISS to 178 and resume. The show ends at the jukebox with focus on `#scene`. Take a screenshot: the pill or the grass must be visible on top of the jukebox, not merely present in the scene.
- **Return.** Press Escape. Check `office.state().player.controls` and that the show dialog is gone. Repeat with Exit by pointer, by Tab and Space, and with Reduced motion.

## Gotchas

- The browser may cache the fingerprinted MP3 on replay. Use a new browser session to verify the first request.
- Editing a recording's tags changes its digest. The score tests identify the exact files used to choreograph the shows.
- `node tools/concert/stage.mjs` renders the acts of either show without an office, except `wake`, `hello`, `logon` and `shutdown`. `--lyrics` adds the captions.
