# Performance

Measured on 2026-12-24 (tree: post pipeline merged with the mouse stir), against the budgets of `AGENTS.md` section 10.

## Setup

- Apple M3, on mains power. Chrome Beta 161, headless, 1920 x 1080, pixel ratio 1.
- Vsync and the frame rate limit off (`--disable-frame-rate-limit --disable-gpu-vsync`), live page, 8 s of frames after 4 s of warm-up.
- GPU time from `THREE.GPUTimer`, one frame in ten. CPU time is the time inside the frame callback; with vsync off it includes waiting for the GPU, so it is not pure script time.
- Treat the figures as rough to about 10%: the machine's load average was between 3 and 40 during the runs, much of it from the runs themselves, and a browser page belonging to the owner (possibly the live preview) was open. Each `high` figure with the sun up was repeated three times and agreed within 0.1 ms.

## Frame time

| Backend | Tier | Sun | Frame, mean (ms) | 95th percentile | GPU, median (ms) | CPU (ms) | Draw calls | Triangles |
|---|---|---|---|---|---|---|---|---|
| WebGPU | high | 0.25 | 17.3 | 34 | 16.6 | 15.8 | 184 | 415,526 |
| WebGPU | high | night | 17.5 | 35 | 16.2 | 15.7 | 159 | 382,998 |
| WebGPU | low | 0.25 | 7.1 | 11 | 5.9 | 5.6 | 140 | 301,277 |
| WebGPU | low | night | 7.0 | 11 | 8.2 | 5.8 | 115 | 268,749 |
| WebGPU | ultra | 0.25 | 28.1 | 35 | 27.5 | 26.2 | 190 | 415,532 |
| WebGPU | ultra | night | 27.9 | 33 | 26.1 | 26.5 | 165 | 383,004 |
| WebGL 2 | high | 0.25 | 26.5 | 31 | not usable | 25.9 | 186 | 415,528 |
| WebGL 2 | low | 0.25 | 10.5 | 13 | 14.8 | 9.6 | 138 | 301,275 |

- `high` on WebGPU is about 58 fps: above the 40 fps at which the side mirrors would have been halved, and just short of 60. It is limited by the GPU.
- The 95th percentile of about two frame times on `high` means some frames take twice as long as the rest. The cause was not profiled.
- On WebGL 2 the timer query gave 104 ms for `high`, far more than the frame interval, so it measures something else there and is left out.
- With the sun at night the sun's shadow and its light are idle, which saves draw calls but almost no time.

## Before the pipeline

Commit `1e84116` (plain `renderer.render`, no shafts on screen), same method, WebGPU, sun 0.25: `high` 14.9 ms (132 draw calls, 369,767 triangles), `low` 4.9 ms (104, 253,497). The pipeline costs about 2.4 ms on `high` and 2.2 ms on `low`.

## Budgets

| Item | Budget | Measured at most |
|---|---|---|
| Draw calls | 300 | 190 (`ultra`) |
| Triangles | 1.5 million | 0.42 million |
| Dynamic lights | 3, 2 with shadows | 2, both with shadows |
| Full-scene passes | pre-pass, beauty, shadows, mirrors | the same, plus the small pass of bubbles, specks and pectoral fins |

Each shadow map, mirror (3 on `high`, 1 on `low`) and the caustics are rendered once per frame.

## Memory

`renderer.info.memory` at 1920 x 1080 on `high`: about 420 MB, nearly all textures and render targets. Disposing the pipeline and building it again five times left the number of render targets unchanged on both backends. Growth over a ten-minute run was not measured.
