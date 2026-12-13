# ⛏️ WebSurvival

A **Minecraft-style survival game that runs entirely in your browser** — no engine, no build
step, no assets to download. Every texture and sound is generated procedurally in JavaScript
at startup; the voxel world streams in infinite chunks around you.

It grew out of the old Godot *LAN Survival* project (see git history): same survival spirit,
now a real first-person voxel game with villages, structures to discover, weather and trading.

![A village on the plains: cottages and taller houses, porches, gardens, the well - and the iron golem](docs/screenshot_village.png)
![Trading with the butcher](docs/screenshot_trading.png)
![A desert pyramid](docs/screenshot_pyramid.png)
![The end portal room of a stronghold](docs/screenshot_stronghold.png)
![First person view](docs/screenshot_day.png)
![Bird's eye view](docs/screenshot_birdseye.png)
![Night with torches](docs/screenshot_night.png)
![Inventory and crafting, with the recipe book](docs/screenshot_recipebook.png)
![A large chest](docs/screenshot_chest.png)
![Advancements: your goals, and which one is next](docs/screenshot_advancements.png)
![The compass strip, the coordinates and the current goal](docs/screenshot_hud.png)

## Quick start

**Play right now, zero install:**

```bash
tools/serve.sh          # then open http://localhost:8000
```

or build **one self-contained HTML file** (works from a double-click, no server at all):

```bash
python3 tools/build_single.py    # → websurvival.html (~1 MB)
```

Then: *Create New World* → punch trees → craft tools → dig down → don't die.

A new world starts at dawn, beside a village, with a line at the top left telling you
what to do first (*Getting Wood*…), a **recipe book** in your inventory that shows what you
can already make, and a **compass** so you can always find your way home. Stuck, or want
it easier or harder? Pick **Peaceful, Easy, Normal or Hard** on the title screen, or change
it later in the pause menu.

## Controls

| Key | Action |
|---|---|
| **W A S D** | Move |
| **Mouse** | Look (click the game to capture the pointer) |
| **Space** | Jump / swim up (double-tap: toggle fly in creative) — a press just before landing or just after an edge still counts. In water or lava a jump still jumps: stand in the shallows, or push against the bank at the surface and you leap out — over ice, a raised rim or a pool of lava |
| **Shift** | Sneak (won't fall off edges) / fly down |
| **R** or **W W** | Sprint (hold R, or double-tap W) |
| **Left mouse** | Dig (hold) / attack |
| **Right mouse** | Place a block (hold to keep placing) / use (doors, chests, eat, bow, buckets…) — hold to eat or draw a bow |
| **Middle mouse** | Pick block (creative) |
| **1–9** / wheel | Hotbar |
| **E / I** | Inventory + 2×2 crafting + the recipe book + armor slots (in creative: the full item palette) |
| **Shift-click** | Move a stack quickly (chest ↔ inventory, hotbar ↔ inventory, wear a piece of armor); in the recipe book: craft as many as you can |
| **1–9** (mouse over a slot) | Swap that slot with the hotbar slot of that number |
| **Double-click** (mouse over a slot) | Gather every stack of that item onto the cursor |
| **Q / Ctrl+Q** (mouse over a slot) | Drop one of it / the whole stack |
| **Q** | Drop one item |
| **B** | Drop a waypoint where you stand (press again there to clear it) |
| **L** | Advancements and goals |
| **Right-click a villager** | Trade |
| **Right-click** (holding an eye of ender) | Throw it — it flies toward the nearest stronghold |
| **Right-click an end portal frame** (holding an eye of ender) | Set the eye; twelve open the portal |
| **F** | Camera: first-person → over-the-shoulder → bird's-eye orbit |
| **M** | Minimap |
| **F3** | Debug overlay |
| **Esc** | Pause (world autosaves) — *How to play*, advancements and settings are one step away |

Slabs and stairs are climbed by walking, without jumping. *Controls* on the title screen and
*How to play* in the pause menu show all of this in the game, with a short guide to the
first day.

## Everything in the game

**World** — seeded, infinite, chunk-streamed terrain (16×16×80); biomes: plains, forest,
desert, snowy taiga, mountains, oceans & beaches; winding cave systems + pockets; coal,
copper, iron, gold, lapis, redstone, emerald and diamond ores by depth; a **deepslate
layer** at the bottom of the world (below y≈15 stone gives way to deepslate, with lenses of
tuff and deepslate variants of every ore — harder to mine); **lava**
flooding the deepest caves; bedrock; lakes, rivers, sugar cane, pumpkins, melons, flowers,
tall grass, cactus, clay; oak & pine trees; underground **dungeons** with loot chests and
zombie, skeleton or spider spawners. Chunks stream seamlessly
as you explore (unmeshable chunks are re-queued, never dropped) and physics pauses
rather than letting you fall through terrain that hasn't generated yet.

**Blocks** — ~155 types: grass/dirt/stone/cobble/sand/gravel/sandstone (cut, chiseled,
smooth)/clay/terracotta (orange, blue), the **deepslate family** (deepslate, cobbled,
polished, bricks, tiles, chiseled, reinforced) and **tuff** (polished, bricks), each with
slabs and stairs, logs, leaves, planks, bookshelves, glass & panes, bricks, stone bricks,
mossy & cracked variants, snow, ice, obsidian, **crying obsidian, netherrack, magma, lava**,
16 wool colors, storage blocks (iron/gold/diamond/emerald/coal/lapis), ores, torches,
lanterns, glowstone, campfires, TNT, spawners, crafting table, furnace, smoker, blast
furnace, chest, barrel, doors, trapdoors, ladders, fences, **iron bars**, slabs, stairs,
**pressure plates**, **cobwebs**, carpet, farmland, wheat (4 growth stages), beds, saplings,
mushrooms, sugar cane, cactus, pumpkins, melons, end portal frames.

Every block is painted at startup, and the patterns are **seamless** - they run from one block
into the next without a visible seam: mosaic cobblestone and gravel, layered sandstone, planks
with a wandering grain, bark in ridged strips, mineral **ores as faceted clusters** lit from one
side, and bevelled blocks of metal. Torches carry their flame up the stick and across the top.

**Mining & building** — hold-to-dig with crack overlay, per-block hardness, tool speed
classes (pickaxe/axe/shovel/hoe/shears/sword), 5 tool tiers, tool **tier gating**
(stone and deepslate need a pickaxe, iron needs stone, diamond and gold need iron, obsidian
needs diamond — and without it, nothing drops), tool **durability**,
item drops that pop out and magnet to you, block placement with support rules
(torches pop off, sand & gravel fall), Minecraft-style **smooth lighting + ambient
occlusion**, full sky/torch light propagation (torches & caves actually work). Chunk
meshing and streaming run on a per-frame time budget, so walking into new terrain does not
stutter the view. Nothing solid can appear where you stand: sand settles on your head
rather than in it, lava does not turn to stone around you, trees wait for you to step off
the sapling, and a slab placed in the upper half of a cell is checked against that half.
Should a body still end up inside a block, it is pushed back out the shortest way into open
space - never through the wall, which is how towering up in a one-block shaft once ended in
a cave or in lava.

**Inventory, crafting and chests** — every container screen is built from labelled trays
(Armor, Crafting, Chest, Inventory) with the selected hotbar slot marked, a hover highlight
on each slot, outlines of the pieces that go in the empty armor slots, and a drawn arrow
from the grid to its result. Tooltips stay on the window and tell you what an ore or food
smelts into and how much fuel something is. A **Sort** button stacks up and orders the
inventory or the chest; chests add **Take all** and **Store all** and say how full they are;
a **Return** button empties the crafting grid. The furnace's flame and progress bar move
while it is open.

**Recipe book** — the inventory and the crafting table open with a book beside the grid
that lists all 160+ recipes (and what the furnace turns into what), searchable and sorted
into blocks, tools, combat, food and misc. Whatever you already have the ingredients for is
lit up; the rest is dim, and recipes that need the 3×3 grid say so. Click one to lay it
out in the grid; shift-click to craft as many as you can straight into your inventory.

**A gentle start** — new worlds begin at dawn beside a village, with animals nearby. The
top left of the screen names your current goal; **33 advancements** in three tabs (Getting
Started, Survival, Exploration) run from *Getting Wood* through *DIAMONDS!* and *The End?*
to trading, taming a wolf, breeding animals, raising an iron golem and discovering every structure. Each one arrives with a toast,
**L** lists them all and marks what is next, and goals picked up out of order (chest loot!)
never leave a stale hint behind.

**Crafting & smelting** — 2×2 pocket grid + 3×3 crafting table, shaped **and** shapeless
recipes (160+), furnaces/smokers/blast furnaces with fuel & progress (coal smelts 8, a
bucket of lava 100 and leaves the empty bucket),
double chests (54 slots), barrels, dyed wool (16 dyes with combinations), paper → books →
bookshelves, bread/cookies/pies/soups/golden apples, armor in 4 tiers, TNT, bows & arrows,
buckets (water, milk & lava), fishing rod, compass, clock, leads, name tags, eyes of
ender.

**Mobs** — pigs, cows (milkable), sheep (shearable, regrow wool), chickens (lay eggs,
slow-fall), rabbits, wolves (**tame with bones** — they follow, sit and fight for you),
bats in caves, zombies, skeletons (**shoot arrows, keep their distance**), spiders
(neutral in daylight), creepers (hiss, flash, boom), slimes (split when killed),
**endermen** (aggro when you look at their eyes, teleport around you in a puff of
particles, drop ender pearls — throw one to teleport where it lands) and **squids**
that swim in the oceans and drop ink sacs; **cave spiders** in the mineshafts (small,
poisonous, at home in cobwebs) and **pillagers** — grey-coated archers with crossbows
who guard their outpost and shoot villagers on sight. Passive mobs roam by day; hostiles spawn in
darkness and **burn at dawn**. Everyone drops loot, takes knockback, flashes red, and
walks with animated legs - and everyone is dressed in a **painted skin** (eyes, snouts,
markings, wool, rust), each face shaded by its direction. So is your own character, in the
third-person views.

**Iron golems** patrol the villages. A monster that strays within reach is hurled into the
air; a player who hurts a villager in a golem's sight is chased off for twenty seconds
(creative players are left alone). Build one yourself: four blocks of iron in a T, with a
**pumpkin** on top - the pumpkin goes on last.

Animals can be **bred**: feed two of a kind their favourite food (wheat for cows and sheep,
carrots, potatoes or beetroot for pigs, seeds for chickens, carrots or berries for rabbits,
meat for wolves) and they run to each other; a baby is born between them and grows up in
four minutes. A villager or animal you hit runs *away* from you - and the golems take a dim
view of villagers being hit.

**Villages** — generated in plains, deserts, forests and snowy taiga: 4–8 houses - low
cottages and, where there is room, **taller houses with a loft up a ladder** - with pitched
roofs, glass windows, doors under **porches** and furnished interiors (bed, crafting table,
torch, profession gear, a loot chest, a chimney above the smith's forge), a central well, a
fenced wheat farm with a water channel, an **animal pen**, flower beds and bushes, gravel
paths, lamp posts and level terraces, so no door ever opens into a hillside or a
dip, and each doorstep continues into its gravel walkway. Each house gets its own ground
level, so villages step naturally down a slope. **Villagers**
of four professions (farmer, librarian, blacksmith, butcher) live there, wander around
their home and flee from monsters - and from anyone who hits them - and **trade**: right-click one to sell crops and
goods for emeralds and spend emeralds on bread, tools, armor and books. New worlds
start beside a village.

![A villager outside their house](docs/screenshot_village_house.png)
![Up in the loft of a tall house](docs/screenshot_village_interior.png)

**Structures to discover** — seven more generated structures, each announced the first
time you walk up to it. Fence posts and iron bars join up into a continuous barrier, so a
fence line keeps animals in and the outposts' cages keep their captive:

- **Desert pyramids** — stepped sandstone with a terracotta band; a ladder shaft leads to a
  treasure room of chests around a pressure plate. *Do not step on the plate*: eighteen
  blocks of TNT wait right under it, and they go off in a chain.
- **Pillager outposts** — a wooden watchtower with a lookout's chest on its deck, a white
  canopy and iron cages (one still holds a villager you can free - break the bars to let
  them out), patrolled by pillagers.
- **Igloos** — snow-block domes with a bed, a furnace and a carpet. Half of them hide a
  trapdoor under that carpet: a ladder down to a basement laboratory and a villager held
  behind iron bars.
- **Ruined portals** — half-sunk obsidian frames, some of it weeping, on scorched
  netherrack with magma, pools of lava, gold blocks and a chest.
- **Desert wells**, **abandoned mineshafts** — plank-beamed corridors on fence posts with
  cobwebs, torches and chests, and a web-choked nest around a cave spider spawner — and
  **strongholds**: winding mazes of weathered stone bricks with storage rooms, fountains,
  a two-storey library and the **end portal room**, its twelve frames on an island in a
  lake of lava. Craft an **eye of ender** (ender pearl + gunpowder) and throw it: it flies
  toward the nearest stronghold. Fill all twelve frames and the portal opens — step in and
  it carries you home.

![A gallery in the deepslate layer, opening onto a lava lake](docs/screenshot_deepslate.png)
![A pillager outpost](docs/screenshot_outpost.png)
![An igloo in the snowy taiga](docs/screenshot_igloo.png)
![A ruined portal at dusk](docs/screenshot_ruined_portal.png)
![An abandoned mineshaft](docs/screenshot_mineshaft.png)

**Survival** — hearts, hunger + saturation, air bubbles, regen when fed, starvation,
fall damage, drowning, suffocation, cactus, campfire & magma damage, **lava** (it sets you
on fire, and you keep burning until you reach water), cobwebs that hold you, food
poisoning, poison & regen effects, death screen with item dropping and a respawn that
leaves the fire and the fall behind, beds set your spawn and skip the night (if no monsters
are near).

**Difficulty** — *Peaceful* (no monsters at all, wounds close and hunger refills on their
own), *Easy* (fewer, weaker monsters; starving can never take you below five hearts),
*Normal* and *Hard* (more monsters that hit harder; starving kills). Chosen when a world
is created, changeable at any time in the settings, and saved with the world.

**Finding your way** — a **compass strip** at the top of the screen shows the directions
around you and the distance to your home (⌂, where you respawn), to a **waypoint** you drop
with **B** (◆) and, when you die, to the place your things fell (✖ — also drawn on the
minimap, and named on the death screen). The coordinates sit under the compass; the
compass, the coordinates and the goal hints can each be switched off in the settings.

**World interaction** — crops grow on farmland in light, saplings become trees, grass
spreads, leaves decay away from logs, sugar cane & cactus grow, water flows from buckets
and broken dams and lava flows slowly after it — wherever they meet, the lava turns to
obsidian or cobblestone (a cobblestone generator works), sand & gravel visibly fall, TNT
chains explode, a pressure plate sets off the TNT under it, and anything dropped in lava
burns up. **Day/night** cycle
(20 min, the sun actually travels) with a gradient sky dome, dawn/dusk glow around the
sun, sun & moon halos, a milky-way band of stars, two layers of drifting clouds — and
monsters when it's dark. **Weather** rolls in on its own: rain that stops under roofs,
snow in cold biomes, thunderstorms with lightning and delayed thunder, and a darkened
sky while it lasts.

![Waiting out the rain under the well](docs/screenshot_rain.png)
![Night, lit by a held torch](docs/screenshot_night_torch.png) Holding a torch or lantern lights the world around you (a shader
point light), so caving works without placing torches everywhere. A Day-N clock sits in
the HUD corner, and **M** toggles a minimap.

**Modes & persistence** — survival and creative (fly, instant break, searchable item
palette with every block and item in the game). **F** cycles three cameras: first-person,
an over-the-shoulder third-person view with a collision-checked camera and an animated
player model, and a bird's-eye orbit. Worlds **save to IndexedDB** automatically (block
edits, block entities, inventory, time, day, spawn, difficulty, advancements, your waypoint
and the death marker) — multiple named worlds on the title screen, each listed with its
mode and difficulty, and back among the animals the moment it loads.

**Tech** — vanilla JS + Three.js (vendored), custom chunk mesher with per-vertex AO,
BFS light engine + a dynamic held-light in the terrain shader, DDA raycasting, swept-AABB
voxel physics, MSAA antialiasing with mipmapped anisotropic textures, procedural WebAudio
sound effects. ~60 FPS at 6-chunk render distance.

**The look is generated too** — nothing is downloaded: every tile, icon and skin is painted
in JavaScript when the page opens (155 block tiles of 16×16 px in about 15 ms, all 282 item
icons of 32×32 px in about 40 ms).
- *Sky and light* — a painted dome: a glow round the sun, the Earth's shadow at dusk, a moon
with craters, stars and a Milky Way, two decks of drifting clouds that thicken into
weather, lightning that lights the whole scene, fog in the colour of the hour. The light on
the ground turns with the sun while faces keep their classic shade; torches, lava and
lanterns burn warm. Water is shaded, not tinted (ripples, a reflected sky, sun sparkles, a
foamy waterline, light nets on the bed), lava heaves between dark crust and hot hearts, and
rain darkens and polishes whatever the sky reaches.
- *Blocks* — one painter's system for the whole atlas: rounded cobblestones with one-pixel
joints, bark in ridged strips, log ends with rings, planks with joints and nails, leaves as
lit clumps, ores with a habit per mineral, bevelled bricks and gem-cut metal blocks.
- *Items* — icons drawn from one kit: a 2 px outline, a material ramp, bevelled tool heads
with a glint on the edge, armour with rivets, block items as little cubes.
- *Creatures* — all 18 species built from skinned parts with idle, walk, run, attack, hurt
and death poses; villagers in the robe of their trade. The player model is repainted, and
the first-person hand is a sleeve, a forearm and a fist that closes over what it holds.
- *Interface* — one brass-on-ink design across the HUD and every screen: compass bar,
goal card, hotbar, tooltips, containers, the recipe book, the advancements screen and the
title screen.

## Project layout

```
LAN-Survival/
├── index.html              the game (loads the scripts below in order)
├── css/style.css           design tokens, the HUD, every screen, the title screen
├── js/
│   ├── three.min.js        vendored Three.js r159 (no CDN, works offline)
│   ├── rng.js              seeded PRNG + value noise / FBM / ridged noise
│   ├── blocks.js           block registry (~155 blocks: shapes, hardness, drops, light)
│   ├── textures.js         procedural texture atlas (the painter's kit + every block tile), crack stages
│   ├── items.js            item registry (~280 items) + every item icon, painted from one icon kit
│   ├── worldgen.js         biomes, terrain, caves, the deepslate layer, ores, trees, dungeons, villages
│   ├── structures.js       generated structures: pyramids, igloos, outposts, ruined portals,
│   │                       mineshafts, strongholds (planned per region, applied per chunk)
│   ├── world.js            chunks, sky+block light BFS, edits, block entities,
│   │                       raycast, swept-AABB physics, furnace/crop/fluid/plate ticking
│   ├── mesher.js           chunk meshing (face culling, AO, custom shapes) + the terrain,
│   │                       water and lava shaders
│   ├── crafting.js         recipes (shaped/shapeless), smelting, inventory model
│   ├── player.js           FPV controller + survival stats
│   ├── mobs.js             mobs in painted skins (18 species, each part a skinned box), AI, spawning,
│   │                       taming; villagers, pillagers, cave spiders
│   ├── drops.js            item entities (pop, bob, magnet)
│   ├── projectiles.js      arrows, snowballs, eggs, eyes of ender, TNT, fishing bobber
│   ├── effects.js          particles (smoke, embers, chips, rain, snow, splashes), explosions
│   ├── daynight.js         sky dome, sun, moon, stars, two cloud decks, lightning, fog; tells
│   │                       the shaders where the light stands and what colour it is
│   ├── sfx.js              procedural WebAudio sounds
│   ├── save.js             IndexedDB world persistence
│   ├── ui.js               HUD + every screen (inventory, crafting, furnace, chest,
│   │                       creative, sign, pause, death, title, settings); paints the title
│   │                       screen's wordmark and hangs the game's own icons round it
│   ├── gameplay.js         difficulty levels, recipe book, advancements, compass & waypoints,
│   │                       the advancements and how-to-play screens
│   └── main.js             game loop, input, mining/placing logic, cameras
├── tools/
│   ├── serve.sh            local dev server (python3 http.server)
│   ├── build_single.py     single-file websurvival.html build
│   ├── publish_website.sh  copy game → public/ for the Cloudflare Worker
│   ├── smoke_test.py       headless-Firefox integration test (real browser)
│   ├── village_test.py      villages: plans, blocks, doors, paths, villagers, trading
│   ├── structure_test.py    deepslate, lava and every structure: traps, guards, eye of ender
│   ├── playability_test.py  controls, recipe book, advancements, compass, difficulty, pacing
│   ├── looks_blocks_test.py, looks_items_test.py, looks_interface_test.py
│   │                       the generated looks: tile order and determinism, every icon, the
│   │                       design tokens and every screen's layout
│   ├── run_suites.sh        all of the above in turn, each on its own port (about half an hour)
│   ├── visual_probe.py      a photo rig: reproducible pictures of the atlas, block walls, terrain,
│   │                       mobs, the player, structures, every screen and the sky
│   └── docs_shots.py        retakes every picture the README shows, from fixed scenes
├── worker.js, wrangler.jsonc, lobby.js   Cloudflare Worker: static hosting + a
│                                         server-browser API reserved for multiplayer
└── public/                 deployable copy (tools/publish_website.sh)
```

## Deploy to the web (optional)

The game is static files, so any static host works. This repo also ships a Cloudflare
Worker that serves it (and keeps the old public-games registry warm for the future
multiplayer phase):

```bash
tools/publish_website.sh      # regenerate public/
npx wrangler deploy           # → https://lan-s.rhack.workers.dev
```

## Development

```bash
# headless integration test: boots the game in Firefox, starts a world, digs,
# crafts, smelts, fights, saves & reloads, checks the creative screen and the village
python3 tools/smoke_test.py

# villages in depth: generation across many regions, every planned block in the world, sound
# vertices for every block shape, a torch drawn with its flame, walkable doorways, paths, lamp
# posts, lofts, porches and the animal pen, villagers of every profession, trading
python3 tools/village_test.py [--seed=777]

# the deepslate layer, lava and all seven structures: every block in place, the pyramid's
# TNT trap, the igloo's sealed cell, outposts' guards and the captive really inside its
# cage, mineshafts, the eye of ender and the end portal (about 4 minutes; it plays through
# in survival mode). Run it with a seed whose world lies west of x = 0 too (777 does).
python3 tools/structure_test.py [--seed=1]

# how it plays: auto-step, jump buffer, coyote time, sprint, hold-to-place, the recipe book,
# advancements, compass / waypoints / death marker, the difficulty levels, the help screens,
# the dawn start, save & reload, every container screen (sorting, bulk transfer, 1-9,
# double-click, Q, tooltips), and a body that never phases through walls: forced embeds,
# falling sand, lava, trees, and thousands of frames of random movement in a tunnel and a
# shaft, village life: fleeing villagers, the iron golem, building one, breeding, mob skins
# and block tiles, and getting out of water and lava with a respawn that leaves the death
# behind (about 2 minutes; add --page=websurvival.html to test the single-file build)
python3 tools/playability_test.py [--seed=4242]

# the generated looks: tile order and determinism, cutouts and the torch layout, every item icon
# painted and cached deterministically, block icons that match their tiles, the design tokens,
# the HUD pieces and that every screen opens with its controls inside the panel
python3 tools/looks_blocks_test.py && python3 tools/looks_items_test.py && python3 tools/looks_interface_test.py

# or all of the above in turn, each on its own port (about half an hour)
WS_TEST_PORT=8970 tools/run_suites.sh            # or name suites: tools/run_suites.sh smoke village

# syntax check everything
for f in js/*.js; do node --check $f; done
```

When the look changes, look at it: `python3 tools/visual_probe.py <part>` boots the game in
headless Firefox and takes reproducible pictures of that part of it (`atlas`, `blocks`,
`terrain`, `mobs`, `player`, `structures`, `ui`, `sky`; into `/tmp/opencode/shots` unless
`--out=` says otherwise), waiting for the chunk meshes to settle first.
`WS_TEST_PORT=8950 python3 tools/docs_shots.py` then retakes every picture this README shows,
from the same fixed scenes every time, straight into `docs/`.

## Ideas for the next steps

Still on the wish list: touch controls for phones and tablets, potions & brewing,
enchanting, boats, minecarts, more structures
(shipwrecks, a woodland mansion, an ancient city with a warden in the deepslate), cats
for the villages, zombie sieges at night — and the big one:
**browser multiplayer**
reusing the WebSocket relay, room codes and lobby registry that this repo's
`tools/website_server.py` and `worker.js`/`lobby.js` already provide.
