# Jukebox concerts

WHITEPILL (3:54) and BLISS (WINDOWS XP) (3:01) happen around the owner in the live office. They stay in first person with their own body and hands, walk, jump, fly and throw their way through a dozen places, and come back to exactly where they stood. The engine is described in [docs/concerts.md](../../../../docs/concerts.md), the shows in [docs/whitepill.md](../../../../docs/whitepill.md) and [docs/bliss.md](../../../../docs/bliss.md).

## Sub-features

- `concert-entry` offers the three pills, the BLISS poster and Reduced motion above the ordinary player.
- `concert-ticket` shows progress and Cancel in the bottom left corner while the show is built. The office goes on as usual, and a finished show waits until the owner is back in the room with no window open.
- `concert-show` dims the office, counts in and starts around the owner where they stand. Walking, jumping, looking, clicking and emotes all work.
- `concert-pause` opens on Esc, on losing the mouse and on a hidden tab. Any window stops the song. The menu has the set list, Lyrics, Resume and Leave the show.
- `concert-call` says quietly who needs the owner while a show is on. **N** opens that worker's terminal and the show holds still behind it.
- `concert-return` gives back the spot, chair, height, wand or gun, issue card, music and lights. A natural end leaves a white pill (WHITEPILL) or a tuft of grass (BLISS) on the jukebox.

## How to get to it (user POV)

Approach the lounge jukebox and press **E**. The white pill starts WHITEPILL; **Yes** and **Also yes** start BLISS. Set **Reduced motion** first for a steadier view.

## Driving it with office-run.mjs

`window.office.concert` drives a whole show without a mouse. One line in a clone:

```js
await js(async () => { const { concert } = window.office; await concert.open('bliss'); await concert.goTo('windows', { after: 2 }); await concert.walk({ seconds: 2 }); return concert.state(); });
```

| Command | Behavior |
| --- | --- |
| `concert.open(show, { soft? })` | `'bliss'` or `'whitepill'`. Closes open windows, builds the show and resolves when the count in begins around the owner (about 10 to 40 s). `soft` is Reduced motion |
| `concert.state()` | `phase` (`off`, `building`, `waiting`, `opening`, `playing`, `paused`, `leaving`), `time` (seconds into the song, negative in the count in), `place`, `prompt`, `owner` (`x`, `y`, `z`, `yaw`, `pitch`, `size`, `speed`, `mode`, `grounded`, `riding`), `seam` (the next one and the seconds until it starts and ends), `gpuMs`, `blocked` (the browser wants a click before it plays) and `places` (the set list) |
| `concert.goTo(place, { after? })` | A place's id or title, or seconds into the song. `after` adds seconds. The owner starts where that place starts them |
| `concert.walk({ ahead = 1, right, run, jump, down, seconds = 1 })` | Holds those keys for so many seconds **of the song**. `{ ahead: 0, jump: true, seconds: 0.1 }` is one jump |
| `concert.look({ yaw, pitch })` | Turns to an angle in radians. With nothing given, turns to what is worth seeing now |
| `concert.press()` | A click: works what is in front of the owner, or throws |
| `concert.pause()` / `resume()` / `leave()` | `leave` resolves once the owner is back in the office, and cancels a show that is still being built |

Each is also a command over `/api/automation`, as `{"cmd":"concert.goTo","args":["windows"]}`. Commands that move the owner in the office (`goTo`, `interact`, `ride`, `teleport`) are refused while a show is on. `state().places` lists every place's `id`, `title` and start.

To check the real entry, use the poster and the keyboard:

- **Open.** Run `await js(async () => { await office.camera('first'); await office.goTo('jukebox'); await office.interact('E') })`. The white pill has focus, so Enter starts WHITEPILL.
- **Pills.** `getByRole('button', { name: 'Blue pill' })` puts on a tune, `'Red pill'` answers with one line, `'White pill: start WHITEPILL'` starts that show, and `'Yes: start BLISS'` or `'Also yes: start BLISS'` the other.
- **Load.** Expect zero MP3 requests before a start and one `.concert-ticket` after it. A second start shows a toast. **Cancel** removes the ticket, and nothing may start afterwards. With a window open or on the roof, `.concert-say` reads `Ready when you are back in the room` until the owner is back.
- **Keys.** WASD, Shift, Space, C (down), click, G (emotes), L (lyrics), N (whoever needs you), Esc (menu).
- **Return.** Compare `office.state()` before and after, and `window.__office.renderer.info.memory` after the first and second show of a session: position, seat, `eyeHeight`, `gun` and `carrying` must match and the counts must not grow. Somebody who leaves while they stand in the office itself (the first and last places) stays where they are standing.

## Gotchas

- The first show of a session leaves its compiled programs and a few textures behind. Measure leaks from the first show to the second.
- Sky and fog colours drift with the office's own clock, and are not a sign of a show leaving something behind.
- The headless browser refuses the pointer lock, so losing the mouse has to be simulated. The song plays because office-run counts as a click.
- The browser may cache the fingerprinted MP3 on replay. Use a new browser session to verify the first request.
- Editing a recording's tags changes its digest. The score tests identify the exact files used to choreograph the shows.
- `node tools/concert/stage.mjs` previews any place without an office and is the quicker way to look at one. The way in from the office and out to it exists only in a clone.
