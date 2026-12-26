# Life in the tank: design

**Why:** the owner wants "a lot more fish, ideally a small shoal as well that swims together, maybe a snail and starfish on the glass, with the snail often falling back to the bottom", with "different, somewhat realistic swimming patterns, i.e. a faster fish that swims around". The tank already looks right; now it should feel alive.

**Standing decisions:** 130 cm is the only tank. The picture fills the window, and the water's surface is out of view. Everything still has to meet the look, speed and licence rules of the first tank.

## Who lives there (130 cm)

| Creature | Count, size | Movement |
|---|---|---|
| Blackstripe Cardinalfish | 10, 4.5 to 5.5 cm | **Shoal.** Hangs loosely near the reef, all heads about one way, drifting to a new spot every half minute or so. Turns run through the group. Bunches up and moves off when a big or fast fish comes close, then loosens again. |
| Marr's Fusilier | 2, 11 cm | **Cruiser.** Long, fast laps of open mid-water, the two loosely together. Bursts of quick tail beats, then a glide. Wide banked turns, never a stop. About 3 to 4 times the angelfish's speed. |
| Valentin's Sharpnose Puffer | 1, 5.5 cm | **Hoverer.** Body stiff, rows with its fins and only steers with the tail. Hangs in front of a coral, the gold or the lava, tilts to look, turns on the spot, backs off, moves to the next. |
| Red Naped Wrasse | 1, 11 cm | **Forager.** Low between the rocks, in and out. Rows with its pectorals, darts with its tail. Stops to peck, nose down, then on. |
| Blue-striped Angelfish | 1 (there) | **Glider.** Calm, stately, wide turns. As now. |
| Pennant Coralfish | 1 (there) | Small beats and glides, middle water. As now. |
| Snail | 1, 4 cm | Crawls on the back or side glass at about 1 mm/s with a slow wave through its foot and feelers testing. Every 3 to 4 minutes on average (sometimes after 6 or 7, when it has got far up) it loses its grip, draws in, tumbles slowly down, bounces softly on the gravel, rights itself and crawls back to the glass. |
| Blue Bat Star | 1, 7 cm | On the back glass. Moves about 1 cm a minute, arm tips curling. |
| Luna Lionfish | 1, 14 cm, last | Hovers with spread fins, slow and proud. Added only if the model reaches the others' quality. |

Calls made here: sizes, counts and times; the snail lives on the back and side glass and the star on the back glass, because on the front glass their undersides would fill the picture; the fish take no notice of either, and were never seen to meet them; nobody eats anybody; the clean trail of the snail is a faint streak that fades.

## The cursor

The fish notice the mouse, each in its own way. The cursor is not a point but the line the viewer looks along through the water, and each fish reacts to the nearest point of that line, at its own depth.

| Fish | What it does |
|---|---|
| Cardinalfish | **Curious.** The shoal drifts to a slow or resting cursor and mills loosely round it, 6 to 10 cm off, heads mostly toward it, and follows when it moves on. |
| Puffer | **Boldest.** Comes close, hovers beside and in front of the pointer (not under the hand cursor), tilts up to look, follows slowly. |
| Angelfish | **Passive.** Keeps its calm and bends its path to leave room. |
| Coralfish | **Wary.** Turns away early, unhurried. |
| Fusiliers | **Dodge.** A burst of speed swerving past it when they come upon it, or away from a swipe, then back to their laps. |
| Wrasse | **Shy.** Slips into a pocket among the rocks and corals, and peeks out after a while. |
| Lionfish | **Unmoved.** Turns slowly to face it. |

- Speed matters. A slow or still cursor invites; a fast swipe startles everyone near it, and the shoal scatters, regroups and comes back.
- Interest wears off: a cursor resting for some 20 to 30 seconds is forgotten little by little. With no cursor, or one outside the picture or over the page's controls, the tank behaves exactly as if there were none.
- A click is a tap on the glass: a short startle close by, then the curious come to look.
- Each fish has its own delay and boldness, so no two react in the same instant; reactions fade in and out, and a trembling hand starts nothing.
- A reaction is one more drive on top of the style. Avoiding glass, decor and other fish always comes first.
- The pointer is an input to each fixed step, so `?stir=demo` replays the same swimming, and frozen `?t=` pictures ignore the mouse.

## How it is built

- **Behaviour is data plus a small set of drives** in `src/sim`: each species names its style (glide, cruise, hover, forage, shoal) and numbers. One simulation moves all fish with the avoidance that exists now. No copy of the simulation per species. Rejected: one script per species (duplicates avoidance, breaks in company), and full flocking for all (makes every fish move alike, which is the complaint).
- **Deterministic:** seeded, fixed step, same `?t=` same picture.
- **The body follows the style:** stiff body and rowing fins for puffer and wrasse, a strong narrow tail beat for the fusilier. Same swim shader, different numbers, plus a pectoral stroke.
- **Models** come from scans through `tools/blender`, like the first two fish. Shoal fish at most 6,000 triangles (light copy 1,500), large ones 18,000 (light copy 5,000).
- **Crawlers** are their own small simulation: a position on a pane, a state (crawl, slip, fall, rest, right itself, walk to the glass).
- **Budget:** frame at most 1.5 million triangles and 300 draw calls. The whole simulation at most 1 ms a step on an M3.

## Done when

- With the sound off and no labels, someone can tell the species apart by movement alone.
- Ten minutes at every seed tried: no fish touches glass, decor or another fish; the shoal never scatters for good and never locks into a ball; the snail falls and comes back every time.
- The owner says it feels alive.
