# Performance

The tank with its whole cast. The figures of draws, triangles, download and memory were measured on 2026-12-25 against the budgets of `AGENTS.md` section 10; the sections on speed work and load time are from the earlier tank with two fish, and say so.

**Still to be measured:** frame times on a 144 Hz screen and on a desktop GPU. Run `node scripts/frametimes.mjs` (add `--headed` on a real monitor, for its own refresh rate).

The picture fills a window from 5:4 to 2.4:1, so on a 3440 x 1440 screen the canvas is 3440 x 1440 pixels, a third more than 2560 x 1440.

## Setup

- MacBook Air, Apple M3 (`Mac15,12`), Low Power Mode off, Chrome Beta 161, headless, WebGPU, `high`.
- The Air has no fan: the same build measured 13 ms and 22 ms a frame an hour apart. Only comparisons made side by side mean much, and absolute times are rough.

## Resolution follows the frame rate

The scene is rendered at 1, 0.9, 0.8, 0.7, 0.6 or 0.5 of the frame and rebuilt to full size by TAAU (`renderer/dynamicScale.ts`, `steadyTaau.ts`).

- `?mode=quality` (default): full resolution first. The scale steps down only where 60 fps cannot be held, and back up where frames leave room.
- `?mode=performance`: the screen's refresh rate first (read from 30 undrawn frames once the tank is ready, and after a move to another screen), with the most resolution that holds it.
- Frames are judged in windows of half a second. More than half late steps down at once. More than a tenth late, lasting 5 s, steps down for 5 s on trial, and is taken back unless late frames became clearly rarer.
- Under vsync a frame on time does not say how much time was left, so a step up is tried, after 2 s of calm, for 1.5 s. After one that fails no step up is tried for a minute, and none to that scale for 1, 2, then 4 minutes.
- Where not even 0.5 holds the target, the highest scale with the best frame rate is kept, and 0.5 is looked at again after 30 s, then ever more rarely, to 4 minutes.
- A new canvas size or tank starts the waits over.
- A change of scale makes render targets anew and compiles nothing (checked on both backends), and keeps the temporal history.
- TAAU's history is always clipped, as TRAA's is (`renderer/clippedTaauNode.js`): left as three.js has it, caustics and fish shadows moving over gravel trailed about 3 frames against TRAA's 2.2.

## Ultra

`?mode=ultra` draws the `ultra` tier at full scale, supersampled 1.5 times and at the screen's own pixel ratio, within 24 million scene pixels and the device's largest texture. It holds no frame rate. On the M3 a frame took roughly 1.6 to 1.8 times as long as in Quality at full scale (measured under load; rough).

## On the M3, as played

Built page under vsync at 60 Hz, `sun=0.25`, the machine cool (idle for some minutes before each 60 s run).

| Size | Mode | Scale it settles at | Late frames | Changes after 10 s |
|---|---|---|---|---|
| 2560 x 1440 | quality | 1 | 0 % | 0 |
| 1512 x 945 at ratio 2 | quality | 0.9 | 2 to 4 % | 0 |
| 3440 x 1440 | quality, performance | 0.9 | 3.5 % | 0 |

The CPU takes 3.3 ms a frame at the median and 4.0 ms at p99 (2560 x 1440, about 2.9 ms of it encoding the draws). The Air slows as it warms: held at 0.8 on a Retina window it had no late frame for 90 s and then up to 48 %; the controller follows it down step by step (0.9, then 0.8 at 80 s, 0.7 at 132 s, 0.6 at 146 s in one 5 minute run).

The gravel's anisotropic filtering (8) costs about 1 % of a frame at 2560 x 1440.

## What the speed work gave

The tank with two fish, before the picture filled the window and the surface mirror went.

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

The tank with two fish. Each turned off in turn, at 2560 x 1440 before the work above; the parts overlap, so they do not add up: ambient occlusion about 4 ms, light shafts 4, reef 1.2, plants 1.0, window pane 0.7, gravel bed 0.7, pebbles' material 0.4, mirrors about 1.

## Download

A first visit fetches, uncompressed: 38.8 MB in Quality and Performance (36.9 MB of models, 1.9 MB of code and transcoder), and 66.2 MB in Ultra, which adds 27.4 MB of sharper textures.

## Load time

The tank with two fish. Built page from localhost, 1920 x 1080. "Cold" has the shaders' names changed, so that neither Chrome nor Metal has them cached.

| | Cold | Warm |
|---|---|---|
| Before | 10.2 to 10.6 s | 1.38 s |
| After | 10.2 to 10.3 s | 1.37 to 1.39 s |

Cold, after: renderer ready at 0.05 s, leaf textures painted at 0.26, 27 MB of models downloaded and transcoded at 0.44, tank built at 0.59, shaders compiled at 9.8, first picture at 10.2. Nearly all of it is Metal compiling some 140 pipelines, already in parallel; starting every batch at once was slower (11.4 s).

What changed is that the page no longer stops for 0.9 s (now at most 0.4 s), the message pulses on the compositor while it does, the tree line paints in half the time, and leaves are painted while the models load. Nothing is compiled after the first picture, after a change of size, or when the sun first rises or sets.

## Memory

The whole cast, 1280 x 720, WebGPU: Quality 100 geometries, 143 textures, 34 render targets, 221 MB on the GPU; Ultra 155 textures and 423 MB; back in Quality the first figures again, over three round trips.

## Ten minutes

The tank with two fish; not yet run with the whole cast.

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
| Draw calls | 300 | by day 255 (`high`), 259 (`ultra`), 208 (WebGL 2 at `low`); at night 220 and 169 |
| Triangles | 1.5 million | by day 1.35 million (`high`, `ultra`), 1.16 (WebGL 2); at night 1.18 and 0.99 |
| Dynamic lights | 3, 2 with shadows | 2, both with shadows |
| Full-scene passes | pre-pass, beauty, shadows, mirrors | the same, plus the small pass of bubbles, specks and pectoral fins |
