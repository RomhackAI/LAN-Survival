#!/usr/bin/env python3
"""Headless-Firefox smoke test for WebSurvival.

Serves the game directory, loads the page, starts a world programmatically,
and reports console errors + a screenshot + basic world stats.

Usage: python3 tools/smoke_test.py [--time=20] [--shot=/tmp/shot.png] [--mode=survival]
                                   [--page=websurvival.html]   (test the single-file build instead)
"""
import http.server
import os
import socketserver
import sys
import threading
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# Several runs can share the machine (one agent per suite, say): each takes its own port.
PORT = int(os.environ.get('WS_TEST_PORT', '8912'))

try:
    from selenium import webdriver
    from selenium.webdriver.firefox.options import Options
except ImportError:
    print("FAIL: selenium not installed (pip install selenium)")
    sys.exit(2)


def serve():
    os.chdir(ROOT)
    handler = http.server.SimpleHTTPRequestHandler
    handler.log_message = lambda *a: None
    socketserver.TCPServer.allow_reuse_address = True
    with socketserver.TCPServer(("127.0.0.1", PORT), handler) as httpd:
        httpd.serve_forever()


def make_driver():
    opts = Options()
    opts.add_argument("-headless")
    opts.add_argument("--width=1280")
    opts.add_argument("--height=720")
    opts.set_preference("webgl.force-enabled", True)
    opts.set_preference("layers.acceleration.force-enabled", True)
    opts.set_preference("media.volume_scale", "0.0")
    # deterministic tests: never serve stale files from cache
    opts.set_preference("browser.cache.disk.enable", False)
    opts.set_preference("browser.cache.memory.enable", False)
    opts.set_preference("browser.cache.offline.enable", False)
    import shutil
    if not shutil.which("firefox") or open("/usr/bin/firefox", "rb").read(9).startswith(b"#!/bin/s"):
        opts.binary_location = "/snap/firefox/current/usr/lib/firefox/firefox"
    return webdriver.Firefox(options=opts)


def main():
    args = dict(a.split("=", 1) for a in sys.argv[1:] if a.startswith("--"))
    total_time = float(args.get("time", 18))
    shot = args.get("shot", "/tmp/websurvival_smoke.png")
    mode = args.get("mode", "survival")
    page = args.get("page", "")   # e.g. --page=websurvival.html to test the single-file build

    threading.Thread(target=serve, daemon=True).start()
    time.sleep(0.4)

    driver = make_driver()
    errors = []
    try:
        run_checks(driver, errors, total_time, shot, mode, page)
    finally:
        js_errors = []
        try:
            js_errors = driver.execute_script("return window.__errors || [];")
        except Exception:
            pass
        for e in js_errors:
            print("[JS-ERROR]", e)
            errors.append(e)
        try:
            driver.save_screenshot(shot)
            print(f"screenshot: {shot}")
        except Exception:
            pass
        driver.quit()

    print()
    if errors:
        print(f"RESULT: FAIL ({len(errors)} errors)")
        sys.exit(1)
    print("RESULT: PASS")
    sys.exit(0)


