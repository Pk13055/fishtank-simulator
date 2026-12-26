# GAMEPLAY.md

A proposal for the game loop. `AGENTS.md` says how to render it.

> **Status: setting not decided.** This was written before the 130 cm tank was built. It describes the original's open ocean. Until the owner chooses between playing these rules in the tank and in an open-ocean scene, **do not** replace, resize or remove the tank because of this file, and do not start on sections 8 or 11 to 13. Where this file and `AGENTS.md` disagree about the scene, `AGENTS.md` wins.

## 1. The rule

This game plays like the original **Feeding Frenzy** (Sprout Games / PopCap, PC, 2004). The owner's instruction is to keep that game as it is and change only how it looks: the original is far lower resolution than they remember it.

- **Must** reproduce the mechanics below. **Never** add, remove or "modernise" a mechanic without asking. That rules out breeding, tank care, currencies, skill trees, crafting, health bars, difficulty menus and story scenes.
- **Must not** import features from Feeding Frenzy 2 (2006): jumping out of the water, pelicans, shrinking mushrooms, dark levels lit by a lure, extra playable fish, party modes.
- When this file and your memory of the game disagree, follow this file. When this file is silent, pick the simplest behaviour, put it in the tuning file and list it in the PR.

Each fact carries a confidence tag:

- **[A]** stated by the game's own instructions as republished online, or agreed by two or more sources.
- **[B]** stated by one source, usually a fan guide.
- **[T]** not found in any source. A starting value to tune by playing.

Nobody has checked this brief against a running copy of the original. If the owner reports a difference from the real game, the real game wins: fix this file in the same PR.

## 2. Core loop

1. You are a small sea creature in a side-on view of open water. [A]
2. Touch smaller fish with your mouth and you eat them automatically. There is no bite button. [A]
3. Eating fills a growth meter. At each threshold you visibly grow, and larger species become food. [A]
4. Bigger fish eat you. That costs a life. [A]
5. Reaching the top of the stage's food chain completes the stage. [A]
6. Every eight stages you become a larger species. After 40 stages you have beaten the Shark King. [A]

The feeling to protect is the reversal: the fish that hunted you a minute ago is now lunch.

## 3. Controls

| Input | Action |
|---|---|
| Move mouse | The fish swims towards the pointer. [A] |
| Left click | Dash: a short burst of speed. [A] |
| Left click, repeatedly | Shakes off poison. [A] |
| Right click | Suck: pulls in fish in front of the mouth. Unlocked from chapter 2. [A] |
| Esc | Pause. [T] |

- Pointer movement is the whole feel of the game. The fish follows with slight inertia and turns to face its travel direction, but it must never feel laggy: visible response within one simulation step. [T]
- Hide the system cursor during play and suppress the browser context menu on the canvas. Request pointer lock on stage start so the pointer cannot leave the window, and pause when lock is lost. If pointer lock is refused, use the plain pointer position.
- Suck needs a few seconds to recharge. [B] Start at 3 s. Dash starts at 0.25 s long, 2.5x speed, 0.6 s between dashes. [T]

## 4. Eating, growing and dying

- Every creature has a **size tier**. The player's tier rises during a stage. A creature is **edible** when its tier is at or below the player's, otherwise it is **too big**. [T, exact comparison]
- Too-big *predators* chase and eat the player on mouth contact. Too-big *non-predators* only block. [T]
- The player has three sizes per stage by default, so two growth steps and then a final fill that completes the stage. [T]
- A new stage starts at the smallest size. Growth does not carry over between stages. [T]
- Growing is an event: short swell, sound, and thought bubbles showing the species that just became edible. [A for the bubbles]
- Being eaten costs a life and restarts the stage with an empty growth meter. [B]
- Starting lives: 3. [T] Extra lives at 6,000 points, 12,000 points, then every further 12,000. [A] Oysters sometimes hold an extra life. [A]
- At zero lives the run ends. The player can restart from any stage already reached. [A]

**Tail bite.** Biting the tail of a predator that is too big to eat (barracuda, marlin, shark) scores points, and repeat bites on the same animal are worth more. [B] It turns on you afterwards. [B] Its mouth is still lethal. Give predators separate mouth and tail hit areas.

## 5. Score and frenzy

- Eating fills the **frenzy meter**, which drains when you stop. [A]
- Full once: **Feeding Frenzy**, every fish worth 2x. [A]
- Filled again: **Double Frenzy**, 3x. [A]
- A score-multiplier bubble doubles on top, so 6x during Double Frenzy. [B]
- Clearing a whole school in one go: +500. [B]
- Clean totals for a full run are around 300,000 points. [B] Use that to sanity-check fish values.
- Fish values by tier: 10, 25, 50, 100, 200. Frenzy drain: full to empty in 3 s. [T]

**Food Bank.** Every fish eaten in Normal mode adds one to a lifetime total saved between sessions. [A] In the original it unlocked six screen savers. [A] Here, unlock six idle scenes, which are attract-mode views of the reef with no HUD.

## 6. Bubbles, pearls and helpers

