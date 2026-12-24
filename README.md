# FishTank Simulator

A desktop browser game: eat smaller fish, grow, and work up from an angelfish to an orca. It plays like the original Feeding Frenzy (2004), rendered as close to underwater photography as a browser allows. Built on three.js's `WebGPURenderer` and TSL, with an automatic WebGL 2 fallback.

**Status:** pre-production. This repository currently holds the gameplay brief and the engineering ruleset only. No game code exists yet.

## Direction

- **Platform:** desktop browsers only, for now (Chrome, Edge, Safari 26+, Firefox).
- **Look:** physically based water, light and fish. The graphics budget goes to caustics, light shafts and depth tint before polygon count.
- **Motion:** fish swim and school, plants sway, the surface ripples. Repeated objects are instanced and animated on the GPU.
- **Stack:** three.js r188 (`three@0.188.0`), `WebGPURenderer`, TSL shaders, TypeScript, Vite.

## For coding agents

[GAMEPLAY.md](GAMEPLAY.md) says what to build: controls, growth, scoring, hazards, all 40 stages and the build order. [AGENTS.md](AGENTS.md) is the ruleset for how to build it. It covers the stack and its hard constraints, renderer and shader rules, the build order for water and caustics, fish animation, the post-processing pipeline, asset formats, performance budgets, quality tiers, and the definition of done for a visual change. Read both before writing code.

## First milestone

Stage 1 with placeholder shapes: swim with the mouse, eat, grow, get eaten, win. Then stages 1 to 3 with final water, caustics, light shafts and fish, running at 60 fps on both backends.

## References

- three.js migration guide: https://github.com/mrdoob/three.js/wiki/Migration-Guide
- WebGPU browser status: https://github.com/gpuweb/gpuweb/wiki/Implementation-Status
- Water and caustics maths (MIT): https://github.com/jeantimex/webgpu-water
- Prior art: [Aquarius](https://discourse.threejs.org/t/95698), [Fish Tank Plus](https://discourse.threejs.org/t/95684)
