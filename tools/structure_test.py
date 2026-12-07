#!/usr/bin/env python3
"""Structure integration test: the deepslate layer, lava, and every generated
structure - plans, blocks in the world, traps, guards, the eye of ender and the
end portal.

Usage: python3 tools/structure_test.py [--seed=1]
Needs selenium + Firefox + geckodriver (same as smoke_test.py). Run from the repo root.
"""
import os
import sys
import time
import threading

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_test import serve, PORT, make_driver  # noqa: E402

HELPERS = r"""
window.__T = {
    // the closest structure of a type around the origin (or another centre), chunks generated around it
    nearest(type, filter, cx0, cz0, regionR, chunkR) {
        const gen = game.world.gen, w = game.world;
        const get = type === 'stronghold' ? gen.getStronghold : type === 'mineshaft' ? gen.getMineshaft : gen.getSurface;
        let best = null, bd = 1e9;
        for (let rx = -regionR; rx <= regionR; rx++) for (let rz = -regionR; rz <= regionR; rz++) {
            const s = get.call(gen, rx, rz);
            if (!s || s.type !== type || (filter && !filter(s))) continue;
            const dd = Math.hypot(s.cx - cx0, s.cz - cz0);
            if (dd < bd) { bd = dd; best = s; }
        }
        if (!best) return null;
        const r = chunkR === undefined ? 3 : chunkR, bx = Math.floor(best.cx / 16), bz = Math.floor(best.cz / 16);
        for (let cx = bx - r; cx <= bx + r; cx++) for (let cz = bz - r; cz <= bz + r; cz++) w.ensureChunk(cx, cz);
        window.__st = best;
        return best;
    },
    look(tx, ty, tz) {
        const p = game.player, e = p.eye(), dx = tx - e.x, dy = ty - e.y, dz = tz - e.z;
        p.yaw = Math.atan2(-dx, -dz); p.pitch = Math.atan2(dy, Math.hypot(dx, dz));
    },
    teleport(x, y, z) {
        const p = game.player;
        p.body.pos.x = x; p.body.pos.y = y; p.body.pos.z = z; p.body.vel = { x: 0, y: 0, z: 0 };
        p.fallStart = null;
    },
    // stand on the highest solid block of a column
    standOn(x, z) {
        const w = game.world;
        let y = w.gen.heightAt(x, z) + 5;
        for (; y > 1; y--) if (SOLID[w.getBlock(x, y - 1, z)]) break;
        __T.teleport(x + 0.5, y + 0.01, z + 0.5);
        return y;
    },
    // a stone platform high above any terrain, for fluid and trap experiments
    lab(dc, dz) {   // relative to the chunk the player is in: far-away chunks are unloaded again
        const w = game.world, cx = Math.floor(game.player.pos.x / 16) + dc, cz = Math.floor(game.player.pos.z / 16) + dz;
        for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) w.ensureChunk(cx + dx, cz + dz);
        const ox = cx * 16 + 4, oz = cz * 16 + 4, Y = 70;
        for (let x = 0; x <= 9; x++) for (let z = 0; z <= 9; z++) {
            for (let y = Y + 1; y <= Y + 9; y++) w.setBlock(ox + x, y, oz + z, 0, { save: false, noNeighbor: true });
            w.setBlock(ox + x, Y, oz + z, blkId('stone'), { save: false, noNeighbor: true });
        }
        __T.labPos = { ox, oz, Y };
        __T.teleport(ox + 0.5, Y + 1.01, oz + 0.5);
        return __T.labPos;
    },
    name(x, y, z) { return B.list[game.world.getBlock(x, y, z)].name; },
    // the tests put the player in harm's way on purpose: put them back on their feet
    revive() {
        const p = game.player;
        p.dead = false; p.hp = 20; p.fireT = 0; game._deathHandled = false; game._portalLock = false;
        UI.close();
    },
};
"""


