# First Tank Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One photoreal, gently moving 130 cm fish tank seen from inside the water, with two scanned fish, dentist-tank decor, and live size, clarity and lamp settings.

**Architecture:** `src/sim` holds plain, tested logic (settings, dimensions, layout, fish movement) on a fixed timestep. Rendering modules read that state and own one effect each. Side panes and the water surface are planar mirrors; water tint is a scene-wide fog node that uses the path length through water; light patterns come from a ripple heightfield projected through the lamp.

**Tech Stack:** three.js 0.188.0 (`WebGPURenderer`, TSL), TypeScript strict, Vite, Vitest, ESLint, puppeteer-core with Chrome Beta for screenshots, Blender through MCP for asset preparation.

**Spec:** `docs/superpowers/specs/2026-12-24-first-tank-design.md` (look to match: the PNGs in `docs/superpowers/specs/2026-12-24-first-tank-reference/`)

## Global Constraints

- `AGENTS.md` applies in full, as amended in Task 1. Read it before every task. `three` and `@types/three` pinned exactly at 0.188.0.
- No runtime dependency except `three`. Dev tools listed in Task 1 are allowed.
- `src/sim` and `src/ui` never import three.js. No `Math.random()` in simulation.
- Units are metres. Origin: centre of the tank floor. +y up, +z toward the viewer. Front pane at `z = +depth / 2`.
- Tank sizes (w x h x d): 60 cm = 0.60 x 0.35 x 0.32; 95 cm = 0.95 x 0.545 x 0.51; 130 cm = 1.30 x 0.74 x 0.70. Default 130.
- Defaults: clarity 0.75, lamp 0.7, both 0 to 1.
- Vertical field of view 37 degrees, 16:9 frame, dark bars for other window shapes.
- Assets: CC0 or CC BY only, each listed in `ASSETS.md`. Raw downloads stay in git-ignored `assets-src/`.
- Owner's Mac (M3, 1920 x 1080): at least 30 fps on `high`, aim for 60; 60 fps on `low`.
- No Finding Nemo characters or prop designs.
- Every visual task ends with screenshots on both backends, looked at, with a console free of three.js warnings.

## Review Focus

1. Window resized, or a non-16:9 window: framing unchanged, dark bars, sharp image (Task 3).
2. Tab hidden for minutes, then shown: fish resume where they were, no jump or freeze (Task 2).
3. An asset fails to load: a readable message, not a blank page (Task 8).
4. Size changed repeatedly during a fade: ends on the last size chosen, no leaked GPU memory (Task 13).
5. Bad URL values such as `?clarity=abc&size=500`: defaults or clamped values, no black screen (Task 2).

## File Map

| Path | Responsibility |
|---|---|
| `src/main.ts` | bootstrap only |
| `src/sim/settings.ts`, `tank.ts`, `rng.ts`, `loop.ts`, `layout.ts`, `fishMotion.ts`, `dayCycle.ts` | sun's path, settings, dimensions and framing, seeded random, timestep, decor placement, fish movement |
| `src/renderer/createRenderer.ts`, `quality.ts`, `pipeline.ts`, `assets.ts` | renderer, tiers, post pipeline, loaders |
| `src/scene/tankScene.ts`, `window.ts`, `sun.ts` | assembles, rebuilds and disposes one tank; the view behind it; sunlight |
| `src/water/waterTint.ts`, `ripples.ts`, `mirrors.ts`, `caustics.ts`, `shafts.ts`, `bubbles.ts`, `specks.ts` | one water effect each |
| `src/fish/species.ts`, `fishMaterial.ts`, `fishMesh.ts` | fish data and rendering |
| `src/decor/`, `src/flora/plants.ts` | glass seams, gravel, volcano, tiki, chest, hut, plants |
| `src/ui/` | debug panel, credit, error message |
| `scripts/shot.mjs` | reproducible screenshots |
| `tools/blender/*.py`, `tools/pack-assets.sh` | repeatable asset preparation |

---

## Stage 1: tank, water and light

### Task 1: Project skeleton, renderer and screenshot tool

**Files:** Create `package.json`, `tsconfig.json`, `vite.config.ts`, `eslint.config.js`, `index.html`, `.gitignore`, `src/main.ts`, `src/renderer/createRenderer.ts`, `src/renderer/quality.ts`, `scripts/shot.mjs`, `ASSETS.md`. Modify `AGENTS.md`, `README.md`. Test `tests/quality.test.ts`.

**Interfaces, produces:**
- `createRenderer(canvas: HTMLCanvasElement, opts: { forceWebGL: boolean }): Promise<{ renderer: WebGPURenderer; isWebGPU: boolean }>`
- `type QualityTier = 'low' | 'high' | 'ultra'`; `getQuality(tier: QualityTier): Quality`; `pickTier(param: string | null, isWebGPU: boolean): QualityTier`
- `Quality = { sceneScale: number; taau: boolean; shadowMap: number; ripple: number; shaftSteps: number; aoScale: number; surfaceMirrorScale: number; sideMirrors: boolean }` (`shaftSteps` or `aoScale` of 0 means off)
- `node scripts/shot.mjs <out.png> "<query>"`

- [ ] **Step 1:** Amend `AGENTS.md` and `README.md` exactly as the spec's Constraints section lists (sections 5, 6 step 1, 10, 11, and the README milestone). `.gitignore`: `node_modules/`, `dist/`, `assets-src/`, `.superpowers/`, `shots/`.
- [ ] **Step 2:** Scaffold with the scripts from `AGENTS.md` section 13. Dev dependencies: `vite`, `typescript`, `vitest`, `eslint`, `typescript-eslint`, `puppeteer-core`, `@types/three@0.188.0`. Use TypeScript 6.0.x: `typescript-eslint` 8.77 requires a version below 6.1.
- [ ] **Step 3: Failing test**

```ts
test('tiers follow AGENTS.md section 11', () => {
  expect(getQuality('high')).toMatchObject({ sceneScale: 1, shadowMap: 2048, ripple: 256, shaftSteps: 16, aoScale: 0.5, sideMirrors: true });
  expect(getQuality('low')).toMatchObject({ sceneScale: 0.67, taau: true, shadowMap: 1024, ripple: 128, shaftSteps: 0, aoScale: 0, sideMirrors: false });
  expect(getQuality('ultra')).toMatchObject({ shadowMap: 4096, ripple: 512, shaftSteps: 32, aoScale: 1 });
});
test('fallback backend starts low; unknown values use the default', () => {
  expect(pickTier(null, true)).toBe('high');
  expect(pickTier(null, false)).toBe('low');
  expect(pickTier('ultra', false)).toBe('ultra');
  expect(pickTier('banana', true)).toBe('high');
});
```

