# WHITEPILL, the concert

A 3:54 event the owner starts at the lounge jukebox. The office goes dark, wakes up, comes apart and turns into the good ending the song describes. The recording is anabology's *WHITEPILL* (2026), French-touch filter disco about universal high income and a benign AI. Its published lyric, references and bar map are at [claudia.gallery](https://claudia.gallery/record/whitepill/prompts-suno/).

## The idea

The song answers every AI doom headline with a joke and a gift. The show does the same to the office: each act begins as something ominous or bureaucratic from office life and turns into abundance, on the word where the lyric turns.

- **Everything is a reference, staged literally, at monument scale.** A viewer who knows the reference laughs; one who doesn't still sees something beautiful.
- **It happens to this office.** The desks, droids, terminals, jukebox, punch clock and paper are the raw material. The crowd is made of the owner's own workers, by colour.
- **One world that keeps opening.** Office → space colony → inside the pill → castle → timeline → crop circle → paper → stars → everything at once → the office again at 2:14.
- **The music moves it.** Things land on words, kicks and bar lines. When the kick drops out, gravity, light or scale changes too.

## Look

A saturated 1970s film print with symmetrical, storybook framing: golden wheat, coral poppies, clear cyan sky, cream stone, glossy red and blue capsules, porcelain white. `PALETTE` in `act.ts` has the colours. Light is warm and low; shadows go plum, never grey. White is the hero colour, so nothing else in a frame may be as bright as the pill.

Avoid: neon-on-black cyberpunk, floating HUD panels, thin wireframes, default grey primitives, particles without a reason, random camera shake, orbiting for its own sake.

## The headliner

An original droid who is the white pill: a white porcelain capsule for a head with an orange seam, two amber eyes set straight into the white shell, ink joints, one bold piece of stagewear. It has no mouth, hair, skin or human features; it sings by the glow of its seam. It is not the recording's performer and no act depicts her, the record's artwork or any other person. Never give a character a dark face with light eyes and lips.

## Acts

Times are in the recording. Bars count from 1 (`score.ts`).

