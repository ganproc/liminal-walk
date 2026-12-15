# liminal walk

An endless first-person walk through a dark interior that never resolves: carpeted corridors on a
repeating grid, drop ceilings, fluorescent panels that are mostly dying, doors that do not open.
There is nothing to fight, nothing to collect and no destination. The only interaction is walking,
and the only thing that changes is the room you are in.

The piece is built as a calm object. Movement is slow, the light is low and warm, and the sound is a
slow chord bed with noise, all of it drenched in a single long reverb.

## Running it

```
npm install
npm run dev
```

`npm run dev` serves the app on http://localhost:5173. `npm run build` type-checks and emits a
static bundle into `dist/`, which can be served by any static host.

A modern desktop browser with WebGL2 is required. Audio starts only after the *begin* button is
pressed, because browsers do not allow an audio context to start without a gesture.

## Controls

| Input | Action |
| --- | --- |
| `W` `A` `S` `D` / arrow keys | Walk |
| mouse | Look (click the canvas to capture the pointer, `esc` to release it) |
| `shift` | Slow to a drift |
| drag, on a touch screen | Look |
| double tap, on a touch screen | Toggle walking forward |

## Rendering

The look is a PlayStation-era one, produced deliberately rather than by low settings:

- The scene renders into a small offscreen buffer (200 lines, width follows the aspect ratio) and is
  scaled up with nearest-neighbour filtering, so every pixel is a visible block.
- Geometry is snapped to that buffer's pixel grid in the vertex shader, which makes edges crawl and
  wobble as the camera moves.
- Textures are sampled with affine mapping: `uv * w` and `w` are interpolated separately and divided
  in the fragment shader, so the perspective correction is gone and floors swim.
- Colour is quantised to five bits per channel with a 4x4 ordered dither, then a light grain and a
  vignette are added.
- Every texture is generated procedurally into a canvas at load time: wallpaper, carpet, ceiling
  tile, door, trim, light panel and puddle. There are no image assets in the repository.

Lighting is computed per fragment from up to ten nearest fixtures, each with its own radius, colour
and flicker phase. Fixtures with no power are left as dead panels in the ceiling.

## The building

The floor plan is a pure function of cell coordinates, so no state has to be stored to keep it
consistent:

- Corridors run along every fourth row and column of a three-metre cell grid, so the plan is
  connected forever in every direction.
- The blocks between corridors hold rooms. A room is closed, an open hall, a shallow alcove, a hall
  with a central pier, or a sealed block with a door painted on it.
- Doors, puddles, ceiling fixtures and furniture are placed by hash of the cell, so the same cell
  always produces the same object.
- The world is built in 8x8-cell chunks. Chunks within two cells of the walker are kept in memory
  and everything further is disposed, which is what makes the space endless without unbounded
  memory.

## Sound

The sound is generated, not looped, and it is the part of the piece that does the work. Tone.js plays
it through one small graph:

- A five-note pad on detuned sawtooth voices holds a D minor progression: Dm9, Bbmaj7, Gm9, Fmaj7,
  Bbmaj9, Am9. Chords change every eleven to fourteen seconds and are re-struck before the last one
  has gone, so they hand over instead of cutting. A slow filter sweep moves the pad between 720 Hz and
  1.6 kHz, and a quiet triangle layer an octave up adds the body of an old radio.
- A melody of FM bells plays over it in short phrases drawn from the five notes every chord shares, so
  it never clashes. The phrases repeat in a fixed rotation, which is what makes it a tune instead of a
  drift: the same shape comes back, sometimes answered higher, sometimes falling. Timing and velocity
  are humanised by a few tens of milliseconds either way, and a soft triangle doubles each note an
  octave down so the line still reads on a phone speaker.
- The bass follows the root of each chord. It used to be one fixed E drone, which was most of why the
  first version read as a single held note.
- Three noise layers: brown rumble, band-passed pink air with a slow sweep, and a looped crackle bed of
  sparse clicks for the tape surface.
- The space is two convolution reverbs built at load time from decaying noise, a short 3.6 second hall
  and an 11 second one with 80 ms of pre-delay, plus a feedback delay on the melody. The pad is sent
  mostly to the long hall, the melody sits closer with the delay behind it, and both share the same
  room, so nothing sounds pasted on top.
