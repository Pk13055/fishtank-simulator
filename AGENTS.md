# AGENTS.md

Rules for coding agents (and humans) working on FishTank Simulator: a desktop browser game that renders one aquarium with near-photoreal water, light and fish, and gentle, slightly stylised motion.

Read this file fully before writing code. Where a rule says **must** or **never**, treat it as a hard constraint. Where it says **default**, you may deviate if you state why in the PR.

Facts in this file were checked against three.js r188 source, the official migration guide and the official examples on 2026-12-24. three.js ships breaking changes every release, so section 12 tells you how to re-check them.

## 1. Scope

- Desktop only: Chrome, Edge, Safari 26+, Firefox, with mouse and keyboard, and tablets by touch: a tap feeds the fish, a dragged finger stirs the water. Phones are out of scope: do not add mobile quality tiers or mobile layout work unless asked.
- One enclosed scene: a glass tank, water, substrate, plants, decor, fish, one key light, and a window behind the tank with the sun in it. The budget goes to water, light and fish, not to world size.
- Visual target: physically based materials and lighting that read as a photograph of a real tank. Motion is calm: fish swim, plants sway, the surface ripples, light shafts drift. No cartoon shading, no exaggerated squash and stretch.
- Performance target: at least 60 fps on `high`, with the render scale following the frame rate (section 11), and a stable 30 fps or better on recent integrated graphics at the low tier. Measured figures are in `docs/performance.md`.

## 2. Stack

| Choice | Rule |
|---|---|
| Renderer | `WebGPURenderer` from `three/webgpu`. **Never** import `WebGLRenderer` or anything from the bare `three` entry point in app code. |
| Version | `three@0.188.0` (r188, published 2026-12-21), pinned exactly with no `^`. `@types/three` pinned to the same minor. |
| Shaders | TSL only, imported from `three/tsl`. See section 4. |
| Add-ons | Import from `three/addons/...`. Prefer an official add-on node over a hand-written effect. |
| Language and build | TypeScript in `strict` mode, Vite, ES modules, no UI framework in the render path. |
| Dependencies | Do not add a rendering, post-processing, physics or state library without asking. `pmndrs/postprocessing`, `EffectComposer` and react-three-fiber are out. |

WebGPU is the primary backend. `WebGPURenderer` falls back to its WebGL 2 backend on its own when WebGPU is missing, and the game must still run and look acceptable there. That fallback is how these users reach the game today, so it is a supported path and not a courtesy:

- Chrome and Edge on Linux outside Intel Gen12+ and NVIDIA on Wayland.
- Firefox on Linux and on Intel Macs (Nightly only).
- Safari before version 26.

Check https://github.com/gpuweb/gpuweb/wiki/Implementation-Status before changing this list.

## 3. Renderer rules

Bootstrap, in this order:

```ts
import * as THREE from 'three/webgpu';

const renderer = new THREE.WebGPURenderer({
  canvas,
  antialias: false,                      // TAAU resolves edges, see section 8
  powerPreference: 'high-performance',   // WebGPU backend only
  forceWebGL: params.get('renderer') === 'webgl2',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.toneMapping = THREE.NeutralToneMapping;   // chosen over AgX, which greys the water; keep it
renderer.shadowMap.enabled = true;

await renderer.init();                   // required before any render, compute, KTX2 or feature check
const isWebGPU = (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend === true;
```

- **Must** `await renderer.init()` before the first `render()`, `compute()`, `PMREMGenerator`, `KTX2Loader.detectSupport(renderer)` or `renderer.hasFeature()`.
- **Never** call `renderAsync`, `computeAsync`, `clearAsync`, `hasFeatureAsync` or `KTX2Loader.detectSupportAsync`. They were deprecated in r181. Use the sync versions after `init()`.
- **Never** use `THREE.Clock` (deprecated r183). Use `THREE.Timer`.
- **Never** set `PCFSoftShadowMap` (removed r186). `PCFShadowMap` is already soft.
- **Never** use `LightProbe` (does nothing since r188). Use `scene.environment` or `LightProbeGrid`.
- Use `THREE.RenderPipeline` for post-processing. `PostProcessing` is its old name (renamed r183).
- Use `CubeRenderTarget`, not `WebGLCubeRenderTarget`.
- Keep the `?renderer=webgl2` switch working forever. It is how the fallback gets tested on a machine that has WebGPU.
- Give the scene an opaque background. Transparent clear colours changed behaviour in r185 and cause blending bugs.
- Leave `outputBufferType` at its default (`HalfFloatType`). The pipeline is HDR until tone mapping.
- Drive frames with `renderer.setAnimationLoop()`. Call `pipeline.render()` inside it, never `renderer.render()` once a pipeline exists.