- [ ] **Step 4:** Run `npm test`, see it fail, implement `quality.ts`, see it pass. `surfaceMirrorScale`: 0.5 low, 1 high, 1 ultra.
- [ ] **Step 5:** Implement `createRenderer` per `AGENTS.md` section 3 (AgX tone mapping). `main.ts` shows one lit sphere.
- [ ] **Step 6:** Implement `shot.mjs`: start Vite, launch `/Applications/Google Chrome Beta.app/Contents/MacOS/Google Chrome Beta` headless with `--enable-unsafe-webgpu` at 1920 x 1080, wait for `window.__ready === true`, save the PNG, print `window.__stats` (backend, draw calls, triangles) and exit 1 on any console warning or error. (Headless Chrome Beta was confirmed to get a Metal WebGPU adapter on this Mac.)
- [ ] **Step 7:** Run `node scripts/shot.mjs shots/t1-gpu.png ""` and `node scripts/shot.mjs shots/t1-gl.png "renderer=webgl2"`. Expected: the sphere in both, backend reported as `webgpu` then `webgl2`, exit 0.
- [ ] **Step 8:** `npm run typecheck && npm run lint && npm test && npm run build`, then commit `feat: project skeleton, renderer and screenshot tool`.

### Task 2: Settings, tank dimensions, timestep

**Files:** Create `src/sim/settings.ts`, `tank.ts`, `rng.ts`, `loop.ts`. Test `tests/sim.test.ts`.

**Interfaces, produces:**
- `type TankSize = 60 | 95 | 130`; `Settings = { size: TankSize; clarity: number; lamp: number }`; `DEFAULT_SETTINGS`; `parseSettings(params: URLSearchParams): Settings`
- `TankDims = { width: number; height: number; depth: number }`; `tankDims(size: TankSize): TankDims`
- `cameraFrame(d: TankDims): { y: number; z: number; targetY: number; fovDeg: 37 }`
- `fitFrame(winW: number, winH: number): { width: number; height: number }`
- `waterPath(p: Vec3, cam: Vec3, frontZ: number): number`, with `Vec3 = { x: number; y: number; z: number }`
- `createRng(seed: number): () => number`
- `createLoop(step: (dt: number) => void): { advance(elapsed: number): number; time: number }` (returns the interpolation fraction)

- [ ] **Step 1: Failing tests**

```ts
test('bad URL values never break settings', () => {
  expect(parseSettings(new URLSearchParams('clarity=abc&lamp=&size=500'))).toEqual({ size: 130, clarity: 0.75, lamp: 0.7 });
  expect(parseSettings(new URLSearchParams('clarity=7&lamp=-2&size=60'))).toEqual({ size: 60, clarity: 1, lamp: 0 });
});
test('130 cm tank', () => expect(tankDims(130)).toEqual({ width: 1.3, height: 0.74, depth: 0.7 }));
test('frame is always 16:9 inside the window', () => {
  expect(fitFrame(1920, 1080)).toEqual({ width: 1920, height: 1080 });
  expect(fitFrame(1000, 1000)).toEqual({ width: 1000, height: 562 });
  expect(fitFrame(3000, 900)).toEqual({ width: 1600, height: 900 });
});
test('water path counts only the part behind the front pane', () => {
  expect(waterPath({ x: 0, y: 0, z: -0.35 }, { x: 0, y: 0, z: 1.35 }, 0.35)).toBeCloseTo(0.7);
  expect(waterPath({ x: 0, y: 0, z: 0.35 }, { x: 0, y: 0, z: 1.35 }, 0.35)).toBeCloseTo(0);
});
test('a long pause does not fast-forward', () => {
  let n = 0; const loop = createLoop(() => { n++; });
  loop.advance(300); expect(n).toBeLessThanOrEqual(6);
});
test('two 1/120 s frames make one step', () => {
  let n = 0; const loop = createLoop(() => { n++; });
  loop.advance(1 / 120); loop.advance(1 / 120); expect(n).toBe(1);
});
test('same seed, same numbers', () => {
  const a = createRng(7), b = createRng(7); expect([a(), a(), a()]).toEqual([b(), b(), b()]);
});
```

- [ ] **Step 2:** Run, see them fail, implement. `waterPath = |p - cam| * (frontZ - p.z) / (cam.z - p.z)`, clamped at 0. `cameraFrame`: `y = 0.565 h`, `targetY = 0.545 h`, `z = depth / 2 + 0.425 h / tan(18.5 deg)`. Elapsed time per `advance` is capped at 0.1 s. Add a small epsilon so 2 x 1/120 counts as one step.
- [ ] **Step 3:** Tests pass; commit `feat: simulation core and settings`.

### Task 3: Tank interior, stand-ins, lamp and water tint

**Files:** Create `src/scene/tankScene.ts`, `src/water/waterTint.ts`, `src/decor/glass.ts`, `src/sim/layout.ts`. Modify `src/main.ts`. Test `tests/layout.test.ts`.

**Interfaces:**
- Consumes: everything from Tasks 1 and 2.
- Produces: `DecorId = 'volcano' | 'tiki' | 'chest' | 'hut' | 'plant'`; `Placement = { id: DecorId; x: number; z: number; rotY: number; height: number; radius: number }` (metres); `layoutDecor(size: TankSize): Placement[]`; `groundHeight(x: number, z: number, d: TankDims): number`
- `createWaterTint(d: TankDims): { fogNode: Node; update(s: Settings): void }`
- `createTankScene(ctx: { renderer; quality: Quality; settings: Settings }): TankScene`, where `TankScene = { scene; camera; keyLight: SpotLight; step(dt: number): void; update(alpha: number, time: number): void; applySettings(s: Settings): void; dispose(): void }`

- [ ] **Step 1: Failing tests**

