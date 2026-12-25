# First tank: design

Status: approved by the owner on 2026-12-24.

"Decided" means the project owner said it. "Call" means it was filled in for them and is open to correction.

## Intent

A browser fish tank whose visual effect is the whole point. It is inspired by an early-2000s tank-keeping game the owner remembers but can't name (Fish Tycoon, 2004, is the closest match found). Later it gains a light upgrade loop like mobile shop simulators: buy different fish, and upgrade the tank's size, filter and so on. Realistic game mechanics are not the aim.

This first piece is the tank, the water and its light, and two fish. It proves the look before any game is built on it.

## Goals

- One moving scene that reads as a photograph of a real decorated tank, seen from inside the water.
- Lighting and mood that match or beat the mock the owner approved ("the lighting and everything looks amazing").
- Models and surfaces clearly better than the mock's, which the owner called "too low poly and quality". This is the main quality bar.
- Tank size, water clarity and lamp strength are live settings, so later upgrades have something visible to change.

## Non-goals

- Shop, money, feeding, breeding, fish health, saving, sound, menus.
- A modelled room. Schools of fish (the README's first milestone includes one; it becomes the next milestone).
- Phones and touch. A player-controlled camera.

## Anti-goals

- Toy-like fish or decor in a realistic tank.
- A scene that feels like an ocean dive and not a tank you own.
- Copying Finding Nemo's characters or prop designs. The dentist's tank is the mood; the volcano, tiki and fish are our own choices.

## The scene

Reference stills are in `2026-12-24-first-tank-reference/`: `target-130cm-blue.png` is the look to match, `murky-dim-130cm-blue.png` shows the settings turned down. They are references for framing, light and colour only, not for models.

**View (decided):** whole tank, level, nearly still, front glass invisible. Both side walls, the back and the gravel are in frame; the water's surface is above the picture at every moment (owner's call, for the frame rate), with calm open water, brighter toward the top, where it was.
- Call: vertical field of view 37°. The camera sits back from the front pane so the pane fills a 16:9 frame (the composed picture), cropping just above the gravel's cut front edge. Nothing in front of the pane is drawn or tinted. Drift is a slow sideways movement of about 1 cm.
- Decided (owner): the picture fills the window at normal screen shapes. 16:9 is the composed picture. Wider, up to 2.4:1, keeps the width and the floor and trims open water (and a little of the window) at the top. Narrower shows more water above, and from 3:2 to 5:4 also trims the sides a little. The camera never tilts or moves for it (an off-axis projection anchored at the floor). Beyond 2.4:1 and 5:4 there are dark bars. Fish keep inside what every shape shows.

**Tank (decided: 130 cm):** Call: inside water volume 1.30 m wide, 0.74 m high, 0.70 m deep. The size setting also offers 60 cm (0.60 x 0.35 x 0.32) and 95 cm (0.95 x 0.545 x 0.51). A size change rebuilds the layout behind a short fade. Decor positions are fractions of the tank; the ruin and extra plants appear only from 95 cm up.

**Glass (call):** the front pane is not drawn. Side and back panes show dark silicone corner seams. At shallow angles the panes mirror the tank interior, as real glass does from inside. The back pane is clear and looks onto a window (below), which replaces the plain blue backing first chosen in the mock.

**Water surface:** above the picture and not drawn. The water is deeper than the height the view is composed for. The surface still ripples in the simulation, which moves the light below it; bubbles rise out of the frame and disturb it where they burst. Feeding is out of scope.

**Water body:** colour deepens with distance, more strongly than in real life (call, for depth). Clear water is blue-green; poor clarity shifts it to green haze, softens the light patterns and adds drifting specks.

**Bubblers (decided, added while building):** air stones on the floor send bubbles up through the water, so it has texture and motion through its whole depth.
- Call: two at 130 and 95 cm, one at 60 cm, set towards the back so the columns stand behind the decor and fish. Gentle, not a jacuzzi.
- Decided: large and small bubbles together, with an irregular, gurgling flow that differs from stone to stone; slightly cartoonish in shape and rhythm, not a fine steady stream. Call: 2 to 16 mm, big ones flattened and wobbling, still lit like real glassy air. They leave the top of the picture and churn the surface softly where they break, which also livens the light patterns below. Drifting specks near a column are carried upward.

