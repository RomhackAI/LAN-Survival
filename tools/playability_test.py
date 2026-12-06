#!/usr/bin/env python3
"""Playability integration test: controls (auto-step, jump buffer, coyote time, sprint,
hold-to-place), the recipe book, advancements and goals, compass / waypoints / the death
marker, difficulty levels, the help screen, the dawn start and the frame budget.

Usage: python3 tools/playability_test.py [--seed=4242] [--page=websurvival.html]
Needs selenium + Firefox + geckodriver (same as smoke_test.py).
"""
import os
import sys
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_test import serve, PORT, make_driver  # noqa: E402


def main():
    seed = 4242
    page = ""
    for a in sys.argv[1:]:
        if a.startswith("--seed="):
            seed = int(a.split("=", 1)[1])
        if a.startswith("--page="):
            page = a.split("=", 1)[1]

    threading.Thread(target=serve, daemon=True).start()
    time.sleep(0.3)
    d = make_driver()
    d.set_script_timeout(150)
    fails = []

    def check(desc, val, detail=None):
        ok = bool(val) and not isinstance(val, str)
        print(f"[{'ok' if ok else 'FAIL'}] {desc}" + (f"   ({detail})" if ok and detail is not None else "") + (f" -> {val}" if not ok else ""))
        if not ok:
            fails.append(desc)
        return val

    def js(code):
        return d.execute_script(code)

    def wait_playing(timeout=90):
        deadline = time.time() + timeout
        state = None
        while time.time() < deadline:
            state = js("return game ? game.state : 'nogame'")
            if state == "playing":
                break
            time.sleep(0.3)
        time.sleep(1.0)
        return state

    def ran(res):
        """A probe block reports {error: ...} when it threw."""
        if isinstance(res, dict) and "error" in res:
            print("   probe error:", res["error"])
            return False
        return isinstance(res, dict)

    try:
        d.get(f"http://127.0.0.1:{PORT}/{page}")
        time.sleep(1.5)
        d.set_window_size(1280, 720)
        js(f"game.startWorld({{ name: 'PlayTest', seed: {seed}, mode: 'survival' }})")
        check("world entered playing state", wait_playing() == "playing")

        # ================================================================== first impression
        res = js(r"""
            const g = game, w = g.world, p = g.player, out = {};
            out.time = w.time;
            out.secToNight = Math.round((0.524 - w.time) * 1200);      // the light drops below "night" at 0.524
            out.animals = g.mobs.mobs.filter(m => m.def.passive).length;
            out.goal = document.getElementById('goal').textContent;
            out.goalShown = document.getElementById('goal').classList.contains('shown');
            out.next = Advancements.nextGoal(p) && Advancements.nextGoal(p).id;
            out.compassShown = !document.getElementById('compass').classList.contains('hidden');
            out.coords = document.getElementById('coords').textContent;
            out.wantCoords = `X ${Math.floor(p.pos.x)}  Y ${Math.floor(p.pos.y)}  Z ${Math.floor(p.pos.z)}`;
            out.badIcons = ADVANCEMENTS.filter(a => !itemIconURL(a.icon)).map(a => a.id);
            out.badHas = ADVANCEMENTS.flatMap(a => (a.has || []).filter(id => !I.map[id]));
            out.badTabs = ADVANCEMENTS.map(a => a.tab).filter(t => !Advancements.tabs.some(tb => tb.id === t));
            out.hudFits = ['compass', 'coords', 'goal', 'advToast'].every(id => { const r = document.getElementById(id).getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.left >= 0 && r.right <= innerWidth; });
            return out;
        """)
        print("start:", res)
        if ran(res):
            check("a new world begins at dawn", res["time"] < 0.06, f"time {res['time']}")
            check("with most of a day before nightfall", res["secToNight"] > 540, f"{res['secToNight']} s")
            check("animals are waiting at the spawn", res["animals"] >= 2, f"{res['animals']} animals")
            check("the HUD shows the first goal", res["goalShown"] and "Getting Wood" in res["goal"] and res["next"] == "wood")
            check("the compass strip and the coordinates are shown", res["compassShown"] and res["hudFits"])
            check("the coordinates match the player", res["coords"] == res["wantCoords"])
            check("every advancement has a real icon, real item ids and a tab", not res["badIcons"] and not res["badHas"] and not res["badTabs"])
        else:
            check("first impression: the probe ran", False, res)
        # the first sunset brings one hint about the night
        res = js("const w = game.world, t = w.time; w.time = 0.4599; return t;")
        time.sleep(0.6)
        res2 = js("const t = document.getElementById('toast').textContent; game.world.time = 0.03; game._sunsetTold = false; return t;")
        check("the first sunset comes with a hint about the night", "sun is setting" in res2, res2)

        # ================================================================== controls
        res = d.execute_async_script(r"""
            const done = arguments[arguments.length - 1];
            const kd = (type, code) => document.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true, cancelable: true }));
            (async () => {
              try {
                const g = game, w = g.world, p = g.player, b = p.body, out = {};
                const stone = blkId('stone'), slab = blkId('slab_stone'), stair = blkId('stairs_stone');
                // a runway 40-odd blocks from the spawn, high over the terrain, 3 lanes wide, air cleared
                const y0 = 70;
                let x0 = 0, z0 = 0;
                for (let attempt = 0; attempt < 12 && !x0; attempt++) {
                    const cx = Math.floor(p.pos.x) + 40 + attempt * 7, cz = Math.floor(p.pos.z) + 40;
                    let free = true;
                    for (let dx = -4; dx <= 4 && free; dx++) for (let dz = -15; dz <= 4 && free; dz++)
                        for (let y = y0 - 3; y < WORLD_H - 1; y++) if (w.getBlock(cx + dx, y, cz + dz) !== 0) { free = false; break; }
                    if (free) { x0 = cx; z0 = cz; }
                }
                if (!x0) return done({ error: 'no free air for the runway' });
                if (!w.readyAround(x0, z0)) return done({ error: 'the runway is outside the ready chunks' });
                for (let dz = 3; dz >= -13; dz--) for (let dx = -2; dx <= 2; dx++) {
                    w.setBlock(x0 + dx, y0 - 1, z0 + dz, stone);
                    for (let y = y0; y < WORLD_H - 1; y++) w.setBlock(x0 + dx, y, z0 + dz, 0);
                }
                const put = (x, y, z, id, facing) => w.setBlock(x, y, z, id, facing === undefined ? undefined : { meta: { facing } });
                // lane 0: a slab, then four stairs, then a landing with a wall at its end
                put(x0, y0, z0 - 2, slab);
                put(x0, y0, z0 - 3, stair, 2); put(x0, y0 + 1, z0 - 4, stair, 2); put(x0, y0 + 2, z0 - 5, stair, 2); put(x0, y0 + 3, z0 - 6, stair, 2);
                for (let dx = -1; dx <= 1; dx++) for (let dz = -7; dz >= -11; dz--) put(x0 + dx, y0 + 3, z0 + dz, stone);
                for (let y = y0 + 4; y < WORLD_H - 1; y++) put(x0, y, z0 - 12, stone);
                const place = (x, y, z) => { b.pos.x = x; b.pos.y = y; b.pos.z = z; b.vel.x = b.vel.y = b.vel.z = 0; b.onGround = false; p.fallStart = null; p.yaw = 0; p.pitch = 0; };
                const raf = () => new Promise(requestAnimationFrame);
                const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
                const settle = async () => { for (let i = 0; i < 4; i++) await raf(); };

                // --- auto-step: a slab and four stairs climbed without the jump key
                place(x0 + 0.5, y0 + 0.01, z0 + 2.5); await settle();
                let maxY = -99, jumped = false, fell = false;
                g.keys.KeyW = true;
                const t0 = performance.now();
                while (performance.now() - t0 < 3000) { await raf(); maxY = Math.max(maxY, b.pos.y - y0); if (b.vel.y > 3) jumped = true; if (b.pos.y < y0 - 0.5) fell = true; }
                g.keys.KeyW = false;
                out.step = { rise: +maxY.toFixed(2), final: +(b.pos.y - y0).toFixed(2), jumped, fell, space: g.keys.Space };

                // --- a jump is one physics step with input.space, exactly as the game loop feeds it
                const tap = () => p.update(1 / 60, Object.assign({}, g.input, { space: true }));
                const falling = async (dropH) => { place(x0 + 1.5, y0 + dropH, z0 + 2.5); await settle(); };
                const landed = async () => { const t = performance.now(); while (!b.onGround && performance.now() - t < 4000) await raf(); return b.onGround; };
                const jumpedWithin = async (ms) => { const t = performance.now(); while (performance.now() - t < ms) { await raf(); if (b.vel.y > 5) return true; } return false; };

                // jump buffer: the press lands a few frames too early, and still jumps on touchdown
                await falling(2.6);
                while (b.pos.y - y0 > 0.5) await raf();
                tap();
                out.bufferWait = Math.round((b.pos.y - y0) * 100) / 100;
                const onGround1 = await landed();
                out.buffered = onGround1 && await jumpedWithin(300);
                // ...but a press half a second too early has expired by touchdown
                await falling(2.6);
                while (b.onGround) await raf();
                tap();
                const onGround2 = await landed();
                out.tooEarly = onGround2 && !(await jumpedWithin(300));

                // coyote time: walking off an edge, a press right after still jumps
                const ledge = async (waitMs) => {
                    place(x0 + 1.5, y0 + 4.01, z0 - 9.5); await settle();
                    g.keys.KeyW = true;
                    const t = performance.now();
                    while (b.onGround && performance.now() - t < 5000) await raf();
                    g.keys.KeyW = false;
                    if (waitMs) await sleep(waitMs);
                    tap();
                    return await jumpedWithin(250);
                };
                out.coyote = await ledge(0);
                out.coyoteLate = await ledge(280);

                // --- double-tapping W sprints; letting go of W stops it
                place(x0 + 0.5, y0 + 0.01, z0 + 2.5); await settle();
                kd('keydown', 'KeyW'); kd('keyup', 'KeyW'); kd('keydown', 'KeyW');
                out.latch = g.sprintLatch === true;
                const t1 = performance.now();
                while (performance.now() - t1 < 1200) await raf();
                out.sprinting = p.sprinting === true;
                out.speed = +Math.hypot(b.vel.x, b.vel.z).toFixed(2);
                kd('keyup', 'KeyW');
                await sleep(400);
                out.latchCleared = !g.sprintLatch && !p.sprinting;

                // --- holding the right button keeps placing; nothing is ever placed inside the player
                place(x0 + 0.5, y0 + 0.01, z0 + 2.5); await settle();
                const count = () => { let n = 0; for (let dx = -3; dx <= 3; dx++) for (let y = y0 - 1; y <= y0 + 3; y++) for (let dz = -8; dz <= 3; dz++) if (w.getBlock(x0 + dx, y, z0 + dz) === stone) n++; return n; };
                p.inv.clear(); p.inv.add('stone', 20); p.selected = 0;
                p.pitch = -0.6; g.updateCamera(0.016);
                const before = count();
                g.mouse.rmb = true; await sleep(750); g.mouse.rmb = false;
                out.placed = count() - before;
                out.blocksLeft = p.inv.count('stone');
                const bb = b.aabb();
                out.bodyFree = w.getCollisionBoxes(bb.x0 + 0.02, bb.y0 + 0.02, bb.z0 + 0.02, bb.x1 - 0.02, bb.y1 - 0.02, bb.z1 - 0.02).length === 0;
                // looking straight down, the only free neighbour of the ground is the player's own legs
                p.pitch = -Math.PI / 2; g.updateCamera(0.016); await sleep(120);
                g.mouse.rmb = true; await sleep(600); g.mouse.rmb = false;
                out.feetClear = w.getBlock(x0, y0, z0 + 2) === 0 && w.getBlock(x0, y0 + 1, z0 + 2) === 0;
                p.pitch = 0; g.updateCamera(0.016);
                // back to the spawn, unhurt
                p.hp = 20; p.hunger = 20; p.fallStart = null;
                const sp = p.spawn; b.pos = { x: sp.x, y: sp.y + 0.5, z: sp.z }; b.vel.x = b.vel.y = b.vel.z = 0;
                done(out);
              } catch (e) { done({ error: String(e) + ' @ ' + (e.stack || '').split('\n')[1] }); }
            })();
        """)
        print("controls:", res)
        if ran(res):
            s = res["step"]
            check("walking up a slab and four stairs needs no jump key", s["rise"] > 3.9 and abs(s["final"] - 4) < 0.06 and not s["jumped"] and not s["fell"],
                  f"rose {s['rise']} blocks, jumped={s['jumped']}")
            check("a jump pressed just before landing still jumps on touchdown", res["buffered"], f"pressed {res['bufferWait']} blocks up")
            check("a pressed jump half a second too early has expired by touchdown", res["tooEarly"])
            check("a press just after walking off an edge still jumps (coyote time)", res["coyote"])
            check("a late press after an edge does not", not res["coyoteLate"])
            check("double-tapping W starts a sprint", res["latch"] and res["sprinting"] and res["speed"] > 4.6, f"{res['speed']} m/s")
            check("letting go of W ends the sprint", res["latchCleared"])
            check("holding the right button keeps placing blocks", res["placed"] >= 2 and res["blocksLeft"] <= 18, f"{res['placed']} placed in 0.75 s")
            check("a placed block never ends up inside the player", res["bodyFree"] and res["feetClear"])
        else:
            check("controls: the probe ran", False, res)

        # ================================================================== recipe book
        res = js(r"""
            const g = game, p = g.player, out = {};
            const root = document.getElementById('invScreen');
            const find = (label) => [...root.querySelectorAll('.recipeEntry')].find(e => e.querySelector('img').src === itemIconURL(label));
            const click = (el, shift) => el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, shiftKey: !!shift }));
            const inv = () => p.inv.slots.filter(Boolean).map(s => s.id + 'x' + s.count).sort();
            const toast = () => document.getElementById('toast').textContent;
            p.inv.clear(); p.inv.add('log_oak', 3);
            UI.buildInventoryScreen(p, false); UI.show('inv');
            out.open = UI.open;
            out.bookShown = !root.querySelector('.recipeBook').classList.contains('hidden');
            out.entries = root.querySelectorAll('.recipeEntry').length;
            out.makeable = root.querySelectorAll('.recipeEntry:not(.unavailable):not(.inactive)').length;
            out.books = document.querySelectorAll('.recipeBook').length;
            // one click lays the recipe out in the grid
            click(find('planks'));
            out.laid = { grid: UI.craft.grid.map(s => s && s.id), result: UI.craftResult && UI.craftResult.id + 'x' + UI.craftResult.count };
            // taking the result moves it to the inventory and empties the grid
            click(root.querySelector('.resultSlot'), true);
            out.taken = { inv: inv(), gridEmpty: UI.craft.grid.every(s => !s) };
            click(find('crafting_table'));
            out.tableLaid = { grid: UI.craft.grid.map(s => s && s.id), result: UI.craftResult && UI.craftResult.id };
            click(root.querySelector('.resultSlot'), true);
            out.afterTable = inv();
            // shift-click on an entry crafts as many as the ingredients allow, straight into the inventory
            click(find('planks'), true);
            out.craftAll = inv();
            // twelve planks make three tables in one shift-click
            p.inv.clear(); p.inv.add('planks', 12);
            UI.refreshRecipeBook();
            click(find('crafting_table'), true);
            out.tables = { n: p.inv.count('crafting_table'), planks: p.inv.count('planks') };
            // with nothing left to make it from, the entry is dim and a click does nothing
            UI.refreshRecipeBook();
            out.dimAfter = find('crafting_table').classList.contains('unavailable');
            const n0 = p.inv.slots.filter(Boolean).length;
            click(find('crafting_table'), true);
            out.dimNoCraft = p.inv.slots.filter(Boolean).length === n0;
            // a three-wide recipe cannot be laid out here: its entry says so
            out.pickaxeIn2x2 = find('wood_pickaxe').classList.contains('inactive');
            // 3x3 recipes are marked in the 2x2 grid and refused there
            p.inv.clear(); p.inv.add('cobble', 8); UI.refreshRecipeBook();
            out.furnaceIn2x2 = find('furnace').classList.contains('inactive');
            click(find('furnace'), true);
            out.needsTable = p.inv.slots.filter(Boolean).length === 1 && p.inv.count('cobble') === 8 && toast().includes('crafting table');
            // search and tabs filter the list
            const search = root.querySelector('.bookSearch'); search.value = 'pick'; search.dispatchEvent(new Event('input'));
            const pickIcons = ['wood_pickaxe', 'stone_pickaxe', 'iron_pickaxe', 'gold_pickaxe', 'diamond_pickaxe'].map(itemIconURL);
            out.search = { n: root.querySelectorAll('.recipeEntry').length, all: [...root.querySelectorAll('.recipeEntry img')].every(i => pickIcons.includes(i.src)) };
            search.value = ''; search.dispatchEvent(new Event('input'));
            [...root.querySelectorAll('.bookTab')].find(b => b.textContent === 'Tools').click();
            out.toolsTab = { count: root.querySelectorAll('.recipeEntry').length, all: [...root.querySelectorAll('.recipeEntry img')].every(i => RECIPES.some(r => I.map[r.out] && I.map[r.out].category === 'tools' && itemIconURL(r.out) === i.src)) };
            [...root.querySelectorAll('.bookTab')].find(b => b.textContent === 'All').click();
            // the toggle hides and shows the book
            const btn = root.querySelector('.bookToggle'); btn.click();
            out.hidden = root.querySelector('.recipeBook').classList.contains('hidden') && !btn.classList.contains('on');
            btn.click();
            out.shown = !root.querySelector('.recipeBook').classList.contains('hidden') && btn.classList.contains('on');
            // a tooltip under the mouse goes away when the screen closes
            find('planks').dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
            out.tipShown = UI.els.tooltip.style.display === 'block' && UI.els.tooltip.textContent.includes('Oak Planks');
            UI.close();
            out.tipGone = UI.els.tooltip.style.display === 'none';
            return out;
        """)
        print("recipe book:", res)
        if ran(res):
            check("recipe book: the inventory opens with the book beside the grid", res["open"] == "inv" and res["bookShown"] and res["entries"] > 120 and res["makeable"] >= 1,
                  f"{res['entries']} recipes, {res['makeable']} makeable from the inventory")
            check("recipe book: only one book exists in the document", res["books"] == 1)
            check("recipe book: one click lays a recipe out", res["laid"]["grid"][0] == "log_oak" and res["laid"]["result"] == "planksx4")
            check("recipe book: the result is crafted into the inventory", res["taken"]["inv"] == ["log_oakx2", "planksx4"] and res["taken"]["gridEmpty"])
            check("recipe book: a crafting table follows the same way", res["tableLaid"]["result"] == "crafting_table" and res["afterTable"] == ["crafting_tablex1", "log_oakx2"])
            check("recipe book: shift-click crafts as many as possible", res["craftAll"] == ["crafting_tablex1", "planksx8"])
            check("recipe book: shift-click makes three tables from twelve planks", res["tables"]["n"] == 3 and res["tables"]["planks"] == 0)
            check("recipe book: what cannot be made is dim and does nothing", res["dimAfter"] and res["dimNoCraft"])
            check("recipe book: a three-wide recipe is marked as needing the table", res["pickaxeIn2x2"])
            check("recipe book: 3x3 recipes are marked and refused in the 2x2 grid", res["furnaceIn2x2"] and res["needsTable"])
            check("recipe book: search and tabs filter the list", res["search"]["all"] and res["search"]["n"] == 5 and res["toolsTab"]["all"] and res["toolsTab"]["count"] > 20,
                  f"search {res['search']['n']}, tools {res['toolsTab']['count']}")
            check("recipe book: the toggle hides and shows it", res["hidden"] and res["shown"])
            check("recipe book: no tooltip lingers after the screen closes", res["tipShown"] and res["tipGone"])
        else:
            check("recipe book: the probe ran", False, res)

        res = js(r"""
            const g = game, p = g.player, out = {};
            const root = document.getElementById('tableScreen');
            const find = (label) => [...root.querySelectorAll('.recipeEntry')].find(e => e.querySelector('img').src === itemIconURL(label));
            p.inv.clear(); p.inv.add('cobble', 8);
            UI.buildInventoryScreen(p, true); UI.show('table');
            out.open = UI.open;
            out.bookShown = !root.querySelector('.recipeBook').classList.contains('hidden');
            out.inactive = root.querySelectorAll('.recipeEntry.inactive').length;
            out.furnaceReady = !find('furnace').classList.contains('unavailable') && !find('furnace').classList.contains('inactive');
            find('furnace').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, shiftKey: true }));
            out.inv = p.inv.slots.filter(Boolean).map(s => s.id + 'x' + s.count);
            // nine planks and six sticks make three pickaxes, each with its durability
            p.inv.clear(); p.inv.add('planks', 9); p.inv.add('stick', 6); UI.refreshRecipeBook();
            find('wood_pickaxe').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, shiftKey: true }));
            const picks = p.inv.slots.filter(s => s && s.id === 'wood_pickaxe');
            out.tools = { n: picks.length, ok: picks.length === 3 && picks.every(s => s.count === 1 && s.dur === I.map.wood_pickaxe.maxDur), maxDur: I.map.wood_pickaxe.maxDur, durs: picks.map(s => s.dur), left: p.inv.slots.filter(Boolean).length };
            UI.close();
            return out;
        """)
        print("crafting table:", res)
        check("recipe book: the crafting table's book offers every recipe, 3x3 ones included", ran(res) and res["open"] == "table" and res["bookShown"] and res["inactive"] == 0 and res["furnaceReady"] and res["inv"] == ["furnacex1"])
        check("recipe book: at the table, tools come out one per slot with full durability", ran(res) and res["tools"]["ok"] and res["tools"]["left"] == 3,
              f"{res['tools']['n']} pickaxes, durability {res['tools']['durs']} of {res['tools']['maxDur']}" if ran(res) else res)

        # ================================================================== advancements
        res = d.execute_async_script(r"""
            const done = arguments[arguments.length - 1];
            (async () => {
              try {
                const g = game, p = g.player, out = {};
                const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
                const next = () => { const n = Advancements.nextGoal(p); return n && n.id; };
                p.adv = {}; p.advFlags = {}; UI._goalId = null;
                p.inv.clear(); p.inv.add('log_oak', 1); await sleep(300);
                out.wood = { earned: !!p.adv.wood, next: next(), toast: document.getElementById('advToast').textContent.replace(/\s+/g, ' '), shown: document.getElementById('advToast').classList.contains('shown') };
                p.inv.add('planks', 4); await sleep(300);
                out.planks = { earned: !!p.adv.planks, next: next() };
                p.inv.add('crafting_table', 1); await sleep(300);
                p.inv.add('wood_pickaxe', 1); await sleep(300);
                p.inv.add('stone_pickaxe', 1); await sleep(300);
                out.chain = { table: !!p.adv.table, pick: !!p.adv.pick, stonePick: !!p.adv.stone_pick, next: next() };
                out.goalText = document.getElementById('goal').textContent;
                // a goal earned out of order (chest loot) moves the hint past the stale goals
                p.adv = { iron: 1 }; out.outOfOrder = next();
                p.adv = {}; out.fresh = next();
                p.adv = {}; for (const a of ADVANCEMENTS) if (a.tab === 'start') p.adv[a.id] = 1;
                out.allDone = next();
                // events
                p.adv = {}; p.advFlags = {};
                const z = g.mobs.spawn('zombie', p.pos.x + 6, p.pos.y + 1, p.pos.z + 6);
                g.projectiles.onHitMob(z, true);
                out.arrows = { hit: !!p.adv.arrow, hunter: !!p.adv.hunter };
                const before = Object.keys(p.adv).length;
                g.projectiles.onHitMob(z, true);
                out.noDoubleToast = Object.keys(p.adv).length === before;
                for (const f of ['ate', 'slept', 'traded', 'tamed', 'webbed', 'died', 'portal', 'found:village', 'found:mineshaft', 'found:stronghold', 'found:igloo', 'found:desert_pyramid', 'found:desert_well', 'found:pillager_outpost', 'found:ruined_portal']) Advancements.flag(g, f);
                out.events = ['eat', 'sleep', 'trade', 'tame', 'web', 'respawn', 'portal', 'village', 'mineshaft', 'stronghold', 'igloo', 'pyramid', 'well', 'outpost', 'ruined_portal'].filter(id => !p.adv[id]);
                // mining deepslate, the real path
                const bx = Math.floor(p.pos.x) + 5, by = Math.floor(p.pos.y) + 3, bz = Math.floor(p.pos.z) + 5;
                g.world.setBlock(bx, by, bz, blkId('deepslate'));
                g.breakBlockAt(bx, by, bz);
                out.minedDeepslate = !!p.adv.deepslate && g.world.getBlock(bx, by, bz) === 0;
                // a full suit of armour
                p.adv = {};
                ['leather_helmet', 'leather_chestplate', 'leather_leggings', 'leather_boots'].forEach((id, i) => p.armor.set(i, { id, count: 1, dur: I.map[id].maxDur }));
                await sleep(300);
                out.armored = !!p.adv.armor;
                p.armor.slots.fill(null);
                // L opens the screen, the current goal is marked, L closes it
                p.adv = { wood: 1, planks: 1 };
                KEYL;
                out.lOpens = UI.open;
                out.cards = document.querySelectorAll('#advScreen .advCard').length;
                out.marked = [...document.querySelectorAll('#advScreen .advCard.next b')].map(b => b.textContent);
                out.earnedCards = document.querySelectorAll('#advScreen .advCard.earned').length;
                out.allIcons = [...document.querySelectorAll('#advScreen .advCard img')].every(i => i.src.startsWith('data:image'));
                [...document.querySelectorAll('#advScreen .bookTab')].find(b => b.textContent.startsWith('Exploration')).click();
                out.worldTab = document.querySelectorAll('#advScreen .advCard').length;
                KEYL;
                out.lCloses = UI.open;
                out.goalBack = document.getElementById('goal').classList.contains('shown');
                // goals survive a save
                const data = serializeWorld('t', g.world, p, {});
                p.adv = {};
                deserializeWorld(data, g.world, p);
                out.restored = Object.keys(p.adv).sort();
                done(out);
              } catch (e) { done({ error: String(e) + ' @ ' + (e.stack || '').split('\n')[1] }); }
            })();
        """.replace("KEYL;", "document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyL', bubbles: true, cancelable: true }));"))
        print("advancements:", res)
        if ran(res):
            check("advancements: picking up wood earns Getting Wood with a toast", res["wood"]["earned"] and res["wood"]["next"] == "planks" and "Getting Wood" in res["wood"]["toast"] and res["wood"]["shown"])
            check("advancements: the goal follows the classic first-day chain", res["planks"]["earned"] and res["planks"]["next"] == "table" and res["chain"]["table"] and res["chain"]["pick"] and res["chain"]["stonePick"] and res["chain"]["next"] == "sword")
            check("advancements: the HUD names the next goal", "Armed and Ready" in res["goalText"])
            check("advancements: goals earned out of order do not leave a stale hint", res["outOfOrder"] == "iron_pick" and res["fresh"] == "wood" and res["allDone"] is None)
            check("advancements: arrows and kills count, an event only counts once", res["arrows"]["hit"] and res["arrows"]["hunter"] and res["noDoubleToast"])
            check("advancements: every event goal has its trigger", not res["events"], res["events"])
            check("advancements: mining deepslate the real way counts", res["minedDeepslate"])
            check("advancements: a full suit of armour counts", res["armored"])
            check("advancements: L opens and closes the screen", res["lOpens"] == "adv" and res["lCloses"] is None and res["cards"] == 14 and res["worldTab"] == 8 and res["allIcons"])
            check("advancements: the screen marks the current goal and returns the HUD hint on close", res["marked"] == ["Benchmarking"] and res["earnedCards"] == 2 and res["goalBack"])
            check("advancements: goals survive a save", res["restored"] == ["planks", "wood"])
        else:
            check("advancements: the probe ran", False, res)

        # ================================================================== finding your way
        res = js(r"""
            const g = game, p = g.player, out = {};
            p.waypoint = null; p.deathPoint = null;
            KEYB;
            out.set = { wp: !!p.waypoint, toast: document.getElementById('toast').textContent, near: !!p.waypoint && Math.hypot(p.waypoint.x - p.pos.x, p.waypoint.z - p.pos.z) < 2 };
            KEYB;
            out.cleared = p.waypoint === null;
            // the compass conventions: north is -z, east is +x, bearings run clockwise
            out.bearing = { north: Math.abs(bearingOf(0, -1)) < 1e-9, east: Math.abs(bearingOf(1, 0) - Math.PI / 2) < 1e-9, south: Math.abs(bearingOf(0, 1) - Math.PI) < 1e-9, west: Math.abs(bearingOf(-1, 0) + Math.PI / 2) < 1e-9 };
            // a waypoint 30 blocks north, drawn on the strip when facing it
            p.waypoint = { x: Math.floor(p.pos.x) + 0.5, y: p.pos.y, z: Math.floor(p.pos.z) - 30.5 };
            const cv = document.getElementById('compass'), ctx = cv.getContext('2d');
            // cyan-ish: the pinned marker is drawn at half opacity, the sky behind the strip is dark blue
            const cyan = () => { const d = ctx.getImageData(0, 0, cv.width, cv.height).data; let n = 0, sx = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 2] > 140 && d[i + 1] > 110 && d[i] < 150 && d[i + 2] - d[i] > 50) { n++; sx += (i / 4) % cv.width; } return { n, x: n ? Math.round(sx / n) : -1 }; };
            p.yaw = 0; g.cameraMode = 0; g.updateCamera(0.016); UI.updateCompass(g);
            const facing = cyan();
            p.yaw = Math.PI * 0.9; g.updateCamera(0.016); UI.updateCompass(g);
            const away = cyan();
            out.compass = { facingN: facing.n, facingX: facing.x, awayN: away.n, awayX: away.x, width: cv.width };
            out.markers = Nav.markers(g).map(m => m.kind);
            // the minimap draws it too
            if (!UI.minimapVisible) UI.toggleMinimap();
            const mv = document.getElementById('minimap'), mctx = mv.getContext('2d');
            const mapCyan = () => { const md = mctx.getImageData(0, 0, mv.width, mv.height).data; let n = 0; for (let i = 0; i < md.length; i += 4) if (md[i + 2] > 200 && md[i + 1] > 170 && md[i] < 190) n++; return n; };
            UI.updateMinimap(g); const withWp = mapCyan();
            const wp = p.waypoint; p.waypoint = null; UI.updateMinimap(g); const without = mapCyan(); p.waypoint = wp;
            UI.toggleMinimap();
            out.mapGain = withWp - without;
            // the coordinates keep updating when only the compass is switched off
            const coords = document.getElementById('coords');
            UI.settings.compass = false; UI.updateCompass(g);
            const t1 = coords.textContent;
            p.pos.x += 3.5; UI.updateCompass(g);
            out.coordsOnly = { compassHidden: cv.classList.contains('hidden'), coordsShown: !coords.classList.contains('hidden'), moved: coords.textContent !== t1 };
            p.pos.x -= 3.5;
            UI.settings.coords = false; UI.updateCompass(g);
            out.coordsOff = coords.classList.contains('hidden');
            UI.settings.compass = true; UI.settings.coords = true; UI.updateCompass(g);
            out.backOn = !cv.classList.contains('hidden') && !coords.classList.contains('hidden');
            // goal hints can be switched off
            UI.settings.goalHints = false; UI.updateGoal(g);
            out.goalOff = !document.getElementById('goal').classList.contains('shown');
            UI.settings.goalHints = true; UI.updateGoal(g);
            out.goalOn = document.getElementById('goal').classList.contains('shown');
            // dying leaves a marker and says where
            p.inv.add('diamond', 3); p.deathPoint = null; g._deathHandled = false;
            g.onPlayerDied();
            out.death = { point: !!p.deathPoint, info: document.getElementById('deathInfo').textContent, kinds: Nav.markers(g).map(m => m.kind), lost: p.inv.count('diamond') === 0 };
            p.pos.x += 40; Nav.tick(g); out.markerKept = !!p.deathPoint;
            p.pos.x -= 40; Nav.tick(g); out.markerGone = p.deathPoint === null;
            // empty pockets: nothing to go back for, and the screen says so
            p.inv.clear(); p.armor.slots.fill(null); p.deathPoint = null; g._deathHandled = false;
            g.onPlayerDied();
            out.emptyDeath = { noMarker: p.deathPoint === null, info: document.getElementById('deathInfo').textContent };
            p.hp = 20; p.dead = false; g._deathHandled = false;
            // waypoints and death markers survive a save
            p.waypoint = { x: 1, y: 2, z: 3 }; p.deathPoint = { x: 4, y: 5, z: 6 };
            const data = serializeWorld('t', g.world, p, {});
            p.waypoint = null; p.deathPoint = null;
            deserializeWorld(data, g.world, p);
            out.restored = [p.waypoint && p.waypoint.x, p.deathPoint && p.deathPoint.z];
            p.waypoint = null; p.deathPoint = null;
            return out;
        """.replace("KEYB;", "document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyB', bubbles: true, cancelable: true }));"))
        print("navigation:", res)
        if ran(res):
            check("waypoints: B drops one where you stand and says so", res["set"]["wp"] and res["set"]["near"] and "Waypoint set" in res["set"]["toast"])
            check("waypoints: B there again clears it", res["cleared"])
            check("compass: north is -z, east +x, bearings run clockwise", all(res["bearing"].values()))
            check("compass: a waypoint ahead is drawn near the centre", res["compass"]["facingN"] >= 20 and abs(res["compass"]["facingX"] - res["compass"]["width"] / 2) < 20, res["compass"])
            check("compass: a waypoint behind is pinned to the edge", res["compass"]["awayN"] >= 4 and (res["compass"]["awayX"] < 26 or res["compass"]["awayX"] > res["compass"]["width"] - 26))
            check("compass: the markers are home and the waypoint", res["markers"] == ["home", "waypoint"])
            check("minimap: the waypoint is drawn on the map", res["mapGain"] >= 4, f"+{res['mapGain']} px")
            check("settings: coordinates keep updating with the compass off", res["coordsOnly"]["compassHidden"] and res["coordsOnly"]["coordsShown"] and res["coordsOnly"]["moved"])
            check("settings: coordinates and compass can be switched off and on", res["coordsOff"] and res["backOn"])
            check("settings: goal hints can be switched off and on", res["goalOff"] and res["goalOn"])
            check("death: a marker and a line of text say where the things fell", res["death"]["point"] and "✖" in res["death"]["info"] and "death" in res["death"]["kinds"] and res["markerKept"] and res["markerGone"])
            check("death: the things really were dropped", res["death"]["lost"])
            check("death: empty pockets promise no marker", res["emptyDeath"]["noMarker"] and "nothing was lost" in res["emptyDeath"]["info"])
            check("navigation: waypoints and the death marker survive a save", res["restored"] == [1, 6])
        else:
            check("navigation: the probe ran", False, res)

        # ================================================================== difficulty
        res = js(r"""
            const g = game, w = g.world, p = g.player, out = {};
            p.hp = 20; p.hunger = 20; p.saturation = 5; p.adv = {}; p.waypoint = null; p.deathPoint = null;
            const hit = (diff, type) => { w.difficulty = diff; p.hp = 20; p.damage(10, type); return Math.round((20 - p.hp) * 10) / 10; };
            out.mob = {}; out.fall = {};
            for (const diff of ['peaceful', 'easy', 'normal', 'hard']) { out.mob[diff] = hit(diff, 'mob'); out.fall[diff] = hit(diff, 'fall'); }
            out.caps = ['peaceful', 'easy', 'normal', 'hard'].map(diff => DIFFICULTY[diff].hostiles);
            // Peaceful through the settings select: monsters vanish at once, nothing comes out of a spawner
            const z = g.mobs.spawn('zombie', p.pos.x + 6, p.pos.y + 1, p.pos.z + 6);
            out.before = g.mobs.hostileCount();
            g.setPaused(true); UI.show('settings');
            const sel = document.getElementById('setDifficulty'); sel.value = 'peaceful'; sel.dispatchEvent(new Event('change'));
            out.selectSets = w.difficulty;
            out.purgedAtOnce = g.mobs.hostileCount() === 0 && z.dead;
            out.blurb = document.getElementById('setDifficultyBlurb').textContent;
            g.setPaused(false);
            let fired = 0; w.onSpawnerTrigger = () => { fired++; };
            const sx = Math.floor(p.pos.x) + 5, sy = Math.floor(p.pos.y), sz = Math.floor(p.pos.z) + 5, sk = sx + ',' + sy + ',' + sz;
            w.entities.set(sk, { type: 'spawner', kind: 'zombie', cooldown: 0 });
            for (let i = 0; i < 20; i++) w.tickSpawners(1, p);
            out.spawnerPeaceful = fired;
            w.difficulty = 'normal';
            for (let i = 0; i < 20; i++) w.tickSpawners(1, p);
            out.spawnerNormal = fired;
            w.entities.delete(sk);
            w.difficulty = 'peaceful';
            p.hp = 18; p.hunger = 6; p.saturation = 0; p.peaceT = 0;
            return out;
        """)
        print("difficulty:", res)
        if ran(res):
            check("difficulty: monsters hit for 0 / 6 / 10 / 15 on peaceful / easy / normal / hard", res["mob"] == {"peaceful": 0, "easy": 6, "normal": 10, "hard": 15} and res["fall"] == {"peaceful": 10, "easy": 10, "normal": 10, "hard": 10})
            check("difficulty: the hostile caps are 0 / 14 / 24 / 34", res["caps"] == [0, 14, 24, 34])
            check("difficulty: the settings select switches it at once", res["selectSets"] == "peaceful" and "No monsters" in res["blurb"])
            check("difficulty: Peaceful clears the monsters at once", res["before"] >= 1 and res["purgedAtOnce"])
            check("difficulty: a spawner stays silent on Peaceful and runs on Normal", res["spawnerPeaceful"] == 0 and res["spawnerNormal"] >= 1)
        else:
            check("difficulty: the probe ran", False, res)
        time.sleep(3.8)
        res = js("const p = game.player; return { hp: p.hp, hunger: p.hunger, hostiles: game.mobs.hostileCount(), passive: game.mobs.mobs.filter(m => m.def.passive).length };")
        print("peaceful after 3.8 s:", res)
        check("difficulty: Peaceful closes wounds, refills hunger and keeps the animals", ran(res) and res["hp"] == 20 and res["hunger"] >= 9 and res["hostiles"] == 0 and res["passive"] >= 2,
              f"hp {res.get('hp')}, hunger {res.get('hunger')}")
        # starving never takes you below the floor: five hearts on Easy, all the way on Hard
        res = js("const p = game.player; game.world.difficulty = 'easy'; p.hp = 11; p.hunger = 0; p.saturation = 0; p.regenTimer = 3.9; return DIFFICULTY.easy.starveAt;")
        time.sleep(8.8)
        easy = js("return game.player.hp;")
        res2 = js("const p = game.player; game.world.difficulty = 'hard'; p.hp = 11; p.hunger = 0; p.saturation = 0; p.regenTimer = 3.9; return DIFFICULTY.hard.starveAt;")
        time.sleep(4.8)
        hard = js("const p = game.player; const hp = p.hp; game.world.difficulty = 'normal'; p.hp = 20; p.hunger = 20; p.saturation = 5; return hp;")
        print("starvation:", {"easyFloor": res, "easy": easy, "hardFloor": res2, "hard": hard})
        check("difficulty: starving stops at five hearts on Easy and goes on down on Hard", easy == 10 and hard < 10 and res2 == 0, f"easy {easy}, hard {hard}")

        # ================================================================== help, title, persistence
        res = js(r"""
            const g = game, out = {};
            g.setPaused(true);
            document.getElementById('btnPauseHelp').onclick();
            out.helpFromPause = UI.open;
            out.helpHas = ['Your first day', 'Controls', 'Good to know'].every(t => document.getElementById('helpScreen').textContent.includes(t));
            out.keyRows = document.querySelectorAll('#helpScreen table.keys tr').length;
            out.helpFits = (() => { const r = document.querySelector('#helpScreen .panel'); return r.scrollHeight <= r.clientHeight + 2; })();
            ESC; out.escToPause = UI.open;
            document.getElementById('btnAdv').onclick(); out.advFromPause = UI.open;
            ESC; out.escToPause2 = UI.open;
            document.getElementById('btnPauseSettings').onclick(); out.settings = UI.open;
            out.difficultyShown = document.getElementById('setDifficulty').value;
            ESC; out.escToPause3 = UI.open;
            ESC; out.escResumes = g.state === 'playing' && UI.open === null;
            // a known state to take into the save: nothing in hand, the first goal earned
            g.player.inv.clear(); g.player.armor.slots.fill(null); g.drops.clear();
            g.player.adv = { wood: 1 }; g.player.advFlags = {};
            // quit: the world must be listed with its difficulty
            g.world.difficulty = 'hard';
            document.getElementById('btnQuit').onclick();
            return out;
        """.replace("ESC;", "document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', bubbles: true, cancelable: true }));"))
        time.sleep(1.5)
        res2 = js(r"""
            const out = {};
            out.title = game.state === 'title' && !document.getElementById('titleScreen').classList.contains('hidden');
            out.listed = [...document.querySelectorAll('#titleWorlds .worldRow')].map(r => r.textContent.replace(/\s+/g, ' ')).find(t => t.includes('PlayTest')) || '';
            document.getElementById('btnControls').onclick();
            out.helpFromTitle = UI.open === 'help' && document.getElementById('helpScreen').textContent.includes('How to play');
            document.querySelector('#helpScreen button.primary').onclick();
            out.backToTitle = UI.open;
            const sel = document.getElementById('worldDifficulty'); sel.value = 'peaceful'; sel.dispatchEvent(new Event('change'));
            out.titleBlurb = document.getElementById('difficultyBlurb').textContent;
            return out;
        """)
        print("help/title:", res, res2)
        check("help: the pause menu opens it, and Esc backs out one step at a time", ran(res) and res["helpFromPause"] == "help" and res["helpHas"] and res["keyRows"] >= 15 and res["helpFits"]
              and res["escToPause"] == "pause" and res["advFromPause"] == "adv" and res["escToPause2"] == "pause" and res["settings"] == "settings" and res["escToPause3"] == "pause" and res["escResumes"],
              f"{res.get('keyRows') if ran(res) else '?'} key rows")
        check("difficulty: the settings screen shows the world's difficulty", ran(res) and res["difficultyShown"] == "normal")
        check("title: a saved world is listed with its difficulty the moment the title appears", ran(res2) and res2["title"] and "PlayTest" in res2["listed"] and "Hard" in res2["listed"], res2.get("listed") if ran(res2) else res2)
        check("help: the title's Controls button opens it and Back returns", ran(res2) and res2["helpFromTitle"] and res2["backToTitle"] == "title")
        check("title: the difficulty select explains each level", ran(res2) and "No monsters" in res2["titleBlurb"])
        # a saved world comes back on the difficulty it was saved with
        js(r"""
            (async () => {
                const data = await SaveDB.loadWorld('PlayTest');
                const sel = document.getElementById('worldDifficulty'); sel.value = 'easy';
                game.startWorld({ name: 'PlayTest', seed: data.seed, mode: data.mode, save: data });
            })();
        """)
        check("the saved world loads again", wait_playing() == "playing")
        res = js("return { difficulty: game.world.difficulty, state: game.state };")
        print("reloaded:", res)
        check("difficulty: a saved world comes back on the difficulty it was saved with", ran(res) and res["difficulty"] == "hard", res)
        res = js("return { hostiles: game.mobs.hostileCount(), animals: game.mobs.mobs.filter(m => m.def.passive).length, goal: document.getElementById('goal').textContent.slice(0, 40), held: game.player.inv.slots.filter(Boolean).length };")
        print("reloaded world:", res)
        check("a reloaded world has its animals and the next goal waiting", ran(res) and res["animals"] >= 2 and res["held"] == 0 and "Woodwork" in res["goal"], res)

        # ================================================================== west of the origin
        # The chunk keys are numbers. Their decode once went wrong for negative x, which left
        # every chunk west of x = 0 unmeshed (the neighbour lookups landed 65,000 chunks away)
        # and had the unload pass delete it every two seconds - under the player's feet too.
        res = js(r"""
            const out = { bad: [] };
            for (let cx = -300; cx <= 300; cx += 7) for (let cz = -300; cz <= 300; cz += 13) {
                const k = ckey(cx, cz);
                if (ckeyX(k) !== cx || ckeyZ(k) !== cz) out.bad.push([cx, cz]);
            }
            out.neighbours = [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dz]) => { const k = ckey(-7, 3), n = ckey(ckeyX(k) + dx, ckeyZ(k) + dz); return ckeyX(n) === -7 + dx && ckeyZ(n) === 3 + dz; });
            return out;
        """)
        check("chunk keys decode back to their chunk on both sides of the origin", ran(res) and not res["bad"] and res["neighbours"], res["bad"][:4])
        js(r"""
            const g = game, w = g.world, p = g.player, out = {};
            const tx = -321, tz = 65;
            for (let cx = -2; cx <= 2; cx++) for (let cz = -2; cz <= 2; cz++) w.ensureChunk((tx >> 4) + cx, (tz >> 4) + cz);
            let y = w.gen.heightAt(tx, tz) + 5;
            for (; y > 1; y--) if (SOLID[w.getBlock(tx, y - 1, tz)]) break;
            p.body.pos = { x: tx + 0.5, y: y + 0.01, z: tz + 0.5 }; p.body.vel = { x: 0, y: 0, z: 0 }; p.fallStart = null;
            p.hp = 20; p.air = p.maxAir; UI.close();
            window.__west = { x: tx, y, z: tz };
            return true;
        """)
        deadline = time.time() + 40
        ready = False
        while time.time() < deadline and not ready:
            ready = js("""return (function(){ const w = game.world, q = window.__west, cx = q.x >> 4, cz = q.z >> 4; let n = 0;
                for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) { const c = w.chunks.get(ckey(cx + dx, cz + dz)); if (c && c.meshed) n++; }
                return w.readyAround(q.x + 0.5, q.z + 0.5) && n >= 20; })()""")
            time.sleep(0.5)
        check("terrain at negative x streams in and gets meshed", ready)
        res = js(r"""
            const g = game, w = g.world, q = window.__west;
            // a change that exists in the chunk only (not in the saved edits): it must survive
            w.setBlock(q.x + 3, q.y + 3, q.z, blkId('gold_block'), { save: false });
            window.__westChunk = w.chunks.get(ckey(q.x >> 4, q.z >> 4));
            return { marker: w.getBlock(q.x + 3, q.y + 3, q.z) === blkId('gold_block'), chunk: !!window.__westChunk };
        """)
        time.sleep(6.5)      # well past two unload passes
        res2 = js(r"""
            const g = game, w = g.world, q = window.__west, cx = q.x >> 4, cz = q.z >> 4;
            let meshed = 0, generated = 0;
            for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) { const c = w.chunks.get(ckey(cx + dx, cz + dz)); if (c && c.generated) generated++; if (c && c.meshed) meshed++; }
            const here = w.chunks.get(ckey(cx, cz));
            return { sameChunk: here === window.__westChunk, marker: w.getBlock(q.x + 3, q.y + 3, q.z) === blkId('gold_block'), meshed, generated, ready: w.readyAround(q.x + 0.5, q.z + 0.5) };
        """)
        print("west of the origin:", res, res2)
        check("the chunk under a player at negative x is neither dropped nor rebuilt", ran(res) and res["marker"] and res["chunk"] and res2["sameChunk"] and res2["marker"], res2)
        check("and the terrain around them stays meshed", ran(res2) and res2["meshed"] >= 20 and res2["generated"] == 25 and res2["ready"], res2)

        # ================================================================== performance
        res = js(r"""
            const w = new World(%d, new THREE.Scene());
            let n = 0, meshMs = 0, worst = 0;
            for (let cx = -2; cx <= 2; cx++) for (let cz = -2; cz <= 2; cz++) {
                const c = w.ensureChunk(cx, cz);
                const t = performance.now();
                Mesher.buildChunk(w, c);
                const ms = performance.now() - t;
                meshMs += ms; worst = Math.max(worst, ms); n++;
            }
            w.dispose();
            return { n, avg: +(meshMs / n).toFixed(2), worst: +worst.toFixed(2) };
        """ % seed)
        print("meshing:", res)
        check("performance: a chunk meshes in a few milliseconds on average", ran(res) and res["avg"] < 12 and res["worst"] < 40, f"avg {res['avg']} ms, worst {res['worst']} ms" if ran(res) else res)
        res = d.execute_async_script(r"""
            const done = arguments[arguments.length - 1];
            const g = game;
            const kd = (type, code) => document.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true, cancelable: true }));
            g.player.yaw = 0; g.player.pitch = 0;
            // sprint straight ahead for 7 seconds while new chunks stream in
            kd('keydown', 'KeyW'); kd('keyup', 'KeyW'); kd('keydown', 'KeyW');
            const dts = []; let last = performance.now(); const t0 = last;
            const step = (t) => {
                dts.push(t - last); last = t;
                if (t - t0 < 7000) requestAnimationFrame(step);
                else {
                    kd('keyup', 'KeyW');
                    const sorted = dts.slice(2).sort((a, b) => a - b);
                    const pct = (q) => sorted[Math.floor(sorted.length * q)];
                    done({ frames: sorted.length, median: +pct(0.5).toFixed(1), p90: +pct(0.9).toFixed(1), worst: +sorted[sorted.length - 1].toFixed(1),
                           slow: sorted.filter(x => x > 60).length, chunks: game.world.chunks.size, budget: game.world.streamBudget, moved: Math.round(game.player.pos.z) });
                }
            };
            requestAnimationFrame(step);
        """)
        print("frame pacing while sprinting (software-rendered headless):", res)
        check("performance: sprinting through streaming terrain keeps most frames prompt", ran(res) and res["frames"] > 60 and res["slow"] <= res["frames"] * 0.12,
              f"median {res['median']} ms, p90 {res['p90']} ms, {res['slow']} of {res['frames']} frames over 60 ms, {res['chunks']} chunks" if ran(res) else res)

        errs = js("return window.__errors || [];")
        for e in errs:
            print("[JS-ERROR]", e)
        d.save_screenshot("/tmp/playability_test.png")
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
