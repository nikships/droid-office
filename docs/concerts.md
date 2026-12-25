# Live concerts

A concert is an event **inside the game**. The owner starts it at the lounge jukebox and it happens to them: they stay in first person, with their own hands in view, walking, running, jumping, flying, throwing and pressing things while the world turns into the song around them. It is never a film. Two shows run on the engine described here: [BLISS](bliss.md) and [WHITEPILL](whitepill.md), whose specs hold their story, look, cast and running order.

## What it has to feel like

1. **The owner holds the camera from the first beat to the last.** A place may carry their body, throw it, shrink it or drop it. It never turns their head, never cuts to a better angle and never takes the controls away.
2. **Every place has a verb, and a hero moment.** Within two seconds of arriving the owner knows what to do with their body here (run on keys, skydive, bounce, ride, throw, press, grind, swim), and once in every place something so big or so beautiful happens that they stop doing it.
3. **The world answers.** Whatever they touch, walk on, jump on, throw at or look at does something, on the beat where it can. An effect starts within one frame of the input and finishes in time with the music. A place where standing still and going wild look the same is not finished.
4. **There is no back.** The owner looks anywhere. Every direction, and the sky and the ground, is finished work. So is every distance they can walk to: go and put your nose against it.
5. **Attention is asked for, never taken.** Lead the eye with light, sound of the song, the crowd turning, a gust, the headliner walking to where the owner already looks. Keep anything that matters up for two seconds or more, big enough to be found from the wrong side.
6. **The beat has mass.** The kick moves ground, air, crowd, light and the owner's own feet. When it drops out, so does something else: gravity, colour, the floor.
7. **Nobody can lose.** No one falls out, gets stuck, dies, misses the way on or has to wait. Someone who stands still gets a wonderful show. Someone who plays gets a better one.
8. **They are not alone.** The crowd are fellow players: they make room, look round, jump when the owner jumps, copy an emote. The owner's own workers come along as a squad. The headliner notices the owner at least once in every place, by name of nothing but a look.
9. **One continuous journey.** Places are joined by seams that happen in the world, at the same spot, with the same momentum.

Polish means: contact shadows under everything that touches the ground, secondary motion that settles, dust and light where things land, materials that hold up at half a metre, sounds for what the owner does, no popping, no clipping through the near plane, no flat colour where there should be a surface.

## The engine

`src/client/world/concert/`:

| Module | Role |
| --- | --- |
| `act.ts` | The contract of a place (`Act`), its grade (`Look`), and what it is built with (`Host`). |
| `director.ts` | Builds and rehearses every place, bills them by bar (`Slot`), carries the owner through seams, draws. |
| `body.ts`, `venue.ts` | The owner's body and the ground, walls, air and gravity it meets. |
| `heard.ts` | What the owner's own body sounds like. `src/client/sound/concert-sfx.ts` plays the sounds, and `src/client/sound/concert/` makes them. |
| `owner.ts` | What a place may know about the owner: where they are, look and go, what they did (`Deeds`) and the way they came (`Trail`). |
| `seam.ts`, `post.ts` | How one place becomes the next, in the world, by depth. |
| `squad.ts`, `squad/` | The owner's own workers, who come along: where they are, how they hold themselves, how they are drawn. |
| `crowd/`, `performer/`, `thrown.ts` | The audience, the headliner's body and what a click throws. |
| `office/` | Borrows the live office for a frame and puts it back. |