**Light:** one lamp above the tank. It produces moving light patterns on gravel, decor and fish, soft shadows and soft shafts.

**Water reacts to the mouse (decided, added while building):** moving the cursor stirs the tank, to show off the water and light.
- Call: the cursor acts like a fingertip in the water. The water above ripples, so light patterns and shafts respond wherever it moves. Nearby bubbles, specks and plants are nudged along and settle again.
- Call: strength follows cursor speed. A still cursor does nothing, and a click gives one round drop. Gentle by default, and it dies away within a few seconds.
- The fish notice the cursor too: see "The cursor" in the life in the tank design.

**Window and sun (decided, added while building):** a window on the wall behind the tank, with the sun crossing it.
- The window is bright and out of focus, seen through the back glass and the water, with a slight glassy distortion and shimmer. Around it is only a blurred, darker wall. No other room detail.
- Sunbeams enter through the back glass toward the viewer, divided by the window's bars. They light the water as shafts, glow through fins and leaves, and cast shadows of fish and decor forward over the gravel. The barred patch of light slides across the tank as the sun moves.
- A short day (decided): about 10 minutes from warm, low morning light through white midday to warm late light, then a dim blue evening lit mostly by the lamp. Call: the evening lasts 3 minutes, changes are gradual, and the cycle repeats. The page opens at mid-morning, when the beams look best.
- Decided (owner, after the models were in): the window is landscape, about twice as wide as tall, in the upper half of the view behind the tank, with three tall panes over a low cross-bar. The sun sweeps it from left to right, so the beams lean right in the morning and left in the afternoon and fall steeply at noon; the high noon sun keeps them off the lens.
- Call: the sunlight begins at the window's glass as seen on the back pane, one beam to a pane, and lays the barred patch on the gravel. Its slant is drawn, not refracted: it leans sideways as far as in air, and falls more steeply than water would let it, so that the lean follows the sun clearly and the patch lands on gravel the camera can see.
- The sun lights the scene alongside the lamp. Call: the lamp setting doesn't affect the sun, so a better lamp matters most in the evening.
- Water clarity affects the beams and the view of the window like everything else.

**Decor (decided: dentist-tank style):** gravel, a volcano (left, the largest object, dim lava glow), a carved tiki (right), an open treasure chest (centre front), a ruined stone staircase with an archway (centre back; the owner chose it over the original thatched hut), plants at the sides and back.
- Call: the chest lid is still, with a slow bubble stream; the volcano has none.

**Reef (decided, added while building):** a denser, lifelike tank made from scans. Clusters of scanned corals in living colours grow around the volcano, chest, tiki and ruin, with a giant clam, rubble and plants between them. The front middle stays open gravel, where the light patterns show best.

**Fish:** two.
- Hero: blue-striped angelfish, from a public-domain scan, shown about 12 cm long (call).
- Second (decided): the Pennant Coralfish, black, white and yellow with a long white streamer, from the same scan library, about 9 cm long.
- Motion (call): slow wandering at different depths, avoiding glass, gravel, decor and each other. Bodies bend in a travelling wave with fin flutter, and turning is gradual. No abrupt snaps.

## Approaches

Choosing where realism in the models comes from:

1. **Real scans (picked by the owner).** Detail from photographs of real things, free. Costs preparation: slimming, baking detail into textures, fixing eyes and fins.
2. **Bought models.** Often animation-ready. Costs money, quality varies by seller, and many licences bar redistribution in a public repo.
3. **Code-made shapes with photo textures.** Light and flexible, but fish look like toys.

The agreed mix: scans for anything looked at closely; approach 3 for gravel, plants and the volcano's overall shape.

## Assets