Loading screen, before the first visible frame:

```ts
await prePass.compileAsync(renderer);    // after setMRT() and getTextureNode() calls
await beautyPass.compileAsync(renderer);
```

- **Must** precompile every pass and every asset added later (`renderer.compileAsync(object, camera, scene)`) so nothing compiles a shader in view of the player.
- In r189 the `onProgress` argument of the precompile methods moves into an `options` object. Do not pass `onProgress` positionally.

## 4. Shader rules (TSL)

- **Never** use `ShaderMaterial`, `RawShaderMaterial`, `onBeforeCompile`, GLSL strings or WGSL strings. None of them work on `WebGPURenderer`. If a reference implementation is in GLSL or WGSL, port it to TSL.
- Materials are node materials: `MeshStandardNodeMaterial`, `MeshPhysicalNodeMaterial`, `MeshBasicNodeMaterial`, `VolumeNodeMaterial`, `NodeMaterial`.
- Build node graphs once at setup. **Never** create nodes, `Fn`s or materials inside the frame loop. Per-frame change goes through `uniform()` values, buffer attributes or texture `.value` swaps.
- Use `positionGeometry` for the untouched vertex position and `positionLocal` for the position after instancing and skinning. Since r185, `positionLocal` inside `positionNode` no longer includes skinning.
- Name things for the debugger with `.setName()`. `.label()` is deprecated.
- Use `TWO_PI`, not `PI2`. Use `packNormalToRGB` / `unpackRGBToNormal`, not `directionToColor` / `colorToDirection`.
- Since r187, math functions widen mixed operand types silently. Write `vec3(x)` when you mean a vec3.
- Some node slots take a function, not a node. `VolumeNodeMaterial.scatteringNode` is `Fn(({ positionRay }) => ...)` with no trailing call. Passing a built node throws at compile time. TypeScript catches this, so do not cast it away.
- One file per effect, exporting a factory that returns the material or node plus its uniforms. No shader logic in `main.ts`.

## 5. Scene and lighting

- Units are metres. A 60 cm tank is `0.6` wide. Physically based falloff, fog and depth of field only look right at real scale.
- The picture fills the window. What it shows at each shape comes from `pictureWindow` in `sim/tank.ts`, applied by `FramedCamera`; anything that must stay in view, or out of it, has to hold at every shape.
- Lighting recipe: one shadow-casting `SpotLight` above the tank as the key, a second shadow-casting `SpotLight` as the sun through the window behind the tank, an HDR environment tinted to match the water (`scene.environment` through `PMREMGenerator`) for reflections and fill, and nothing else by default. The environment gives soft blue fill and **must** show no recognisable room, which would look wrong underwater. Three dynamic lights is the ceiling, two of them casting shadows.
- The key light **must** be a `SpotLight`. `VolumeNodeMaterial` (light shafts) is lit only by point, spot and rect area lights, and `SpotLight.map` is the hook for caustics.
- Since r188, `AmbientLight` and `HemisphereLight` also add specular reflections, and ambient occlusion is multi-bounce (weaker on bright surfaces). Tutorials and screenshots from before r188 will not match. Prefer the environment map over an ambient light.
- Shadow map 2048 for the key light at high tier, 1024 at low. The sun's is 1024 on `high`, 2048 on `ultra` and 512 on `low`. Fit `shadow.camera.near` / `far` tightly to the tank. Since r183 most bias values are unnecessary, so start at zero.
- Static objects set `matrixAutoUpdate = false` and call `updateMatrix()` once. If you later edit `matrix` by hand, also set `matrixWorldNeedsUpdate = true` (required since r185).

## 6. Water, glass and caustics

Build order, each step shippable on its own:

1. **Water volume and mirrors, seen from inside.** The camera looks into the water through the front pane, which is not drawn. Tint by the distance seen through water, so colour deepens with depth. The surface itself is above the picture (the water is deeper than the height the view is framed for, `TankDims.waterHeight` against `framedHeight`), so it is not drawn and has no mirror: the water brightens toward it instead. The side panes mirror the tank (`reflector()` or cheaper mirrored copies of the scene).
2. **Surface ripples.** A heightfield simulation on the GPU. It is not seen; it moves the light on the floor, sways the shafts and carries the mouse stir. Default implementation: two half-float `RenderTarget`s ping-ponged with a `QuadMesh` and a TSL fragment node. This runs identically on both backends. A compute-shader version (`webgpu_compute_water`) is allowed as a WebGPU-only upgrade, but that official example refuses to run on the WebGL 2 backend, so it cannot be the only path.
3. **Caustics.** Derive a caustic intensity texture from the heightfield each frame, render it to a `RenderTarget`, and assign that texture to `keyLight.map`. Every lit surface then receives caustics, and fish still cast real shadows.
4. **Light shafts.** `VolumeNodeMaterial` on a box filling the water, rendered in its own half-resolution pass on its own layer, dithered with `bayer16`, blurred and added. Reference: `webgpu_volume_caustics`.
5. **Refraction of the scene through the surface**, if ever wanted (the front pane is not drawn, and the surface is seen from below as a mirror): `viewportSharedTexture` with a distorted UV and a depth test. Reference: `webgpu_backdrop_water`.

Known trap, found by test on r188: `material.castShadowNode` on the water surface (the technique in `webgpu_caustics`) is **not** suitable for the tank. The shadow map keeps only the caster nearest the light, so a water surface that casts coloured shadows erases every fish and plant shadow below it. Use `castShadowNode` only for small isolated transmissive objects.

Algorithm reference for the ripple and caustics maths: https://github.com/jeantimex/webgpu-water (MIT, after Evan Wallace's WebGL water; 256² heightfield, 1024² caustics). It is raw WebGPU and WGSL, not three.js. Port the maths to TSL, do not copy its pipeline code, and keep its licence notice next to any ported function.

## 7. Fish, plants and animation

- Draw every repeated thing as instances: one draw call per species, per plant type, per rock type. **Never** create one `Mesh` per fish. Use `InstancedMesh`, or a `Mesh` with `count` set and per-instance buffer attributes. Use `BatchedMesh` for many different static geometries sharing a material.
- Fish body motion (the travelling S-wave) and plant sway are vertex animation in the material's `positionNode`, driven by time uniforms and per-instance attributes (phase, speed, size). No skeletons for fish unless a hero close-up needs one.
- When `positionNode` moves vertices, **must** also:
  - rotate or recompute `normalLocal` to match, or lighting swims across the body;
  - assign `positionPrevious` with the same function evaluated at last frame's time and last frame's instance data, or TRAA will ghost and smear every fish.
- Behaviour (schooling, wandering, feeding, avoidance) defaults to the CPU for up to a few hundred fish: it is simpler, deterministic, and identical on both backends. Write results into instance attributes once per frame.
- Move behaviour to a TSL compute shader (`instancedArray` + `Fn().compute(count)`, reference `webgpu_compute_birds`) only when profiling shows the CPU cost. On the WebGL 2 backend compute runs through transform feedback, with these limits: a single flat count only (no 2D workgroup grids, no indirect dispatch), no subgroups, no 16-bit floats. Design compute to those limits or gate it behind `isWebGPU`.
- Simulation runs on a fixed timestep (default 1/60 s) with an accumulator. Rendering interpolates. Game state **never** depends on frame rate.
- All randomness in simulation comes from one seeded generator. No `Math.random()` in simulation code.

## 8. Post-processing pipeline

Default order, one `RenderPipeline`:

1. Pre-pass: `pass(scene, camera, { type: UnsignedByteType })` with `transparent = false` and `setMRT(mrt({ output: packNormalToRGB(normalView), velocity }))`. Set the velocity texture to `HalfFloatType` + `RGFormat`.
2. Ambient occlusion: `ao()` from `GTAONode.js` at `resolutionScale = 0.5`, fed into the beauty pass with `beautyPass.contextNode = builtinAOContext(...)`. Do **not** multiply AO over the final image.
3. Beauty pass: `pass(scene, camera)`.
4. Light shafts pass (section 6), added to the beauty colour.
5. TAAU (`renderer/steadyTaau.ts`, on `clippedTaauNode.js`, our copy of `TAAUNode.js` that always clips its history) for anti-aliasing, to denoise GTAO and to rebuild the frame from a lower render scale. It replaced `traa()`, whose history is lost on every change of scale.
6. Optional and off by default: gentle `bloom()`, shallow `dof()`. Agreed exception: a very gentle bloom for the sun and glints is on at `high` and `ultra`. Tone mapping and colour space are applied by the pipeline, not by hand.