| Item | Effect | First stage |
|---|---|---|
| Starfish bubble | Points, no growth | 3 [B] |
| White pearl | Points. Sits in an oyster that opens and snaps shut; being caught is fatal | 4 [B] |
| Black pearl | Worth 5x a white pearl, and grows you | 18 [B] |
| Golden minnow | Rare and fast. Grows you to the next size | 7 [A effect, B stage] |
| Score multiplier | Doubles points for a short time | 8 [B] |
| Flash bomb | Stuns every fish on screen and detonates every mine | 11 [B] |
| Speed boost | Short period of extra speed; flickers before it ends | 12 [B] |
| Feeding Fury | Brief invincibility, eat anything | 17 [B] |
| Shield | Absorbs one bite | 23 [B] |
| Extra life | One life | in oysters [A] |
| Time bubble | Adds time, Time Attack only | [B] |

Timed effects start at 8 s, Feeding Fury at 6 s, stun at 4 s. [T]

**Mermaid.** Finish a stage without losing a life and a mermaid swims through, dropping starfish bubbles to collect. [A] She does not appear in Time Attack. [B]

## 7. Hazards

| Hazard | Behaviour | First stage |
|---|---|---|
| Barracuda | Fast hunter, lethal. A warning sign shows at the screen edge it will enter from | 6 [B] |
| Jellyfish | Stuns on contact; you can be eaten while stunned. Also stuns other fish, sharks included | 7 [B] |
| Pufferfish | Safe to eat deflated. Inflated, it knocks you back and costs points. Safe when stunned | 10 [B] |
| Naval mine | Explodes on contact and kills. Also kills or blocks a predator chasing you | 14 [B] |
| Poison (green) minnow | Reverses your controls until you click it off | 15 [A effect, B stage] |
| Marlin | Persistent chaser with a warning sign. Can be lured into mines | 31 [B] |
| Sharks, orcas | Lethal at most sizes. Orcas are enemies until you become one | [B] |
| Depth charge | Sinks from above and explodes | [A exists, T details] |
| Squid | Squirts ink that hides part of the view | [B exists, T details] |

Every hazard **must** give a readable cue before it can kill: a sign, a silhouette, a sound or a visible fuse.

## 8. Chapters

| Chapter | Stages | You play | Character |
|---|---|---|---|
| 1 | 1 to 8 | Angelfish | Small, no suck [A] |
| 2 | 9 to 16 | Lionfish | Faster; first with suck [A] |
| 3 | 17 to 24 | Anglerfish | Slow, big bite, relies on suck [B] |
| 4 | 25 to 32 | John Dory | Fast and well-rounded [B] |
| 5 | 33 to 40 | Orca | The top predator, able to face the Shark King [A] |

Each stage introduces at most one new thing, then later stages combine them. That teaching order is part of the design, so keep it. Stage contents below are from a fan guide [B]. Bonus stages are timed [B] and a death in one does not cost a life [A].

| # | Focus | | # | Focus |
|---|---|---|---|---|
| 1 | Movement and eat-smaller | | 21 | Tail bites on large predators |
| 2 | **Bonus.** Frenzy meter, minnows, no predators | | 22 | Surgeonfish migration |
| 3 | Starfish bubbles; lionfish hunts you | | 23 | Shield; heavy reef traffic |
| 4 | Dash; pearls in oysters | | 24 | **Bonus.** Poison minnows and barracuda |
| 5 | School bonus | | 25 | John Dory introduced; shark on top |
| 6 | Barracuda and tail bite | | 26 | Poison minnows with tuna hunting |
| 7 | Jellyfish; golden minnow | | 27 | Flash bomb sets off mines |
| 8 | **Bonus.** Multipliers in a jellyfish swarm | | 28 | **Bonus.** 25 pufferfish and flash bombs |
| 9 | Lionfish and suck | | 29 | Tuna schools as prey |
| 10 | Pufferfish | | 30 | Mines above, jellyfish below |
| 11 | Flash bomb | | 31 | Marlin; lure into mines |
| 12 | Speed boost; fast angelfish schools | | 32 | **Bonus.** Oysters and pufferfish |
| 13 | **Bonus.** Speed boost with dash | | 33 | Orca introduced; open space |
| 14 | Mines | | 34 | Large fish; exploiting stuns |
| 15 | Poison minnows | | 35 | Poison spill; large predators |
| 16 | **Bonus.** Mines and poison together | | 36 | **Bonus.** Barracuda as prey, Feeding Fury |
| 17 | Anglerfish; Feeding Fury | | 37 | Many sharks, mines for cover |
| 18 | Black pearls; fast-closing oysters | | 38 | The most dangerous sharks |
| 19 | Suck near schools; mines | | 39 | **Bonus.** 40 starfish bubbles in a minefield |
| 20 | **Bonus.** Oyster run with speed boost | | 40 | **Shark King** |

**Stage 40.** The Shark King, a great white, charges the player. Repeated tail bites wear him down until he can be eaten. Jellyfish stun him and shield bubbles protect you. [B] Start at eight bites. [T] Beating him shows a congratulations screen with the score. [B]