```ts
test.each([60, 95, 130] as const)('decor stays inside the %i cm tank and never overlaps', (size) => {
  const d = tankDims(size), items = layoutDecor(size);
  for (const a of items) {
    expect(Math.abs(a.x) + a.radius).toBeLessThan(d.width / 2);
    expect(Math.abs(a.z) + a.radius).toBeLessThan(d.depth / 2);
    expect(a.height).toBeLessThan(d.height * 0.85);
    for (const b of items) if (a !== b) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(a.radius + b.radius);
  }
});
test('the hut and extra plants arrive with bigger tanks', () => {
  const ids = (s: TankSize) => layoutDecor(s).map(i => i.id);
  expect(ids(60)).not.toContain('hut'); expect(ids(130)).toContain('hut');
  expect(ids(130).filter(i => i === 'plant').length).toBeGreaterThan(ids(60).filter(i => i === 'plant').length);
});
```

- [ ] **Step 2:** Implement `layout.ts`. Start from the reference image, as fractions of half-width and half-depth: volcano (-0.42, -0.35), tiki (0.55, -0.28), chest (0.10, 0.12), hut (0.16, -0.55). Adjust until the tests pass, keeping the left-to-right composition.
- [ ] **Step 3:** Build the scene: gravel plane shaped by `groundHeight`, back pane in plain blue (darker at the bottom), side panes, dark corner seams, simple stand-in shapes at each placement, two ellipsoid stand-in fish. Lamp: `SpotLight` centred 1.2 m above the surface, cone just covering the surface corners, shadows on. Environment: small generated gradient (blue-green, brighter above) through `PMREMGenerator`, with no recognisable room.
- [ ] **Step 4:** Water tint. Set `scene.fogNode = vec4(output.rgb * T + scatter * (1 - T), output.a)` with per-channel `T = exp(-sigma * waterPath)`, using `cameraPosition` so mirror cameras get their longer path for free. Start values: sigma at clear (1.1, 0.34, 0.23) per metre and at murky (2.0, 1.4, 2.4); scatter at clear (0.012, 0.115, 0.170) and at murky (0.075, 0.125, 0.045). Lamp scales scatter.
- [ ] **Step 5:** Frame it: canvas sized by `fitFrame`, updated on resize, page background `#050708`, sideways drift 0.01 m over about 48 s.
- [ ] **Step 6:** Support `?t=<seconds>`: step the simulation to that time, render, freeze, then set `__ready`. All later screenshots use `t=14`.
- [ ] **Step 7:** Shots at 1920 x 1080, 1000 x 1000 and 2400 x 900 (add `--size WxH` to `shot.mjs`). Expected: identical framing with dark bars, gravel's front edge out of frame. Commit `feat: tank interior, lamp and water tint`.

### Task 4: Ripples and mirrors

**Files:** Create `src/water/ripples.ts`, `src/water/mirrors.ts`. Modify `src/scene/tankScene.ts`.

**Interfaces, produces:**
- `createRipples(renderer, d: TankDims, resolution: number): { heightTexture: Texture; normalAt(xz: Node): Node; step(dt: number): void; dispose(): void }`
- `createMirrors(d: TankDims, camera: Camera, ripples, quality: Quality): { objects: Object3D[]; dispose(): void }`; `LAYER_DIRECT = 1`, `LAYER_MIRRORED = 2`

- [ ] **Step 1:** Ripples: two half-float targets ping-ponged with `QuadMesh`, damped wave equation, reflecting edges, at the fixed step. Drive with seeded soft drops (about 3 a second) and a constant weak disturbance at the back right, as a filter outlet would cause. Peak height about 2 mm.
- [ ] **Step 2:** Mirrors: `reflector({ bounces: false })` for the surface (normal down) and each side pane (normal inward). From this camera, all three are beyond the critical angle (48.6 degrees), so they are full mirrors, tinted slightly (0.80, 0.90, 0.88 on glass). Offset the surface's sample position by the ripple normal.
- [ ] **Step 3:** Avoid stale mirror-in-mirror images. Put mirror meshes on `LAYER_DIRECT` and plain water-coloured twins on `LAYER_MIRRORED`. The main camera sees the first, and each `reflector.getVirtualCamera(camera)` sees the second. Mirror materials set `fog = false`, because the reflected image is already tinted.
- [ ] **Step 4:** Use Fresnel on the surface so steep ripples let the lamp glint through.
- [ ] **Step 5:** Mirrors must render once per frame, not once per pass. Log the count in `__stats.mirrorRenders`; expected 3 on `high`, 1 on `low`.
- [ ] **Step 6:** Shots on both backends. Expected: a stand-in close to the left pane has a reflection beyond the corner seam, continuous with the gravel; decor hangs upside down, rippling, in the top strip. Commit `feat: rippling surface and mirrored glass`.

### Task 5: Light patterns and shafts

**Files:** Create `src/water/caustics.ts`, `src/water/shafts.ts`. Modify `src/scene/tankScene.ts`.

**Interfaces, produces:**
- `createCaustics(renderer, ripples, keyLight: SpotLight, d: TankDims): { texture: Texture; update(s: Settings): void; dispose(): void }`
- `createShafts(d: TankDims, steps: number): { mesh: Mesh; material: VolumeNodeMaterial; dispose(): void }`; `LAYER_SHAFTS = 10`

- [ ] **Step 1:** Port the caustics maths from https://github.com/jeantimex/webgpu-water, with its MIT notice beside the code. Draw a grid over the surface, refract lamp rays by the ripple normal, land them on the mean gravel height, and output old area divided by new area. Position output in the lamp's own projection, so the texture works directly as `keyLight.map`. Resolution 1024.
- [ ] **Step 2:** Check alignment on both backends: a single test ripple's bright ring must sit directly below it. If it appears mirrored, flip V in the caustics pass, not in the light.
- [ ] **Step 3:** Clarity blends the pattern between flat (0) and full contrast (1). Average brightness must not change, so normalise by the mean.
- [ ] **Step 4:** Shafts: `VolumeNodeMaterial` box, copying the structure of `webgpu_volume_caustics` (r188), lit by the key light with its map, on `LAYER_SHAFTS`, with no `castShadowNode`. The pass itself arrives in Task 6. Strength follows lamp squared.
- [ ] **Step 5:** Shots of `lamp=1&clarity=1` and `lamp=0.15&clarity=0.1` on both backends. Expected: fine moving bright lines on gravel and fish in the first, nearly even light in the second, fish shadows present in both. Commit `feat: light patterns and shafts`.

### Task 15: Bubblers and water motion

Added at the owner's request during the build. Runs after Task 4, in parallel with Task 5, and before Task 6. Takes over the particles from Task 13.