def run_checks(driver, errors, total_time, shot, mode, page=""):
    driver.get(f"http://127.0.0.1:{PORT}/{page}")
    time.sleep(2.0)

    def check(expr, desc):
        try:
            val = driver.execute_script(f"return ({expr});")
            print(f"[{'ok' if val else 'FAIL'}] {desc}" + (f" -> {val}" if not val else ""))
            if not val:
                errors.append(f"check failed: {desc}")   # a FAIL line must fail the run
            return val
        except Exception as e:
            print(f"[ERR] {desc}: {e}")
            errors.append(f"{desc}: {e}")
            return None

    check("typeof THREE === 'object' || typeof THREE === 'function'", "three.js loaded")
    check("typeof World === 'function'", "world.js loaded")
    check("typeof game === 'object'", "game booted")
    check("document.getElementById('titleScreen') && !document.getElementById('titleScreen').classList.contains('hidden')", "title screen visible")
    check("Object.keys(B.map).length > 60", f"blocks registered ({len([])})")
    check("I.list.length > 100", "items registered")
    check("RECIPES.length > 60", "recipes registered")

    # cutout tiles (plants, glass, ladders...) must have transparent backgrounds - an
    # opaque black background once made every tuft of grass a black square
    check("""(function(){
        const ctx = atlasCanvas.getContext('2d');
        for (const name of ['tallgrass', 'flower_poppy', 'sugarcane', 'glass', 'ladder', 'torch']) {
            const idx = TileIndex[name];
            const data = ctx.getImageData((idx % 16) * 16, Math.floor(idx / 16) * 16, 16, 16).data;
            let clear = 0, opaqueBlack = 0;
            for (let i = 0; i < data.length; i += 4) {
                if (data[i + 3] < 40) clear++;
                else if (data[i] < 8 && data[i + 1] < 8 && data[i + 2] < 8) opaqueBlack++;
            }
            if (clear < 100 || opaqueBlack > 0) return name;
        }
        return true;
    })()""", "cutout textures are transparent")

    # every block shape must mesh - a broken door branch once crashed chunk meshing
    # unnoticed, because no door had ever been generated before villages
    check("""(function(){
        try {
            const w = new World(4242, new THREE.Scene());
            const c = w.ensureChunk(0, 0);
            let i = 0;
            for (let id = 1; id < B.list.length; id++) {
                const x = i % 16, z = Math.floor(i / 16) % 16, y = 60 + Math.floor(i / 256);
                c.blocks[(y * 16 + z) * 16 + x] = id;
                w.meta.set(x + ',' + y + ',' + z, { facing: id % 4, open: false, half: 'top' });
                i++;
            }
            for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]]) w.ensureChunk(dx, dz);
            Mesher.buildChunk(w, c);
            return c.meshO !== null;
        } catch (e) { return 'error: ' + e; }
    })()""", "every block shape meshes")

    # start a world programmatically
    print(f"starting world (mode={mode}) ...")
    driver.execute_script(f"game.startWorld({{name: 'SmokeTest', seed: 4242, mode: '{mode}'}})")

    # wait for loading to finish
    deadline = time.time() + total_time
    state = None
    while time.time() < deadline:
        state = driver.execute_script("return game ? game.state : 'nogame'")
        if state == "playing":
            break
        time.sleep(0.5)
    print(f"state after loading: {state}")

    check("game.state === 'playing'", "world entered playing state")
    time.sleep(3.0)   # let it render & tick

    check("game.world.chunks.size > 20", "chunks generated")
    check("(function(){let n=0; for (const [,c] of game.world.chunks) if (c.meshed) n++; return n > 15;})()", "chunks meshed")
    check("game.player.hp === 20", "player alive")
    check("game.world.getSky(Math.floor(game.player.pos.x), Math.floor(game.player.pos.y)+1, Math.floor(game.player.pos.z)) > 0", "skylight at spawn")
    check("game.mobs.mobs.length >= 2", "animals spawned")
    check("game.drops.drops !== undefined", "drops manager ready")
    # a chunk shader that fails to compile draws nothing and raises no error: the water
    # shader was broken that way for a long time (every lake and ocean was invisible)
    check("""(function(){
        const bad = [];
        for (const [name, m] of Object.entries(Mesher.mats())) {
            const prog = game.renderer.properties.get(m).currentProgram;
            if (!prog || (prog.diagnostics && prog.diagnostics.runnable === false)) bad.push(name);
        }
        return bad.length === 0 ? true : 'broken: ' + bad.join(',');
    })()""", "the water, lava, opaque and cutout shaders all compiled")
    js_val = driver.execute_script("""return (function(){
        let deep = 0, stoneLow = 0, lava = 0;
        for (const [, c] of game.world.chunks) {
            if (!c.generated) continue;
            for (let y = 1; y <= 12; y++) for (let lz = 0; lz < 16; lz++) for (let lx = 0; lx < 16; lx++) {
                const id = c.blocks[(y * 16 + lz) * 16 + lx];
                if (id === blkId('deepslate')) deep++;
                else if (id === blkId('stone') && y <= 4) stoneLow++;
                else if (id === blkId('lava')) lava++;
            }
        }
        return { deep, stoneLow, lava };
    })()""")
    print("    deepslate layer:", js_val)
    check(f"({js_val['deep']} > 1000 && {js_val['stoneLow']} === 0 && {js_val['lava']} > 0)", "deepslate with lava floods the deepest caves, and no plain stone is left at the very bottom")

    # simulate movement + a screen
    driver.execute_script("""
        game.keys.KeyW = true;
        setTimeout(() => game.keys.KeyW = false, 1500);
    """)
    time.sleep(2.0)
    pos = check("JSON.stringify({x: game.player.pos.x.toFixed(1), y: game.player.pos.y.toFixed(1), z: game.player.pos.z.toFixed(1)})", "player position after walking")
    print("    pos:", pos)

    # open inventory, place a block via API, toggle camera
    driver.execute_script("UI.buildInventoryScreen(game.player, false); UI.show('inv');")
    time.sleep(0.5)
    check("!document.getElementById('invScreen').classList.contains('hidden')", "inventory screen opens")
    check("document.querySelectorAll('#invScreen .slot').length >= 45", "inventory slots rendered")
    driver.execute_script("UI.close();")
    time.sleep(0.3)

    # place blocks directly through the world API (exercises setBlock + light + remesh).
    # A stone block goes down first: the spawn is a village square paved with gravel, and
    # gravel bridging a cave void falls when disturbed (as it should), taking a torch with it.
    driver.execute_script("""
        const p = game.player.pos;
        const x = Math.floor(p.x) + 2, z = Math.floor(p.z);
        const y = game.findGround(x, z, Math.floor(p.y) + 8);
        game.world.setBlock(x, y, z, blkId('stone'));
        game.world.setBlock(x, y + 1, z, blkId('torch'));
        window.__torchPos = [x, y + 1, z];
    """)
    time.sleep(1.0)
    check("game.world.getBlockLight(...window.__torchPos) >= 14", "torch emits light")
    check("game.world.getBlock(...window.__torchPos) === blkId('torch')", "torch stands on its support")

    # give items & craft via API (exercises inventory + recipes)
    driver.execute_script("game.player.inv.add('log_oak', 8); UI.buildInventoryScreen(game.player, false); UI.craft.grid[0] = {id:'log_oak', count:8, dur:0}; UI.updateCraftResult(game.player);")
    time.sleep(0.3)
    check("UI.craftResult && UI.craftResult.id === 'planks' && UI.craftResult.count === 4", "crafting match works")
    driver.execute_script("UI.close();")

    # crafting regressions: no phantom substring matches, planks->table works
    driver.execute_script("""
        game.player.inv.clear();
        UI.buildInventoryScreen(game.player, false);
        // a single coal must NOT match the coal_block->coal recipe (substring bug)
        UI.craft.grid[0] = {id:'coal', count:4, dur:0};
        UI.updateCraftResult(game.player);
        window.__coalPhantom = UI.craftResult;
        // 4 planks in a 2x2 make a crafting table
        UI.craft.grid = [{id:'planks',count:1,dur:0},{id:'planks',count:1,dur:0},{id:'planks',count:1,dur:0},{id:'planks',count:1,dur:0}];
        UI.updateCraftResult(game.player);
        window.__tableCraft = UI.craftResult;
        UI.close();
    """)
    check("window.__coalPhantom === null", "single coal matches no recipe (no substring bug)")
    check("window.__tableCraft && window.__tableCraft.id === 'crafting_table'", "4 planks -> crafting table")

    # villages: new worlds spawn beside one; houses, doors, villagers and trading all work
    driver.execute_script("""
        window.__v = game.world.gen.villagesNear(game.player.pos.x, game.player.pos.z, 120)[0] || null;
        window.__villagers = game.mobs.mobs.filter(m => m.type === 'villager').length;
    """)
    time.sleep(0.2)
    check("window.__v !== null", "a village lies next to the spawn")
    check("Math.hypot(window.__v.cx - game.player.pos.x, window.__v.cz - game.player.pos.z) < 20", "spawn is beside the village well")
    check("window.__v.houses.length >= 2", "village has several houses")
    check("""(function(){
        const v = window.__v, w = game.world;
        let ok = 0;
        for (const h of v.houses) if (w.getBlock(h.door[0], h.level + 1, h.door[1]) === blkId('door') && w.getBlock(h.door[0], h.level + 2, h.door[1]) === blkId('door_top')) ok++;
        return ok === v.houses.length;
    })()""", "every house has its door")
    time.sleep(6)   # villagers arrive on the spawn ticks
    check("game.mobs.mobs.filter(m => m.type === 'villager').length >= 3", "villagers live in the village")
    check("""(function(){
        const villager = game.mobs.mobs.find(m => m.type === 'villager');
        if (!villager) return false;
        // bring whatever this villager buys first (every first offer pays one emerald)
        const offer = VILLAGER_TRADES[villager.profession][0];
        game.player.inv.clear(); game.player.inv.add(offer[0], offer[1]);
        game.mobInteract(villager, null);
        if (UI.open !== 'trades') return false;
        const rows = [...document.querySelectorAll('#tradeList .tradeRow button')];
        if (!rows.length || rows[0].disabled) { UI.close(); return false; }
        rows[0].click();
        const traded = game.player.inv.count('emerald') === 1 && game.player.inv.count(offer[0]) === 0;
        UI.close();
        return traded;
    })()""", "trading with a villager works (goods -> emerald)")

    # no floating decorations (trees/grass must sit on real ground, not carved-away caves)
    check("""
        (function(){
            const plantIds = new Set([blkId('tall_grass'), blkId('flower_poppy'), blkId('flower_dandelion'), blkId('flower_blue'), blkId('mushroom_brown'), blkId('mushroom_red'), blkId('sapling_oak'), blkId('sapling_pine'), blkId('sugar_cane'), blkId('pumpkin'), blkId('melon'), blkId('cactus')]);
            const logO = blkId('log_oak'), logP = blkId('log_pine');
            const isLog = (id) => id === logO || id === logP;
            const at = (c, lx, y, lz) => lx < 0 || lx > 15 || lz < 0 || lz > 15 || y < 0 || y >= WORLD_H ? -1 : c.blocks[(y * 16 + lz) * 16 + lx];
            let floating = 0;
            for (const [k, c] of game.world.chunks) {
                if (!c.generated) continue;
                for (let y = 1; y < WORLD_H; y++) {
                    for (let lz = 0; lz < 16; lz++) for (let lx = 0; lx < 16; lx++) {
                        const id = c.blocks[(y * 16 + lz) * 16 + lx];
                        if (id === 0) continue;
                        const below = c.blocks[((y - 1) * 16 + lz) * 16 + lx];
                        if (plantIds.has(id) && (below === 0 || below === blkId('water'))) floating++;
                        if (isLog(id) && !isLog(below) && !SOLID[below]) {
                            // a log need not stand on the one below it: a branch reaches out from
                            // the trunk, and a house's timber frame is fixed into the wall. It is
                            // only floating if it touches no wood and no built block at all.
                            let held = false;
                            for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0]]) {
                                const n = at(c, lx + dx, y + dy, lz + dz);
                                if (n < 0 || isLog(n) || SOLID[n]) { held = true; break; }
                            }
                            if (!held) floating++;
                        }
                    }
                }
            }
            window.__floating = floating;
            return floating === 0;
        })()
    """, "no floating trees/plants over caves")


if __name__ == "__main__":
    main()