Between stages, show one short true fact about a fish. [B] Check each fact against a source before committing it.

## 9. Modes

- **Normal.** Limited lives, no clock except in bonus stages. Progress saves after every cleared stage. [A]
- **Time Attack.** Unlimited lives, a countdown clock, unused time carries to the next stage, no saving, starts at stage 1. The run ends when time runs out. [A]

## 10. Screen

- HUD, kept as sparse as the original: growth chart at the upper left showing the stage's food chain with edible species lit [A], plus frenzy meter, score and lives [T for position]. Time Attack adds the clock.
- Help bubbles showing what you can eat appear at stage start and on growth, with a toggle in settings. [A]
- Every message in the HUD is DOM (`src/ui`). Bubbles, warning signs and score pops live in the scene.
- Sound matters as much as the picture: a distinct chomp for each size, rising pitch while the frenzy meter climbs, and upbeat music. [A for chomps and upbeat music, T for pitch]

## 11. Making realistic graphics playable

The original was flat and bright, so everything was readable. Photoreal water hides things. Readability wins every conflict.

- **All gameplay happens on one plane** (`z = 0`), seen by a perspective camera looking straight at it. Collision is 2D. Depth is scenery: reef in front and behind, distant schools, light shafts.
- The playfield is wider than the view, and the camera follows horizontally with soft limits at the edges. Start at two views wide, one view tall. [T]
- Fog, light shafts, depth of field and caustics **must not** reduce contrast on the gameplay plane. Depth of field, if used, keeps the whole plane sharp. Background fish are dimmer, hazier and never the same species as current prey.
- Species must be identifiable by silhouette alone at their smallest on-screen size. Minimum on-screen length for anything edible or dangerous: 24 px at 1080p. [T]
- Animals are photoreal in material and shape, but on-screen sizes are chosen for play. A real minnow beside a real orca would be invisible.
- Real animals have no cartoon faces here. Show intent with body language: an open mouth and a faster tail beat before a lunge.
- Bubbles, pearls and warning signs may glow slightly. Fish may not, except the poison minnow's sickly green.
- No gore. Eaten fish vanish into the mouth with bubbles and a few scales.

## 12. Implementation notes

- Rules live in `src/sim` with no three.js imports: state in, inputs in, new state and events out, on the fixed timestep with the seeded generator (AGENTS.md section 7).
- Stages are data. One typed file per stage: playfield, species with spawn rate and cap, hazards, pickups, growth thresholds, time limit, completion rule. No stage-specific code except the Shark King.
- Every number tagged [T] lives in one `src/sim/tuning.ts`, commented with its section here.
- The player is its own mesh. Every other species is one instanced draw, with bite, stun and poison as per-instance attributes.
- Names, stage titles and fish facts live in one `src/content/strings.ts`.
- **Never** copy or extract art, audio, music, text, logos or character names from the original. The rules of play are the reference; every asset is made for this project or licensed, and listed in `ASSETS.md`. Use the species name ("Angelfish") until the owner picks names.

Unit tests required in `src/sim`: edible or too big at each size, growth thresholds, 2x, 3x and 6x scoring, frenzy drain, extra-life thresholds, death and restart, poison reversal and its removal, bonus-stage deaths costing nothing, Time Attack carry-over, and a check that every stage file can be completed (enough food exists to finish it).

## 13. Build order

Each step is playable before the next begins.

1. **Grey-box stage 1.** Pointer movement, eating, growing, dying, winning, with placeholder shapes. Do not start on water effects until this is fun.
2. **Stages 1 to 3 with real rendering.** Final water, light, angelfish, minnow and one predator. This is the look-and-feel checkpoint: stop and show the owner.
3. **Chapter 1 complete.** Dash, oysters, schools, barracuda, jellyfish, golden minnow, mermaid, HUD, sound, saving.
4. **Chapters 2 to 5,** one at a time.
5. **Shark King, Time Attack, Food Bank scenes.**

## 14. Sources

Read on 2026-12-24.

- Republished game instructions (controls, lives, multipliers, modes, Food Bank): http://latihan-2.blogspot.com/2008/06/feeding-frenzy-game.html
- Achievement guide (multipliers, extra lives, Time Attack): https://www.xboxachievements.com/game/feeding-frenzy/guide/
- Fan guide and stage list, Xbox 360 version: https://hinamizawa.ai/feedingfrenzy/ and https://hinamizawa.ai/feedingfrenzy/stages/
- Overview: https://en.wikipedia.org/wiki/Feeding_Frenzy_(video_game) and https://www.giantbomb.com/games/3030-18440/
- Enemies, boss, mermaid: https://tvtropes.org/pmwiki/pmwiki.php/VideoGame/FeedingFrenzy
- PC review (mouse controls, hazards, fish facts): https://www.download-free-games.com/arcade_game_download/feeding_frenzy.htm

Where they conflict, this file follows the republished instructions. One example: Giant Bomb says every stage has a time limit, while the instructions say Normal mode has none.
