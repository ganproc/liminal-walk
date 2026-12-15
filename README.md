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

Tone.js drives one long reverb (13 second decay, 92% wet) that everything is sent through:

- A polyphonic sine pad holding minor and suspended voicings in a low register, changing every 26
  seconds with a long attack and release, so chords overlap and dissolve into each other.
- A sine sub drone under the pad.
- Brown noise for room rumble and band-passed pink noise for air, the latter with a slow LFO on its
  filter frequency.
- A soft filtered noise burst on each footstep.

## Layout

```
src/
  main.ts              bootstrap, frame loop, light selection
  render/ps1.ts        PS1 surface shader, light uniforms, post-process pass
  render/textures.ts   procedural canvas textures
  world/layout.ts      floor plan as pure functions of cell coordinates
  world/world.ts       chunk geometry, streaming, collision
  player/walker.ts     movement, look, head bob, footsteps
  audio/ambience.ts    the drone bed
```