| Item | Source | Licence |
|---|---|---|
| Angelfish | Sketchfab `a5c0bb6877184e698c1992e5ce1a69d0`, ffishAsia-and-floraZia, 586,500 faces | CC0 |
| Second fish | same author | CC0 only |
| Tiki | Sketchfab `022f006c8ef647818d754195f02cb61f`, 604scans, 75,000 faces | CC BY, credit required |
| Chest | Sketchfab `9f404add5ee14ad28075becef5b0ab41`, noobozkurt, 29,869 faces | CC0 |
| Volcano surface | Sketchfab `cbbe1e1ae71b4e44acc6bf1b5245f1bb`, DigitalAtlasOfAncientLife, 363,958 faces | CC0 |
| Gravel, wood, thatch | Poly Haven or ambientCG | CC0 |
| Plants | not found yet; code-made leaves with photo textures, or a CC0/CC BY model | CC0 or CC BY |

- Only preview images have been seen. If a download disappoints, replace it with one of equal quality under CC0 or CC BY.
- The owner downloads Sketchfab files with their own free account. Original downloads stay in a git-ignored `assets-src/`; only prepared files are committed. `.superpowers/` (the throwaway mock) is git-ignored too.
- Stage 1 needs no downloads. Stage 2 cannot start until the owner has downloaded the angelfish.
- Preparation uses Blender through the Blender MCP server (decided). No Blender install or MCP configuration was found on the owner's machine; setting them up is part of the plan, before stage 2. Call: each asset's final steps are also saved as a script so it can be rebuilt.
- Fish preparation: slim to roughly 20,000 to 30,000 triangles with detail baked to a normal map, replace the clouded eyes, clean fins and make them slightly see-through, straighten the body along one axis for the swim motion.
- `ASSETS.md` lists every asset. The tiki credit is also visible somewhere in the running page (call).

## Constraints

`AGENTS.md` applies in full, with these amendments, made in the same piece of work:

- **Section 6, step 1** assumes a tank seen from outside. Replace with: view from inside, distance-based water tint, mirrored side panes, the surface above the picture.
- **Section 10** allows two full-scene passes plus shadows. Mirrors need an exception. For the side panes the builder may use `reflector()` or cheaper mirrored copies of the scene.
- **Section 5** asks for an HDR environment for reflections and fill. Underwater, a visible room reflection would look wrong. Call: use an environment tinted to match the water, so it gives soft blue fill and no recognisable room.
- **Sections 5 and 10**: the sun is a second `SpotLight` that casts shadows, so the limit becomes two shadow-casting lights. The sun's shadow map is 1024 on `high`, 2048 on `ultra` and 512 on `low`.
- **Section 11** gains a row for mirrors: side panes at half resolution on `high` and full on `ultra`, none on `low`.
- **README** first milestone moves its school of fish to the next milestone.

The mock drew its image by ray marching. That does not carry over to detailed models; the look is rebuilt with the `AGENTS.md` techniques.

Performance (call, unmeasured): on the owner's Apple M3 at 1920 x 1080, at least 30 fps on `high`, aiming for 60 fps, and 60 fps on `low`. The existing targets for other hardware remain. If the look and 60 fps conflict on `high`, the look wins down to 30 fps.

## Settings

Tank size (60, 95 or 130 cm, default 130), water clarity (0 to 1, default 0.75) and lamp strength (0 to 1, default 0.7) live in one plain configuration object with no rendering code in it. A glass bubble in the top right corner opens a panel that changes clarity and lamp live, with the time of day, the colour and the picture mode; it offers no tank size, which only `?size=` sets. `?debug` opens the panel and its Details at the start. Frozen (`?t=`) and inspected (`?inspect=`) pictures show no bubble without `?debug`.

## Order of work

1. Tank, water, light and mirrors with plain stand-in shapes, compared with the reference still.
2. The angelfish, prepared and swimming in that water. **The owner looks at it here, before any other asset is prepared.** This is the riskiest part.
3. Decor, gravel, plants and the second fish.
4. Settings, both backends, performance.

## Done when

- The owner, looking at it running, says the models no longer look low quality and the light is at least as good as the mock.
- Moving each setting visibly changes the scene in the way described above.
- The `AGENTS.md` section 14 checks pass, including the WebGL 2 fallback.

## Left to the builder

Mirror technique, shader structure, ripple tuning, exact decor placement, plant species and construction, the second fish, texture choices, wandering behaviour details, file layout within `AGENTS.md` section 13, look of the debug panel.
