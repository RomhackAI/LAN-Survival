# 🌲 LAN Survival

A 2–8 player **3D survival game for your LAN or the internet** (play in a browser from a link), built with **Godot 4.4** and GDScript.
You and your friends wash up on a procedurally generated 3D island. Chop, mine, craft, build a shared
wooden base, cook meat, fill waterskins... and survive the night, when wolves get bold and the dead walk.

![Main menu](docs/screenshot_menu.png)
![Day on the island](docs/screenshot_day_3d.png)
![Night at the base](docs/screenshot_night_base.png)

## Quick start

1. **Open the project** in Godot 4.4 (or newer 4.x): `Project → Import`, choose this folder, press **F5**.
2. Enter a **name**, click **HOST GAME**. The host's LAN address is shown at the bottom of the menu
   (e.g. `192.168.1.50`). The server listens on **port 7777**.
3. Friends on the same network click **JOIN GAME**, type the host's IP and join.
   (If a firewall is active, allow UDP port 7777 on the host.)
4. Play. A full day lasts 12 real minutes; night runs from 20:00 to 06:00.

## Playing with friends

**Anywhere on the internet (one command, one link):**

```bash
tools/host_website_game.sh --tunnel
```
Prints a public link such as `https://words-here.trycloudflare.com/?join=words-here.trycloudflare.com&code=KA4R6`.
Anyone with that link opens it in a browser, types a name and presses **JOIN GAME** — no install, no
certificate warning, no router configuration. The random **room code** in the link keeps strangers out;
desktop players enter the same address + code in their menu. Needs [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/)
(free, no account). A quick-tunnel address changes every time you start it and has no uptime guarantee;
for a permanent address use a named Cloudflare tunnel or classic port forwarding (TCP 7777).

![Playing over the internet in a browser](docs/screenshot_browser_internet.png)

**Permanent website on Cloudflare (optional, set up):** the browser build is also deployed as a Cloudflare
Worker → **https://lan-s.rhack.workers.dev**. Then the website link never changes; only the game address
does, per session:

```bash
tools/host_website_game.sh --tunnel --site=https://lan-s.rhack.workers.dev
# prints: https://lan-s.rhack.workers.dev/?join=wss://words-here.trycloudflare.com&code=AB12X
```

How it works: `wrangler.jsonc` + `worker.js` deploy the `public/` folder (regenerate with
`tools/publish_website.sh` after `tools/export_builds.sh`). The engine file is stored gzipped
(44 MB → 9 MB) because Cloudflare limits assets to 25 MB; `worker.js` serves it with
`Content-Encoding: gzip` (and `encodeBody: "manual"`, or the runtime would compress it twice).
Pushing to GitHub triggers the Cloudflare build (`npx wrangler deploy`), or run that locally.
The game *server* still runs on your PC - Cloudflare only hosts the client.

![The permanent Cloudflare site joined to a game](docs/screenshot_cloudflare_site.png)

On a LAN you have three more ways to get everyone into the same game (they can be mixed freely):

**1. Browser – nobody installs anything (recommended for a LAN party)**

```bash
tools/host_website_game.sh            # dedicated game server + HTTPS website, prints the link
```
Send friends the printed link, e.g. `https://192.168.0.47:8443/?join=192.168.0.47`.
They open it, click through the one-time certificate warning (*Advanced → Proceed*),
type a name and press **JOIN GAME** — the address is pre-filled. You play through the
same link (`https://localhost:8443/?join=localhost`).

Why HTTPS: browsers only start Godot in a *secure context*; `http://<LAN IP>` is not one,
and an https page can only talk `wss://`. `tools/website_server.py` therefore serves TLS
with a self-signed certificate and relays the game's WebSocket on the same port.
(`--tunnel` publishes the game through a Cloudflare quick tunnel instead - see above.)

![Playing in the browser](docs/screenshot_browser.png)

**2. Desktop builds – run a single file**

```bash
tools/export_builds.sh                # Linux / Windows / macOS / website builds -> dist/
```

| File | For | They run it by |
|---|---|---|
| `LAN-Survival.exe` (also zipped) | Windows | double-click (SmartScreen: *More info → Run anyway*) |
| `LAN-Survival-Linux` | Linux | `chmod +x` once, then double-click / run |
| `LAN-Survival-macOS.zip` | macOS | unzip, right-click the app → *Open* |
| `website/` (also zipped) | any browser | `website/serve_website.sh` on the host's PC |

Whoever hosts presses **HOST GAME** and tells the others the LAN IP shown in the menu;
they press **JOIN GAME** and type it (port 7777). Browser players join the same host via
the website link. The host may also protect the game with a room code (`--code=ABC12` on the
command line); joining players type it into the *Room code* field. The export needs the Godot export templates once (*Editor → Manage Export
Templates → Download*).

**3. From the Godot editor** – open the project, F5. *Debug → Customize Run Instances* lets
you test two players on one PC.

## Public or private games

When you press **HOST GAME** the game asks who may join:

| Choice | What happens |
|---|---|
| **PUBLIC** | The game is **listed in everyone's server browser** (the *PUBLIC GAMES* list in the main menu). Players double-click it to join - no address, no code. The desktop app shows LAN games to people on the same network and tunnel games to everyone; the **browser build shows everything**, marking LAN games it cannot reach as *app only* (browsers can only open `wss://`, so a plain LAN game needs the desktop app or the host's website link). |
| **PRIVATE** | Nothing is listed. A **room code** is generated for you; the in-game menu (Esc → *Your game*) shows the code and address with a **Copy invite** button. |

The registry that powers the list is `lobby.js` on the Cloudflare Worker: hosts register
every 15 s and entries expire a minute after the host disappears, so the list is always current.
Private games never contact it. Scripts: `tools/host_website_game.sh --public` (LAN) or
`--tunnel --public` (whole internet).

![Host dialog](docs/screenshot_host_dialog.png)
![Server browser in the browser build](docs/screenshot_server_browser.png)

## Controls

| Key | Action |
|---|---|
| **W A S D** / arrows | Move |
| **E** | Interact: chop, mine, pick berries, open chest, open/close door, cook at a campfire, drink / fill waterskin |
| **Left click** / **Space** | Use the selected hotbar item: tools attack & gather, food/drink/bandages are consumed, placeables are placed |
| **Right click** | Consume the selected item |
| **1 – 8** / mouse wheel | Select hotbar slot |
| **Middle mouse (drag)** | Rotate the camera |
| **+** / **-** | Zoom in / out |
| **Tab** / **I** / **C** | Inventory + crafting panel (drag items, right-click to use) |
| **Enter** / **T** | Chat |
| **Q** | Drop one of the selected item |
| **Esc** | Menu (resume, settings, leave game) |

## Features

| Feature | Details |
|---|---|
| **Multiplayer** | Godot high-level multiplayer over **WebSocket** (TCP 7777) so browsers and desktop builds share one host; up to 8 players; **public games with a server browser** or **private games with room codes**; join by IP, link, tunnel (internet) or from the list; chat; player list; dedicated server mode |
| **Host authoritative** | The host owns inventories, stats, gathering, crafting, building, enemies and the clock. Clients send requests and render broadcasts. |
| **Procedural island** | Noise height-map island with real 3D terrain elevation, beaches, forests, mountains & snow, lakes and rivers, 3 abandoned camps, 3 ruined buildings with loot, a safe spawn camp. Reachable-by-foot guaranteed. Seeded (enter a seed in the menu to replay an island). |
| **3D presentation** | The whole world renders in real 3D: heightmapped terrain, low-poly models for players / creatures / trees / buildings, a day/night sun & sky, shadows, torch and campfire lights, an angled follow camera you can rotate (middle-drag) and zoom. The simulation itself stays 2D underneath, so gameplay and netcode are pixel-stable across peers. |
| **Gathering** | Oak / pine trees (wood, leaves), rocks & boulders (stone), iron deposits (need a pickaxe), berry bushes (regrow after 90 s) |
| **Inventory** | 32 slots (first 8 = hotbar), stacking, drag & drop, drop to ground, tooltips |
| **Crafting** | Wooden axe, stone pickaxe, stone axe, stone sword, iron pickaxe/axe/sword, campfire, wall, door, floor, chest, torch, bandage, waterskin |
| **Building** | Ghost preview (green/red), walls, doors (E to open), floors, torches, campfires, shared chests. Zombies smash walls and doors. |
| **Survival** | Health, hunger (12 min), thirst (9 min), regen when well fed, death + respawn at camp |
| **Enemies** | Wolves (chase, bolder at night), boars (fight back when attacked), zombies (spawn at night in rising numbers, burn at dawn) |
| **Day / night** | Host-synced clock, 3D sun/moon orbit with the lighting to match, player / torch / campfire lights, "Day N" counter |
| **Audio & FX** | Procedurally generated sound effects, 3D hit particles, floating notifications |

## Project layout