- Reference for steps 1, 2, 3 and 5 together: `webgpu_postprocessing_ao`. Copy its structure.
- Every temporal effect needs correct motion vectors. Add a `?view=velocity` debug output and look at it whenever you add animated geometry.
- The scene passes render at the current scale (`setResolutionScale()`), which TAAU upscales; AO and shafts follow it, bloom, mirrors and the unresolved pass stay at the frame's size.
- Screen-space reflections, SSGI and SSS nodes exist. Do not add them without a profile showing the frame budget allows it.

## 9. Assets

- Models: glTF binary (`.glb`) with meshopt compression. `GLTFLoader` + `MeshoptDecoder`. No Draco, no FBX, no OBJ.
- Textures: KTX2. UASTC for normal maps and anything with fine detail, ETC1S for base colour. UASTC base colour is allowed for a hero asset with sharp colour edges (`tools/pack-assets.sh --uastc-base-colour`): ETC1S keeps one hue per 4 x 4 block, which stair-steps them. `KTX2Loader` with the transcoder from `three/examples/jsm/libs/basis/`, and `detectSupport(renderer)` after `renderer.init()`.
- Environment maps: `.hdr` through `HDRLoader` (`RGBELoader` is the old name) or `UltraHDRLoader`.
- Sizes: 2048 px maximum, 4096 only for a hero asset seen in close-up. A 4096² RGBA texture costs about 85 MiB with mipmaps when uncompressed.
- Colour space: base colour and emissive are `SRGBColorSpace`. Normal, roughness, metalness, AO and height are `NoColorSpace`.
- Every asset in the repo gets a line in `ASSETS.md` with source, author and licence. Do not commit an asset whose licence you cannot name.
- Realism comes from scanned-quality PBR texture sets and correct lighting first, and polygon count last.

## 10. Performance and memory

Budgets per frame at high tier. The tank measures 255 to 259 draw calls and 1.35 million triangles by day (220 and 1.18 million at night), which leaves room for about 40 draws and 0.15 million triangles:

| Item | Budget |
|---|---|
| Draw calls (`renderer.info.render.drawCalls`) | 300 or fewer |
| Triangles | 1.5 million or fewer |
| Dynamic lights | 3 or fewer, 2 casting shadows (key and sun) |
| Pixel ratio | capped at 2 |
| Render passes over the full scene | 2 (pre-pass, beauty) plus shadows and mirrors |

- Mirrors (section 6) are the one exception to the two full-scene passes. Side panes may use `reflector()` or cheaper mirrored copies of the scene.
- `WebGPURenderer` has measured slower than the old renderer on scenes with thousands of separate meshes (r183 forum report: 9.7 ms against 4.5 ms of CPU time for 4,000 meshes, unresolved in that thread). The answer here is fewer objects through instancing and batching, never a switch of renderer.
- Share materials and geometries. Two meshes with equal settings use the same material instance.
- **Must** `dispose()` every geometry, material, texture, render target and effect node you stop using. Watch `renderer.info.memory` for growth over a ten-minute run.
- No allocation in the frame loop: no `new Vector3()`, no array spreads, no closures created per frame. Reuse module-level scratch objects.
- Profile before optimising and report numbers in the PR: CPU frame time, `renderer.info.render`, and GPU time from `THREE.GPUTimer` (new in r188; returns `null` where timestamp queries are unavailable). The `Inspector` add-on (`three/addons/inspector/Inspector.js`) is the dev overlay. Load it only under a `?debug` flag.

## 11. Quality tiers

Three tiers, `low`, `high`, `ultra`, selected by `?quality=`. Default is `high`. The Ultra mode of the controls draws the `ultra` tier, whatever `?quality=` says.