def main():
    seed = 1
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
        code = code.strip()
        if code.startswith("("):
            code = "return " + code
        elif "return" not in code and ";" not in code:
            code = "return " + code
        return d.execute_script(code)

    try:
        d.get(f"http://127.0.0.1:{PORT}/")
        time.sleep(1.5)
        d.set_window_size(1280, 720)

        # ------------------------------------------------------------ static checks
        res = js("""(function(){
            const missing = [];
            for (const def of B.list) {
                if (!def || !def.tiles) continue;
                for (const k of ['top', 'side', 'bottom', 'front', 'all']) if (def.tiles[k] && TileIndex[def.tiles[k]] === undefined) missing.push(def.name + '.' + k);
            }
            return missing;
        })()""")
        check("every block texture is registered", len(res) == 0)
        res = js("""(function(){ try {
            const w = new World(%d, new THREE.Scene());
            const c = w.ensureChunk(0, 0);
            let i = 0;
            for (let id = 1; id < B.list.length; id++) {
                const x = i %% 16, z = Math.floor(i / 16) %% 16, y = 60 + Math.floor(i / 256);
                c.blocks[(y * 16 + z) * 16 + x] = id; w.meta.set(x + ',' + y + ',' + z, { facing: id %% 4, open: false, half: 'top' }); i++;
            }
            for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,1]]) w.ensureChunk(dx, dz);
            Mesher.buildChunk(w, c);
            return 'ok';
        } catch (e) { return 'error: ' + e; } })()""" % seed)
        check("every block shape meshes (plates, bars, webs, lava...)", res == "ok")
        res = js("""(function(){
            const bad = [];
            for (const r of RECIPES) if (!I.map[r.out]) bad.push(r.out);
            for (const k of ['compass', 'clock', 'eye_of_ender', 'lava_bucket', 'stone_pressure_plate', 'iron_bars']) if (!I.map[k]) bad.push('?' + k);
            return bad;
        })()""")
        check("every recipe makes a registered item (compass and clock included)", len(res) == 0)

        # ------------------------------------------------------------ start a world
        print("starting world ...")
        js("game.startWorld({name:'StructureTest', seed:%d, mode:'survival'})" % seed)
        t0 = time.time()
        while time.time() - t0 < 180 and js("return game ? game.state : 'nogame'") != "playing":
            time.sleep(0.4)
        time.sleep(2.5)
        js(HELPERS)
        check("world entered playing state", js("return game.state") == "playing")

        # every chunk material must have compiled: a shader that fails to compile draws
        # nothing and throws no error (the water shader was broken exactly like that)
        res = js("""(function(){
            const bad = [];
            for (const [name, m] of Object.entries(Mesher.mats())) {
                const prog = game.renderer.properties.get(m).currentProgram;
                if (!prog || (prog.diagnostics && prog.diagnostics.runnable === false)) bad.push(name);
            }
            return bad;
        })()""")
        check("all five chunk shaders compiled (opaque, cutout, foliage, water, lava)", len(res) == 0)

        # ------------------------------------------------------------ the deepslate layer
        res = js("""(function(){
            const w = game.world, c = new WorldGen(%d);
            let stoneLow = 0, deepHigh = 0, deep = 0, tuff = 0, ores = {}, lava = 0, n = 0;
            for (let cx = -3; cx <= 3; cx++) for (let cz = -3; cz <= 3; cz++) {
                const ch = w.ensureChunk(cx, cz);
                for (let y = 1; y <= 17; y++) for (let lz = 0; lz < 16; lz++) for (let lx = 0; lx < 16; lx++) {
                    const name = B.list[ch.blocks[(y * 16 + lz) * 16 + lx]].name;
                    if (y <= 4 && name === 'stone') stoneLow++;
                    if (y >= 16 && (name === 'deepslate' || (name.startsWith('deepslate_') && name.endsWith('_ore')))) deepHigh++;
                    if (name === 'deepslate') deep++;
                    if (name === 'tuff') tuff++;
                    if (name.endsWith('_ore') && name.startsWith('deepslate_')) ores[name] = 1;
                    if (name === 'lava') lava++;
                }
                n++;
            }
            return { chunks: n, stoneLow, deepHigh, deep, tuff, oreKinds: Object.keys(ores).length, lava };
        })()""" % seed)
        print("deepslate layer:", res)
        check("no plain stone left at the very bottom (y <= 4)", res["stoneLow"] == 0)
        check("no deepslate or deepslate ore near the top of the rock (y >= 16)", res["deepHigh"] == 0)
        check("the layer is deepslate with tuff lenses", res["deep"] > 5000 and res["tuff"] > 500)
        check("ores turn into their deepslate variants down there", res["oreKinds"] >= 3)
        check("the deepest caves are flooded with lava", res["lava"] > 500)
        res = js("""(function(){
            const w = game.world;
            const wood = { tool: 'pickaxe', tier: 0, speed: 2 };
            return {
                dropsWood: blockDrops(blkId('deepslate'), w.rng, wood).map(d => d.item),
                dropsHand: blockDrops(blkId('deepslate'), w.rng, null).length,
                slower: game.breakTime(B.map.deepslate, wood) > game.breakTime(B.map.stone, wood),
                harder: B.map.deepslate.hardness > B.map.stone.hardness && B.map.deepslate_diamond_ore.hardness > B.map.diamond_ore.hardness,
                sameTier: B.map.deepslate_diamond_ore.minTier === B.map.diamond_ore.minTier && B.map.deepslate_iron_ore.minTier === B.map.iron_ore.minTier,
            };
        })()""")
        check("deepslate drops cobbled deepslate, needs a pickaxe and mines slower than stone",
              res["dropsWood"][:1] == ["cobbled_deepslate"] and res["dropsHand"] == 0 and res["slower"] and res["harder"] and res["sameTier"])
        res = js("""(function(){
            const bad = [];
            const tryCraft = (out, grid, w) => {
                const m = matchRecipe(grid.map(id => id ? { id, count: 1, dur: 0 } : null), w || grid.length);
                if (!m || m.out !== out) bad.push(out + (m ? '(got ' + m.out + ')' : ''));
            };
            tryCraft('cobbled_deepslate', ['deepslate']);
            tryCraft('polished_deepslate', ['cobbled_deepslate', 'cobbled_deepslate', 'cobbled_deepslate', 'cobbled_deepslate'], 2);
            tryCraft('deepslate_bricks', ['deepslate', 'deepslate', 'deepslate', 'deepslate'], 2);
            tryCraft('deepslate_tiles', ['polished_deepslate', 'polished_deepslate', 'polished_deepslate', 'polished_deepslate'], 2);
            tryCraft('deepslate_slab', ['deepslate', 'deepslate', 'deepslate'], 3);
            tryCraft('deepslate_stairs', ['deepslate', null, null, 'deepslate', 'deepslate', null, 'deepslate', 'deepslate', 'deepslate'], 3);
            tryCraft('tuff_bricks', ['polished_tuff', 'polished_tuff', 'polished_tuff', 'polished_tuff'], 2);
            tryCraft('cut_sandstone', ['sandstone', 'sandstone', 'sandstone', 'sandstone'], 2);
            tryCraft('stone_pressure_plate', ['stone', 'stone'], 1);
            tryCraft('white_carpet', ['wool_white', 'wool_white', 'wool_white'], 3);
            tryCraft('iron_bars', ['iron_ingot', 'iron_ingot', 'iron_ingot', 'iron_ingot', 'iron_ingot', 'iron_ingot', null, null, null], 3);
            tryCraft('eye_of_ender', ['ender_pearl', 'gunpowder'], 2);
            if (!(getSmeltResult('cobbled_deepslate').id === 'deepslate' && getSmeltResult('sandstone').id === 'smooth_sandstone')) bad.push('smelting');
            return bad;
        })()""")
        print("recipes that do not resolve:", res)
        check("deepslate, tuff, sandstone and utility recipes resolve", len(res) == 0)

        # ------------------------------------------------------------ plan survey
        res = js("""(function(){
            const gen = game.world.gen, counts = {};
            for (let rx = -16; rx <= 16; rx++) for (let rz = -16; rz <= 16; rz++) {
                for (const s of [gen.getSurface(rx, rz), gen.getMineshaft(rx, rz), gen.getStronghold(rx, rz)]) if (s) counts[s.type] = (counts[s.type] || 0) + 1;
            }
            return counts;
        })()""")
        print("plan survey (+-16 regions):", res)
        for t, mn in [("desert_pyramid", 1), ("desert_well", 0), ("igloo", 1), ("pillager_outpost", 3), ("ruined_portal", 5), ("mineshaft", 5), ("stronghold", 20)]:
            check(f"{t.replace('_', ' ')}s generate across the world", res.get(t, 0) >= mn)

        # ------------------------------------------------------------ surface structures stand complete
        res = js("""(function(){
            const out = {}, w = game.world;
            for (const type of ['desert_pyramid', 'desert_well', 'igloo', 'pillager_outpost', 'ruined_portal']) {
                const st = __T.nearest(type, type === 'igloo' ? s => s.basement : null, 0, 0, 18, 2);
                if (!st) { out[type] = 'none'; continue; }
                const final = new Map();
                for (const wr of st.writes) final.set(wr[0] + ',' + wr[1] + ',' + wr[2], wr);
                let missing = 0, checked = 0, chests = 0, empty = 0; const sample = [];
                for (const [x, y, z, name, , tag] of final.values()) {
                    checked++;
                    if (name === 'air') continue;
                    if (w.getBlock(x, y, z) !== blkId(name)) { missing++; if (sample.length < 4) sample.push([x - st.cx, y, z - st.cz, name, B.list[w.getBlock(x, y, z)].name]); }
                    if (tag === 'chest') { chests++; const ent = w.entities.get(x + ',' + y + ',' + z); if (!ent || !ent.items || !ent.items.some(s => s)) empty++; }
                }
                let plants = 0;
                const r = st.rect, bad = new Set(['tall_grass', 'flower_poppy', 'flower_dandelion', 'flower_blue', 'cactus', 'sapling_oak', 'sapling_pine', 'sugar_cane']);
                for (let x = r.x0; x <= r.x1; x++) for (let z = r.z0; z <= r.z1; z++) for (let y = st.level + 1; y <= st.level + 9; y++) if (bad.has(__T.name(x, y, z))) plants++;
                out[type] = { dist: Math.round(Math.hypot(st.cx, st.cz)), checked, missing, sample, chests, empty, plants, basement: !!st.basement };
            }
            return out;
        })()""")
        for t, v in res.items():
            print(f"  {t}: {v}")
            check(f"{t} stands complete in the world", v != "none" and v["missing"] == 0 and v["checked"] > 200)
            check(f"{t}: its chests are filled", v != "none" and v["chests"] >= (1 if t != "desert_well" else 0) and v["empty"] == 0)
            check(f"{t}: nothing grows inside it", v != "none" and v["plants"] == 0)
        check("igloos with the secret basement exist", res["igloo"] != "none" and res["igloo"]["basement"])

        # ------------------------------------------------------------ desert pyramid: shaft, treasure, trap
        res = js("""(function(){
            const w = game.world, st = __T.nearest('desert_pyramid', null, 0, 0, 18, 2), L = st.level, RY = L - 8, cx = st.cx, cz = st.cz;
            let ladders = 0, tnt = 0, chests = 0, plate = null;
            for (let dx = -11; dx <= 11; dx++) for (let dz = -11; dz <= 11; dz++) for (let y = RY - 3; y <= L + 3; y++) {
                const n = __T.name(cx + dx, y, cz + dz);
                if (n === 'ladder') ladders++;
                if (n === 'tnt') tnt++;
                if (n === 'chest') chests++;
                if (n === 'stone_pressure_plate') plate = [cx + dx, y, cz + dz];
            }
            return { ladders, tnt, chests, plate, above: __T.name(cx, RY + 2, cz), room: __T.name(cx - 1, RY + 2, cz + 1), registered: !!plate && w.plates.has(plate.join(',')) };
        })()""")
        print("pyramid:", res)
        check("the pyramid has a ladder shaft, four treasure chests and 18 blocks of TNT", res["ladders"] >= 10 and res["tnt"] == 18 and res["chests"] == 4)
        check("a pressure plate hides in the middle of the treasure room", res["plate"] and res["registered"] and res["above"] == 'air' and res["room"] == 'air')
        res = js("""(function(){
            // walk onto the plate: the TNT under it must go off
            const w = game.world, plate = [];
            for (const [k, p] of w.plates) if (Math.abs(p[0] - window.__st.cx) <= 1) plate.push(p);
            if (!plate.length) return { error: 'no plate' };
            __T.revive();
            __T.teleport(plate[0][0] + 0.5, plate[0][1] + 0.01, plate[0][2] + 0.5);
            return { at: plate[0] };
        })()""")
        time.sleep(0.4)
        res2 = js("return game.projectiles.tnts.length")
        print("plate stepped on:", res, "primed:", res2)
        check("stepping on the plate ignites the TNT trap underneath", "error" not in res and res2 >= 9)
        time.sleep(6.5)
        res2 = js("""(function(){
            const st = window.__st, RY = st.level - 8;
            let tnt = 0, chests = 0;
            for (let dx = -6; dx <= 6; dx++) for (let dz = -6; dz <= 6; dz++) for (let y = RY - 3; y <= RY + 3; y++) {
                const n = __T.name(st.cx + dx, y, st.cz + dz);
                if (n === 'tnt') tnt++; if (n === 'chest') chests++;
            }
            return { tnt, chests, primed: game.projectiles.tnts.length };
        })()""")
        print("after the blast:", res2)
        check("the whole TNT chain goes off and destroys the treasure", res2["tnt"] == 0 and res2["primed"] == 0 and res2["chests"] < 4)

        # ------------------------------------------------------------ igloo: trapdoor, ladder, sealed cell
        res = js("""(function(){
            const st = __T.nearest('igloo', s => s.basement, 0, 0, 18, 1), L = st.level, cx = st.cx, cz = st.cz;
            __T.revive();
            __T.standOn(cx + 6, cz);
            const jail = st.mobs[0], jx = Math.floor(jail.x), jz = Math.floor(jail.z), w = game.world;
            // flood-fill the air the captive could walk to: it must stay inside the basement and never reach the ladder
            const seen = new Set(), queue = [[jx, L - 5, jz]];
            while (queue.length) {
                const [x, y, z] = queue.pop(), k = x + ',' + y + ',' + z;
                if (seen.has(k) || Math.abs(x - cx) > 4 || Math.abs(z - cz) > 6 || y < L - 5 || y > L - 3) continue;
                if (SOLID[w.getBlock(x, y, z)] || w.getBlock(x, y, z) === blkId('iron_bars')) continue;
                seen.add(k);
                for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 0, -1]]) queue.push([x + dx, y + dy, z + dz]);
            }
            return { trapdoor: __T.name(cx, L, cz), carpet: __T.name(cx, L + 1, cz),
                ladder: [1, 2, 3, 4, 5].filter(i => __T.name(cx, L - i, cz) === 'ladder').length,
                floor: __T.name(cx, L - 6, cz), room: __T.name(cx, L - 4, cz), captives: st.mobs.length,
                jailAir: __T.name(jx, L - 4, jz), reach: seen.size, reachesLadder: seen.has(cx + ',' + (L - 5) + ',' + cz), reachesLab: [...seen].some(k => { const [x, , z] = k.split(',').map(Number); return Math.hypot(x - cx, z - cz) <= 2; }) };
        })()""")
        print("igloo:", res)
        check("a trapdoor hides under the igloo's carpet, with a ladder down to the basement", res["trapdoor"] == 'trapdoor' and res["carpet"] == 'white_carpet' and res["ladder"] >= 4)
        check("the basement is carved out, and its cell is sealed and holds a captive", res["floor"] == 'planks' and res["room"] == 'ladder' and res["captives"] == 1 and res["jailAir"] == 'air' and 2 <= res["reach"] <= 40 and not res["reachesLadder"] and not res["reachesLab"])
        time.sleep(2.5)
        res = js("""(function(){
            const st = window.__st, vs = game.mobs.mobs.filter(m => m.captiveOf === st);
            return { n: vs.length, pos: vs.map(m => [Math.round(m.pos.x - st.cx), Math.round(m.pos.y - st.level), Math.round(m.pos.z - st.cz)]), profession: vs.map(m => m.profession) };
        })()""")
        print("captive:", res)
        check("a villager is held in the igloo's cell", res["n"] == 1)

        # ------------------------------------------------------------ lava
        res = js("""(function(){
            const w = game.world, lab = __T.lab(3, 3), Y = lab.Y, x = lab.ox + 4, z = lab.oz + 4;
            __T.revive();
            w.setBlock(x, Y + 1, z, blkId('lava'));
            w.lavaQueue.push([x, Y + 1, z, 0]);
            __T.labFluid = { x, Y, z };
            return { start: __T.name(x, Y + 1, z), light: w.getBlockLight(x, Y + 3, z) };
        })()""")
        print("lava lab:", res)
        check("lava is placed and lights its surroundings", res["start"] == 'lava' and res["light"] >= 12)
        time.sleep(6.5)
        res = js("""(function(){
            const f = __T.labFluid, w = game.world, row = [];
            for (let dz = -4; dz <= 4; dz++) row.push(__T.name(f.x, f.Y + 1, f.z + dz)[0]);
            return { row: row.join(''), n: row.filter(c => c === 'l').length, flowMeta: JSON.stringify(w.getMeta(f.x, f.Y + 1, f.z + 1)), source: w.isSource(f.x, f.Y + 1, f.z) };
        })()""")
        print("lava spread:", res)
        check("lava spreads two blocks and no further", 3 <= res["n"] <= 5)
        check("blocks it spreads into are marked as flow, the placed one is a source", res["flowMeta"] == '{"flow":true}' and res["source"] is True)
        res = js("""(function(){
            const f = __T.labFluid, w = game.world;
            w.setBlock(f.x + 1, f.Y + 1, f.z, blkId('water')); w.waterQueue.push([f.x + 1, f.Y + 1, f.z, 0]);
            return true;
        })()""")
        time.sleep(2.5)
        res = js("""(function(){
            const f = __T.labFluid;
            return { source: __T.name(f.x, f.Y + 1, f.z), flow: __T.name(f.x + 2, f.Y + 1, f.z), side: __T.name(f.x, f.Y + 1, f.z - 2) };
        })()""")
        print("water meets lava:", res)
        check("water turns a lava source to obsidian and spreading lava to cobblestone", res["source"] == 'obsidian' and res["flow"] == 'cobble')
        res = js("""(function(){
            // a fresh source to scoop up and pour back out
            const f = __T.labFluid, w = game.world, p = game.player;
            __T.revive();
            for (let dx = -3; dx <= 3; dx++) for (let dz = -3; dz <= 3; dz++) w.setBlock(f.x + dx, f.Y + 1, f.z + dz, 0, { save: false, noNeighbor: true });
            w.setBlock(f.x, f.Y + 1, f.z, blkId('lava'), { save: false, noNeighbor: true });
            __T.teleport(f.x - 3.5, f.Y + 1.01, f.z + 0.5);
            p.inv.clear(); p.inv.set(0, { id: 'bucket', count: 1, dur: 0 }); p.selected = 0;
            __T.look(f.x + 0.5, f.Y + 1.5, f.z + 0.5);
            game.useAction();
            const filled = p.inv.get(0) && p.inv.get(0).id, gone = __T.name(f.x, f.Y + 1, f.z);
            __T.look(f.x - 1.5, f.Y + 1.0, f.z + 0.5);     // the middle of that floor block's top face
            game.useAction();
            return { filled, gone, poured: __T.name(f.x - 2, f.Y + 1, f.z), bucket: p.inv.get(0) && p.inv.get(0).id, fuel: I.map.lava_bucket.fuel };
        })()""")
        print("lava bucket:", res)
        check("a bucket scoops up lava and pours it back out (an empty bucket remains)", res["filled"] == 'lava_bucket' and res["gone"] == 'air' and res["poured"] == 'lava' and res["bucket"] == 'bucket' and res["fuel"] == 800)
        res = js("""(function(){
            // a lava bucket is furnace fuel for a hundred items, and the empty bucket is left behind
            const w = game.world, f = __T.labFluid;
            w.setBlock(f.x + 3, f.Y + 1, f.z, blkId('furnace'));
            const ent = w.entities.get((f.x + 3) + ',' + (f.Y + 1) + ',' + f.z);
            ent.input = { id: 'iron_ore', count: 3, dur: 0 }; ent.fuel = { id: 'lava_bucket', count: 1, dur: 0 };
            w.tickFurnaces(0.05);
            return { burn: ent.burn, fuel: ent.fuel && ent.fuel.id, lit: B.list[w.getBlock(f.x + 3, f.Y + 1, f.z)].name };
        })()""")
        print("lava fuel:", res)
        check("a lava bucket fuels a furnace for a hundred items and leaves the empty bucket", res["burn"] == 800 and res["fuel"] == 'bucket' and res["lit"] == 'furnace_lit')
        js("__T.teleport(__T.labFluid.x - 2.5, __T.labFluid.Y + 1.0, __T.labFluid.z + 0.5); __T.revive(); return true")
        time.sleep(1.6)
        res = js("""(function(){
            const p = game.player, f = __T.labFluid;
            const out = { hp: p.hp, inLava: p.body.inLava, fire: p.fireT > 0 };
            __T.teleport(f.x + 0.5, f.Y + 1.01, f.z + 3.5);   // step out onto dry stone
            return out;
        })()""")
        print("in lava:", res)
        check("lava sets the player on fire and burns them", res["inLava"] and res["hp"] < 20 and res["fire"])
        res = js("""(function(){
            // items that fall in burn up
            const f = __T.labFluid, w = game.world;
            w.setBlock(f.x - 2, f.Y + 1, f.z, blkId('lava'), { save: false, noNeighbor: true });
            game.drops.spawn(f.x - 1.5, f.Y + 1.2, f.z + 0.5, { id: 'bread', count: 1, dur: 0 }, { pickupDelay: 9, vel: { x: 0, y: 0, z: 0 } });
            return __T.name(f.x - 2, f.Y + 1, f.z);
        })()""")
        time.sleep(1.5)
        res = js("""(function(){
            const f = __T.labFluid, left = game.drops.drops.filter(d => d.stack.id === 'bread').map(d => [+ (d.body.pos.x - f.x).toFixed(1), +(d.body.pos.y - f.Y).toFixed(1), +(d.body.pos.z - f.z).toFixed(1), 'burnT ' + (d.burnT || 0)]);
            return { left, lava: __T.name(f.x - 2, f.Y + 1, f.z) };
        })()""")
        print("bread drops left:", res)
        check("drops that fall into lava burn up", res["lava"] == 'lava' and len(res["left"]) == 0)

        # ------------------------------------------------------------ a placed pressure plate triggers TNT
        js("__T.revive()")
        res = js("""(function(){
            const lab = __T.lab(3, -3), w = game.world, x = lab.ox + 4, z = lab.oz + 4, Y = lab.Y;
            w.setBlock(x, Y + 1, z, blkId('tnt')); w.setBlock(x, Y + 2, z, blkId('stone_pressure_plate'));
            __T.teleport(x + 0.5, Y + 3.02, z + 0.5);
            return { registered: w.plates.has(x + ',' + (Y + 2) + ',' + z) };
        })()""")
        time.sleep(0.35)
        res2 = js("""(function(){
            const n = game.projectiles.tnts.length, lab = __T.labPos;
            __T.teleport(lab.ox + 0.5, lab.Y + 6.5, lab.oz + 8.5);   // step away before it blows
            return n;
        })()""")
        print("placed plate:", res, "primed:", res2)
        check("a placed pressure plate sets off TNT under it", res["registered"] and res2 == 1)
        time.sleep(4.5)   # let it explode well away from the player

        # ------------------------------------------------------------ pillager outpost
        res = js("""(function(){
            const st = __T.nearest('pillager_outpost', null, 0, 0, 18, 2);
            __T.standOn(st.cx + 8, st.cz + 8);
            __T.revive();
            game.player.inv.clear();
            window.__shots = 0;
            const orig = game.projectiles.spawnArrow;
            game.projectiles.spawnArrow = function (x, y, z, dir, speed, dmg, owner, opts) { if (owner === 'mob') window.__shots++; return orig.call(this, x, y, z, dir, speed, dmg, owner, opts); };
            return { target: st.guardians.target, spawns: st.spawns.length };
        })()""")
        time.sleep(5)
        res2 = js("""(function(){
            const st = window.__st;
            const ps = game.mobs.mobs.filter(m => m.type === 'pillager' && m.home && m.home.x === st.cx && m.home.z === st.cz);   // this outpost's own guard
            const vs = game.mobs.mobs.filter(m => m.captiveOf === st);
            // the captive is inside the cage (it may hop, and may sit in a corner pocket beside the bars),
            // never overlapping them: the bars join up, and nothing can squeeze between two posts any more
            const caged = vs.length > 0 && vs.every(m => !m.dead && m.pos.y >= st.level + 2.9 && m.pos.y <= st.level + 4.6 && Math.abs(m.pos.x - (st.cx - 5.5)) <= 0.7 && Math.abs(m.pos.z - (st.cz + 5.5)) <= 0.7 && !m.body.stuck());
            return { n: ps.length, homes: ps.every(m => m.home && m.home.x === st.cx && m.home.z === st.cz), near: ps.filter(m => Math.hypot(m.pos.x - st.cx, m.pos.z - st.cz) < 40).length,
                grounded: ps.every(m => isFinite(m.pos.y) && m.pos.y > 0), captive: vs.length, caged, where: vs.map(m => [+(m.pos.x - st.cx).toFixed(1), +(m.pos.y - st.level).toFixed(2), +(m.pos.z - st.cz).toFixed(1)]), found: st.found };
        })()""")
        print("outpost:", res, res2)
        check("pillagers guard the outpost, bound to it", res2["n"] >= 2 and res2["homes"] and res2["near"] == res2["n"] and res2["grounded"])
        check("the outpost's cage holds a captive villager", res2["captive"] == 1)
        check("...standing in the cage, not in its bars and not squeezed out between them", res2["caged"])
        check("the outpost is discovered as you arrive", res2["found"] is True)
        time.sleep(4)
        res3 = js("return { shots: window.__shots, hurtGuards: game.mobs.mobs.filter(m => m.type === 'pillager' && m.hp < m.maxHp).length }")
        print("after a while:", res3)
        check("the guards open fire on a player who comes close, without hitting each other", res3["shots"] > 0 and res3["hurtGuards"] == 0)
        # one archer alone on the flat test platform, seven blocks away: its arrows must reach
        # the player (mob arrows used to spawn inside their own archer and never fly at all)
        res = js("""(function(){
            const p = game.player, lab = __T.lab(2, -2), Y = lab.Y;
            __T.revive();
            for (const m of game.mobs.mobs) if (m.type === 'pillager') m.dead = true;
            const m = game.mobs.spawn('pillager', lab.ox + 7.5, Y + 1.05, lab.oz + 0.5);
            window.__archer = m;
            p.yaw = -Math.PI / 2; p.pitch = 0;   // face him
            window.__shots = 0;
            return { dist: +Math.hypot(m.pos.x - p.pos.x, m.pos.z - p.pos.z).toFixed(1) };
        })()""")
        time.sleep(6)
        res2 = js("return { shots: window.__shots, hp: game.player.hp, dead: game.player.dead, archerHp: window.__archer.hp }")
        print("one archer:", res, res2)
        check("a pillager's arrows fly and hit the player", res2["shots"] >= 2 and (res2["hp"] < 20 or res2["dead"]))
        check("an archer's arrows never hit their own archer", res2["archerHp"] == 24)

        # ------------------------------------------------------------ mineshaft
        js("__T.revive(); for (const m of game.mobs.mobs) if (m.type === 'pillager') m.dead = true")
        res = js("""(function(){
            // the nearest mineshaft of decent size (some are short stubs)
            const w = game.world, st = __T.nearest('mineshaft', s => s.lines.length >= 3, 0, 0, 14, 5) || __T.nearest('mineshaft', null, 0, 0, 12, 5), y = st.y;
            let air = 0, walk = 0, fences = 0, beams = 0, webs = 0, chests = 0, empty = 0;
            for (const l of st.lines) for (let s = l.from; s <= l.to; s++) {
                const x = l.axis === 'x' ? s : l.at, z = l.axis === 'x' ? l.at : s;
                walk++;
                if (__T.name(x, y + 1, z) === 'air' && __T.name(x, y + 2, z) === 'air') air++;
                if (__T.name(x, y + 1, z) === 'cobweb' || __T.name(x, y + 2, z) === 'cobweb') webs++;
                if (__T.name(x, y + 3, z) === 'planks') beams++;
                for (const c of [-2, 2]) if (__T.name(l.axis === 'x' ? x : x + c, y + 1, l.axis === 'x' ? z + c : z) === 'fence') fences++;
                for (const c of [-1, 1]) {   // chests and webs sit against the walls of the walkway
                    const wx = l.axis === 'x' ? x : x + c, wz = l.axis === 'x' ? z + c : z;
                    if (__T.name(wx, y + 1, wz) === 'chest') { chests++; if (!(w.entities.get(wx + ',' + (y + 1) + ',' + wz) || {}).items) empty++; }
                }
            }
            let nestWebs = 0;
            const sp = st.spawner, ent = w.entities.get(sp.x + ',' + (y + 1) + ',' + sp.z);
            for (let dx = -3; dx <= 3; dx++) for (let dz = -3; dz <= 3; dz++) for (let dy = 1; dy <= 3; dy++) if (__T.name(sp.x + dx, y + dy, sp.z + dz) === 'cobweb') nestWebs++;
            const promised = (st.chests || []).filter(c => __T.name(c.x, y + 1, c.z) === 'chest').length;
            return { lines: st.lines.length, walk, open: Math.round(air / walk * 100), beams, fences, webs, nestWebs, chests, promised, planned: (st.chests || []).length, empty, spawner: __T.name(sp.x, y + 1, sp.z), kind: ent && ent.kind, floor: __T.name(sp.x, y, sp.z) };
        })()""")
        print("mineshaft:", res)
        check("mineshaft corridors are open to walk through", res["walk"] > 100 and res["open"] >= 85)
        check("the corridors are shored up with plank beams on fence posts", res["beams"] > 20 and res["fences"] > 20)
        check("cobwebs and filled chests were left behind (every mineshaft promises a few chests)", res["webs"] + res["nestWebs"] >= 5 and res["chests"] >= 2 and res["promised"] >= 2 and res["promised"] == res["planned"] and res["empty"] == 0)
        check("a cave spider spawner sits at the heart of the nest", res["spawner"] == 'spawner' and res["kind"] == 'cave_spider' and res["floor"] != 'air')
        res = js("""(function(){
            // the nest answers its spawner with cave spiders
            const st = window.__st, y = st.y, p = game.player, l = st.lines[0];
            let spot = null;
            for (let s = l.from + 2; s <= l.to - 6 && !spot; s++) {
                const x = l.axis === 'x' ? s : l.at, z = l.axis === 'x' ? l.at : s;
                if (__T.name(x, y + 1, z) === 'air' && __T.name(x, y + 2, z) === 'air') spot = [x, z];
            }
            __T.revive();
            __T.teleport(spot[0] + 0.5, y + 1.01, spot[1] + 0.5);
            const before = game.mobs.mobs.length;
            game.world.onSpawnerTrigger(p.pos.x + 3, p.pos.y, p.pos.z, 'cave_spider');
            game.world.onSpawnerTrigger(p.pos.x + 3, p.pos.y, p.pos.z, 'skeleton');
            const kinds = game.mobs.mobs.slice(before).map(m => m.type);
            const cs = MOB_DEFS.cave_spider;
            return { kinds, web: B.map.cobweb.web, caveWalker: cs.webWalker, poison: cs.poison, scale: cs.scale, burn: cs.burns };
        })()""")
        print("spawner:", res)
        check("spawners send out whichever mob they hold (cave spiders, skeletons)", res["kinds"] == ["cave_spider", "cave_spider", "skeleton", "skeleton"])
        check("cobwebs are defined as webs; cave spiders ignore them, bite with poison and never sun-burn", res["web"] is True and res["caveWalker"] is True and res["poison"] > 0 and res["scale"] < 1 and not res["burn"])

        # ------------------------------------------------------------ stronghold
        js("for (const m of game.mobs.mobs) if (m.type === 'cave_spider' || m.type === 'skeleton') m.dead = true; __T.revive(); return true")
        res = js("""(function(){
            const w = game.world, st = __T.nearest('stronghold', s => s.portal && s.library, 0, 0, 5, 6), y = st.y;
            let frames = 0, eyes = 0, portal = 0, lava = 0, shelves = 0, ladders = 0, chests = 0, empty = 0, bricks = 0, mossy = 0, cracked = 0;
            for (const pc of st.pieces) for (let x = pc.bx0; x <= pc.bx1; x++) for (let z = pc.bz0; z <= pc.bz1; z++) for (let yy = y; yy <= y + pc.h; yy++) {
                const n = __T.name(x, yy, z);
                if (n === 'end_portal_frame') frames++; else if (n === 'end_portal_frame_eye') eyes++; else if (n === 'end_portal') portal++;
                else if (n === 'lava') lava++; else if (n === 'bookshelf') shelves++; else if (n === 'ladder') ladders++;
                else if (n === 'stone_bricks') bricks++; else if (n === 'mossy_stone_bricks') mossy++; else if (n === 'cracked_stone_bricks') cracked++;
                else if (n === 'chest') { chests++; if (!(w.entities.get(x + ',' + yy + ',' + z) || {}).items) empty++; }
            }
            let open = 0, floored = 0;
            for (const pc of st.pieces) {
                const bx = pc.wx(0, pc.d >> 1), bz = pc.wz(0, pc.d >> 1);
                if (SOLID[w.getBlock(bx, y, bz)] || w.getBlock(bx, y, bz) === blkId('water')) floored++;
                if (!SOLID[w.getBlock(bx, y + 1, bz)]) open++;
            }
            window.__sh = st;
            return { pieces: st.pieces.length, kinds: [...new Set(st.pieces.map(p => p.kind))].sort(), frames, eyes, portal, lava, shelves, ladders, chests, empty, floored, open, bricks, mossy, cracked };
        })()""")
        print("stronghold:", res)
        check("the stronghold is a maze of corridors and rooms with a portal room and a library", res["pieces"] >= 8 and "corridor" in res["kinds"] and "portal" in res["kinds"] and "library" in res["kinds"])
        check("twelve empty end portal frames surround the lava lake", res["frames"] == 12 and res["eyes"] == 0 and res["portal"] == 0 and res["lava"] > 40)
        check("the library has its bookshelves, ladder and filled chests", res["shelves"] > 40 and res["ladders"] >= 4 and res["chests"] >= 2 and res["empty"] == 0)
        check("every room has a floor and open air inside", res["floored"] == res["pieces"] and res["open"] == res["pieces"])
        check("its walls are weathered stone bricks (plain, cracked and mossy)", res["bricks"] > 1000 and res["cracked"] > 0 and res["mossy"] > 0)

        # ------------------------------------------------------------ eye of ender
        res = js("""(function(){
            const st = window.__sh, p = game.player, w = game.world;
            __T.standOn(st.cx + 40, st.cz + 40);          // some way off, on the surface
            __T.revive();
            p.inv.clear(); p.inv.set(0, { id: 'eye_of_ender', count: 3, dur: 0 }); p.selected = 0;
            p.pitch = 0.1;
            const sx = p.pos.x, sz = p.pos.z, tx = st.portal.x + 0.5 - sx, tz = st.portal.z + 0.5 - sz, tl = Math.hypot(tx, tz);
            window.__eye = { sx, sz, nx: tx / tl, nz: tz / tl, nearest: w.gen.nearestStronghold(sx, sz, 1600) === st };
            game.itemUse(p.heldStack(), I.map.eye_of_ender);
            return Object.assign(window.__eye, { thrown: game.projectiles.list.filter(q => q.type === 'eye').length, left: p.inv.count('eye_of_ender') });
        })()""")
        time.sleep(1.2)
        res2 = js("""(function(){
            const e = game.projectiles.list.find(q => q.type === 'eye'), w0 = window.__eye;
            if (!e) return { gone: true };
            const dx = e.x - w0.sx, dz = e.z - w0.sz, d = Math.hypot(dx, dz) || 1, v = Math.hypot(e.vx, e.vz) || 1;
            return { along: +(dx / d * w0.nx + dz / d * w0.nz).toFixed(2), risen: +(e.y - game.player.pos.y).toFixed(1), heading: +((e.vx / v) * w0.nx + (e.vz / v) * w0.nz).toFixed(2) };
        })()""")
        print("eye of ender:", res, res2)
        check("an eye of ender is thrown toward the nearest stronghold's portal", res["thrown"] == 1 and res["left"] == 2 and res["nearest"] and res2.get("heading", 0) > 0.7 and res2.get("risen", 0) > 0)
        time.sleep(9)
        check("the eye comes back down to be picked up again", js("return !game.projectiles.list.some(q => q.type === 'eye')"))

        # ------------------------------------------------------------ filling the frames opens the portal
        res = js("""(function(){
            const st = window.__sh, P = st.portal, p = game.player, w = game.world;
            __T.revive();
            p.inv.clear(); p.inv.set(0, { id: 'eye_of_ender', count: 12, dur: 0 }); p.selected = 0;
            let used = 0;
            for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) {
                const m = Math.max(Math.abs(a), Math.abs(b));
                if (m !== 2 || (Math.abs(a) === 2 && Math.abs(b) === 2)) continue;
                if (game.blockInteract({ x: P.x + a, y: P.y, z: P.z + b, id: blkId('end_portal_frame'), face: [0, 1, 0] }, p.heldStack())) used++;
            }
            let portal = 0;
            for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (__T.name(P.x + a, P.y, P.z + b) === 'end_portal') portal++;
            window.__home = { x: p.spawn.x, z: p.spawn.z };
            __T.teleport(P.x + 0.5, P.y + 0.02, P.z + 0.5);
            return { used, left: p.inv.count('eye_of_ender'), portal, open: !!P.open, light: w.getBlockLight(P.x, P.y, P.z), above: w.getBlockLight(P.x, P.y + 1, P.z) };
        })()""")
        print("end portal:", res)
        check("twelve eyes fill the frames and open the end portal", res["used"] == 12 and res["left"] == 0 and res["portal"] == 9 and res["open"] and res["light"] == 15 and res["above"] == 14)
        time.sleep(3.5)
        res2 = js("""(function(){
            const p = game.player, h = window.__home, st = window.__sh;
            return { alive: !p.dead, moved: Math.hypot(p.pos.x - st.portal.x, p.pos.z - st.portal.z) > 50, home: Math.hypot(p.pos.x - h.x, p.pos.z - h.z) < 40, y: +p.pos.y.toFixed(1) };
        })()""")
        print("after stepping in:", res2)
        check("stepping into the portal carries the player home", res2["alive"] and res2["moved"] and res2["home"])

        # ------------------------------------------------------------ the world still holds together
        errs = js("return window.__errors || []")
        for e in errs:
            print("[JS-ERROR]", e)
        check("no JavaScript errors", len(errs) == 0)
        d.save_screenshot("/tmp/structure_test.png")
    finally:
        d.quit()

    print()
    if fails:
        print("RESULT: FAIL", fails)
        sys.exit(1)
    print("RESULT: PASS")
    sys.exit(0)


if __name__ == "__main__":
    main()