`src/client/runtime/concert.ts` runs a show in the office: it builds while the owner works, takes their body in, keeps the song and the frame clock together, and brings them back. `src/client/ui/concert.ts` is what is on the glass during it: captions, the name of the place, prompts, hints and the pause menu with the set list. Everything before the first note and after the last is in [The way in and out](#the-way-in-and-out).

Changing windows or hiding the tab pauses the show, even without mouse capture. A worker's new question or unread finish gets a quiet line; **N** opens that worker's terminal. The song waits while a window is open. `runtime/concert-clock.ts` waits for the recording to start, smooths its uneven ticks without replaying cues on a late start, and gives the body and its moving ground the same elapsed time.

### A place

`acts/help.ts` in BLISS is the worked example. A place is a `MakeAct` returning an `Act`:

- `spawn(cue)` and `arrive(cue, owner)`: where somebody comes in. `spawn` must work for any moment of the place, because the set list and a seek use it. Leave `yaw` out and the place turns so that its `focus` is where the owner already looks.
- `venue(cue, owner)`: ground height, solids to stand on and bump into, `mode` (`walk`, `fly`, `fall`), gravity, drift, bounds, size, lens, how far a lean tips the view (`tip`), near and far, and what the ground is made of (`footing`). It must not depend on `update` having run. Build the object once and change its fields; it is asked for several times a frame.
- `focus(cue, out, owner)`: the thing worth looking at now. A place that builds itself around the owner reads from them where that is. The squad asks for the last second of it too, so it must hold for a `cue` a little in the past. `wide(cue, owner)`, when the thing is big, is how many metres across it is: friends keep all of it clear.
- `play(cue, owner, dt)`: once a frame before the body moves, only while the owner is here. This is where a place carries them (`body.hold` every frame of a ride, with `body.wish` for what the owner asks of it: `ahead`, `right`, `run`, `jump`, and `way`, where their legs would go in the place's own axes), throws them (`body.launch`), shoves or shakes them, notes what they set off (`owner.deeds.note('lit', …)`) and makes sounds (`host.sound`).
- `press(cue, owner)`: a click. Return false and they throw something instead. `prompt(cue, owner)`: three to five words, only when it is true right now, with the key first (`Click to kick`, `Hold W to swing higher`). See [The way in and out](#the-way-in-and-out) for how long it needs.
- `grip(cue, owner)`: what their hands do, when it is not what the body says. See [Hands](#hands).
- `self(cue, owner)`: what they see of themselves when they look down, when it is not what the body does. See [The owner's own body](#the-owners-own-body).
- `squad(cue, owner)`: only when the owner's friends can't find their own way. See below. `instant(cue)`, for a place that stops the clock, is the moment they are at, so that they stop in the middle of a step too.
- `update(cue, owner)`: pose everything. **A pure function of the cue and the owner**: `cue.time`, `owner.at`, `owner.deeds`, `owner.trail`. No velocity kept between frames, no `Math.random()`, no `dt`. The owner can seek anywhere, two places are drawn at once in a seam, and rehearsal calls it before they ever arrive. Derive an effect from a deed and the clock: `since(deed, cue)`.
- `gate(cue, owner, progress, gate)`: reshapes the seam out of this place.
- `windowed`: let a cropped plate cull scenery beyond the sides of its opening. The borrowed office at the end of BLISS does this. Leave it off for a place with a mirror or a shader that assumes a centred lens. Until the eye crosses a door only the near side can hide the opening, so the far plate needs no depth resolve unless it carries the friends' names. At shutdown the office also tests each lamp and screen against the actual lens at draw time. Only lights whose reach can enter the picture need a slot.
- `leaves(cue, owner)`: where a ride will have the owner's feet at the moment they cross into the next place. Needed only by a ride that does not go straight on to the end; without it the next place is laid out in the wrong spot and they cross with a jump.
- `doorstep(cue, owner)`: the spot of this place that lies on the next one's arrival, for a way out that moves, such as a door that comes to whoever does not go to it. It is asked again every frame until they cross, so the next place travels with the door and nobody can miss it. Have it under their feet, at their height, as the bar line comes.
- `joins(cue, friend)`: how much of each friend has turned up, 0 to 1, for a place they come into or leave one after another. Left out, everybody is there.
- `drawn()`: gives back what was borrowed from the live office. `dispose()`: frees everything.

### Moving

One metre is one metre, the owner is 1.7 m tall, walks at 4.6 m/s and runs at 7.5. `size` changes all of that together, so a place built for someone ten centimetres tall is still walked at the right speed for them, and a jump is 1.1 of their own sizes high at every size. `jump` and `pace` are shares of it.

What the body does by itself, everywhere:

- **On foot** it gets going within a tenth of a second and slides a hand's breadth to a stop. A jump asked for a moment too early or just past an edge still happens. A tap is a small jump, a held key a whole one, and a key kept down jumps again.
- **In the air** it keeps its speed. Steering bends the way they go or brakes it, and never takes them past a run, so a `launch` lands where you worked out it would when nobody touches a key. Don't add the running speed on top: pass `velocity.x` and `velocity.z` if you want to keep it. Off a moving floor they steer against that floor.
- **A wall** takes away the speed into it. Thrown at one faster than a run, they come back off it, and a jump just after touching one kicks away from it, twice before they have to come down.
- **A landing** from high up is rolled out of when they are going somewhere, and otherwise takes a moment to stand up from.
- **Flying** (`fly`) steers where they look. A dive is nearly twice as fast, and what it wins lasts a while after levelling out. **Falling** (`fall`) steers across, drops faster with Shift and slower with Space.
- The view leans into turns and opens with speed, a little.

What a place can do with it:

- Ground that rises lifts the owner, and throws them when it stops: a bouncing floor needs only an honest `ground()`. Give the crowd and the props the same function so everyone goes up together.
- A solid with `moves` carries whoever stands on it, one with `turns` takes them round (their eyes stay theirs), and one with `bounce` (0 to 1, the share of the speed it gives back) throws them back up, or back off its side: an awning, a drum, a bumper. Holding jump goes higher. `bounce` on the venue is the ground's own.
- `slick` (0 to 1), on the venue or on a solid, is how slippery it is. On slick ground a slope takes them down it, they go onto their heels, and a lip at the end throws them off. Only `ground()` slopes: a solid's top is level.
- `hold` takes them in over about half a second when the ride starts somewhere else than where they are (also from the last place's ride into yours), and then has them exactly. More than 16 of their sizes away it is a cut. `hold` with `grip` below 1 leaves slack, so a ride can be fought a little. Let go of a ride and its speed is kept.
- Give `fly` and `fall` both `bounds` or `keep`, and `between`.
- Never drop somebody onto nothing. Whoever walks out of the set meets a soft fence, scenery with a reason, or a way back that is fun.

`body.launch(x, y, z)` throws them at a speed. **`body.lob(to, high)` throws them so that they come down at a point**, `high` metres over the higher end on the way, at any size, gravity and in reduced motion: use it on foot instead of working out a speed. Either one is heard, noted as the deed `launch` and cheered by the friends in the same frame, so don't play the `launch` sound yourself.

`body.cues` and the deeds of the same names say what it did this frame: `step`, `jump`, `land`, `launch`, `bounce`, `bump`. Their sounds play by themselves.

### Rides

`rides.ts` has the things people expect to be able to jump on. `--show yard --act rides` has one of each, and its few lines in `tools/concert/yard.ts` are the example to copy. Where somebody is on one follows from the deed of getting on and the clock, so `update`, `grip` and `prompt` may ask as well as `play`, and a seek shows the same thing.

- **A line**: `new Line(points, closed)` runs smoothly through some points. `at(metres, out)`, `way(metres, out)` and `nearest(point)` say where it is, and `curve` is the same line for a `TubeGeometry`.
- **A rail to grind and a wire to zip along**: a `Rail` is `{ line, kind, how: 'grind' | 'zip', speed, way, reach }`. `ride(rail, cue, owner)` in `play` does all of it: whoever jumps onto it or up at it is taken along, comes to `speed` whatever they arrived with, hops off with Space, and keeps the speed at the end. It returns `'on'`, `'riding'` or `'off'` for the sound and the sparks. `riding(rail, owner, time)` says how far along they are, and `holding(rail, owner, cue)` is the `grip`. The hands on a zip are 0.56 of their sizes in front of the owner and level with the wire, so draw the bar at `holding(…).at`.
- **A rope to swing on**: a `Rope` is `{ top, length, kind, reach }`, with `swing` in `play`, `swinging` for drawing it (`hands`, and `up` along the rope) and `clinging` for `grip`. W pulls, once each way at the bottom of the swing, and Space lets go with a little more speed than they had.
- **A pad**: `{ at, radius, to, high, kind }` and `pad(…)` in `play` throws whoever stands on it to `to`, on the next kick, or at once while the drums are out. `sprung` is how far to draw it out.
- **A slide**: `trough(line, wide, deep, beside)` is a `ground` for the venue. With `slick: 1` it takes people down by itself and its sides turn them round the bends. Bends want to be wide and `deep` about half of `wide`, or they fly out. Where a slide passes over itself, give each turn a trough of its own.

Give every ride a `kind` of its own: it is the name of its deeds, with `-off` for getting off and `-pull` on a rope. Nobody is taken by a ride while their feet are on the ground, so put a rail where a jump reaches it.

### Throws

A click that `press` doesn't take throws something, and **it goes through whatever is in the middle of the view**, up to 40 of the owner's sizes away. It comes off solids and the ground on the way, up to three times, more off a solid with `bounce`, and bursts on a beat: the next one, or the first after it gets to what it was aimed at. The throw, each knock and the burst are heard by themselves.

- Only the venue is in the way. Something that should be hit has to be one of its `solids`, also where the owner never gets to: the towers they fly between, a headliner's shins. Far away it costs next to nothing.
- All of its way is settled as it leaves the hand, against the place as it is then, and kept with the deed. `inFlight(owner.deeds, cue)` lists what is in the air or bursting, and `whereabouts(thrown, after, out)` says where one is so many seconds after `thrown.at`, in sizes of whoever threw it: multiply by `thrown.size` for metres.
- **To have the place answer**, look at `thrown.hits`, each with `after`, `at`, and `on`, the solid it came off, or at `thrown.burst`, the second it goes off. Everything in it is known beforehand, so a lamp can swing round to where a pill is about to burst. `whitepill/pyro/answer.ts` is the example.
- A new thing to throw is built with `buildThrowable`. Its shaders work in sizes: `flight(i, t)`, `facing(p, off)` and `seen(p)` take care of bounces, of the owner's size and of being seen from far off.

### Hands

The owner's own hands are the nearest thing in every picture. They follow the body without being asked: low and loose on foot, loose and treading the air when flying slowly, out flat like wings with the wind on them, spread and swimming in a long fall, up to meet the ground before a hard landing and thrown down by it. Speed flutters the fingers. A click reaches out when `press` takes it and throws when it doesn't, and what is thrown leaves the hand a tenth of a second later, from the left hand when two throws come close together.

**On foot they rest at the bottom of the picture and come up for a reason**: the drums, a jump, a fast run, the air going by, or something to press. That last one is `prompt`: while it returns words, the right hand is up and ready, so return them only when a click would do something from here.

Arms have elbows, and no pose covers more than about 12% of the picture, at 16:10 or at 16:9. `shots` prints it for every frame as `arms`, `all` of them and the `sleeves` alone, in percent. If a place's own handle pushes it past that, move the handle out or down.

`grip(cue, owner)` puts them on something:

| Grip | For |
| --- | --- |
| `hang` | Both hands on something overhead: a bar, a rope, a glider. |
| `hold` | A rail, a lap bar, reins, the edge of a basket. With `upright`, the two ropes of a swing, or a single one. |
| `steer` | A wheel or handlebars. |
| `push` | Flat hands on something heavy. |
| `fly`, `fall`, `free` | What the body does by itself. Ask for one only to overrule it. |

Return the name alone and the hands go to a good place in front of the eyes, which is enough when the thing is out of sight. **When the thing can be seen, return a `Handle`**, `{ grip, at, yaw, apart, roll, upright, works, hand }`, and they are on it: `at` is midway between the hands (the hub of a wheel) in the place's own metres, `yaw` the way somebody faces who has hold of it, `apart` the gap between the hands in the owner's sizes, `roll` how far a wheel is turned, `upright` that there is a rope or a post for each hand instead of one rail (the way up it, as a vector, when it leans, and with `apart` 0 both hands are on the same one), `works` that a click moves the thing itself (a stamp, a lever), so the hands go down with it and do not reach out, and `hand` that only the `left` or the `right` one is on it, right at `at`. They stay there while the owner looks around, and let go past 0.7 of the owner's sizes from the eyes, so put the thing within reach: a bar 0.32 above the eyes and 0.56 ahead, where they can see their hands on it, a rail 0.35 below them and 0.45 ahead. Return null, or stop returning it, and they come away by themselves. Every change is blended.

`look.hands` is the light on them, from the side of `focus`. Set it to what the place is lit with, or they look pasted on. `look.handsOf` is a material to draw gloves and sleeves in instead of their own. Make it with the place, as a `RawShaderMaterial`, and hang something hidden in the scene with it: a raw one is the same program under any lights, so the rehearsal links it (`bliss/render/arms.ts`).

### The owner's own body

Whoever looks down sees their own legs, boots and the hem of their jumper, in every place and through every seam. They walk in time with the footsteps, each foot on its own stair, tuck up on a jump, spread out in a fall, trail behind in flight, slide on their heels and stand on whatever carries them. Their shadow falls away from `focus`, moves its legs, folds up with them in a roll or on a seat, slides off as they jump and stops where the ground does. A landing throws up dust and a ring along the ground, more of it the harder it is, in the colour of the `footing`. All of it is lit by `look.hands`, as warm as their sleeves are.

`self(cue, owner)` says otherwise, `null` for as usual:

- `pose: 'sit'` bends their knees and puts their feet out in front, for a seat half a metre above where you hold their soles. Nearer to the ground than that, hold them under it: their feet rest on `venue.ground`. If they lean out of it, give `seat` as well, where their soles would be sitting up, and their hips and feet stay there. `'hang'` lets them swing, and is what they do by themselves when `grip` is `'hang'`. `'away'` hides all of it, for a cockpit that has a body of its own or a camera that is nobody's.
- `dust: false` where the ground answers a landing by itself.

Their shadow lies on `venue.ground` and on the tops of solids, so the height you give has to be the height you draw, to a centimetre.

### Sounds

The song is the music. Over it the owner hears what they do themselves, short and dry and just under the recording, and the few big moments of each place, which may be as loud as the song for as long as a hit lasts. All of it goes through the office's own volume and mute, and stops within a tenth of a second of a pause, a jump in the set list or the way home.

**Every sound is made while the show is built**, in a worker, from the recipes in `src/client/sound/concert/`, so that playing one only starts it. `kinds.ts` says how loud each is against a full part of the song (`quiet.ts` has where the song holds back, and the small sounds and the wind with it), how many of it there are and how close together they may come. `scale.ts` holds the scale of each song: E flat for BLISS, F for WHITEPILL. `everyday.ts` has what both shows share, and `bliss.ts` and `whitepill.ts` the big moments.

**Shoes, jumps, landings, launches, bumps and the wind play by themselves**, from the body. A landing is as loud as it was fast, and the wind rises past 8 of the owner's sizes a second, on foot, in the air or on a ride. Small sounds get quieter when they come thick and fast. Tell the venue what the ground is made of and it sounds like it: `footing` is `floor` (left out), `metal`, `glass`, `sand` (snow and gravel too), `grass`, `water` or `soft` (cloud, cloth, bed). A solid may have its own.

A place adds the rest with `host.sound(kind, strength, at)`, `strength` from 0 to 1. Give it `at`, a point in the place, for whatever is not in the owner's own hands: it is heard from that side, and quieter and duller the further away it is. `venue.muffled` puts something between the owner and all of it, from 0, the open air, to 1, deep water. Only what is `inner`, such as ringing ears, gets past it. Call it from `play` and `press`, on the frame it happens, and never from `update`:

| Kind | For |
| --- | --- |
| `click`, `press` | A mouse button, a key or switch. A big button that goes down and comes back. |
| `bounce`, `launch`, `whoosh` | A trampoline or awning. Thrown into the air. Something passing close, or a swing of the arm. |
| `bump`, `thud`, `stone`, `heavy` | Walked into something. Something heavy put down. A block of stone. The weight under a landing from high up. |
| `pop`, `shatter`, `splash`, `rustle`, `paper` | A bubble or balloon. Glass, ice, a window. Water. Leaves, cloth. A sheet as big as a sail. |
| `chime`, `coin`, `drip`, `strum`, `well` | Something lit or reached. Something picked up. A drop. A string. Something done well. All are in tune with the song, and climb its scale when they follow each other within a second. |
| `spark`, `squeak`, `clap`, `key`, `creak` | Electricity, grinding. A rubber duck. Two gloves that meet. A key as big as a paving stone. Rope over wood. |

A big moment has a kind of its own, in `BLISS` or `WHITEPILL` in `kinds.ts`, and the small sounds step back for it. One that builds up to its hit says how long that takes in `lead`: start it `leadOf(kind)` seconds before the moment.

`step`, `jump` and `land` are there for somebody else's feet. Two of a kind closer than a few hundredths of a second are heard as one, so a hundred things may break at once. Nothing is heard in rehearsal, in the preview tool, or while the song is paused.

### The squad

Up to four of the owner's real workers come along, by colour and name (strangers when the office is empty). The director places and draws them in every place, through every seam, so **a place gets them for nothing** as long as its `venue` is honest: they stand on `ground`, walk round `solids`, stay inside `bounds` and `keep`, and grow and shrink with `size`.

They run at the owner's shoulders, a different moment late each, and gather round when the owner stops. **Nobody is within 2.5 of the owner's sizes and 25° of where the owner looks**, on foot, in the air or just arrived, and nobody fades to manage it while there is room: they stand further off, find room further round the owner in a tight place, and back away or slip aside when the owner turns to them close up. Only with an edge or a wall behind them and no room to either side does the owner see through them until there is some. Nobody stands between the owner and `focus` either: each friend keeps to their own side of it, 26° or more from the line to it (up to 38° where `wide` says it is big). Put `focus` on what matters right now, or they will stand in front of it. They jump when the owner jumps, cheer when they are launched, feel a landing in their knees, copy an emote, wave when they are looked at, point at `focus` now and then and dance while the drums are in. Where there is no room beside the owner (a wall, a ledge, a bridge) they follow in single file in the owner's own steps, and whoever has nowhere to stand waits out of sight. While the owner flies, falls or rides they fly in formation.

- `owner.friends` says where they are right now, for a place that wants to answer them too: a tile that lights under them, a crowd that makes room.
- Return spots from `squad(cue, owner)` to seat them on a ride or stand them on a stage: `{ at, yaw, size, pose, settled, named, tip }` each, in order, `null` for whoever still runs along. Ramp `settled` from 0 to 1 and they climb in by themselves, round the view and not through it. Take `named` to 0 to hide the name over them. Whoever sits, hangs, holds on or clings stays exactly where you say, so **keep those seats out of the owner's view yourself**; whoever stands or flies still backs out of it, or slips to one side with something at their back. `check` says who is in the way for longer than a third of a second. `pose` is `kneel` (on one knee, a hand on the heart, with `tip` for how low they bow), `stand`, `sit` (on something), `floor` (cross-legged on the ground, and seen through when the owner is right in front of them), `lie` (on their back in the grass; `tip`, in radians, rolls them over), `hang`, `hold`, `cling` or `fly`; whoever clings has both hands on `at` and streams out behind it like a flag. Return `'away'` while nobody can come.
- An owner who is thrown at a friend, or has them against a wall, is quicker than anyone can step aside. Within 2.5 m in the middle of the view a friend is seen through, more the nearer they are (`friend.solid`), and is all there again as soon as there is room. A seat is the exception: whoever sits, hangs, holds on or clings is always solid.
- Indoors they stay on the owner's side of any box solid longer than 3.6 m, so give a room its walls as long boxes and not as rows of short ones. Furniture up to 1.25 m high is hopped over, not walked round. Both limits grow and shrink with the owner.
- A fence (`bounds`) tighter than 3.8 m holds only the owner. If friends must stay in as well, say so with solids, ground or `keep`.
- They are lit by `look.hands`, from the direction of `focus`. If they look wrong in a place, the owner's hands do too: fix it there.
- A show dresses them with `squad` in its `Production`: `tint` changes a worker's colour, `trim` replaces the office orange.

They are a pure function of the cue, the trail, the deeds and the venue, like everything else. `Trail` gives every step a `way` (which way they were going, which a glance to the side doesn't change), `path` (how far on their own feet), `floor`, `stride`, `flying` and `carried` (how far a ride or moving ground took them). Use `trail.when(time, out)` for a moment and `trail.along(path, out)` for a distance. `lately(time, seconds, sample)` averages anything over the last moments of the song: it is how to smooth a value without keeping one between frames.

### The crowd

A crowd (`concert/crowd/`, dressed by each show's own `buildCrowd`) treats the owner as one of them, **as soon as a place passes `owner` to `crowd.update(cue, { …, owner })`**. Nothing else is needed, and without it nobody notices them:

- People keep a shoulder's width away, lean back, and open a lane the way the owner is walking. They make room for the owner's friends too.
- Those near turn and look. Whoever is looked at from close by waves.
- A jump is followed by everyone within a few metres, the nearest first. Somebody higher up than any jump is reached for instead.
- Whoever falls on them gets a landing spot, and a hard landing goes out through the crowd as a ring that knocks people off their feet.
- An emote is copied a moment later, spreading outward. Dancing or jumping on one spot opens a circle to do it in.

Pass `behold: { at, amount }` for something nobody can take their eyes off: they all turn to it and half of them point. It leads the eye of an owner who looks the other way.

All of it comes from the trail, the deeds and the clock (`regard.ts`), so it survives a seek and looks the same twice. Leave the centre of the owner's path walkable: people step aside, but solids and fences are the venue's. The crowd stands wherever its `ground` says, so give the venue the same height. From inside it, the nearest twenty are the whole office droid and look right at half a metre.

`stepAside(known, at)` does the same sums as the shader for anything else that has to get out of the way.

### Seams

The seam into a slot runs from `lead` beats before its bar to `tail` beats after it, and the body crosses on the bar line. `ring` swells out of a point, `level` is a plane sweeping up or across, `door` is a rectangle in the world, and `hull` is a glass pill round the place being left, which goes on running inside it while the owner grows out into the next. All four draw both places from the same eyes and let depth decide, so the next place really is behind, under, inside or around this one. For a door or a level the far plate need only cover the opening plus room for its bloom. When none of the opening is in sight, pose the far place for the hands and friends but skip drawing it. The owner's own plate always supplies depth for the names over friends. Give the way out a cause in the place being left: a button pressed, a window that closes, a page that turns, water that rises. A `hull` is laid by the `gate` of the place being left: `at`, `normal` (the way it lies), `radius` and `half.x` for its size, `turn` to spin it with everything in it, `fill` for how far up it is porcelain and not glass, and `shut` to give way to a real pill standing in the next place. On a `ring`, `shut` fills it with its own light. Growing has to be one similarity in both places (`whitepill/pill/nesting.ts` works it out), or the two pictures slide against each other. `cut` is only for two places that already look identical at the moment of the cut. `mix` is for two places that are the same room, such as a last place that is the office itself. Otherwise `mix` and `white` are last resorts.

No second of a show flashes a quarter of the picture more than three times.

Outside a ring the near picture still gets light at every surface. The far picture and its depth are only needed on rays going towards the centre. Keep that entire half-space, not just the sphere: the luminous edge can still be hidden by something on the far side.

An act can give `enclosure` while all six sides of a room write depth, even at windows and doors. Once the ring contains every corner and neither clip plane cuts the room open, every ray reaches a wall before it leaves the ring. Only names in view can still need the old place's depth.

When a `level` turns like a page exactly about the eye, a ray can only see the page it points into. Draw only the visible part of each, with room for bloom. As with any opening, keep the owner's whole picture if a name over a friend is in view: it can need depth even beyond the fold. Check the actual name rectangle in camera space, not the sprite sphere: its unused depth scale can reach into the picture after the letters are gone.

### Time

Everything lands on the song: `sung('line start', 'word', occurrence)`, `timeOfBar`, `timeOfBeat`, `cue.kick`, `cue.clap`, `cue.voice`. Never type in seconds.

### The live office

Places set in it go through `concert/office/`: `set.ts` borrows the room and its real colliders, `lease.ts` undoes every change in `drawn()`. Change the office only through the lease. No worker, session or setting is ever touched, and the owner can walk everywhere they normally can.

### The way in and out

A show starts at the jukebox and ends there. The way in and out belongs to the office, not to any place, and exists only in a real one: `stage.mjs` starts at the first note.

If a build fails, a frame throws or the WebGL context is lost, the show stops at once and a short warning says it can be tried again at the jukebox. A half-finished step cannot safely be repeated, so the owner goes straight back to where they came in, without the ride home, and the console and [local telemetry](telemetry.md) record the error, show, place and song time.

| Module | Role |
| --- | --- |
| `ui/concert-ticket.ts` | The paper ticket, the stub that comes back, and the stub tucked into the poster. |
| `runtime/concert-front.ts` | What the jukebox shows and does: the marquee, the count, the flash as the show drops back in. |
| `sound/doors-sfx.ts` | The band heard through the doors, the printer, the punch, the house lights, the count, the way home. |
| `world/concert/lobby.ts` | The live office as a place of its own (`office`): house lights, friends turning up, the ring that closes. |
| `runtime/concert-hints.ts`, `runtime/concert-tally.ts` | When a control is mentioned, and what the owner did. |

1. **The ticket prints as fast as the show is built.** It comes out of a slot in the bottom left corner while the office goes on as usual. Meanwhile the jukebox glows brighter and the band behind the doors gets louder and clearer. **Cancel** gives the room back at once. The build itself only stops at its next `breathe()`, so the next ticket waits for it. A recording that is missing or will not play is noticed as soon as it arrives.
2. **The doors open** when everything is built and the owner is free. If they are in a terminal or on the roof, the ticket says so and the band waits. The ticket is punched and torn, and the house lights go down to `DARK`.
3. **The count** is the eight beats before the first note (`COUNT`), at the song's own tempo, so its pulse runs straight into the song. The jukebox's glass counts the last four out loud, and on each number one friend springs up out of the floor (`joins`). `clock` is negative until the first note.
   **The room counts too**, for whoever is not looking at the jukebox. On every beat it draws in some of the room's light (`look.ebb`, drawn by `post.ts` from the depth of the picture, so it falls on whatever is there and nothing has to be put back). A front of light leaves the far wall, passes the owner exactly on the beat, wherever they stand, and runs on into the jukebox; behind it the room is a step darker. Each of the last four beats has as many lines of light as there are beats to go. Whoever works there looks up at the jukebox, through the lease. The number itself is only ever on the glass.
4. **The first place takes over** from 1 s before the first note to 0.7 s after it, as a ring, or as a mix when it is set in the office too. A first place that opens in the dark starts from `DARK`, or the lit room flashes up on the first note.
5. **The way home** takes `HOMEWARD` seconds. The show closes in round the owner as a thin, warm line, becomes a ring in front of their chest, fills with light, and flies into the jukebox as an ember. Leaving early puts them where they stood when it began, unless they walked somewhere else in the real office. Finishing the song in the office leaves them there if they can stand there safely. Never let it turn white or fill the view: `gate` in `lobby.ts` keeps the light a line near the eyes.
6. **Whoever is already home stays put.** An owner who walked to a spot in the live office at their own size keeps it, even in the middle of a jump. There is no ring, the lights stay as the last place left them, and friends duck out one after another. A show that ends there may ask for an encore: `after` in its `Production` is the seconds its last place goes on once the recording is over, moving, clickable and heard as before, instead of `HOMEWARD`. Worker calls stay up. Escape, switching windows and answering a worker pause the encore, not the finished recording. The set list can start the song again or take the owner straight to the usual way home. Otherwise that place has to give the room back by itself, lights and all, by the end of it.
7. **The stub** comes back 1.1 s after they are home, if they were there for more than 20 s. It holds up to four lines that are true of them (`memories`): what never happened is not mentioned. It goes away after 16 s and is tucked into the poster until the next one. A show heard to its last note also leaves a keepsake: a white pill on the jukebox, or a blade of grass between the keys of the owner's laptop.

What is on the glass keeps out of the way of the show, and of each other:

- **The name of a place** goes up in the top left corner for two bars as somebody comes into it, in the show's own hand (`card`). A place with an empty `title` keeps the last name and is not in the set list. Don't name a place after a line that something puts up in full as it begins, such as the balloon of BLISS's helper.
- **A prompt** is the place's own. It sits below the middle of the view, over the words and between the hands, with its keys drawn as keys. Return `{ text, above: true }` to leave the lower half clear. It is up for at least 1.2 s (`READ`) unless they answer it, and **one that the place would take back sooner is never shown**. `prompt` is asked about that later moment with the owner as they are now, so it must not change anything. Give different wordings of the same action the same `action` and the words follow their eyes immediately without starting the clock again. A click only answers the action the place took it for.
- **A hint** is about a control (move, jump, fly, throw, run, emotes). It is shown only when the owner could have done it for a while and hasn't, never while a prompt is up, and never again once they have done it. `hints: false` keeps a place quiet without stopping the owner learning the controls.
- **Words** are the show's captions. **L** hides them.

## Rules

1. Build everything up front. Nothing is created, compiled or uploaded during playback. `links` has to say 0.
2. The budget is 120 fps on the owner's M5 Pro MacBook Pro at its full 3456×2234 (`bench --size 1728x1117 --dpr 2`), with nothing else running: from the worst spot and direction the owner can find, a median under 6 ms and 95% of frames under 8.3 ms. A `ring`, `level`, `door` or `hull` seam draws two places in one frame and has the same budget. Design a place to meet it at native resolution; MetalFX scaling (`desktop/presenter.md`) is there to keep its worst moments smooth. There is no limit on triangles or draw calls. Pixels cost more than geometry here: with 1.4 million triangles on screen, about two thirds of the frame went on filling the picture. When a place is slow, `bench` it at `--dpr 0.1` as well. If that is fast, cut overdraw, see-through layers and heavy materials. If it is still slow, cut geometry, draw calls or work in JavaScript.
3. Shared parts (headliner, crowd, hill, colony) are posed inside `update`, never once in `make`; `reset` clears them between places. Look at a place with its neighbours loaded before calling it done.
4. Words appear in the world only when they are an object there. Lyrics are the HUD's.
5. Everything is original. No logos, products, artwork or real people.

## Concert resolution

`SongScale` starts at the owner's ceiling and follows the song in four-second sections. The initial ceilings come from fixed 100% Mac passes at 3456×2168, 120 Hz. To refresh them, run `node tools/concert/scale-plan.mjs <bliss-fixed/presented.json> <whitepill-fixed/presented.json>` and format its output as `src/client/world/concert/scale-plan.ts`. Count intervals of two refreshes, not longer stalls. Smooth the three demand tiers with the neighbouring sections. Adjust for the current pixel rate and clamp to 60% through the owner's choice. Start a descent 650 ms ahead; take steps of at most six points, at least 75 ms apart. Wait for the lighter section before going up.

During playback a missed slot (a gap over 1.5 planned intervals) at a settled scale cuts once per section. Use the actual drawable on Mac and the animation clock in browsers. One GPU query covers the whole WebGL frame even with the overlay off. At or above 80% of a slot cut two points instead of one. A query alone never triggers a cut: on Metal it may include other frames in the queue. Hold a correction rather than probing for recovery. After an uninterrupted play, save the corrected ceilings locally and add two points in clean sections for next time. A pause holds the scale. A seek, resize or change of pace detaches old queries. The offline stage has no real display cadence: `ConcertResolution` there uses GPU time and the upcoming seam, not a prediction of live scale.

Build the plates at the ceiling and change only their viewports. Use `host.plateHeight` for a projected size in `update`, or the target's `viewport.w` at draw time. Never resize a texture to follow it. The composite uses the office's own grade in the same shader, without writing and reading another full-size HDR picture. Keep its two triangles: even a small change to interpolated coordinates moves the grain. On Mac the composite and grade shrink too; [the presenter](../src/desktop/presenter.md#render-scale) expands the scene before adding the foreground. In a browser the composite expands the plates with a local, edge-aware filter. Hands, squad names, lyrics and HUD stay at output size. The closing seam is still part of the show. Afterwards the office goes back to its own render scale.

## Building around a working office

The owner goes on working while a show is built, so nothing may hold the page for longer than a frame.

- `make` is async. Put `await breathe()` (`turns.ts`) between the parts of a builder, and between the rows of a big loop: it gives the office a frame if a slice has gone by, and costs nothing if not. A loop that somebody may also need at once is a generator: `inTurns(work)` or `atOnce(work)`. Something slow that a place only finds out it needs while it is drawn goes through `soon(work)`. Use it in the pose or before the scene draws, never in a mesh callback: a pause there strands the render list on Three's stack.
- Never pause between `set.begin()` and `set.end()`. The office would draw the changed room.
- Paint a picture that is kept with `await host.picture(run)`. It links the shaders in the background, paints, and waits for the card. `run` is called twice, so it puts back what it moved. `host.warm(run)` only links.
- `rehearsal.ts` then draws every place before the song starts, all the way through and twice, one triangle of each thing. Even an empty batch gets one instance, and a mirror and a multisampled plate each get their own draw: linking alone does not warm a Metal pipeline. It finds changes of light by itself, however short, and shows whatever is hidden once in each light, so a place does not have to help. What it cannot find is something made, or given another shader, only when the owner does something: make it in `make` and hide it.
- Just before playback the director draws both full-size plates. The opening act may set `preview` to a song time and yaw for the first plate. WHITEPILL faces into the room when the card drops, so both the card and the sky through the torn roof are still warm. The second plate still rehearses the first beat.

## Previewing

`node tools/concert/stage.mjs` walks a made-up owner through a show without an office. The header of that file lists the commands. The ones that matter:

- `sheet` to see a walk through the place, `round` to see every way the owner can look, `clip` for an MP4 with the song.
- `check` sets thirteen kinds of owner loose, from one who stands still to six who run about at random (`--roamers 40` for more: run it on your own place alone, from the second it starts, or they all come in the same way), and fails when anyone falls out, is teleported, moves absurdly or makes the place throw an error. It checks the whole show by default. Use `--from` and `--to` to check just one place and the seams either side.
- `links` draws every frame, then jumps to every place, and lists each shader that was only linked then. Each is a dropped frame.
- `bench` for frame time, draw calls and triangles. The stage defaults to native. Use `--scale 60` through `--scale 100` for matched stills or `--scale auto` for the controller at 120 FPS. With `--scale auto`, `bench` writes `scale.json` in the output directory (song seconds, frame ms including readback, percent, GPU ms). These are stage timings, not presented FPS.
- `play` prints a URL to walk through it yourself.
- `--show yard` is a place no show has: plain ground with one of everything the engine offers, to try it out and to copy from (`tools/concert/yard.ts`). Its acts are `yard`, `rides` (one of each, a bar apart), `tiny` and `giant` (the yard at 0.02 and 50 times the size) and `crush`, the middle of a crowd.
- `--grip hang` puts the owner's hands in a grip in any place.
- `--act help,windows` loads two neighbours and shows the seam. `--soft` is reduced motion. `--bot "W@0-2,Space@1,Click@2"` plays exact keys, and `--bot away` is somebody who turned their back on `focus` as they came in and stays like that: whatever matters has to reach them as well.
- `--beside 60,20,30` takes the picture from 60 m to the right of the owner, 20 m up and 30 m on, to see how something is done.

Outside an office the places set in it play in a stand-in built from the same room. Check on a clone that the real one is left as it was found.