| Setting | low | high | ultra |
|---|---|---|---|
| Scene resolution scale (dynamic, steps of `SCALE_STEPS`) | 0.67 to 0.5 | 1.0 to 0.5 | 1.0 to 0.5 |
| Key shadow map | 1024 | 2048 | 4096 |
| Sun shadow map | 512 | 1024 | 2048 |
| Ripple heightfield | 128² | 256² | 256² |
| Light shafts | off | 16 steps, half res | 16 steps, half res |
| GTAO | off | half res | full res |
| Mirrors (side panes) | none | half res | full res |
| Scene supersampling, resolved down by TAAU | 1 | 1 | 1.5 |
| Caustics texture | 1024² | 1024² | 2048² |
| Anisotropy of model and leaf textures | as loaded | as loaded | 16 |
| Anisotropy of the floor's textures | 8 | 8 | 16 |

Every effect reads its settings from one `quality.ts`. No effect hard-codes a resolution or sample count. The WebGL 2 backend starts at `low`.

The scene's resolution follows the frame rate (`renderer/dynamicScale.ts`) by mode: `?mode=quality` (default: full resolution unless 60 fps cannot be held), `performance` (the screen's measured refresh rate first) or `ultra` (held at full, whatever the frame rate). Never assume 60 Hz. Every size stays within the device's largest texture (`renderer/deviceLimits.ts`).

## 12. Verifying facts before you rely on them

Your training data about three.js is probably out of date, and most tutorials online target `WebGLRenderer`. Before using an API you have not used in this repo:

1. Read its source in `node_modules/three/src` or `node_modules/three/examples/jsm`. The JSDoc there is the documentation.
2. Find the official example that uses it at `https://github.com/mrdoob/three.js/tree/r188/examples` (files named `webgpu_*.html`) and copy its structure.
3. Check the migration guide for the pinned version: https://github.com/mrdoob/three.js/wiki/Migration-Guide
4. A console warning from three.js is a bug to fix, never noise. The dev console **must** be free of three.js warnings and errors.

Upgrading three.js is its own PR: bump one release at a time, read that release's migration notes, fix every deprecation warning, and attach before and after screenshots, since PBR output changes between releases (it did in r181, r186, r187 and r188).

## 13. Project layout and commands

```
src/
  main.ts            bootstrap only
  renderer/          renderer setup, pipeline, quality tiers, dynamic resolution
  scene/             the tank on the page, lamp, sun, window
  water/             ripple sim, side mirrors, caustics, volume
  fish/              species definitions, instanced material, behaviour
  food/              the pellets as drawn
  crawlers/          snails and the starfish on the glass, and their marks
  flora/  decor/     plants, substrate, rocks, glass
  sim/               fixed-timestep loop, seeded RNG, game state (no three.js imports)
  ui/                DOM overlay (no three.js imports)
public/assets/       .glb, .ktx2, .hdr
```

`package.json` **must** provide: `dev`, `build`, `preview`, `typecheck` (`tsc --noEmit`), `lint`, `test` and `test:long`. `test` is the quick run while working: a few minutes of swimming at a few seeds. `test:long` adds every seed, ten minutes each, and the wall-clock step cost; it **must** pass, on a quiet machine, before a merge. Simulation code in `src/sim` has unit tests. Rendering code is verified by screenshot (section 14).

## 14. Definition of done for any visual change

- `typecheck`, `lint` and `test` pass.
- You ran the game and looked at the result. Code that compiles is not evidence that it renders.
- It runs with `?renderer=webgl2` and on the default backend, and the PR says which backends you actually saw it on. Headless Chromium usually has no working WebGPU adapter, so say so plainly if you only verified the WebGL 2 path.
- No three.js warnings in the console.
- Draw calls, triangles and frame time reported against section 10.
- Screenshots (before and after) attached at the same camera and the same simulation time. Use the fixed timestep and the seed to make frames reproducible.

## 15. Prior art

- Aquarius, a three.js aquarium game with 112 species and water chemistry: https://discourse.threejs.org/t/95698
- Fish Tank Plus, a reef with a head-tracked window effect: https://discourse.threejs.org/t/95684
- Official examples worth reading first: `webgpu_postprocessing_ao`, `webgpu_volume_caustics`, `webgpu_backdrop_water`, `webgpu_compute_birds`, `webgpu_loader_gltf_transmission`, `webgpu_upscaling_taau`, `webgpu_lightprobes`, `webgpu_compile_async`.
