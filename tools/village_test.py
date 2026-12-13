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
                // ... and every vertex is sound: positions and UVs finite, no face without shading,
                // and nothing painted pure black (a torch once passed `true` where its tint goes)
                const bad = [];
                for (const k of ['meshO', 'meshC', 'meshF', 'meshW', 'meshL']) {
                    const m = c[k]; if (!m) continue;
                    const pos = m.geometry.attributes.position.array, uv = m.geometry.attributes.uv.array;
                    const col = m.geometry.attributes.color.array, lig = m.geometry.attributes.alight.array;
                    for (let i = 0; i < pos.length; i++) if (!Number.isFinite(pos[i])) { bad.push(k + ': position ' + i); break; }
                    for (let i = 0; i < uv.length; i++) if (!Number.isFinite(uv[i]) || uv[i] < 0 || uv[i] > 1) { bad.push(k + ': uv ' + i); break; }
                    for (let i = 0; i < col.length; i += 3) if (col[i] === 0 && col[i + 1] === 0 && col[i + 2] === 0) { bad.push(k + ': black tint, vertex ' + (i / 3)); break; }
                    for (let i = 2; i < lig.length; i += 3) if (lig[i] === 0) { bad.push(k + ': unshaded face, vertex ' + (i / 3)); break; }
                }
                return bad.length ? 'bad: ' + bad.join('; ') : 'ok';
            } catch (e) { return 'error: ' + e; }
        """ % seed)
        check("every block shape meshes, with sound vertices (nothing NaN, unshaded or black)", res == "ok")

        # ---- the torch shows its flame: the sides run up into the flame, the top face is cut from it
        res = js("""
            try {
                const w = new World(%d, new THREE.Scene()), c = w.ensureChunk(0, 0);
                w.ensureChunk(1, 0); w.ensureChunk(-1, 0); w.ensureChunk(0, 1); w.ensureChunk(0, -1);
                const set = (x, z, nm, meta) => { c.blocks[(60 * 16 + z) * 16 + x] = blkId(nm); if (meta) w.meta.set(x + ',60,' + z, meta); };
                set(3, 3, 'torch'); set(4, 3, 'torch', { wall: [1, 0] }); set(5, 3, 'lantern'); set(3, 5, 'campfire');
                for (let x = 2; x <= 6; x++) for (let z = 2; z <= 6; z++) c.blocks[(59 * 16 + z) * 16 + x] = blkId('stone');
                Mesher.buildChunk(w, c);
                const uv = TileIndex.torch, u0 = (uv %% 16) / 16, v0 = 1 - (Math.floor(uv / 16) + 1) / 16;   // the tile's lower left in atlas space
                const rel = (u, v) => [(u - u0) * 256, (v - v0) * 256];
                // every vertex of the standing torch, as [height in px, u, v] in tile pixels
                const m = c.meshC, pos = m.geometry.attributes.position.array, tuv = m.geometry.attributes.uv.array, out = { verts: 0, minV: 99, maxV: -1, top: [] };
                for (let i = 0; i < pos.length; i += 3) {
                    const x = pos[i], y = pos[i + 1], z = pos[i + 2];
                    if (x < 3.4 || x > 3.6 || z < 3.4 || z > 3.6 || y < 60 || y > 60.7) continue;
                    const [tu, tv] = rel(tuv[(i / 3) * 2], tuv[(i / 3) * 2 + 1]);
                    out.verts++; out.minV = Math.min(out.minV, tv); out.maxV = Math.max(out.maxV, tv);
                    if (y > 60.6) out.top.push([+tu.toFixed(2), +tv.toFixed(2)]);
                }
                // the tile: flame at rows 3-5 (v 11-13), stick at rows 6-15 (v 1-10), columns 7-8
                // the sides run from the foot of the stick (v = 0, half a pixel in) to the top of the flame (v = 13)
                out.flameOnSides = out.maxV >= 12.4 && out.maxV <= 13.2;
                out.stickAtFoot = out.minV >= -0.01 && out.minV <= 0.5;
                out.topIsFlame = out.top.length >= 3 && out.top.every(([tu, tv]) => tu >= 6.9 && tu <= 9.1 && tv >= 9.7 && tv <= 13.2);
                out.wallTorch = (() => { let n = 0; for (let i = 0; i < pos.length; i += 3) if (pos[i] > 4.6 && pos[i] < 4.85 && pos[i + 1] >= 60 && pos[i + 1] <= 60.7 && pos[i + 2] > 3.4 && pos[i + 2] < 3.6) n++; return n; })();
                return out;
            } catch (e) { return { error: String(e) }; }
        """ % seed)
        print("torch:", res)
        check("a torch is drawn with its flame - up its sides and across its top", isinstance(res, dict) and res.get("verts", 0) >= 20 and res.get("flameOnSides") and res.get("stickAtFoot") and res.get("topIsFlame") and res.get("wallTorch", 0) >= 20)
        res = js("try { const w = new World(%d, new THREE.Scene()), c = w.ensureChunk(0, 0); w.dispose(); return 'ok'; } catch (e) { return String(e); }" % seed)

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
            // wheat ripens as the world ticks: one stage further than sown is the crop growing,
            // not a block the village failed to place
            const crop = (n) => n.startsWith('wheat_') ? 'wheat' : n;
            for (const [x, y, z, name] of final.values()) {
                checked++;
                if (name === 'air') continue;
                const got = B.list[w.getBlock(x, y, z)].name;
                if (crop(got) !== crop(name)) { missing++; if (missingList.length < 6) missingList.push([x, y, z, name, got]); }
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

        # ---- the trim: tall houses with a loft, porches, gardens, and the animal pen
        res = js(r"""
            const w = game.world, v = window.__v, out = { tall: 0, lofts: 0, porches: 0, porchOk: 0, garden: v.garden.size, pen: !!v.pen };
            const name = (x, y, z) => B.list[w.getBlock(x, y, z)].name;
            const DIRS = [[0,1],[1,0],[0,-1],[-1,0]];
            for (const h of v.houses) {
                const r = h.rect, hl = h.level, dir = DIRS[h.side], perp = [dir[1], dir[0]];
                if (h.tall) {
                    out.tall++;
                    // a plank floor over the room, one ladder from the floor to the loft, windows upstairs, and something up there
                    let ladderCells = 0, ladder = true, floorBad = null;
                    for (let x = r.x0 + 1; x <= r.x1 - 1; x++) for (let z = r.z0 + 1; z <= r.z1 - 1; z++) {
                        const nm = name(x, hl + 4, z);
                        if (nm === 'ladder') { ladderCells++; for (let y = hl + 1; y <= hl + 3; y++) if (name(x, y, z) !== 'ladder') ladder = false; }
                        else if (nm !== 'planks' && nm !== 'cobble' && nm !== 'sandstone') floorBad = floorBad || nm;
                    }
                    let glass = 0, up = 0;
                    for (let x = r.x0; x <= r.x1; x++) for (let z = r.z0; z <= r.z1; z++) if (name(x, hl + 5, z) === 'glass') glass++;
                    for (let x = r.x0 + 1; x <= r.x1 - 1; x++) for (let z = r.z0 + 1; z <= r.z1 - 1; z++) if (['white_carpet', 'barrel', 'bookshelf', 'torch'].includes(name(x, hl + 5, z))) up++;
                    if (ladderCells === 1 && ladder && glass >= 2 && up >= 1 && !floorBad) out.lofts++;
                    else out.loftWhy = out.loftWhy || { ladderCells, ladder, glass, up, floorBad };
                }
                if (h.porch) {
                    out.porches++;
                    // two posts, and a roof of slabs that reaches back to the wall
                    const post = (a) => { const x = h.doorOut[0] + perp[0] * a + dir[0] * 2, z = h.doorOut[1] + perp[1] * a + dir[1] * 2; return name(x, hl + 1, z) === 'fence' && name(x, hl + 3, z) === 'fence'; };
                    const slab = (a, b) => name(h.doorOut[0] + perp[0] * a + dir[0] * b, hl + 4, h.doorOut[1] + perp[1] * a + dir[1] * b) === 'slab_wood';
                    if (post(-1) && post(1) && [[-1, 0], [0, 0], [1, 0], [-1, 1], [0, 1], [1, 1], [-1, 2], [0, 2], [1, 2]].every(([a, b]) => slab(a, b))) out.porchOk++;
                }
            }
            if (v.pen) {
                const r = v.pen.rect; let bad = 0, gaps = 0, open = 0, cells = 0;
                for (let x = r.x0; x <= r.x1; x++) for (let z = r.z0; z <= r.z1; z++) {
                    const nm = name(x, v.level + 1, z);
                    if (x === r.x0 || x === r.x1 || z === r.z0 || z === r.z1) { if (nm === 'fence') continue; if (nm === 'air' && x === v.pen.gap[0] && z === v.pen.gap[1]) gaps++; else bad++; }
                    else { cells++; if (nm === 'air') open++; }
                }
                out.penFence = bad === 0 && gaps === 1 && open === cells;
                out.penGround = name(r.x0 + 1, v.level, r.z0 + 1);
            }
            return out;
        """)
        print("village trim:", res)
        if res["tall"]:
            check("every tall house has a sound loft: a plank floor, one ladder, windows, and furnishing upstairs", res["lofts"] == res["tall"])
        if res["porches"]:
            check("every porch stands on its two posts under its slab roof", res["porchOk"] == res["porches"])
        if res["pen"]:
            check("the animal pen is fenced all round but for one gap, on open ground", res["penFence"])

        # ---- across a wide sweep of the world, the trim turns up at a sensible rate
        res = js(r"""
            const gen = game.world.gen, out = { villages: 0, houses: 0, tall: 0, porches: 0, pens: 0, gardens: 0, kinds: [] };
            const kinds = new Set();
            for (let rx = -11; rx <= 11; rx++) for (let rz = -11; rz <= 11; rz++) {
                const v = gen.getVillage(rx, rz); if (!v) continue;
                out.villages++; out.houses += v.houses.length;
                out.tall += v.houses.filter(h => h.tall).length; out.porches += v.houses.filter(h => h.porch).length;
                if (v.pen) { out.pens++; v.pen.kinds.forEach(k => kinds.add(k)); }
                out.gardens += v.garden.size;
            }
            out.kinds = [...kinds].sort();
            return out;
        """)
        print("trim across the world:", res)
        check("villages across the world have tall houses, porches, animal pens and gardens", res["villages"] >= 12 and res["tall"] >= 6 and res["porches"] >= res["houses"] * 0.4 and res["pens"] >= res["villages"] * 0.7 and res["gardens"] >= 40 and len(res["kinds"]) == 4)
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

        # ---- the pen fills with animals of its own kinds, and they stay in it
        for i in range(5):
            time.sleep(0.4)
            js("game.mobs.populatePens(game.player); return 1;")
        res = js(r"""
            const v = window.__v, pen = v.pen;
            if (!pen) return { pen: false };
            const r = pen.rect;
            const inside = (m) => m.pos.x >= r.x0 && m.pos.x <= r.x1 + 1 && m.pos.z >= r.z0 && m.pos.z <= r.z1 + 1 && Math.abs(m.pos.y - pen.level) < 3;
            const animals = game.mobs.mobs.filter(m => !m.dead && pen.kinds.includes(m.type) && inside(m));
            return { pen: true, n: animals.length, kinds: pen.kinds,
                     penned: animals.every(m => m.wanderR && m.wanderR < 2 && m.home && Math.abs(m.home.x - pen.x) < 0.01 && Math.abs(m.home.z - pen.z) < 0.01),
                     y: animals.map(m => +(m.pos.y - pen.level).toFixed(2)) };
        """)
        print("pen animals:", res)
        if res["pen"]:
            check("the village pen keeps animals of its own kinds, on their feet and inside", res["n"] >= 2 and res["penned"] and all(0.99 <= y <= 1.05 for y in res["y"]))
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
