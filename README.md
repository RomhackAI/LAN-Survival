# ⛏️ WebSurvival

A **Minecraft-style survival game that runs entirely in your browser** — no engine, no build
step, no assets to download. Every texture and sound is generated procedurally in JavaScript
at startup; the voxel world streams in infinite chunks around you.

It grew out of the old Godot *LAN Survival* project (see git history): same survival spirit,
now a real first-person voxel game with villages, weather and trading.

![A village in the snowy taiga](docs/screenshot_village.png)
![Trading with a farmer](docs/screenshot_trading.png)
![First person view](docs/screenshot_day.png)
![Bird's eye view](docs/screenshot_birdseye.png)
![Night with torches](docs/screenshot_night.png)
![Inventory & crafting](docs/screenshot_inventory.png)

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

## Controls

| Key | Action |
|---|---|
| **W A S D** | Move |
| **Mouse** | Look (click the game to capture the pointer) |
| **Space** | Jump / swim up (double-tap: toggle fly in creative) |
| **Shift** | Sneak (won't fall off edges) / fly down |
| **R** | Sprint (hold) |
| **Left mouse** | Dig (hold) / attack |
| **Right mouse** | Place block / use (doors, chests, eat, bow, buckets…) — hold to eat or draw a bow |
| **Middle mouse** | Pick block (creative) |
| **1–9** / wheel | Hotbar |
| **E / I** | Inventory + 2×2 crafting + armor slots (in creative: the full item palette) |
| **Q** | Drop one item |
| **Right-click a villager** | Trade |
| **F** | Camera: first-person → over-the-shoulder → bird's-eye orbit |
| **M** | Minimap |
| **F3** | Debug overlay |
| **Esc** | Pause (world autosaves) |

## Everything in the game

**World** — seeded, infinite, chunk-streamed terrain (16×16×80); biomes: plains, forest,
desert, snowy taiga, mountains, oceans & beaches; winding cave systems + pockets; coal,
copper, iron, gold, lapis, redstone, emerald and diamond ores by depth; bedrock; lakes,
rivers, sugar cane, pumpkins, melons, flowers, tall grass, cactus, clay; oak & pine trees;
underground **dungeons** with loot chests and zombie spawners. Chunks stream seamlessly
as you explore (unmeshable chunks are re-queued, never dropped) and physics pauses
rather than letting you fall through terrain that hasn't generated yet.

**Blocks** — ~65 types: grass/dirt/stone/cobble/sand/gravel/sandstone/clay/terracotta, logs,
leaves, planks, bookshelves, glass & panes, bricks, stone bricks, mossy & cracked variants,
snow, ice, obsidian, 16 wool colors, storage blocks (iron/gold/diamond/emerald/coal/lapis),
ores, torches, lanterns, glowstone, campfires, TNT, spawners, crafting table, furnace,
smoker, blast furnace, chest, barrel, doors, trapdoors, ladders, fences, slabs, stairs,
farmland, wheat (4 growth stages), beds, saplings, mushrooms, sugar cane, cactus,
pumpkins, melons.

**Mining & building** — hold-to-dig with crack overlay, per-block hardness, tool speed
classes (pickaxe/axe/shovel/hoe/shears/sword), 5 tool tiers, tool **tier gating**
(stone needs a pickaxe, diamond needs iron, obsidian needs diamond), tool **durability**,
item drops that pop out and magnet to you, block placement with support rules
(torches pop off, sand & gravel fall), Minecraft-style **smooth lighting + ambient
occlusion**, full sky/torch light propagation (torches & caves actually work).

**Crafting & smelting** — 2×2 pocket grid + 3×3 crafting table, shaped **and** shapeless
recipes (120+), furnaces/smokers/blast furnaces with fuel & progress (coal smelts 8),
double chests (54 slots), barrels, dyed wool (16 dyes with combinations), paper → books →
bookshelves, bread/cookies/pies/soups/golden apples, armor in 4 tiers, TNT, bows & arrows,
buckets (water & milk), fishing rod, compass, clock, leads, name tags.

**Mobs** — pigs, cows (milkable), sheep (shearable, regrow wool), chickens (lay eggs,
slow-fall), rabbits, wolves (**tame with bones** — they follow, sit and fight for you),
bats in caves, zombies, skeletons (**shoot arrows, keep their distance**), spiders
(neutral in daylight), creepers (hiss, flash, boom), slimes (split when killed),
**endermen** (aggro when you look at their eyes, teleport around you in a puff of
particles, drop ender pearls — throw one to teleport where it lands) and **squids**
that swim in the oceans and drop ink sacs. Passive mobs roam by day; hostiles spawn in
darkness and **burn at dawn**. Everyone drops loot, takes knockback, flashes red, and
walks with animated legs.

**Villages** — generated in plains, deserts, forests and snowy taiga: 4–8 houses with
pitched roofs, glass windows, doors and furnished interiors (bed, crafting table, torch,
profession gear, a loot chest), a central well, a fenced wheat farm with a water channel,
gravel paths, lamp posts and level terraces, so no door ever opens into a hillside. Each
house gets its own ground level, so villages step naturally down a slope. **Villagers**
of four professions (farmer, librarian, blacksmith, butcher) live there, wander around
their home and flee from monsters — and **trade**: right-click one to sell crops and
goods for emeralds and spend emeralds on bread, tools, armor and books. New worlds
start beside a village.

![A villager outside their house](docs/screenshot_village_house.png)
![Inside a house](docs/screenshot_village_interior.png)

**Survival** — hearts, hunger + saturation, air bubbles, regen when fed, starvation,
fall damage, drowning, suffocation, cactus & campfire damage, food poisoning, poison &
regen effects, death screen with item dropping and respawn, beds set your spawn and skip
the night (if no monsters are near).

**World interaction** — crops grow on farmland in light, saplings become trees, grass
spreads, leaves decay away from logs, sugar cane & cactus grow, water flows from buckets
and broken dams, sand & gravel visibly fall, TNT chains explode. **Day/night** cycle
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
edits, block entities, inventory, time, day, spawn) — multiple named worlds on the title
screen.

**Tech** — vanilla JS + Three.js (vendored), custom chunk mesher with per-vertex AO,
BFS light engine + a dynamic held-light in the terrain shader, gradient sky dome shader,
DDA raycasting, swept-AABB voxel physics, MSAA antialiasing with mipmapped anisotropic
textures, biome-tinted grass and leaves, wind sway on plants, ambient flame and smoke
particles, procedural 16×16 pixel-art texture atlas, procedural WebAudio sound effects.
~60 FPS at 6-chunk render distance.

## Project layout

```
LAN-Survival/
├── index.html              the game (loads the scripts below in order)
├── css/style.css           HUD, inventory & menu styling
├── js/
│   ├── three.min.js        vendored Three.js r159 (no CDN, works offline)
│   ├── rng.js              seeded PRNG + value noise / FBM / ridged noise
│   ├── blocks.js           block registry (~65 blocks: shapes, hardness, drops, light)
│   ├── textures.js         procedural texture atlas, item icons, crack stages, sky
│   ├── items.js            item registry (~150 items: tools, armor, food, materials)
│   ├── worldgen.js         biomes, terrain, caves, ores, trees, dungeons
│   ├── world.js            chunks, sky+block light BFS, edits, block entities,
│   │                       raycast, swept-AABB physics, furnace/crop/water ticking
│   ├── mesher.js           chunk meshing (face culling, AO, custom shapes) + shaders
│   ├── crafting.js         recipes (shaped/shapeless), smelting, inventory model
│   ├── player.js           FPV controller + survival stats
│   ├── mobs.js             mob models (boxy), AI, spawning, taming; villagers + trades
│   ├── drops.js            item entities (pop, bob, magnet)
│   ├── projectiles.js      arrows, snowballs, eggs, TNT, fishing bobber
│   ├── effects.js          particles, explosions
│   ├── daynight.js         sky, sun/moon/stars, clouds, fog
│   ├── sfx.js              procedural WebAudio sounds
│   ├── save.js             IndexedDB world persistence
│   ├── ui.js               HUD + every screen (inventory, crafting, furnace, chest,
│   │                       creative, sign, pause, death, title, settings)
│   └── main.js             game loop, input, mining/placing logic, cameras
├── tools/
│   ├── serve.sh            local dev server (python3 http.server)
│   ├── build_single.py     single-file websurvival.html build
│   ├── publish_website.sh  copy game → public/ for the Cloudflare Worker
│   ├── smoke_test.py       headless-Firefox integration test (real browser)
│   └── village_test.py      villages: plans, blocks, doors, paths, villagers, trading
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

# villages in depth: generation across many regions, every planned block in the world,
# walkable doorways, paths, lamp posts, villagers of every profession, trading
python3 tools/village_test.py [--seed=777]

# syntax check everything
for f in js/*.js; do node --check $f; done
```

## Ideas for the next steps

Still on the wish list: potions & brewing, enchanting, boats, minecarts, hoppers, cats
and iron golems for the villages, zombie sieges at night — and the big one:
**browser multiplayer**
reusing the WebSocket relay, room codes and lobby registry that this repo's
`tools/website_server.py` and `worker.js`/`lobby.js` already provide.