**Files:** Create `src/water/bubbles.ts`, `src/water/specks.ts`, `src/decor/airStone.ts`. Modify `src/sim/layout.ts`, `src/water/ripples.ts`, `src/scene/tankScene.ts`. Test `tests/layout.test.ts`.

**Interfaces, produces:**
- `BubbleSource = { x: number; y: number; z: number; rate: number; spread: number }` (metres, bubbles per second, column radius at the surface); `bubbleSources(size: TankSize): BubbleSource[]` in `src/sim/layout.ts`: the air stones first, then the chest
- `createBubbles(d: TankDims, sources: BubbleSource[]): { object: Object3D; update(time: number, previousTime: number): void; dispose(): void }`
- `createSpecks(d: TankDims, sources: BubbleSource[]): { object: Object3D; update(time: number, previousTime: number): void; applySettings(s: Settings): void; dispose(): void }`
- `createRipples` gains `sources: BubbleSource[]`, which add a soft churn where each column breaks the surface

- [ ] **Step 1: Failing tests**

```ts
test('air stones: one in the small tank, two in bigger ones, clear of decor and glass', () => {
  for (const [size, stones] of [[60, 1], [95, 2], [130, 2]] as const) {
    const d = tankDims(size), sources = bubbleSources(size);
    expect(sources.length).toBe(stones + 1);
    for (const s of sources.slice(0, stones)) {
      expect(s.z).toBeLessThan(0);
      expect(Math.abs(s.x) + s.spread).toBeLessThan(d.width / 2);
      expect(Math.abs(s.z) + s.spread).toBeLessThan(d.depth / 2);
      for (const p of layoutDecor(size)) expect(Math.hypot(s.x - p.x, s.z - p.z)).toBeGreaterThan(p.radius + 0.01);
    }
  }
});
```

- [ ] **Step 2:** Implement `bubbleSources`. Place the stones where the columns are visible from the camera between decor items, not hidden behind the volcano or hut. The last source is the chest: a slow stream at about a fifth of a stone's rate.
- [ ] **Step 3:** Air stone: a small, dark, porous cylinder about 3 cm across, half sunk in the gravel, with a thin air line running to the back wall. Stand-in quality is fine; Task 12 textures it.
- [ ] **Step 4:** Bubbles: one instanced draw for all sources, each bubble's position a pure function of time and its seeded attributes, so `?t=` is exact and `positionPrevious` is the same function at `previousTime`. Diameter 2 to 16 mm: many small, some medium, a few big; irregular bursts and lulls, with a different rhythm for each source; rise 0.18 to 0.32 m/s, bigger ones faster and flattened, with a gentle squash and stretch; gone at the surface. Look: bright rim and dark centre from Fresnel and the lamp, not a white dot and not `transmission`.
- [ ] **Step 5:** Specks: fine drifting particles, rare at clarity 1 and thick at 0, moving slowly in seeded currents and lifted near a column.
- [ ] **Step 6:** Ripples: seeded soft pushes inside each column's radius, scaled by `rate`. Big bubbles make a visible soft ring. Total surface height stays under about 5 mm, and `?t=` stays deterministic.
- [ ] **Step 7:** Shots of 130 and 60 cm on both backends, at `t=14` and `t=14.2`, plus murky. Expected: columns read as rising air at a glance, sit behind the fish, and appear in the side mirrors. Commit `feat: bubblers and drifting specks`.

### Task 16: Window and moving sun

Added at the owner's request during the build. Runs after Tasks 5 and 15 are merged, and before Task 6.

