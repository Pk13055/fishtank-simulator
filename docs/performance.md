# Performance

The first tank, at 130 cm. Measured on 2026-12-25 against the budgets of `AGENTS.md` section 10.

**Still to be measured, on a quiet machine:** frame times with the dynamic scale in its final form, at 1920 x 1080, 2560 x 1440, Retina and 3440 x 1440, in both modes. Run `node scripts/frametimes.mjs` (add `--headed` on a real monitor, for its own refresh rate). Every time below is from before the picture filled the window and the surface mirror went.

The picture fills a window from 5:4 to 2.4:1, so on a 3440 x 1440 screen the canvas is 3440 x 1440 pixels, a third more than 2560 x 1440.

## Setup

- MacBook Air, Apple M3 (`Mac15,12`), Low Power Mode off, Chrome Beta 161, headless, WebGPU, `high`.
- The Air has no fan: the same build measured 13 ms and 22 ms a frame an hour apart. Only comparisons made side by side mean much, and absolute times are rough.

## Resolution follows the frame rate

The scene is rendered at 1, 0.9, 0.8, 0.7, 0.6 or 0.5 of the frame and rebuilt to full size by TAAU (`renderer/dynamicScale.ts`, `steadyTaau.ts`).

- `?mode=quality` (default): full resolution first. The scale steps down only where 60 fps cannot be held, and back up as soon as it can.
- `?mode=performance`: the screen's refresh rate first (read from 30 undrawn frames once the tank is ready, and after a move to another screen), with the most resolution that holds it. Where not even 0.5 holds it, the highest scale with the best frame rate is kept, and 0.5 is looked at again after 30 seconds, then every minute, in case a passing load was the cause.
- Under vsync a frame on time does not say how much time was left, so a step up is tried; a try that fails is repeated ever more rarely (2 s, 4 s, … 120 s).
- A new canvas size or tank starts the waits over.
- A change of scale makes render targets anew and compiles nothing (checked on both backends), and keeps the temporal history.
- TAAU's history is always clipped, as TRAA's is (`renderer/clippedTaauNode.js`): left as three.js has it, caustics and fish shadows moving over gravel trailed about 3 frames against TRAA's 2.2.

## Ultra

`?mode=ultra` draws the `ultra` tier at full scale, supersampled 1.5 times and at the screen's own pixel ratio, within 24 million scene pixels and the device's largest texture. It holds no frame rate. On the M3 a frame took roughly 1.6 to 1.8 times as long as in Quality at full scale (measured under load; rough).

## What the speed work gave

Each change measured alone, both versions loaded at once and taking turns, uncapped. Milliseconds a frame at 2560 x 1440, full scale.

| Change | Gain | Picture (WebGL 2, `t=14`, share of pixels off by more than 2/255) |
|---|---|---|
| A shaft's per-ray work done once, before the march | 0.6 to 0.7 | none (at most 1/255) |
| Ambient occlusion only where something is lit | 1.4 (1.5 at 1080p) | 0.009% |
| The window's still noise baked | 0.4 | none (at most 1/255) |

Together, against the tree before them (full scale, before dynamic resolution):

| Size | Before | After | Note |
|---|---|---|---|
| 1920 x 1080 | 15.8 | 13.6 | paired |
| 2560 x 1440 | 16.6 | 14.5 | paired, machine cold |
| 2560 x 1440 | 26.1 | 21.1 | paired, machine hot |
| 1512 x 945 at ratio 2 | 32.1 | 26.2 | paired, machine hot |

With vsync on, before and after (full scale, 3 runs each, machine hot):

| Size | Tree | Mean | p90 | p99 |
|---|---|---|---|---|
| 1920 x 1080 | before | 16.9 | 16.7 | 33.3 |
| 1920 x 1080 | after | 16.7 | 16.7 | 16.8 |
| 2560 x 1440 | before | 24.1 | 33.4 | 33.4 |
| 2560 x 1440 | after | 20.1 | 33.3 | 33.4 |
| 1512 x 945 at ratio 2 | before | 30.0 | 33.4 | 33.5 |
| 1512 x 945 at ratio 2 | after | 25.3 | 33.4 | 33.4 |

So at full scale this machine does not hold 60 fps at 1440p or on a Retina screen; that is what the dynamic scale is for.

Tried and dropped, as they gave nothing: cheaper exact Worley noise (0.07 ms), baked gravel noise (0.06), scissoring the mirrors to their panes (0.03), 12 occlusion samples for 16 (0), plants drawn last (0), a depth pre-pass for the leaves (0.9 ms worse).

## Where a frame goes

Each turned off in turn, at 2560 x 1440 before the work above; the parts overlap, so they do not add up: ambient occlusion about 4 ms, light shafts 4, reef 1.2, plants 1.0, window pane 0.7, gravel bed 0.7, pebbles' material 0.4, mirrors about 1.

## Load time

Built page from localhost, 1920 x 1080. "Cold" has the shaders' names changed, so that neither Chrome nor Metal has them cached.

| | Cold | Warm |
|---|---|---|
| Before | 10.2 to 10.6 s | 1.38 s |
| After | 10.2 to 10.3 s | 1.37 to 1.39 s |

Cold, after: renderer ready at 0.05 s, leaf textures painted at 0.26, 27 MB of models downloaded and transcoded at 0.44, tank built at 0.59, shaders compiled at 9.8, first picture at 10.2. Nearly all of it is Metal compiling some 140 pipelines, already in parallel; starting every batch at once was slower (11.4 s).

What changed is that the page no longer stops for 0.9 s (now at most 0.4 s), the message pulses on the compositor while it does, the tree line paints in half the time, and leaves are painted while the models load. Nothing is compiled after the first picture, after a change of size, or when the sun first rises or sets.

## Ten minutes

Headless Chrome Beta, 1920 x 1080, sampled every 30 s. `renderer.info.memory` did not move in either run: 62 geometries, 107 textures, 35 render targets. No console message.

| Run | JS heap, start to 10 minutes | GPU memory |
|---|---|---|
| Fixed full scale | 19.1 to 19.6 MB | 294 MB |
| Dynamic scale (moved between 0.5 and 0.7 on a loaded machine) | 16.5 to 18.7 MB | 241 to 258 MB |

The second run then rebuilt the tank 8 times and found a leak (the heap grew from 19 to 46 MB), which is fixed: 17.0 to 20.9 MB over 8 rebuilds in the built page, as before this branch.

Frozen for two minutes (CDP `Page.setWebLifecycleState`) and hidden for two minutes: the simulation advances at most 0.1 s on return and the fish carry on where they were. At 1, 10 and 100 hours into a game, and across the lava's hourly restart, frame-to-frame change is as at the start.

## Budgets

| Item | Budget | Measured at most |
|---|---|---|
| Draw calls | 300 | 202 (`high`, `ultra`), 159 (`low`) |
| Triangles | 1.5 million | 0.98 million (`high` by day), 0.85 (night), 0.79 (`low`) |
| Dynamic lights | 3, 2 with shadows | 2, both with shadows |
| Full-scene passes | pre-pass, beauty, shadows, mirrors | the same, plus the small pass of bubbles, specks and pectoral fins |
