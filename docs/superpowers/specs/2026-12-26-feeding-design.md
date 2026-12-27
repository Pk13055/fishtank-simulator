# Feeding: design

**Why:** to make the tank more interactive. This is the visual part only.

**Goals:** a click or tap anywhere in the water drops a pinch of pellets, and the fish come and eat, each in its own way. It works by touch on a tablet.

**Not now:** fullness, hunger, scoring, saving, sound, a food button. Fullness comes later, with gamification; a fish never fills up here.

**Would make it a failure:** fish piling onto each other or into decor for food; a tank that swims differently when nobody feeds it; a dropped frame rate.

## Approaches

1. **One feeding drive with numbers per species. Chosen by the owner.** Laid over each style's wish, as the cursor's reactions are, so glass, decor and fish avoidance still judge it. Limited to what the numbers express.
2. Food as a second cursor. Quickest, but fish stop beside it and never bite, and the wrasse hides from it.
3. Feeding written into each swimming style. Most character, five versions to tune.

## The food

- A click drops 6 to 8 pellets at the water's surface, above the point clicked at mid-depth. The ripple stays.
- They sink at about 8 cm/s, and half that once in the picture so that fish can catch them, each a little faster or slower, swaying and drifting apart. They take some 5 to 6 s to come into the picture.
- They come to rest on the gravel or on decor. Uneaten, they fade after about a minute.
- At most 64 at once. Past that, the oldest resting ones go first; if none rests, the click drops nothing.
- Drawn as one instanced mesh of small lit ochre pellets, 5 to 7 mm across (smaller ones were lost against the blue), one draw call besides shadows and mirrors, with correct motion vectors.

## The fish

A click no longer startles; a fast swipe still does, and a frightened fish forgets food until it has calmed.

At the splash the fish that care gather under it and look up. Once pellets are in reach, each fish claims one, so that two do not chase the same; it swims to it, and the pellet goes as its mouth meets it. When the food is gone, they drift back to what they were doing.

| Fish | How it feeds |
|---|---|
| Cardinalfish | The shoal swarms the pinch, each darting at its own pellet and falling back in. |
| Fusiliers | Snatch pellets in passing, at speed, and swing round for more. |
| Puffer | Picks them off one at a time: hovers, tilts, bites. Takes them off the gravel too. |
| Wrasse | Waits low, and pecks what reaches the gravel. Food outweighs its shyness of a still cursor. |
| Angelfish | Comes unhurried, and takes a few. |
| Pennant Coralfish | Comes late, darts in for one, backs off. |
| Lionfish | Turns to watch. Takes only a pellet that sinks past its mouth. |

Food outranks curiosity about the cursor. Each fish has its own delay. None rises above its present ceiling, so they never leave the picture for food.

## Touch

- A tap feeds. A dragged finger stirs the water and is noticed by the fish, as the mouse is. Lifting it is the mouse leaving. A second finger is ignored. A pen counts as a finger.
- A drag does not feed: the food drops on lifting a finger that has hardly moved. The mouse still feeds on the press.
- The page does not scroll, zoom or select while the tank is touched. The panel scrolls if it is too tall for the screen.
- Targets in the panel are at least 44 px for a coarse pointer. No new layout.
- `AGENTS.md` section 1 changes to allow touch on tablets; phones stay out of scope.

## Constraints

- Food is simulated in `src/sim`, fixed step, seeded from a generator of its own, so that with no food the fish swim exactly as before, to the bit.
- Food carries over when the picture mode is changed, as the fish do. Frozen `?t=` pictures take no clicks; `?stir=demo` now feeds with its click.
- Works on WebGPU and WebGL 2. Within the budgets of `AGENTS.md`: 300 draw calls, 1.5 million triangles, and at most 1 ms a simulation step.
- The click that closes the panel still does nothing else.

## Done when

- Every seed tried, feeding repeatedly for ten minutes: no fish touches glass, decor or another fish, and every fish returns to its usual swimming.
- With no food, positions match those from before the change.
- Seen on both backends here, and tried by the owner on an iPad from a Vercel preview.

## Left to the builder

The drive's exact numbers, the pellets' shape and colour, and how the gathering is spread out. Also adds the missing licence of `@vercel/analytics` to `public/licences.txt`.