```
LAN-Survival/
├── project.godot            Godot 4.4 project (1280x720, input map, autoloads)
├── wrangler.jsonc, worker.js, lobby.js   Cloudflare Worker: website + public-game registry (Durable Object)
├── public/                 browser build as deployed (gzipped engine) - regenerate with tools/publish_website.sh
├── Scenes/
│   ├── Main.tscn            entry point: swaps between menu and world
│   ├── World.tscn           the hidden 2D simulation + World3D presentation + day/night, UI
│   ├── Player.tscn          CharacterBody2D + camera + name tag + light (logic/sim node)
│   ├── Enemy.tscn           wolf / boar / zombie (logic/sim node)
│   ├── WorldObject.tscn     trees, rocks, bushes, decorations, tents, ruin walls (sim node)
│   ├── Building.tscn        wall / door / floor / chest / campfire / torch (sim node)
│   └── ItemDrop.tscn        item lying on the ground (sim node)
├── Scripts/
│   ├── main.gd              game flow + command line helpers
│   ├── multiplayer.gd       autoload Network: WebSocket host/join, room codes, player registry, chat relay
│   ├── world.gd             the host-authoritative simulation + all RPCs (drives the 3D layer)
│   ├── world_gen.gd         procedural island generator (WorldGen) + quantised heightmap
│   ├── world3d.gd           3D presentation: terrain, water, sky/sun, camera, entity mirrors, fx
│   ├── visuals3d.gd         V3: procedural low-poly mesh factory + the shared vertex-colour shader
│   ├── player_visual.gd / enemy_visual.gd / building_visual.gd   3D rigs driven from sim state
│   ├── player.gd            local movement / input, remote interpolation, test bot
│   ├── enemy.gd             AI on the host, puppet on clients
│   ├── world_object.gd, building.gd, item_drop.gd, hp_bar.gd
│   ├── day_night.gd         clock + lighting
│   ├── inventory.gd         Inventory (RefCounted)   crafting.gd  Crafting helpers
│   ├── item_db.gd           autoload Items: item database + recipes
│   ├── settings.gd          autoload Settings: saved options + UI theme
│   ├── sfx.gd               autoload Sfx: positional sound player
│   └── hud.gd, inventory_ui.gd, inventory_slot.gd, recipe_row.gd, main_menu.gd, pause_menu.gd, settings_panel.gd
├── UI/                      MainMenu, HUD, Inventory (+crafting, +chest), InventorySlot, PauseMenu, SettingsPanel
├── Assets/                  all generated pixel art (UI icons, sounds, UI background)
└── tools/
    ├── gen_assets.py          regenerates every PNG / WAV  (python3 tools/gen_assets.py --sheet)
    ├── preview_map.gd         renders a map preview  (godot --headless --path . -s tools/preview_map.gd ++ --seed=4242)
    ├── lan_test.sh            headless 1 host + N clients network test
    ├── export_builds.sh       standalone Linux / Windows / macOS / Web builds -> dist/ (+ HOW_TO_PLAY.txt)
    ├── host_website_game.sh   dedicated game server + website in one command; --tunnel = public link + room code
    ├── publish_website.sh     build/web -> public/ (gzipped engine) for the Cloudflare Worker (wrangler.jsonc, worker.js)
    ├── lobby_test.sh          host lists a public game, a client joins it from the server browser, host leaves
    ├── website_server.py      HTTPS website + game WebSocket relay for the browser build
    ├── serve_website.sh       runs website_server.py and prints the join link
    ├── shot_check.py          analyses a screenshot without dependencies (region colours, variance)
    └── web_test.py            headless-Firefox test of the browser build (needs geckodriver)
```

## How the multiplayer works

* **Handshake** – a client connects, loads the empty `World` and calls `request_world`. The host generates
  (or already owns) the island and answers with `receive_world`: tile bytes, the quantised heightmap,
  every object, buildings, chests, enemies, drops, players and the clock (≈50 KB). Both peers then build
  the identical 2D simulation **and** the identical 3D scene from it.
* **Requests go to the host** – `req_*` functions on clients call `request_*` RPCs on peer 1; the host validates
  (distance, cooldowns, inventory) in `_handle_*` and answers with `sync_inventory`, `notify`, `fx`, ...
* **State is broadcast** – `object_removed`, `spawn_building`, `enemy_spawned`, `sync_enemies` (15 Hz batch),
  `player_stats`, `sync_time`... are `authority` RPCs with `call_local`, so the host runs the same code path.
* **Movement** – each peer simulates its own player (responsive on LAN) and streams `player_state` at 20 Hz;
  the host relays it to the other clients, which interpolate.
* **Transport** – WebSocket instead of ENet, because browsers cannot open UDP sockets. Everything above the
  `MultiplayerAPI` is transport-independent; a browser tab cannot listen on a port, so the host is always the
  desktop app or a headless dedicated server (`--host --dedicated`), optionally behind `tools/website_server.py`.
* **`call_local` rule** – handlers that also run on clients never call `.rpc()` themselves (only local functions).

## Development tools

```bash
# regenerate all art + sounds (pure Python, no dependencies)
python3 tools/gen_assets.py --sheet

# real network test: 1 host + 2 headless clients with automated players, prints a PASS/FAIL summary
CLIENTS=2 tools/lan_test.sh /path/to/godot

# screenshots / scripted runs (any of these flags after "++")
godot --path . ++ --host --name=Roman --seed=4242 --demo --time=21 --shot=/tmp/night.png --shot-delay=10
godot --path . ++ --host --name=Roman --seed=4242 --demo --time=12 --cam-yaw=180 --shot=/tmp/day.png
godot --path . ++ --join=192.168.1.50 --name=Bob --bot --quit-after=20
```

The world is rendered in 3D while the simulation stays 2D: `world.gd` keeps the authoritative
top-down logic (positions, collisions, distances) and `world3d.gd` mirrors every entity into a
real 3D scene - terrain from the generator's heightmap, low-poly models, a sun and sky. Because
the game logic never sees the third dimension, the netcode and the headless tests are unchanged.

## Ideas for the next steps

Underground caves, farming & cooking pots, boats to other islands, weather, boss enemies,
dedicated server builds (`--headless` already works), hand-made 3D models (keep the mesh
builders in `visuals3d.gd` as the fallback), water waves and a minimap rendered from the
heightmap.
