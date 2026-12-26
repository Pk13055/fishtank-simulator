# FishTank Simulator

**Live:** https://fishtank-simulator.vercel.app (updates with every push to `main`)

[![The tank at sunset, in Ultra](docs/images/tank-ultra.jpg)](https://fishtank-simulator.vercel.app)

A desktop browser game: one aquarium, rendered as close to a photograph as a browser allows, with calm, slightly stylised motion. Built on three.js's `WebGPURenderer` and TSL, with an automatic WebGL 2 fallback.

**Status:** the first tank is done. A 130 cm tank with water, a rippling surface, caustics, light shafts, a window behind it with the sun crossing, a reef, plants, decor, seven kinds of fish, a snail, a starfish and a mouse that stirs the water. **Next: the game loop.**

## Running it

Needs Node 22.12 or later.

```sh
npm install
npm run dev        # then open the address it prints
npm run build && npm run preview
npm run typecheck && npm run lint && npm test
```

`npm test` takes about a minute. Before a merge, also run `npm run test:long`: it simulates the fish for longer and at more seeds, and times a simulation step, so it needs a quiet machine.

## Controls

Move the mouse over the water to stir it; click to drop a pinch of food, which sinks from the surface, and each fish feeds in its own way. On a tablet, tap to feed and drag a finger to stir.

A glass bubble in the top right corner grows into a panel: time of day, letting the day pass, lamp, water clarity, colour, the Picture switch (Ultra, Quality, Performance) and a reset. The time of day slider moves the day whether it is passing or not. The lamp goes with it: full at sunrise, dipping to 17% while the low sun's rays are orange, 33% through the middle of the day, and the same in reverse toward sunset, full through the night. A lamp moved by hand stays so until the time of day slider is moved, or the passing day's lamp level comes to meet it. Details, below them, reads out the frame rate, the screen's rate, the render scale, the real pixel size and whether WebGPU or WebGL 2 draws.

### URL switches

| Switch | Effect |
|---|---|
| `?debug` | Starts with the panel and its Details open, also over a frozen or inspected picture, which otherwise have no bubble |
| `?mode=ultra` | The `ultra` tier at full scale, supersampled, at the screen's own pixel ratio, however long a frame takes |
| `?mode=quality` (default) | Full resolution first; the render scale drops only where 60 fps cannot be held |
| `?mode=performance` | The screen's refresh rate first, with the most resolution that holds it |
| `?scale=0.7` | Pins the render scale (0.25 to 1) |
| `?quality=low\|high\|ultra` | Effects tier of the `quality` and `performance` modes; `high` on WebGPU, `low` on WebGL 2 by default. `ultra` mode always draws the `ultra` tier |
| `?renderer=webgl2` | The fallback backend |
| `?sun=0.25` or `?sun=night` | Holds the sun at a share of the day, or in the evening |
| `?clarity=0..1`, `?lamp=0..1` | Water clarity, and a lamp strength set as by the slider |
| `?t=14` | A frozen, reproducible picture at that second, at full scale |
| `?view=velocity\|ao\|normal\|shafts` | Shows a buffer instead of the picture |
| `?stir=demo` | A scripted sweep, and a click that feeds |
| `?inspect=angelfish\|coralfish\|cardinalfish\|fusilier\|puffer\|wrasse\|lionfish` | One fish alone (`&detail=light` for its light version) |
| `?snail=fall` | A snail loses its grip on the glass at once, for watching it fall |

The mode chosen in the panel is remembered; `?mode=` wins over it.

## Stack and layout

three.js r188 (`three@0.188.0`), `WebGPURenderer`, TSL shaders, TypeScript, Vite. No other runtime dependencies.

```
src/
  main.ts      bootstrap: loading, settings, URL switches
  renderer/    renderer, pipeline, quality tiers, dynamic resolution, refresh rate, assets
  scene/       the tank on the page, lamp, sun, window, tree line, rebuilds for a picture mode
  water/       ripples, caustics, shafts, mirrors, water tint, bubbles, specks
  fish/        species, models, instanced material
  crawlers/    snails and the starfish on the glass, and the marks they leave
  flora/       plants and leaf textures
  decor/       gravel, reef, glass, volcano, scanned props
  sim/         fixed-step loop, seeded random numbers, layout, fish behaviour (no three.js)
  ui/          DOM overlay: message, credit, controls, pointer
public/        assets/ (models and textures, see ASSETS.md) and licences.txt, which the credit links
tools/         Blender and packing scripts for the assets
scripts/       shot.mjs (screenshot), profile.mjs (cost per pass), frametimes.mjs (the dynamic scale as played), all in Chrome Beta
```

## Performance

Measured figures, budgets and how to measure again: [docs/performance.md](docs/performance.md).

## For coding agents

[AGENTS.md](AGENTS.md) is the ruleset. Read it before writing code.

## References

- three.js migration guide: https://github.com/mrdoob/three.js/wiki/Migration-Guide
- WebGPU browser status: https://github.com/gpuweb/gpuweb/wiki/Implementation-Status
- Water and caustics maths (MIT): https://github.com/jeantimex/webgpu-water
- Prior art: [Aquarius](https://discourse.threejs.org/t/95698), [Fish Tank Plus](https://discourse.threejs.org/t/95684)
