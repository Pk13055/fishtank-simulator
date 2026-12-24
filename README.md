# FishTank Simulator

A desktop browser game: one aquarium, rendered as close to a photograph as a browser allows, with calm, slightly stylised motion. Built on three.js's `WebGPURenderer` and TSL, with an automatic WebGL 2 fallback.

**Status:** pre-production. This repository currently holds the engineering ruleset only. No game code exists yet.

## Direction

- **Platform:** desktop browsers only, for now (Chrome, Edge, Safari 26+, Firefox).
- **Look:** physically based glass, water, light and fish. The graphics budget goes to refraction, caustics, light shafts and depth tint before polygon count.
- **Motion:** fish swim and school, plants sway, the surface ripples. Repeated objects are instanced and animated on the GPU.
- **Stack:** three.js r188 (`three@0.188.0`), `WebGPURenderer`, TSL shaders, TypeScript, Vite.

## For coding agents

[AGENTS.md](AGENTS.md) is the ruleset. It covers the stack and its hard constraints, renderer and shader rules, the build order for water and caustics, fish animation, the post-processing pipeline, asset formats, performance budgets, quality tiers, and the definition of done for a visual change. Read it before writing code.

## First milestone

A playable slice: one tank with transmissive glass and water, GPU surface ripples, caustics on the substrate and light shafts, running at 60 fps on both backends. One instanced school of fish follows in the next milestone.

## References

- three.js migration guide: https://github.com/mrdoob/three.js/wiki/Migration-Guide
- WebGPU browser status: https://github.com/gpuweb/gpuweb/wiki/Implementation-Status
- Water and caustics maths (MIT): https://github.com/jeantimex/webgpu-water
- Prior art: [Aquarius](https://discourse.threejs.org/t/95698), [Fish Tank Plus](https://discourse.threejs.org/t/95684)