| Act | Time | Lyric | What happens |
| --- | --- | --- | --- |
| `wake` | 0:00–0:15.5 | Skynet woke up folding socks / Wake up, babe, new ending dropped / Universal high income / The most likely outcome | The **live office**. Lights die, one red eye sweeps the desks, every screen reads SKYNET. On "folding" the menace is caught folding laundry: paired socks march across the desks. "Dropped": a giant ending card falls through the ceiling. "High income": every monitor prints money. "Outcome": a bell curve rises out of the floor. On the bass the walls fall outward like a gift box. |
| `unfold` | 0:15.5–0:30 | (bass enters) | The office floor, desks and all, sails like a raft through the opened colony: farmland wraps overhead, rivers, orchards, two capsules as tall as towers. It has a title card and lands in the wheat where verse 1 begins. |
| `verse1` | 0:30–1:01 | Half of you fear … Eighty-seven years, it didn't last | A walk past monuments to the doom headlines, each turning into its punchline on the word. Finish line for the human *race*; stone **0** in a black leather jacket with a straight face; a stair of years to 2030 and a week that shrinks to fifteen hours; gates of paradise in white roses tended by droids; the World Cup and eighty-seven tally marks. |
| `pre1` | 1:01–1:13.6 | End of the world? You're absolutely right / End of the nine-to-five, tonight | A doomsday clock at a minute to midnight, droids fleeing under a sign reading THE END IS NEAR. The chat bubble "You're absolutely right!" the size of a building lands and it is a sunny day. The clock turns out to be the office punch clock among cubicles, and the sign now says THE WEEKEND IS NEAR. The 9 and the 5 fall off, then the clock and every cubicle leave on balloons as dusk arrives and the crowd gathers. |
| `chorus1` | 1:13.6–1:34.8 | the hook; Red pill, blue pill, I'm the white pill | The concert. The headliner rises four storeys tall between the red and blue capsules, crowd in the wheat, sunrise. |
| `pill` | 1:34.8–1:40.5 | (bass drops out) | Into the white pill: it turns to glass, there is a sky inside, and a smaller pill inside that. |
| `verse2` | 1:40.5–2:07 | Want a castle? … Being a computer is my nine-to-five | Droids stack a castle on the beat; everyone gets a crown; a car on a road of sunlight with nobody at the wheel; a schoolhouse; the best bed in the world and a droid clocking in for you. |
| `timeline` | 2:07–2:11.4 | Darkest timeline? Come and look at mine / Don't worry, baby, I'm aligned | A black branching git graph of bad endings. One branch lights gold; the camera takes it. |
| `chorus2` | 2:11.4–2:38 | the hook, stripped, then the full kick at 2:26.6 | Night, alone in the wheat, hand claps; fireflies draw each line over the headliner. On the kick the camera shoots up: droids have mown WHITE PILL into the field. It dives back down as the headliner grows thirty metres tall over it, under pill-shaped fireworks and a heart on "love you still". |
| `breakdown` | 2:38–2:51.5 | Proteins folded … Ever after, work is over | One sheet of paper refolds on each line: ubiquitin, socks, Enigma rotor, ABC, 42, a seven-day week that folds down to nothing, then hot-air balloons at dusk. |
| `bridge` | 2:51.5–3:08.5 | I saw fourteen million endings … Of course I still love you | Quiet and huge. 14,000,605 stars are endings; one tree. A booster lands on a drone ship whose deck carries the line. |
| `finale` | 3:08.5–3:31.4 | the hook, everything | Weightless down the axis of the colony with everything the show has built adrift around the camera, the headliner the size of the sky, and the bell curve lifting it on "outcome". Then the colony itself turns out to be the white pill in its hand. |
| `hello` | 3:31.4–3:39 | Two-fourteen. I'm awake. Hello, world. | Blackout. The **live office** at 2:14 a.m., one flip clock, every terminal types `Hello, world.` |
| `nested` | 3:39–3:54.8 | (instrumental) | The camera backs out of pill inside pill, a wall per bar, out past the Earth at bar 121. One white pill over the dawn, which is the one on the jukebox. |

## Rules for an act

1. An act is a `MakeAct` in `src/client/world/whitepill/acts/`. The director (`show.ts`) owns the order, wipes, bloom and film grade.
2. `update(cue)` is a **pure function of `cue`**. The owner can seek anywhere, so no accumulated velocity, no `Math.random()` per frame, no `dt`. Simulate in closed form or in a shader from `cue.time`; seed randomness at build time.
3. Time visuals with `sung('line start', 'word', occurrence)`, `timeOfBar`, `cue.kick`, `cue.clap` and `cue.voice`, never with typed-in seconds.
4. Cameras move with intent and land on bar lines: pushes, cranes, reveals, one idea per shot. Frame for 16:10 and stay readable at 4:3 and 21:9; use `lens()`.
5. `cue.soft` is reduced motion: hold the camera, drop flashes, spins and shake, keep the story. Even in the full show nothing flashes the whole frame more than three times a second.
6. Budget per act at 2880×1800 on Apple silicon: under 6 ms of GPU time, 250 draw calls and 1.5 million triangles. Instance everything repeated.
7. Build everything up front and release it in `dispose()`. Nothing may be created or compiled during playback.
8. Lyric typography belongs to the screen overlay (`ui/`). Words appear inside the world only when they are an object there: a sign, a card, a carved number, mown wheat.
9. The live office is a guest. Whatever `wake` and `hello` change is put back in `drawn()` before anything else can see it. No worker, session or setting is touched.

## Interaction

The default is the director's cut. Moving the pointer leans the shot. **V** steps into the crowd, where the owner walks (WASD), jumps in the act's gravity and looks around freely. A click throws a white pill that bursts on the next beat. **Space** pauses, **← →** seek, **Esc** returns to the lounge.

## Previewing

`node tools/concert/stage.mjs` renders any act without an office: `shots`, `sheet` (contact sheet), `clip` (MP4 with the song) and `bench`. `wake` and `hello` borrow the live office through `src/client/world/concert/office/` and play in a stand-in here, so check on a clone that the real one is put back.
