# Performance

Measured on 2026-12-25 (tree: post pipeline with the mouse stir, water-swayed beams and half-resolution side mirrors), against the budgets of `AGENTS.md` section 10.

## Setup

- Apple M3, on mains power but **in Low Power Mode** (`pmset` `lowpowermode 1`), which may make every time here higher than in normal use. Chrome Beta 161, headless, 1920 x 1080, pixel ratio 1.
- Live page, 10 s of frame intervals after 5 s of warm-up, with no timer or other instrumentation in the page.
- Measured twice: with vsync on (what a player sees) and with vsync and the frame rate limit off (`--disable-frame-rate-limit --disable-gpu-vsync`, which shows the headroom).
- Treat the figures as rough to about 10%: the load average swung between 3 and 20 during the runs, and a browser page belonging to the owner may have been open.

## Frame time, vsync on (WebGPU)

| Tier | Sun | Median | Mean | 95th percentile | 99th percentile | Frames over 25 ms |
|---|---|---|---|---|---|---|
| high | 0.25 | 16.7 | 16.8 | 16.8 | 16.8 | 0.7% |
| high | night | 16.7 | 16.7 | 16.8 | 16.8 | 0.3% |
| low | 0.25 | 16.7 | 16.7 | 16.7 | 16.8 | 0% |

`high` runs at 60 fps for nearly every frame: the median and 99th percentile are at the refresh interval, and up to 0.7% of frames take over 25 ms.

## Frame time, vsync off

| Backend | Tier | Sun | Median | Mean | 95th percentile |
|---|---|---|---|---|---|
| WebGPU | high | 0.25 | 16.7 | 16.9 | 32.9 |
| WebGPU | high | night | 16.3 | 16.7 | 34.2 |
| WebGPU | low | 0.25 | 6.9 | 7.0 | 10.4 |
| WebGPU | ultra | 0.25 | 29.8 | 29.8 | 34.7 |
| WebGL 2 | high | 0.25 | 26.6 | 27.1 | 32.7 |
| WebGL 2 | low | 0.25 | 10.4 | 10.4 | 13.8 |

The 95th percentile of about 33 ms on `high` with vsync off is not a slow frame's cost. The long intervals come in pairs, a frame of 33 to 38 ms and then one of 1 to 3 ms, which together take two ordinary frames: the GPU's queue is full and frames are handed back unevenly. With vsync on they are gone.

Side mirrors at full resolution on `high` (as before): vsync off, median 17.3 to 17.6 and mean 17.8; vsync on, 99th percentile 33.2. Half resolution saves about 0.8 ms, which brings `high`'s mean from over the 16.7 ms of a 60 Hz frame to about it (16.7 to 16.9 ms).

## Before the pipeline

Commit `1e84116` (plain `renderer.render`, no shafts on screen), vsync off, mean, WebGPU, sun 0.25: `high` 14.9 ms (132 draw calls, 369,767 triangles), `low` 4.9 ms (104, 253,497). The pipeline costs about 2 ms on each.

## Load time

A first visit, when the shaders are not yet in the system's cache. From the model having loaded ("100%") to the first picture, WebGPU, `high`, 1920 x 1080, also in Low Power Mode:

| Tree | Seconds | Render pipelines |
|---|---|---|
| Before the post pipeline (`0b5999d`) | 5.1 | 49 |
| With it, as first committed | 16.8 | 89 to 101 |
| With it, now | 8.1 to 9.0 | 82 |

A later visit takes about 1 s. About 4 s of the first figure is three.js's own environment map filter and the main view's materials, which the older tree has too; the rest is that the pre-pass, the beauty pass and the mirrors each need their own shader for every material. The message counts the compile batches as they finish.

To measure a cold cache, the page's WGSL identifiers were renamed per run and Dawn told to keep them (`disable_symbol_renaming`). WebGL 2 could not be made cold that way: its first load after a shader change took 8.6 s on `high`, and about 1 s after that.

## Budgets

| Item | Budget | Measured at most |
|---|---|---|
| Draw calls | 300 | 190 (`ultra`); 186 on `high`, 140 on `low` |
| Triangles | 1.5 million | 0.42 million |
| Dynamic lights | 3, 2 with shadows | 2, both with shadows |
| Full-scene passes | pre-pass, beauty, shadows, mirrors | the same, plus the small pass of bubbles, specks and pectoral fins |

Each shadow map, mirror (3 on `high`, 1 on `low`) and the caustics are rendered once per frame.

## Memory

`renderer.info.memory` at 1920 x 1080 on `high`: about 240 MB, nearly all textures and render targets (an earlier version of this file said 420 MB, which counted targets a faulty probe had left alive). Disposing the pipeline and building it again four times left the number of render targets unchanged on both backends. Growth over a ten-minute run was not measured.
