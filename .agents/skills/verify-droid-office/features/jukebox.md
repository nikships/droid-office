# Jukebox concerts

WHITEPILL (3:54, the headline) and BLISS (WINDOWS XP) (3:01) each take over the selecting window for one track. Other windows, workers and the shared jukebox keep running. [docs/whitepill.md](../../../../docs/whitepill.md) is the WHITEPILL spec.

## Sub-features

- `concert-entry` offers the three pills, BLISS and Reduced motion above the ordinary player.
- `concert-load` fetches the recording and builds the stage only after a start, with progress, Cancel and a retry.
- `concert-player` pauses, seeks across named acts and hides when idle. WHITEPILL adds Director/Crowd and Lyrics.
- `concert-return` restores the controls and local music after Escape, Exit or the end. WHITEPILL's natural end leaves a white pill on the jukebox.

## How to get to it (user POV)

Approach the lounge jukebox and press **E**. The white pill starts WHITEPILL; **Play show** starts BLISS. Set **Reduced motion** first for a steadier view.

## Driving it with office-run.mjs

Preconditions: Use a clone with no dialogs open. Both recordings come with the office build.

- **Open.** Run `await js(async () => { await office.camera('first'); await office.goTo('jukebox'); await office.interact('E') })`. The white pill has focus, so Enter starts the show.
- **Pills.** `getByRole('button', { name: 'Blue pill' })` puts on a tune, `'Red pill'` answers with one line, and `/White pill/` starts WHITEPILL. `'Play BLISS'` starts the other show.
- **Load.** Expect zero MP3 requests before a start. To test cancelling and retrying, delay or abort `**/whitepill*.mp3` with `page.route`: Escape and Cancel must return to the lounge and nothing may start afterwards; an aborted download shows **Try again** with focus.
- **Ready.** Wait for `document.querySelector('.concert audio')` to exist and not be paused.
- **Seek.** Press Space to pause, then set `currentTime` on that audio element, or use `getByRole('slider', { name: 'Seek' }).fill('20.17')`. For WHITEPILL, 2 is the live office, 83 the first chorus, 95 the way into the pill, 121 the castle act, 160 the paper, 187 the landing, 214 the office again and 226 the pills inside pills. For BLISS, 20.17 is the rocket, 61 the desks, 124 the spring and 164 the giant lead. ArrowLeft and ArrowRight step five seconds.
- **Views.** At 83 seconds, V joins the crowd and V again returns to the director's cut. L hides the lyrics. The overlay is empty at 150 and 187 seconds, where the field and the deck spell out the line.
- **End.** Seek WHITEPILL to 230.6 and resume. The show fades out at the jukebox with focus on `#scene`. Take a screenshot: the white pill must be visible on top of the jukebox, not merely present in the scene.
- **Return.** Press Escape. Check `office.state().player.controls` and that the show dialog is gone. Repeat with Exit by pointer, by Tab and Space, and with Reduced motion.

## Gotchas

- The browser may cache the fingerprinted MP3 on replay. Use a new browser session to verify the first request.
- Editing a recording's tags changes its digest. The score tests identify the exact files used to choreograph the shows.
- `node tools/whitepill/stage.mjs` renders WHITEPILL acts without an office, except `wake` and `hello`.