- The mix runs through gentle tape saturation, a 5.2 kHz rolloff and a limiter. That is the "old
  radio" colour rather than a clean digital one.

The score is generated from a seed, so the app and an offline render of the same seed are the same
music.

### Starting it, and knowing it started

Browsers do not let a page make sound until the user has interacted with it, and the failure mode
when that goes wrong is silence with no explanation. So the audio path checks itself instead of
trusting the API:

- After the *begin* click the app asks the audio context to resume and then watches its state for up
  to four seconds. Chrome leaves `AudioContext.resume()` pending for as long as its autoplay policy
  is blocking the context, so awaiting that promise is not a signal that anything started.
- The graph is only built once the context reports `running`.
- The finished mix is metered for the first twelve seconds. If the context is running but the output
  stays below -80 dBFS, that is reported as a bug rather than left as silence.
- If either check fails, the veil stays up and says what happened, the console gets the same message
  with a `[liminal walk]` prefix, and a *walk without sound* button appears so the walk is still
  playable. Blocked audio also offers *try again*.

One console line is normal and is not a failure: Chrome logs that the AudioContext was not allowed
to start when Tone.js creates it at page load, before any click. The click is what starts it.

### Staying started

Browsers can take audio away again. An output device that comes or goes, an audio service that
restarts, or a policy that changes its mind can put the context back into `suspended` in the middle
of a walk, and the meter cannot see it: an analyser on a suspended context keeps returning the last
block it saw, so a paused walk measures as though it were still playing. The running path is
supervised rather than assumed:

- The context state is checked every 500 ms for the whole walk. If it leaves `running`, the HUD says
  `sound paused by the browser` and the context is asked to resume once a second.
- When it comes back, the chord that was sounding is restruck immediately, so the walk does not sit
  in silence until the next chord change.
- If it stays down for six seconds, a `[liminal walk]` line names the state and how long it has been
  that way, and the HUD says `no sound`.
- The mix is metered continuously as well. Once it has been audible, two and a half seconds below
  -80 dBFS counts as a drop: the bed is restruck once, and if that does not bring it back it is
  reported the same way.
- The HUD carries a small level meter beside the distance. If that meter moves and you hear nothing,
  the sound is leaving the browser and the output device is the problem, which is the one failure
  the page cannot see for itself.

## Checking the live audio

```
npm run check:audio -- --seconds 30
```

It serves the dev build, clicks *begin* in headless Chrome the way a person does, and prints the peak
RMS per second next to the context state and the HUD line, then exits non-zero if the walk went
quiet. Two flags reproduce the failures the supervision exists for:

```
npm run check:audio -- --suspend-at 3                    # drop the context at 3 s; it must recover
npm run check:audio -- --suspend-at 3 --refuse-resume    # and must say so if it cannot
```

The offline renderer cannot catch a failure in the live path: it has no gesture gate, no context
state to lose and no wall clock.

## Rendering the audio to a file

```
npm run render:audio -- --seconds 150 --seed 7
```

That bundles the audio patch, serves it, drives headless Chrome, and writes `out/liminal-audio.wav`,
plus an mp3 when ffmpeg is on the PATH. It needs Chrome or Chromium; set `CHROME=/path/to/chrome` if
it lives somewhere unusual. `--seed` chooses the score, `--seconds` the length.

## Layout

```
src/
  main.ts                bootstrap, frame loop, light selection
  render/ps1.ts          PS1 surface shader, light uniforms, post-process pass
  render/textures.ts     procedural canvas textures
  world/layout.ts        floor plan as pure functions of cell coordinates
  world/world.ts         chunk geometry, streaming, collision
  player/walker.ts       movement, look, head bob, footsteps
  audio/score.ts         the chords, the melody phrases and the seeded score
  audio/patch.ts         the audio graph: pad, bass, bells, noise, halls
  audio/impulse.ts       generated impulse responses and the crackle bed
  audio/rng.ts           seeded random, shared by the score and the textures
  audio/ambience.ts      live playback, start checks, scheduling ahead of the clock
  audio/render.ts        offline render and WAV encoding
  audio/render-entry.ts  browser entry for the offline renderer
scripts/
  render-audio.mjs       headless render to out/*.wav and out/*.mp3
  check-live-audio.mjs   headless check of the live path, metered per second
```
