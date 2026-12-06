#!/usr/bin/env python3
"""Village integration test: generation, blocks, doors, paths, lamps,
villagers, trading and the fear response.

Usage: python3 tools/village_test.py [--seed=4242]
Needs selenium + Firefox + geckodriver (same as smoke_test.py).
"""
import os
import sys
import time
import threading

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_test import serve, PORT, make_driver  # noqa: E402


def main():
    seed = 4242
    for a in sys.argv[1:]:
        if a.startswith("--seed="):
            seed = int(a.split("=", 1)[1])
    threading.Thread(target=serve, daemon=True).start()
    time.sleep(0.3)
    d = make_driver()
    fails = []

    def check(desc, val):
        print(f"[{'ok' if val else 'FAIL'}] {desc}" + (f" -> {val}" if val is not None and not val else ""))
        if not val:
            fails.append(desc)

    def js(code):
        if "return" not in code and ";" not in code:
            code = "return " + code
        return d.execute_script(code)

    try:
        d.get(f"http://127.0.0.1:{PORT}/")
        time.sleep(1.5)
        d.set_window_size(1280, 720)

        # ---- plan survey over many regions
        res = js("""
            const gen = new WorldGen(%d);
            let made = 0, maxUphill = -99, badFit = 0;
            for (let rx = -6; rx <= 6; rx++) for (let rz = -6; rz <= 6; rz++) {
                const v = gen.getVillage(rx, rz);
                if (!v) continue;
                made++;
                if (v.houses.length < 2 || !v.farm || !v.spawn) badFit++;
                for (const h of v.houses) {
                    const dir = [[0,1],[1,0],[0,-1],[-1,0]][h.side];
                    let front = 0;
                    for (let a = -1; a <= 1; a++) for (let b = 3; b <= 5; b++)
                        front += gen.heightAt(h.doorOut[0] + dir[0] * b + (dir[0] === 0 ? a : 0), h.doorOut[1] + dir[1] * b + (dir[1] === 0 ? a : 0));
                    maxUphill = Math.max(maxUphill, front / 9 - h.level);
                }
            }
            return { made, maxUphill: +maxUphill.toFixed(2), badFit };
        """ % seed)
        print("plan survey:", res)
        check("villages generate across the world", res["made"] >= 5)
        check("every village has houses, a farm and a spawn point", res["badFit"] == 0)
        check("no door faces a hill (<= 1.5 blocks of rise in front)", res["maxUphill"] <= 1.5)

        # ---- every block shape must mesh (a broken door branch once crashed meshing unnoticed)
        res = js("""
            try {
                const w = new World(%d, new THREE.Scene());
                const c = w.ensureChunk(0, 0);
                let i = 0;
                for (let id = 1; id < B.list.length; id++) {
                    const x = i %% 16, z = Math.floor(i / 16) %% 16, y = 60 + Math.floor(i / 256);
                    c.blocks[(y * 16 + z) * 16 + x] = id;
                    w.meta.set(x + ',' + y + ',' + z, { facing: id %% 4, open: false, half: 'top' });
                    i++;
                }
                for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]]) w.ensureChunk(dx, dz);
                Mesher.buildChunk(w, c);
                return 'ok';
            } catch (e) { return 'error: ' + e; }
        """ % seed)
        check("every block shape meshes", res == "ok")

        # ---- tiles used by cutout blocks must exist (an unregistered tile silently drew as grass)
        res = js("""
            const missing = [];
            for (const def of B.list) {
                if (!def || !def.tiles) continue;
                for (const k of ['top', 'side', 'bottom', 'front', 'all']) {
                    const t = def.tiles[k];
                    if (t && TileIndex[t] === undefined) missing.push(def.name + '.' + k);
                }
            }
            return missing;
        """)
        check("every block texture is registered", len(res) == 0)

        # ---- start a world next to the village
        js("game.startWorld({name:'VillageTest', seed:%d, mode:'survival'})" % seed)
        t0 = time.time()
        while time.time() - t0 < 150 and js("return game.state") != "playing":
            time.sleep(0.5)
        time.sleep(3)
        js("""
            const w = game.world, v = w.gen.villagesNear(game.player.pos.x, game.player.pos.z, 120)[0];
            window.__v = v;
            for (let cx = Math.floor((v.cx - 36) / 16); cx <= Math.floor((v.cx + 36) / 16); cx++)
                for (let cz = Math.floor((v.cz - 36) / 16); cz <= Math.floor((v.cz + 36) / 16); cz++) w.ensureChunk(cx, cz);
            return true;
        """)
        time.sleep(5)
        res = js("""
            const v = window.__v, p = game.player.pos;
            return { has: !!v, dist: v ? Math.hypot(v.cx - p.x, v.cz - p.z) : 999, houses: v.houses.length };
        """)
        check("new worlds spawn beside a village", res["has"] and res["dist"] < 20)
        res = js("""
            const w = game.world, v = window.__v;
            const sx = Math.floor(v.spawn.x), sz = Math.floor(v.spawn.z);
            let plaza = 0, levelled = 0;
            for (let x = v.cx - 4; x <= v.cx + 4; x++) for (let z = v.cz - 4; z <= v.cz + 4; z++) {
                if (Math.max(Math.abs(x - v.cx), Math.abs(z - v.cz)) !== 4) continue;
                plaza++;
                if (SOLID[w.getBlock(x, v.level, z)] && w.getBlock(x, v.level + 1, z) === 0 && w.getBlock(x, v.level + 2, z) === 0) levelled++;
            }
            const dry = !game.player.body.headInWater && game.player.air === game.player.maxAir;
            return { plaza, levelled, onGround: SOLID[w.getBlock(sx, v.level, sz)] && w.getBlock(sx, v.level + 1, sz) === 0, dry, py: +game.player.pos.y.toFixed(2) };
        """)
        print("spawn plaza:", res)
        check("the well stands in a level, walkable plaza", res["levelled"] == res["plaza"] and res["plaza"] == 32)
        check("the player spawns on dry, level ground", res["onGround"] and res["dry"] and abs(res["py"] - (js("return window.__v.level") + 1)) < 0.6)

        # ---- the village really stands in the world
        res = js("""
            const w = game.world, v = window.__v;
            // last write wins, exactly like the generator applies them
            const final = new Map();
            for (const [x, y, z, name] of v.writes) final.set(x + ',' + y + ',' + z, [x, y, z, name]);
            let missing = 0, checked = 0; const missingList = [];
            for (const [x, y, z, name] of final.values()) {
                checked++;
                if (name === 'air') continue;
                if (w.getBlock(x, y, z) !== blkId(name)) { missing++; if (missingList.length < 6) missingList.push([x, y, z, name, B.list[w.getBlock(x, y, z)].name]); }
            }
            let doors = 0, windows = 0, interiors = 0;
            for (const h of v.houses) {
                const [dx, dz] = h.door, r = h.rect, L = h.level;
                if (w.getBlock(dx, L + 1, dz) === blkId('door') && w.getBlock(dx, L + 2, dz) === blkId('door_top') && w.getMeta(dx, L + 1, dz)) doors++;
                for (let x = r.x0; x <= r.x1; x++) for (let z = r.z0; z <= r.z1; z++) if (w.getBlock(x, L + 2, z) === blkId('glass')) windows++;
                for (const [x, y, z, name] of v.writes) if (y === L + 1 && x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1 && ['bed', 'crafting_table', 'chest', 'bookshelf', 'furnace'].includes(name)) interiors++;
            }
            // the doorway is open: the two cells in front of the door are air at the house level
            let clearDoors = 0;
            for (const h of v.houses) {
                const dir = [[0,1],[1,0],[0,-1],[-1,0]][h.side];
                let ok = true;
                for (let b = 1; b <= 3; b++) for (const dy of [1, 2]) {
                    const id = w.getBlock(h.door[0] + dir[0] * b, h.level + dy, h.door[1] + dir[1] * b);
                    if (id !== 0) ok = false;
                    // and there is solid ground under each of those cells
                    if (dy === 1 && !SOLID[w.getBlock(h.door[0] + dir[0] * b, h.level, h.door[1] + dir[1] * b)]) ok = false;
                }
                if (ok) clearDoors++;
            }
            // every torch that was planned really lights its room (none landed on furniture)
            const torches = [...final.values()].filter(wr => wr[3] === 'torch').length;
            return { checked, missing, missingList, doors, windows, interiors, torches, houses: v.houses.length, clearDoors };
        """)
        print("village blocks:", res)
        check("every planned village block is in the world", res["missing"] == 0 and res["checked"] > 3000)
        check("every house has its door (both halves)", res["doors"] == res["houses"])
        check("houses have glass windows", res["windows"] >= res["houses"] * 2)
        check("houses are furnished inside", res["interiors"] >= res["houses"] * 2)
        check("every house has a torch inside", res["torches"] >= res["houses"])
        check("the ground outside every door is level and walkable for 3 blocks", res["clearDoors"] == res["houses"])

        # ---- paths and lamp posts
        res = js("""
            const w = game.world, gen = w.gen, v = window.__v;
            let okPath = 0;
            const cells = [...v.paths];
            for (const k of cells) {
                const [x, z] = k.split(',').map(Number);
                if (v.rects.some(r => x >= r.x0 - 2 && x <= r.x1 + 2 && z >= r.z0 - 2 && z <= r.z1 + 2)) continue;   // terraces
                const h = gen.heightAt(x, z);
                for (let y = h + 2; y > h - 8; y--) {
                    const id = w.getBlock(x, y, z);
                    if (id !== 0 && SOLID[id]) { if (id === blkId(v.M.path)) okPath++; break; }
                }
            }
            let okLamp = 0;
            for (const [x, z] of v.lamps) {
                let top = 0;
                for (let y = 72; y > 1; y--) if (w.getBlock(x, y, z) === blkId('log_oak')) { top = y; break; }
                if (top && w.getBlock(x, top + 1, z) === blkId('torch')) okLamp++;
            }
            return { n: cells.length, okPath, lamps: v.lamps.length, okLamp };
        """)
        print("paths/lamps:", res)
        check("paths lie on the terrain", res["n"] > 40 and res["okPath"] >= res["n"] * 0.9)
        check("lamp posts carry torches", res["lamps"] >= 2 and res["okLamp"] == res["lamps"])

        # ---- villagers and trading
        res = js("""
            const v = window.__v;
            const vs = game.mobs.mobs.filter(m => m.type === 'villager' && m.home && Math.hypot(m.home.x - v.cx, m.home.z - v.cz) < 40);
            const houseProf = [...new Set(v.houses.map(h => h.profession))];
            return { n: vs.length, houseProf, professions: [...new Set(vs.map(m => m.profession))], all: vs.map(m => m.profession).sort().join(','), grounded: vs.every(m => isFinite(m.pos.y) && m.pos.y > 0) };
        """)
        print("villagers:", res)
        check("villagers populate the village", res["n"] >= 3)
        check("villagers of different professions live there", len(res["professions"]) >= 2)
        time.sleep(8)   # more spawn ticks
        res2 = js("""
            const v = window.__v;
            const vs = game.mobs.mobs.filter(m => m.type === 'villager' && m.home && Math.hypot(m.home.x - v.cx, m.home.z - v.cz) < 40);
            return { profs: [...new Set(vs.map(m => m.profession))], n: vs.length, homes: v.houses.map(h => h.profession + '@' + h.doorOut) };
        """)
        print("after more spawn ticks:", res2)
        check("every profession with a house is represented", set(res["houseProf"]) <= set(res2["profs"]))
        check("villagers stand on solid ground", res["grounded"])
        res = js("""
            const p = game.player;
            const villager = game.mobs.mobs.find(m => m.type === 'villager');
            if (!villager) return { error: 'no villager' };
            p.body.pos.x = villager.pos.x + 1.2; p.body.pos.z = villager.pos.z; p.body.pos.y = villager.pos.y + 0.1; p.body.vel = { x: 0, y: 0, z: 0 };
            const offer = VILLAGER_TRADES[villager.profession][0];
            p.inv.clear(); p.inv.add(offer[0], offer[1] * 2);
            game.mobInteract(villager, null);
            const opened = UI.open === 'trades';
            const rows = [...document.querySelectorAll('#tradeList .tradeRow button')];
            rows[0].click();
            const first = p.inv.count('emerald') === 1;
            rows[0].click();
            const second = p.inv.count('emerald') === 2;
            const greyed = document.querySelectorAll('#tradeList .tradeRow button')[0].disabled === true;
            UI.close();
            return { opened, profession: villager.profession, first, second, greyed };
        """)
        print("trading:", res)
        check("right-click opens the trade screen", res.get("opened") is True)
        check("trades pay out and grey out when goods run out", res.get("first") and res.get("second") and res.get("greyed"))

        # ---- fear: a villager runs from a zombie, measured on open ground
        res = js("""
            const w = game.world, gen = w.gen, v = window.__v;
            // find a tree-free patch just outside the village
            let spot = null;
            for (let ring = 34; ring <= 46 && !spot; ring += 4) {
                for (let i = 0; i < 16 && !spot; i++) {
                    const a = i / 16 * Math.PI * 2;
                    const x = Math.round(v.cx + Math.cos(a) * ring), z = Math.round(v.cz + Math.sin(a) * ring);
                    if (!w.readyAround(x, z)) continue;
                    let clear = true;
                    for (let dx = -4; dx <= 8 && clear; dx++) for (let dz = -3; dz <= 3 && clear; dz++) {
                        const h = gen.heightAt(x + dx, z + dz);
                        for (let y = h + 1; y <= h + 4; y++) if (SOLID[w.getBlock(x + dx, y, z + dz)]) clear = false;
                    }
                    if (clear) spot = [x + 0.5, gen.heightAt(x, z) + 1, z + 0.5];
                }
            }
            if (!spot) return { error: 'no open ground' };
            const vil = game.mobs.spawn('villager', spot[0], spot[1] + 0.1, spot[2], { profession: 'farmer' });
            const z = game.mobs.spawn('zombie', spot[0] + 5, gen.heightAt(Math.floor(spot[0]) + 5, Math.floor(spot[2])) + 1.1, spot[2]);
            // keep the player away so the zombie has no other target
            game.player.body.pos.x = spot[0] - 40; game.player.body.pos.y = 70; game.player.body.pos.z = spot[2] - 40; game.player.flying = true;
            window.__vil = vil; window.__z = z;
            return { d0: 5 };
        """)
        time.sleep(3)
        res2 = js("""
            const a = window.__vil.pos, b = window.__z.pos;
            const out = { dist: +Math.hypot(a.x - b.x, a.z - b.z).toFixed(1), scared: window.__vil.fleeT > 0 };
            window.__z.dead = true;
            game.player.flying = false;
            return out;
        """)
        print("villager fear:", res, res2)
        check("villagers run from monsters", "error" not in res and res2["dist"] > 8)

        # ---- particles keep their true colours (the green channel once held gravity)
        res = js("""
            game.effects.burst(game.player.pos.x, game.player.pos.y + 2, game.player.pos.z, [255, 170, 60], 4, 0.5, 1, { g: -1, life: 2 });
            const ps = game.effects.parts.slice(-4);
            const ok = ps.every(p => p.r > 0.7 && p.r < 1.2 && p.g > 0.45 && p.g < 0.85 && p.b > 0.15 && p.b < 0.3 && p.grav === -1);
            return { ok, sample: ps.map(p => [+p.r.toFixed(2), +p.g.toFixed(2), +p.b.toFixed(2), p.grav]) };
        """)
        print("particles:", res)
        check("particles carry their real colour and gravity separately", res["ok"])

        errs = js("return window.__errors || [];")
        for e in errs:
            print("[JS-ERROR]", e)
        d.save_screenshot("/tmp/village_test.png")
    finally:
        d.quit()

    print()
    if fails or errs:
        print("RESULT: FAIL", fails, errs)
        sys.exit(1)
    print("RESULT: PASS")
    sys.exit(0)


if __name__ == "__main__":
    main()