**Files:** Create `src/sim/dayCycle.ts`, `src/scene/window.ts`, `src/scene/sun.ts`. Modify `src/decor/glass.ts`, `src/scene/tankScene.ts`, `src/renderer/quality.ts`, `AGENTS.md` (as the spec's Constraints say). Test `tests/dayCycle.test.ts`.

**Interfaces, produces:**
- `DAY_SECONDS = 600`, `EVENING_SECONDS = 180`, `CYCLE_START = 150`
- `SunState = { azimuth: number; elevation: number; strength: number; warmth: number; daylight: number }`: radians in air (azimuth 0 is straight through the window, positive toward +x), the rest 0 to 1
- `sunAt(seconds: number, out: SunState): SunState`, where `seconds` counts from sunrise and any value is wrapped into the cycle; writes into `out`
- `createBackWindow(d: TankDims): { material: NodeMaterial; update(sun: SunState): void; dispose(): void }`
- `createSun(d: TankDims, quality: Quality): { light: SpotLight; update(sun: SunState): void; dispose(): void }`
- `Quality` gains `sunShadowMap: number` (512, 1024, 2048)
- URL: `?sun=<0..1>` pins the sun to that fraction of the day; `?sun=night` pins the middle of the evening

- [ ] **Step 1: Failing tests**

```ts
const at = (s: number) => sunAt(s, { azimuth: 0, elevation: 0, strength: 0, warmth: 0, daylight: 0 });
test('the sun crosses the window during the day', () => {
  expect(at(60).azimuth).toBeLessThan(0); expect(at(300).azimuth).toBeCloseTo(0, 1); expect(at(540).azimuth).toBeGreaterThan(0);
  expect(at(300).elevation).toBeGreaterThan(at(60).elevation);
  expect(at(300).strength).toBeGreaterThan(0.9); expect(at(30).warmth).toBeGreaterThan(at(300).warmth);
});
test('evening has no sun', () => { expect(at(690).strength).toBe(0); expect(at(690).daylight).toBeLessThan(0.2); });
test('nothing jumps, even where the cycle repeats', () => {
  for (let s = 0; s < 2 * (DAY_SECONDS + EVENING_SECONDS); s++) for (const k of ['strength', 'warmth', 'daylight'] as const)
    expect(Math.abs(at(s + 1)[k] - at(s)[k])).toBeLessThan(0.02);
});
test('direction only jumps while the sun is off', () => {
  for (let s = 0; s < 1560; s++) if (at(s).strength > 0) expect(Math.abs(at(s + 1).azimuth - at(s).azimuth)).toBeLessThan(0.02);
});
```

- [ ] **Step 2:** Implement `dayCycle.ts` (no three.js). Azimuth about -0.9 to 0.9 rad, elevation about 0.25 to 0.8 rad.
- [ ] **Step 3:** Window view. Draw it in the back pane's own material, not as geometry behind the tank, so the water tint measures only the path inside the water and the mirrors show it correctly: refract the view ray into air at the pane, intersect a wall plane about 1 m behind, and evaluate a soft-edged window (two by two panes, bright sky with a soft sun glow where `SunState` puts it) on a darker blurred wall. Add slight static waviness of the glass and a slow shimmer. It must read as a window at a glance and never compete with the fish.
- [ ] **Step 4:** Sun light. A `SpotLight` far enough out for near-parallel rays, placed along the sun's direction after refraction into water, so beams, patch and shadows agree. Its `map` holds the window-bar mask, soft-edged, in the light's own projection, so light is black outside the window. It is on `LAYER_SHAFTS` too. Shadow map updated once per frame, and skipped while `strength` is 0.
- [ ] **Step 5:** Environment and water scatter follow `daylight`, so evening is dim and blue, with the lamp clearly the main light.
- [ ] **Step 6:** Shots at `sun=0.1, 0.25, 0.5, 0.9` and `night`, plus murky and 60 cm, on both backends. Expected: the barred patch moves from one side to the other, shadows point toward the viewer, and night looks calm rather than broken. Report the frame-time cost of the second shadow. Commit `feat: window and moving sun`.

### Task 17: Water reacts to the mouse

Added at the owner's request during the build. Runs after Tasks 5 and 15 are merged, beside Task 16, and before Task 6.

**Files:** Create `src/sim/stir.ts`, `src/ui/pointer.ts`. Modify `src/water/ripples.ts`, `bubbles.ts`, `specks.ts`, the plant material, `src/scene/tankScene.ts`, `src/main.ts`. Test `tests/stir.test.ts`.

**Interfaces, produces:**
- `trackPointer(canvas: HTMLCanvasElement): { x: number; y: number; inside: boolean; clicks: number; dispose(): void }` in `src/ui` (canvas coordinates, -1 to 1; no three.js)
- `StirState = { x: number; y: number; z: number; vx: number; vy: number; strength: number; tap: number }` (metres, m/s, 0 to 1; `tap` counts clicks)
- `createStir(d: TankDims): { state: StirState; previous: StirState; step(dt: number, target: { x: number; y: number; z: number } | null, clicks: number): void }`
- `createRipples(...)` result gains `stir(s: StirState): void`

- [ ] **Step 1: Failing tests**

```ts
const dt = 1 / 60, d = tankDims(130);
test('a still or absent pointer leaves the water alone', () => {
  const s = createStir(d);
  for (let i = 0; i < 300; i++) s.step(dt, { x: 0.1, y: 0.4, z: 0 }, 0); expect(s.state.strength).toBeLessThan(0.01);
  for (let i = 0; i < 300; i++) s.step(dt, null, 0); expect(s.state.strength).toBeLessThan(0.01);
});
test('faster movement stirs more, never above 1, and settles within 3 s', () => {
  const run = (v: number) => { const s = createStir(d); for (let i = 0; i < 30; i++) s.step(dt, { x: -0.3 + v * i * dt, y: 0.4, z: 0 }, 0); return s; };
  const slow = run(0.1), fast = run(0.8);
  expect(fast.state.strength).toBeGreaterThan(slow.state.strength); expect(run(50).state.strength).toBeLessThanOrEqual(1);
  for (let i = 0; i < 180; i++) fast.step(dt, null, 0); expect(fast.state.strength).toBeLessThan(0.05);
});
test('coming back in elsewhere is not a huge swipe', () => {
  const s = createStir(d); for (let i = 0; i < 60; i++) s.step(dt, { x: -0.6, y: 0.4, z: 0 }, 0);
  for (let i = 0; i < 60; i++) s.step(dt, null, 0); s.step(dt, { x: 0.6, y: 0.4, z: 0 }, 0); expect(s.state.strength).toBeLessThan(0.1);
});
```

- [ ] **Step 2:** Implement `stir.ts` (fixed step, smoothed velocity, no three.js) and `pointer.ts`.
- [ ] **Step 3:** Map the cursor into the tank: over the surface strip, use the point where the view ray meets the surface; below it, a plane at mid-depth. In both cases the surface ripples above that point.
- [ ] **Step 4:** Ripples: a soft moving push shaped by `stir`, at most about 5 mm, and one round drop per click. Reflections, light patterns and shafts respond by themselves.
- [ ] **Step 5:** Bubbles, specks and plant leaves near the point lean along the movement and ease back. Use uniforms only, with last frame's values for `positionPrevious`.
- [ ] **Step 6:** With `?t=` the pointer is ignored, so screenshots stay exact. `?stir=demo` plays one fixed sweep and a click, for screenshots.
- [ ] **Step 7:** Shots of the demo sweep at four moments on both backends. Expected: a wake on the surface and light lines bending on the gravel below, calm again 3 s later. Commit `feat: water reacts to the mouse`.

### Task 6: Post pipeline, and matching the reference

**Files:** Create `src/renderer/pipeline.ts`. Modify `src/main.ts`, `src/water/*` for tuning.

**Interfaces, produces:** `createPipeline(renderer, tank: TankScene, quality: Quality): { render(): void; compile(): Promise<void>; dispose(): void }`

- [ ] **Step 1:** Build the order in `AGENTS.md` section 8, copying `webgpu_postprocessing_ao` (r188): pre-pass, GTAO through `builtinAOContext`, beauty, half-resolution shafts blurred and added, `traa` (or `taau` on `low`). `?view=velocity|ao|normal|shafts` shows one buffer.
- [ ] **Step 2:** Mirror surfaces animate without moving vertices, so TRAA may smear them. Compare frames at `t=14` and `t=14.5`; if ripples ghost, write zero velocity and tighten the mirror's contribution before accepting.
- [ ] **Step 3:** Compile all passes before the first visible frame.
- [ ] **Step 4:** With `sun=0.25`, tune light, tint and shafts against `target-130cm-blue.png` and `murky-dim-130cm-blue.png`. Judge colour, contrast and mood only, not shapes.
- [ ] **Step 5:** Record frame time, draw calls and triangles for `high` and `low` in `docs/performance.md`. If `high` is already under 40 fps, lower side mirror resolution to 0.5 before continuing.
- [ ] **Step 6:** Commit `feat: post pipeline and first light match`. Show the owner the running scene beside the reference.

---

## Stage 2: the angelfish

### Task 7: Blender and the asset pipeline

**Files:** Create `tools/blender/common.py`, `tools/pack-assets.sh`, `src/renderer/assets.ts`.

**Interfaces, produces:**
- `common.py`: `import_clean(path)`, `decimate_to(obj, triangles)`, `bake_to(high, low, size, out_dir)` (normal, base colour, AO), `export_glb(obj, out)`
- `tools/pack-assets.sh <in.glb> <public/assets/name.glb>` (meshopt geometry; KTX2 textures, UASTC for normals and ETC1S for base colour)
- `createAssetLoader(renderer): { load(name: string): Promise<GLTF>; dispose(): void }`

- [ ] **Step 1:** `brew install --cask blender`. Install the add-on with `uvx mcp-for-blender install-addon` (formerly `blender-mcp`), then `pi mcp add blender -- /opt/homebrew/bin/uvx mcp-for-blender`. Read the README's Telemetry Control section and turn telemetry off. Do not run its `setup` command, which edits other apps' configuration. The owner runs `/reload`. Expected: `pi mcp list` shows it connected while Blender is open.
- [ ] **Step 2:** Install the packing tools: `@gltf-transform/cli` as a dev dependency and the `ktx` command from the Khronos KTX-Software 4.4.2 `Darwin-arm64.pkg` (not in Homebrew; the owner runs the installer because it needs their password).
- [ ] **Step 3:** Explore interactively through MCP, but save the final steps in `tools/blender/`, runnable as `blender -b -P tools/blender/<asset>.py`.
- [ ] **Step 4:** Prove the route with a Blender test sphere: script, pack, load, screenshot on both backends. Commit `feat: asset pipeline`.

### Task 8: Prepare and load the angelfish

**Files:** Create `tools/blender/angelfish.py`, `public/assets/angelfish.glb`, `src/ui/message.ts`. Modify `ASSETS.md`, `src/main.ts`.

- [ ] **Step 1 (owner):** Download Sketchfab model `a5c0bb6877184e698c1992e5ce1a69d0` as glTF into `assets-src/angelfish/`.
- [ ] **Step 2:** Look at the raw scan from both sides, above and the front, before editing. If one side or the fins are too damaged, stop and propose another CC0 species from the same author.
- [ ] **Step 3:** Prepare: remove the colour chart and any support, head toward +x, centred, length exactly 1 unit, body straightened along x, 20,000 to 30,000 triangles, detail baked at 2048. Replace the eyes with clean geometry using a glossy clear-coated material. Rebuild ragged fin edges.
- [ ] **Step 4:** Paint vertex colours for the shader: R = fin mask (0 body, 1 fin edge), G = fin thinness for light passing through, B = 1 on the pectoral fins.
- [ ] **Step 5:** Loading and errors: progress before the first frame. On failure, show "Couldn't load the tank. Reload to try again." plus the file name. Check by requesting `?breakAsset=angelfish` in development.
- [ ] **Step 6:** `?inspect=angelfish` shows the model alone in neutral light. Take shots of the side, front and three-quarter views. Expected: clean silhouette, clear eyes, no scan holes, crisp stripes. Commit `feat: prepared angelfish` with its `ASSETS.md` line.

### Task 9: Fish movement

**Files:** Create `src/sim/fishMotion.ts`. Test `tests/fishMotion.test.ts`.

**Interfaces, produces:**
- `FishSpec = { length: number; cruise: number; maxTurn: number; depthBand: [number, number] }` (m, m/s, rad/s, fractions of height)
- `FishState = { x; y; z; yaw; pitch; speed; swimPhase; bend }` (all numbers)
- `createFishSim(specs: FishSpec[], d: TankDims, obstacles: Placement[], rng: () => number): { fish: FishState[]; previous: FishState[]; step(dt: number): void }`

- [ ] **Step 1: Failing tests**

```ts
const DT = 1 / 60;
const specs: FishSpec[] = [
  { length: 0.12, cruise: 0.05, maxTurn: 1.2, depthBand: [0.35, 0.75] },
  { length: 0.07, cruise: 0.06, maxTurn: 1.8, depthBand: [0.2, 0.55] },
];
const make = (size: TankSize, seed = 1) => createFishSim(specs, tankDims(size), layoutDecor(size), createRng(seed));

test.each([60, 95, 130] as const)('ten minutes in the %i cm tank without touching anything', (size) => {
  const d = tankDims(size), decor = layoutDecor(size), sim = make(size);
  for (let i = 0; i < 36000; i++) {
    sim.step(DT);
    sim.fish.forEach((f, k) => {
      const r = specs[k].length / 2;
      expect(Math.abs(f.x)).toBeLessThan(d.width / 2 - r * 0.9);
      expect(Math.abs(f.z)).toBeLessThan(d.depth / 2 - r * 0.9);
      expect(f.y).toBeGreaterThan(groundHeight(f.x, f.z, d) + 0.02);
      expect(f.y).toBeLessThan(d.height - 0.03);
      for (const o of decor) if (o.id !== 'plant' && f.y < o.height) expect(Math.hypot(f.x - o.x, f.z - o.z)).toBeGreaterThan(o.radius);
    });
    const [a, b] = sim.fish; expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeGreaterThan(0.06);
  }
});
test('no snapping', () => {
  const sim = make(130);
  for (let i = 0; i < 36000; i++) { sim.step(DT); sim.fish.forEach((f, k) => {
    const p = sim.previous[k], dy = Math.atan2(Math.sin(f.yaw - p.yaw), Math.cos(f.yaw - p.yaw));
    expect(Math.abs(dy)).toBeLessThanOrEqual(specs[k].maxTurn * DT + 1e-6);
    expect(Math.abs(f.speed - p.speed)).toBeLessThan(0.004);
  }); }
});
test('same seed, same path', () => {
  const a = make(130, 5), b = make(130, 5); for (let i = 0; i < 3000; i++) { a.step(DT); b.step(DT); }
  expect(a.fish).toEqual(b.fish);
});
test('fish actually explore', () => {
  const sim = make(130); let lo = 9, hi = -9;
  for (let i = 0; i < 18000; i++) { sim.step(DT); lo = Math.min(lo, sim.fish[0].x); hi = Math.max(hi, sim.fish[0].x); }
  expect(hi - lo).toBeGreaterThan(0.6);
});
```

- [ ] **Step 2:** Implement: steer toward seeded waypoints in the depth band, changed every 4 to 10 s, with look-ahead avoidance and a turn-rate limit; `swimPhase` advances with speed; `bend` follows turn rate, smoothed. Occasional slow hovering. If the 60 cm tank is too tight, make fish slow down before turning; do not loosen the test.
- [ ] **Step 3:** Tests pass; commit `feat: fish movement`.

### Task 10: The angelfish in the water, then stop for the owner

**Files:** Create `src/fish/species.ts`, `fishMaterial.ts`, `fishMesh.ts`. Modify `src/scene/tankScene.ts`.

**Interfaces, produces:**
- `Species = { asset: string; spec: FishSpec; wave: { amplitude: number; waves: number; beatsPerMetre: number } }`; `SPECIES: { angelfish: Species }`
- `createFishMesh(gltf, species: Species, count: number): { mesh: Mesh; write(states: FishState[], previous: FishState[], alpha: number): void; dispose(): void }`

- [ ] **Step 1:** `fishMaterial.ts`: `MeshPhysicalNodeMaterial` with instanced attributes for position, yaw and pitch, swim phase, bend and scale. One swim `Fn` applies the travelling wave (still at the head, growing toward the tail), the turning bend and the fin flutter. Call it for `positionNode`, again with last frame's values for `positionPrevious`, and rotate `normalLocal` to match.
- [ ] **Step 2:** Surface: wet sheen through clearcoat, slight iridescence, light showing through the fins from vertex colour G.
- [ ] **Step 3:** Check `?view=velocity` (smooth values, no blocks), then a sequence at `t=14, 14.1, 14.2`: no smearing, shadow and reflection move with the fish.
- [ ] **Step 4:** Compare with the scan's Sketchfab preview and the reference still. Fix anything that reads as plastic, dead or pasted in.
- [ ] **Step 5:** Commit `feat: angelfish swimming in the tank`.
- [ ] **Step 6: STOP.** Open the scene in Safari and ask the owner whether the fish looks right. Do not start Task 11 until they say yes.

---

## Stage 3: everything else in the tank

Re-planned on 2026-12-25, after the owner approved the angelfish, water, lighting and controls, and asked for a denser, lifelike tank made of scans. Tasks 11, 12, 18 and 19 run in parallel, each owning its own files. All prepare assets with the Task 7 tools and the lessons of Task 8.

**Shared rules for these four tasks**
- Triangle caps, because everything is drawn about 7 times a frame (pre-pass, beauty, three mirrors, two shadows): coralfish 20,000; all corals and shells together 70,000 as drawn, instances included; volcano, chest, hut, gravel stones and air stones together 50,000; all plants together 15,000. The frame stays under 1.5 million triangles and 300 draw calls.
- Download caps: coralfish 5 MB, corals 12 MB together, scenery 10 MB together, plants 3 MB. ETC1S base colour unless sharp colour edges need UASTC.
- Each new model comes in through `models` (see its ownership rule), is looked up before GPU resources are made, and has a line in `ASSETS.md`.
- Everything stands in the scene's light: caustics, both shadows, AO, water tint, mirrors, evening. Thin parts let the sun through, as the fish's fins do.
- Every placement keeps `layoutDecor`'s rules: inside its cylinder, no overlap, clear of glass and bubble columns. The fish tests must still pass at every size.
- Stand-ins are deleted as they are replaced.

### Task 11: Pennant Coralfish

**Files:** Create `tools/blender/coralfish.py`, `public/assets/coralfish.glb`, `src/fish/coralfishModel.ts`. Modify `src/fish/species.ts`, `src/scene/tankScene.ts`, `src/scene/standIns.ts`, `src/main.ts`, `ASSETS.md`. Share code with the angelfish instead of copying it.

**Interfaces:** consumes `Species`, `createFishMesh`, `createFishSim`. Produces `SPECIES.coralfish` (about 9 cm long; its own cruise, turn and depth band, so the two fish behave differently) and `?inspect=coralfish`.

- [ ] **Step 1:** Look at the raw scan (`assets-src/pennant/`, 815,931 triangles) from all sides before editing. Head toward +x, 1 unit long, the same masks as the angelfish.
- [ ] **Step 2:** Prepare: crisp black, white and yellow bands (UASTC base colour), living eyes, clean fins, and the long white dorsal streamer rebuilt as a smooth ribbon that trails with the swim.
- [ ] **Step 3:** Swim: same motion function; the streamer lags behind the body with its own slow wave.
- [ ] **Step 4:** Remove the stand-in fish. Pass real length and height; the fish tests pass with both real species.
- [ ] **Step 5:** Shots at 130 and 60 cm on both backends, day and night, both fish in view. Commit `feat: pennant coralfish`.

### Task 12: The reef

**Files:** Create `tools/blender/corals.py`, `public/assets/reef.glb` (or a few files), `src/decor/reef.ts`, `src/decor/coralMaterial.ts`. Modify `src/sim/layout.ts`, `src/scene/tankScene.ts`, `src/main.ts`, `ASSETS.md`. Test `tests/layout.test.ts`.

**Interfaces, produces:**
- `ReefPiece = Placement & { model: string; tint: number; tilt: number }`; `layoutReef(size: TankSize): ReefPiece[]` in `src/sim/layout.ts`
- `createReef(models, pieces: ReefPiece[], d: TankDims): { object: Object3D; dispose(): void }`

- [ ] **Step 1: Failing tests:** at every size, reef pieces stay inside the glass, clear of the big decor, the air stones and each other (pieces of one cluster may touch by up to 20% of their radii); at least 6 pieces at 60 cm, 12 at 95 and 18 at 130; at least 60% of them within 15 cm of the volcano, chest, tiki or hut, scaled with the tank; the front middle stays open gravel; no piece is taller than a third of the water.
- [ ] **Step 2:** Prepare 8 to 10 of the 16 scans in `assets-src/corals/`, the ones that read best: at least one branching, table, brain, leaf and finger coral, the red fan (*Stylaster*), and the giant clam. Cut away the museum stands and sit each on its natural base.
- [ ] **Step 3:** Living colour: the scans are bleached skeletons. Colour them as living corals, in the shader or baked, with natural variation: polyps lighter at growing tips, darker in the valleys, soft translucency, faint fluorescence in blue evening light. Muted browns, greens, creams and ochres lead; a few pieces in purple, pink or orange. Never candy colours.
- [ ] **Step 4:** Place clusters as a reef grows: big shapes low and behind, branching ones above, small ones at the edges, sunk into the gravel with rubble around their feet.
- [ ] **Step 5:** Soft parts (fan, leaf edges) sway very slightly; stony ones don't. Shots as in Task 11. Commit `feat: reef of scanned corals`.

### Task 18: Volcano, chest, ruin and gravel

**Files:** Create `tools/blender/{volcano,chest,ruin,tiki}.py`, `public/assets/{volcano,chest,ruin,tiki}.glb`, gravel textures, `src/decor/{props,volcano,gravel}.ts`. Modify `src/decor/airStone.ts`, `src/scene/tankScene.ts`, `src/scene/standIns.ts`, `src/main.ts`, `ASSETS.md`.

- [ ] **Step 1:** Gravel: `coral_gravel` and `coral_ground_02` (Poly Haven) blended over the bed with real relief, plus instanced small stones and rubble, denser toward the front and around decor. No visible tiling at any size. Keep the pale, cool floor and the light net the owner likes.
- [ ] **Step 2:** Volcano: a believable volcanic rock for an aquarium, built from the scanned rock (`namaqualand_boulder_03`, `moon_rock_05`) and `rock_boulder_cracked`: craggy, ridged, algae in the damp hollows. The crater glows dimly from within, with a few thin cracks, stronger in the evening. No red paint on the rim.
- [ ] **Step 3:** Chest: `treasure_chest` (Poly Haven, 103,330 triangles), lid open, a little gold inside, aged by water: silt in corners, algae on the lid. The bubble source still leaves from inside it.
- [ ] **Step 4:** Ruin (owner's choice, replaces the hut): the downloaded stone staircase with an archway (CC BY 4.0, `assets-src/staircase/`), prepared as a hero piece in the hut's place, from 95 cm up, with its credit on the page.
- [ ] **Step 5:** Air stones get a porous stone look and a clear air line. The tiki comes from the owner's downloaded scan (CC BY 4.0, `assets-src/tiki/`), with a visible credit on the page from `src/ui/credit.ts`. Shots as in Task 11. Commit `feat: scanned volcano, chest, hut and gravel`.

### Task 19: Plants

**Files:** Create `src/flora/plants.ts`, `src/flora/leafMaterial.ts`, `tools/blender/plants.py` if needed, assets. Modify `src/sim/layout.ts`, `src/scene/tankScene.ts`, `src/scene/standIns.ts`, `ASSETS.md`. Test `tests/layout.test.ts`.

- [ ] **Step 1:** At least three species that suit a warm marine tank and read as different at a glance: a tall ribbon grass (eelgrass), a feathery or bubbled green alga (*Caulerpa*), and a low red or brown one. Built as curved, tapered, slightly twisted blades and fronds with veined, varied leaf textures, not flat ribbons.
- [ ] **Step 2:** Clumps of uneven height and lean, thicker toward the back corners and beside decor, 5 to 6 at 60 cm and at least 14 at 130 cm, never hiding the window's middle or the front gravel.
- [ ] **Step 3:** Sway through `src/flora/sway.ts` (idle, mouse and `positionPrevious` included), with real normals and light from behind shining through the blades.
- [ ] **Step 4:** Shots as in Task 11, plus `stir=demo`. Commit `feat: living plants`.

### Task 20: Landscape window

Asked for by the owner, to be done after the models are in. Runs after Tasks 11, 12, 18 and 19 are merged.

- [x] **Step 1:** Make the window landscape, wider than tall, and let the sun sweep a wide arc across the whole of it during the day. This replaces the narrower sun path (azimuth -0.95 to +0.35) chosen during Task 16. Beams still start at the window, and noon must not fog the view or point straight at the lens.
- [x] **Step 2:** Rebalance beams, the patch on the gravel and the reflections for the new shape, with the real models in place. Commit `feat: landscape window with a sweeping sun`.

---

## Stage 4: settings and finish

### Task 13: Live settings

**Files:** Create `src/ui/debugPanel.ts`, `src/scene/switcher.ts`. Modify `src/main.ts`. Test `tests/switcher.test.ts`.

**Interfaces, produces:**
- `createDebugPanel(initial: Settings, onChange: (s: Settings) => void): { dispose(): void }`
- `createSwitcher<T extends { dispose(): void }>(build: (size: TankSize) => Promise<T>, fade: (to: 0 | 1) => Promise<void>): { current(): T | null; request(size: TankSize): Promise<void> }`

- [ ] **Step 1: Failing test**

```ts
test('rapid size changes end on the last one and dispose the rest', async () => {
  const live = new Set<number>();
  const build = async (size: TankSize) => { live.add(size); return { size, dispose: () => { live.delete(size); } }; };
  const s = createSwitcher(build, async () => {});
  await Promise.all([s.request(60), s.request(95), s.request(130)]);
  expect(s.current()).toMatchObject({ size: 130 }); expect([...live]).toEqual([130]);
});
```

- [ ] **Step 2:** Implement: fade out 250 ms, build and compile, fade in 250 ms. Clarity and lamp apply immediately through uniforms, with no rebuild.
- [ ] **Step 3:** Check that the bubbles and specks from Task 15 follow live setting changes and are rebuilt with a new size.
- [ ] **Step 4:** Panel appears only under `?debug`, with the size buttons, two sliders and the frame rate.
- [ ] **Step 5:** Switch sizes 20 times; `renderer.info.memory` must return to its starting numbers. Commit `feat: live settings`.

### Task 14: Backends, performance and sign-off

**Files:** Modify `docs/performance.md`, `README.md`, whatever tuning needs.

- [ ] **Step 1:** In visible Safari and Chrome Beta at 1920 x 1080, measure frame time on `high` and `low`. Targets are in Global Constraints. If short, reduce in this order: side mirror resolution, shaft steps, mirrored pebbles. The look wins down to 30 fps.
- [ ] **Step 2:** Firefox, plus `?renderer=webgl2` in each browser: it runs, looks acceptable and logs nothing.
- [ ] **Step 3:** Ten-minute run: steady memory, no stutter. Hide the tab for two minutes and return: fish continue calmly.
- [ ] **Step 4:** Final shots at `t=14` for each size and for the murky and bright extremes, beside the reference stills. Update the README status and how to run it.
- [ ] **Step 5:** `npm run typecheck && npm run lint && npm test && npm run build`; commit `feat: first tank complete`. Ask the owner the spec's sign-off question: do the models no longer look low quality, and is the light at least as good as the mock?
