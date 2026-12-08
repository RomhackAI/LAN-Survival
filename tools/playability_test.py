#!/usr/bin/env python3
"""Playability integration test: controls (auto-step, jump buffer, coyote time, sprint,
hold-to-place), the recipe book, advancements and goals, compass / waypoints / the death
marker, difficulty levels, the help screen, the dawn start, bodies never phasing, village
life (fleeing villagers, the iron golem, breeding, mob skins and block tiles), getting out
of water and lava, a respawn that leaves the death behind, and the frame budget.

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

        # ================================================================== container screens
        # Inventory, crafting, chest and furnace: labelled trays, the Minecraft conveniences,
        # sorting and bulk transfer - all through the real slots and the real key handler.
        res = js(r"""
            const g = game, p = g.player, w = g.world, out = {};
            const key = (code, extra) => document.dispatchEvent(new KeyboardEvent('keydown', Object.assign({ code, bubbles: true, cancelable: true }, extra || {})));
            const down = (el, o) => el.dispatchEvent(new MouseEvent('mousedown', Object.assign({ bubbles: true, cancelable: true, button: 0 }, o || {})));
            const hover = (el) => el.dispatchEvent(new MouseEvent('mouseenter'));
            const ids = (a) => a.filter(Boolean).map((s) => s.id + 'x' + s.count);
            const fits = (id) => { const q = document.getElementById(id).querySelector('.panel'); return q.getBoundingClientRect().height <= innerHeight && q.scrollHeight <= q.clientHeight + 2; };
            UI._bookOpen = false;
            // ---- 1-9 swaps the hovered slot with that hotbar slot
            p.inv.clear(); p.inv.set(9, { id: 'cobble', count: 30, dur: 0 }); p.inv.set(3, { id: 'bread', count: 5, dur: 0 });
            UI.buildInventoryScreen(p, false); UI.show('inv');
            const root = document.getElementById('invScreen');
            const mainSlot = (i) => root.querySelectorAll('.invGrid .slot')[i - 9];
            const armorSlot = (i) => root.querySelectorAll('.armorBox .slot')[i];
            hover(mainSlot(9)); key('Digit4');
            out.swap = { main: ids([p.inv.get(9)]), hot: ids([p.inv.get(3)]) };
            hover(armorSlot(1)); key('Digit4');                                    // bread is no chestplate
            out.armorRefuse = ids([p.armor.get(1), p.inv.get(3)]);
            p.inv.set(3, { id: 'iron_chestplate', count: 1, dur: 240 }); UI.refreshOpen();
            hover(armorSlot(1)); key('Digit4');
            out.armorTake = { worn: ids([p.armor.get(1)]), hot: ids([p.inv.get(3)]) };
            // ---- the second click of a double-click gathers every stack of that kind
            p.inv.clear();
            p.inv.set(9, { id: 'coal', count: 20, dur: 0 }); p.inv.set(12, { id: 'coal', count: 30, dur: 0 }); p.inv.set(20, { id: 'coal', count: 40, dur: 0 }); p.inv.set(21, { id: 'iron_ore', count: 9, dur: 0 });
            UI.refreshOpen();
            down(mainSlot(9), { detail: 1 });
            out.pickup = { cursor: ids([UI.cursor]), slot: ids([p.inv.get(9)]) };
            down(mainSlot(9), { detail: 2 });
            out.gather = { cursor: ids([UI.cursor]), left: p.inv.slots.filter(Boolean).map((s) => s.id + 'x' + s.count) };
            UI.cursor = null; UI.renderCursor();
            // ---- Q drops one from the hovered slot, Ctrl+Q the whole stack
            p.inv.clear(); p.inv.set(9, { id: 'diamond', count: 7, dur: 0 }); UI.refreshOpen();
            const drops0 = g.drops.drops.length;
            hover(mainSlot(9)); key('KeyQ');
            const afterQ = p.inv.get(9) && p.inv.get(9).count;
            hover(mainSlot(9)); key('KeyQ', { ctrlKey: true });
            out.drop = { afterQ, afterCtrlQ: p.inv.get(9), newDrops: g.drops.drops.length - drops0 };
            // ---- Sort: equal stacks merged, then blocks, food, tools and combat, materials, by name
            p.inv.clear();
            p.inv.set(9, { id: 'coal', count: 20, dur: 0 }); p.inv.set(10, { id: 'cobble', count: 30, dur: 0 }); p.inv.set(11, { id: 'coal', count: 40, dur: 0 }); p.inv.set(12, { id: 'cobble', count: 50, dur: 0 });
            p.inv.set(13, { id: 'bread', count: 3, dur: 0 }); p.inv.set(14, { id: 'wood_pickaxe', count: 1, dur: 59 }); p.inv.set(15, { id: 'iron_sword', count: 1, dur: 250 }); p.inv.set(0, { id: 'dirt', count: 9, dur: 0 });
            UI.refreshOpen();
            [...root.querySelectorAll('.tbtn')].find((b) => b.textContent === 'Sort').click();
            const sorted = p.inv.slots.slice(9, 36).filter(Boolean);
            out.sort = { merged: sorted.filter((s) => s.id === 'cobble').map((s) => s.count).join('+') === '64+16' && sorted.filter((s) => s.id === 'coal').length === 1,
                order: sorted.map((s) => s.id).join(' '), hotbarUntouched: ids([p.inv.get(0)]) };
            // ---- Return takes the crafting grid back into the inventory
            UI.craft.grid = [{ id: 'planks', count: 2, dur: 0 }, null, null, null]; UI.updateCraftResult(p);
            [...root.querySelectorAll('.tbtn')].find((b) => b.textContent === 'Return').click();
            out.returned = { grid: UI.craft.grid.filter(Boolean).length, planks: p.inv.count('planks') };
            // ---- tooltips: what a thing smelts into, what an empty armour slot is, never off the window
            const tip = UI.els.tooltip;
            p.inv.set(9, { id: 'iron_ore', count: 9, dur: 0 }); UI.refreshOpen();
            UI._tipX = innerWidth - 10; UI._tipY = innerHeight - 10;
            hover(mainSlot(9)); const tr = tip.getBoundingClientRect();
            out.tipOre = { smelts: /Smelts into Iron Ingot/.test(tip.textContent), inside: tr.right <= innerWidth && tr.bottom <= innerHeight && tr.left >= 0 && tr.top >= 0 };
            hover(armorSlot(2)); out.tipEmptyArmor = tip.textContent;
            out.ghosts = [...root.querySelectorAll('.armorBox .slot')].every((s) => s.querySelector('.ghost'));
            out.marked = [...root.querySelectorAll('.slot.selected')].length;
            out.trays = [...root.querySelectorAll('.trayCaption')].map((c) => c.textContent.replace(/Return|Sort|Recipes/g, '').trim()).join('|');
            out.fitsInventory = fits('invScreen');
            UI.close();
            // the crafting table, with the recipe book open beside it
            UI._bookOpen = true; UI.buildInventoryScreen(p, true); UI.show('table');
            out.fitsTable = fits('tableScreen');
            out.tableTrays = [...document.querySelectorAll('#tableScreen .trayCaption')].map((c) => c.textContent.replace(/Return/g, '').trim()).join('|');
            UI._bookOpen = false; UI.close();
            // ---- the chest: shift-click both ways, 1-9, Take all, Store all, Sort, and how full it is
            const bx = Math.floor(p.pos.x) + 3, by = Math.floor(p.pos.y), bz = Math.floor(p.pos.z) - 2;
            w.setBlock(bx, by, bz, blkId('chest')); w.setBlock(bx + 1, by, bz, blkId('chest'));
            const ck = bx + ',' + by + ',' + bz;
            const e = w.entities.get(ck), other = w.entities.get(e.pair);
            for (const part of [e, other]) part.items.fill(null);
            e.items[0] = { id: 'cobble', count: 64, dur: 0 }; e.items[1] = { id: 'cobble', count: 13, dur: 0 }; e.items[3] = { id: 'coal', count: 44, dur: 0 }; e.items[5] = { id: 'iron_ingot', count: 22, dur: 0 };
            p.inv.clear(); p.inv.set(9, { id: 'bread', count: 7, dur: 0 }); p.inv.set(10, { id: 'gold_ingot', count: 5, dur: 0 }); p.inv.set(12, { id: 'diamond', count: 12, dur: 0 }); p.inv.set(0, { id: 'torch', count: 30, dur: 0 });
            UI.buildChestScreen(p, ck); UI.show('chest');
            const croot = document.getElementById('chestScreen');
            const btn = (t) => [...croot.querySelectorAll('.tbtn')].find((b) => b.textContent === t);
            const count = () => croot.querySelector('.invCount').textContent;
            const chestAll = () => ids(e.items).concat(ids(other.items));
            out.chestStart = { count: count(), buttons: [...croot.querySelectorAll('.tbtn')].map((b) => b.textContent).join('|'), fits: fits('chestScreen') };
            down(croot.querySelector('.hotrow .slot'), { shiftKey: true });
            out.shiftIn = { hot0: p.inv.get(0), chestHasTorch: chestAll().includes('torchx30'), count: count() };
            down(croot.querySelectorAll('.chestGrid .slot')[5], { shiftKey: true });
            out.shiftOut = { invHasIron: ids(p.inv.slots).includes('iron_ingotx22'), chestHasIron: chestAll().includes('iron_ingotx22') };
            p.inv.set(2, { id: 'apple', count: 3, dur: 0 }); UI.refreshOpen();
            hover(croot.querySelectorAll('.chestGrid .slot')[3]); key('Digit3');
            out.chestSwap = { chest3: ids([e.items[3]]), hot2: ids([p.inv.get(2)]) };
            btn('Store all').click();
            out.storeAll = { invLeft: ids(p.inv.slots), chest: chestAll(), count: count() };
            btn('Sort').click();
            out.chestSorted = chestAll();
            btn('Take all').click();
            out.takeAll = { chestLeft: chestAll().length, inv: ids(p.inv.slots), count: count() };
            for (const part of [e, other]) part.items.fill(null);
            for (let i = 0; i < 27; i++) e.items[i] = { id: 'stone', count: 64, dur: 0 };
            other.items[0] = { id: 'stone', count: 64, dur: 0 }; other.items[1] = { id: 'stone', count: 60, dur: 0 };
            p.inv.clear(); for (let i = 9; i < 20; i++) p.inv.set(i, { id: 'stone', count: 64, dur: 0 });
            UI.refreshOpen(); btn('Store all').click();
            out.chestFull = { stayed: ids(p.inv.slots), merged: other.items[1] && other.items[1].count, count: count() };
            UI.close();
            // ---- the furnace shows its flame and progress while it is open
            const fx = Math.floor(p.pos.x) - 3;
            w.setBlock(fx, by, bz, blkId('furnace'));
            const fk = fx + ',' + by + ',' + bz; const f = w.entities.get(fk);
            f.input = { id: 'iron_ore', count: 7, dur: 0 }; f.fuel = { id: 'coal', count: 12, dur: 0 }; f.cook = 6; f.burn = 5; f.burnMax = 8;
            UI.buildFurnaceScreen(p, fk); UI.show('furnace'); UI.updateFurnace();
            out.furnace = { flame: document.querySelector('#furnaceScreen .flameFill').style.height, progress: document.querySelector('#furnaceScreen .progressFill').style.width,
                slots: document.querySelectorAll('#furnaceScreen .slot').length, fits: fits('furnaceScreen') };
            UI.close();
            w.setBlock(bx, by, bz, 0); w.setBlock(bx + 1, by, bz, 0); w.setBlock(fx, by, bz, 0);
            return out;
        """)
        print("containers:", res if not isinstance(res, dict) else { k: v for k, v in res.items() if k not in ('sort', 'chestSorted', 'takeAll', 'storeAll') })
        if ran(res):
            check("screens: 1-9 swaps the hovered slot with that hotbar slot", res["swap"] == {"main": ["breadx5"], "hot": ["cobblex30"]})
            check("screens: an armour slot takes its own piece and refuses anything else", res["armorRefuse"] == ["cobblex30"] and res["armorTake"] == {"worn": ["iron_chestplatex1"], "hot": []})
            check("screens: a double-click gathers every stack of that item onto the cursor", res["pickup"]["cursor"] == ["coalx20"] and res["gather"]["cursor"] == ["coalx64"] and res["gather"]["left"] == ["coalx26", "iron_orex9"],
                  f"{res['gather']['cursor']} gathered, {res['gather']['left']} left")
            check("screens: Q drops one from the hovered slot and Ctrl+Q the stack", res["drop"] == {"afterQ": 6, "afterCtrlQ": None, "newDrops": 2})
            check("screens: Sort merges stacks and orders them by kind, leaving the hotbar alone", res["sort"]["merged"] and res["sort"]["hotbarUntouched"] == ["dirtx9"] and res["sort"]["order"].startswith("cobble cobble bread"),
                  res["sort"]["order"])
            check("screens: Return empties the crafting grid back into the inventory", res["returned"] == {"grid": 0, "planks": 2})
            check("screens: tooltips say what things smelt into and stay on the window", res["tipOre"]["smelts"] and res["tipOre"]["inside"])
            check("screens: an empty armour slot names itself and shows its outline", res["tipEmptyArmor"] == "Leggings" and res["ghosts"])
            check("screens: the selected hotbar slot is marked in the inventory", res["marked"] == 1)
            check("screens: trays are labelled Armor, Crafting and Inventory", res["trays"] == "Armor|Crafting|Inventory" and res["tableTrays"] == "Crafting|Inventory", res["trays"])
            check("screens: inventory, crafting table, chest and furnace fit without scrolling", res["fitsInventory"] and res["fitsTable"] and res["chestStart"]["fits"] and res["furnace"]["fits"])
            check("screens: the chest has Take all, Store all and Sort, and says how full it is", res["chestStart"]["buttons"] == "Take all|Store all|Sort" and res["chestStart"]["count"] == "4 / 54 used")
            check("screens: shift-click moves between chest and inventory, and the count follows", res["shiftIn"]["hot0"] is None and res["shiftIn"]["chestHasTorch"] and res["shiftIn"]["count"] == "5 / 54 used"
                  and res["shiftOut"]["invHasIron"] and not res["shiftOut"]["chestHasIron"])
            check("screens: 1-9 swaps a chest slot too", res["chestSwap"] == {"chest3": ["applex3"], "hot2": ["coalx44"]})
            check("screens: Store all moves the inventory (not the hotbar) into the chest", res["storeAll"]["invLeft"] == ["iron_ingotx22", "coalx44"] and res["storeAll"]["count"] == "7 / 54 used",
                  f"{res['storeAll']['count']}, left in hand: {res['storeAll']['invLeft']}")
            check("screens: Sort tidies the chest", res["chestSorted"] == ["cobblex64", "cobblex13", "torchx30", "applex3", "breadx7", "diamondx12", "gold_ingotx5"], res["chestSorted"])
            check("screens: Take all empties the chest into the inventory", res["takeAll"]["chestLeft"] == 0 and res["takeAll"]["count"] == "0 / 54 used" and len(res["takeAll"]["inv"]) == 9)
            check("screens: a full chest keeps what did not fit in the inventory", res["chestFull"] == {"stayed": [], "merged": 64, "count": "40 / 54 used"})
            check("screens: the furnace's flame and progress move while it is open", res["furnace"]["flame"] == "17.5px" and res["furnace"]["progress"] == "36px" and res["furnace"]["slots"] == 39)
        else:
            check("container screens: the probe ran", False, res)

        # ================================================================== bodies never phase
        # The resolver once answered any overlap - including one it did not create - by putting
        # the body on the far side of the block. A block appearing in a player was all it took to
        # walk out of a tunnel or rise through the rock. Blocks no longer appear in bodies, and a
        # body that ends up in one anyway is pushed out the shortest way into open space.
        res = d.execute_async_script(r"""
            const done = arguments[arguments.length - 1];
            (async () => {
              try {
                const g = game, w = g.world, p = g.player, b = p.body, out = {};
                const stone = blkId('stone'), sand = blkId('sand');
                const x0 = Math.floor(p.pos.x) + 40, z0 = Math.floor(p.pos.z) + 30;   // inside the streamed chunks
                for (let cx = -1; cx <= 1; cx++) for (let cz = -1; cz <= 1; cz++) w.ensureChunk((x0 >> 4) + cx, (z0 >> 4) + cz);
                if (!w.readyAround(x0 + 0.5, z0 + 0.5)) return done({ error: 'arena chunks not ready' });
                UI.close(); g.state = 'playing';
                // an arena of solid rock, 13 by 13, from y = 40 to the top of the world
                const set = (x, y, z, id, meta) => w.setBlock(x0 + x, y, z0 + z, id, { save: false, meta });
                const arena = () => { for (let x = -6; x <= 6; x++) for (let y = 40; y < WORLD_H; y++) for (let z = -6; z <= 6; z++) set(x, y, z, stone); };
                const carveShaft = () => { for (let y = 41; y < WORLD_H; y++) set(0, y, 0, 0); w.falling.length = 0; };
                const reset = (px, py, pz) => {
                    UI.close(); g.state = 'playing'; p.dead = false; g._deathHandled = false; p.hp = 20; p.hunger = 20; p.saturation = 5; p.fallStart = null; p.fireT = 0; p.gameMode = 'survival';
                    for (const k of Object.keys(g.keys)) g.keys[k] = false; g.mouse.rmb = false; g.mouse.lmb = false;
                    b.pos = { x: x0 + px, y: py, z: z0 + pz }; b.vel = { x: 0, y: 0, z: 0 }; p.yaw = 0; p.pitch = 0;
                };
                let seed = 4242; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
                const steps = (n, each) => { for (let i = 0; i < n; i++) { each && each(i); g._loop(1 / 60); } };
                const rel = () => [+(b.pos.x - x0).toFixed(2), +(b.pos.y - 57).toFixed(2), +(b.pos.z - z0).toFixed(2)];
                // a driver that changes its mind every few frames, like a player mashing keys
                const driver = () => {
                    let hold = 0, k = {};
                    return () => {
                        if (hold-- <= 0) { hold = 4 + Math.floor(rnd() * 30); k = {}; for (const c of ['KeyW', 'KeyA', 'KeyS', 'KeyD']) k[c] = rnd() < 0.45; k.Space = rnd() < 0.3; k.ShiftLeft = rnd() < 0.25; k.KeyR = rnd() < 0.2; p.yaw = rnd() * Math.PI * 2; p.pitch = (rnd() - 0.5) * 0.6; }
                        for (const c of Object.keys(g.keys)) g.keys[c] = !!k[c];
                    };
                };
                // run `each` for n frames: count frames inside solid blocks, frames outside `inside`, and single-frame leaps
                const run = (n, inside, each) => {
                    let stuck = 0, outside = 0, leaps = 0, first = null, last = [b.pos.x, b.pos.y, b.pos.z];
                    for (let i = 0; i < n; i++) {
                        each(i); g._loop(1 / 60);
                        const s = b.stuck(), o = inside && !inside();
                        if (s) stuck++;
                        if (o) { outside++; if (!first) first = { i, pos: rel() }; }
                        if (Math.hypot(b.pos.x - last[0], b.pos.y - last[1], b.pos.z - last[2]) > 1.3) leaps++;
                        last = [b.pos.x, b.pos.y, b.pos.z];
                    }
                    for (const c of Object.keys(g.keys)) g.keys[c] = false;
                    g.mouse.rmb = false;
                    return { frames: n, stuck, outside, leaps, first, end: rel(), hp: p.hp };
                };
                // ---- a 1-wide, 2-tall tunnel with a slab, a stair and a one-block step
                arena();
                for (let x = -6; x <= 6; x++) for (let y = (x <= -3 ? 58 : 57); y <= (x <= -3 ? 59 : 58); y++) set(x, y, 0, 0);
                set(2, 57, 0, blkId('slab_stone')); set(4, 57, 0, blkId('stairs_stone'), { facing: 1 }); set(-3, 58, 0, 0); set(-3, 59, 0, 0); set(-3, 60, 0, 0);
                const inTunnel = () => { const x = b.pos.x - x0, y = b.pos.y - 57, z = b.pos.z - z0; return x > -5.81 && x < 5.81 && z > 0.298 && z < 0.702 && y > -0.01 && y < 2.201; };
                reset(0.5, 57.01, 0.5);
                out.tunnel = run(3000, inTunnel, driver());
                reset(0.5, 57.01, 0.5);
                let mode = 0;
                out.tunnelSneakBack = run(2000, inTunnel, (i) => {
                    if (i % 50 === 0) mode = (mode + 1) % 4;
                    for (const c of Object.keys(g.keys)) g.keys[c] = false;
                    p.yaw = mode === 0 ? Math.PI / 2 : mode === 1 ? -Math.PI / 2 : mode === 2 ? 0.3 : Math.PI + 0.2; p.pitch = 0;
                    g.keys.KeyS = mode < 2; g.keys.KeyW = mode >= 2; g.keys.ShiftLeft = true; g.keys.KeyA = i % 80 < 40; g.keys.Space = i % 70 < 3;
                });
                // ---- a sealed 1x1 shaft with a floor: towering, sand, blocks forced into the legs
                arena(); carveShaft();
                const inShaft = () => Math.abs(b.pos.x - x0 - 0.5) <= 0.21 && Math.abs(b.pos.z - z0 - 0.5) <= 0.21 && b.pos.y >= 40.9 && b.pos.y < WORLD_H - 2;
                reset(0.5, 41.01, 0.5); p.inv.clear(); p.inv.add('cobble', 500); p.selected = 0; p.pitch = -Math.PI / 2;
                out.tower = run(1000, inShaft, (i) => { if (i % 90 === 0) { for (const c of ['KeyW', 'KeyA', 'KeyS', 'KeyD']) g.keys[c] = rnd() < 0.5; p.yaw = rnd() * 6.28; p.pitch = -Math.PI / 2 + (rnd() - 0.5) * 0.5; } g.keys.Space = rnd() < 0.9; g.mouse.rmb = rnd() < 0.9; });
                out.towerRose = +(b.pos.y - 41).toFixed(1);
                arena(); carveShaft(); reset(0.5, 41.01, 0.5);
                const inColumn = () => Math.abs(b.pos.x - x0 - 0.5) <= 0.21 && Math.abs(b.pos.z - z0 - 0.5) <= 0.21 && b.pos.y >= 40.9;
                out.sand = run(1500, inColumn, (i) => { if (i % 20 === 0) set(0, WORLD_H - 1, 0, sand); if (i % 40 === 0) for (const c of ['KeyW', 'KeyA', 'KeyS', 'KeyD']) g.keys[c] = rnd() < 0.5; g.keys.Space = rnd() < 0.7; });
                arena(); carveShaft(); reset(0.5, 41.01, 0.5);
                out.forced = run(700, inColumn, (i) => { g.keys.Space = true; g.keys['Key' + 'WASD'[i % 4]] = true; if (i % 15 === 0) set(0, Math.floor(b.pos.y), 0, stone); });
                out.forcedRose = +(b.pos.y - 41).toFixed(1);
                // ---- a body put into a wall comes back out the same side; deep in rock it stays put
                arena(); for (let x = -2; x <= 2; x++) for (let y = 57; y <= 60; y++) for (let z = -2; z <= 2; z++) set(x, y, z, 0);
                reset(-1.75, 57.01, 0.5);
                const stuck0 = b.stuck();
                const out0 = b.pushOut();
                out.wall = { stuckAtStart: stuck0, pushed: out0, x: +(b.pos.x - x0).toFixed(3), free: !b.stuck() };
                reset(4.5, 62.5, 4.5);
                steps(180, () => { g.keys.Space = true; g.keys.KeyW = true; });
                out.deepRock = { moved: Math.hypot(b.pos.x - x0 - 4.5, b.pos.y - 62.5, b.pos.z - z0 - 4.5) < 1e-6, hp: p.hp };
                // ---- blocks no longer appear in a body: sand, lava, trees, a top slab
                arena(); carveShaft(); reset(0.5, 41.01, 0.5); steps(3);
                set(0, 50, 0, sand); steps(80);
                out.sandSettles = { onHead: B.list[w.getBlock(x0, 43, z0)].name, free: !b.stuck(), samePlace: Math.abs(b.pos.y - 41) < 0.01 };
                arena(); carveShaft(); reset(0.5, 41.0, 0.5);
                set(0, 41, 0, blkId('lava')); set(1, 41, 0, blkId('water'));
                g.setPaused(true);
                w.hardenLava(x0, 41, z0); const inLava = B.list[w.getBlock(x0, 41, z0)].name;
                b.pos.x = x0 - 2.5; w.hardenLava(x0, 41, z0);
                out.lava = { whileIn: inLava, afterLeaving: B.list[w.getBlock(x0, 41, z0)].name };
                g.setPaused(false);
                arena(); for (let x = -3; x <= 3; x++) for (let y = 57; y <= 68; y++) for (let z = -3; z <= 3; z++) set(x, y, z, 0);
                reset(0.5, 57.01, 0.5); set(0, 56, 0, blkId('grass')); set(0, 57, 0, blkId('sapling_oak'));
                w.growTree(x0, 57, z0, false); const sapling = B.list[w.getBlock(x0, 57, z0)].name;
                b.pos.x = x0 - 2.5; w.growTree(x0, 57, z0, false);
                out.tree = { whileStandingThere: sapling, afterLeaving: B.list[w.getBlock(x0, 58, z0)].name };
                arena(); for (let x = -2; x <= 2; x++) for (let y = 57; y <= 60; y++) for (let z = -2; z <= 2; z++) set(x, y, z, 0);
                reset(0.5, 57.01, 0.5); steps(2); set(1, 57, 0, stone);
                p.inv.clear(); p.inv.add('slab_stone', 5); p.selected = 0;
                g.setPaused(true); b.pos.y = 57.6; p.yaw = -Math.PI / 2; p.pitch = -0.708;
                const hit = { x: x0 + 1, y: 57, z: z0, id: stone, face: [-1, 0, 0], dist: 2 };
                const t = g.placementTarget(hit);
                const hy = p.eye().y + p.lookDir().y * hit.dist;
                const half = (hy - Math.floor(hy)) > 0.5 ? 'top' : 'bottom';
                g.placeBlock(hit, p.heldStack(), I.map.slab_stone);
                out.slab = { ownCell: !!(t && t.x === x0 && t.y === 57 && t.z === z0), half, placed: B.list[w.getBlock(x0, 57, z0)].name };
                g.setPaused(false);
                // back to the spawn, unhurt
                p.hp = 20; p.hunger = 20; p.saturation = 5; p.dead = false; g._deathHandled = false;
                for (const k of Object.keys(g.keys)) g.keys[k] = false;
                const sp = p.spawn; b.pos = { x: sp.x, y: sp.y + 0.5, z: sp.z }; b.vel = { x: 0, y: 0, z: 0 };
                done(out);
              } catch (e) { done({ error: String(e) + ' @ ' + (e.stack || '').split('\n').slice(0, 4).join(' | ') }); }
            })();
        """)
        def clean(v):
            return { k: v[k] for k in v if k != 'first' } if isinstance(v, dict) else v
        print("physics:", { k: clean(v) for k, v in res.items() } if isinstance(res, dict) else res)
        if ran(res):
            t = res["tunnel"]
            check("physics: 3000 frames of random movement in a 1-wide tunnel never leave it or enter a wall", t["stuck"] == 0 and t["outside"] == 0 and t["leaps"] == 0, t["end"])
            t = res["tunnelSneakBack"]
            check("physics: sneaking, backing up and strafing in the tunnel stay inside it", t["stuck"] == 0 and t["outside"] == 0 and t["leaps"] == 0)
            t = res["tower"]
            check("physics: towering in a 1x1 shaft with every key mashed stays in the shaft", t["stuck"] == 0 and t["outside"] == 0 and t["leaps"] == 0 and res["towerRose"] > 8,
                  f"rose {res['towerRose']} blocks")
            t = res["sand"]
            check("physics: sand raining down the shaft never lands in the player", t["stuck"] == 0 and t["outside"] == 0 and t["leaps"] == 0, f"ended {t['end']}")
            t = res["forced"]
            check("physics: a block forced into the legs lifts the player onto it instead of through the walls", t["stuck"] == 0 and t["outside"] == 0 and t["leaps"] == 0 and res["forcedRose"] > 5,
                  f"rose {res['forcedRose']} blocks")
            w = res["wall"]
            check("physics: a body put into a wall is pushed back out the side it came from", w["stuckAtStart"] and w["pushed"] and w["pushed"]["axis"] == 'x' and w["pushed"]["dir"] == 1 and w["x"] > -1.71 and w["free"], w)
            rk = res["deepRock"]
            check("physics: a body teleported deep into rock stays where it is", rk["moved"], rk)
            s = res["sandSettles"]
            check("physics: sand settles above a standing player's head", s["onHead"] == 'sand' and s["free"] and s["samePlace"], s)
            l = res["lava"]
            check("physics: lava does not turn to stone around a player standing in it", l["whileIn"] == 'lava' and l["afterLeaving"] == 'obsidian', l)
            t = res["tree"]
            check("physics: a tree waits until the player steps off its sapling", t["whileStandingThere"] == 'sapling_oak' and t["afterLeaving"] == 'log_oak', t)
            s = res["slab"]
            check("physics: a top slab is not placed into the player's own legs", s["ownCell"] and s["half"] == 'top' and s["placed"] == 'air', s)
        else:
            check("physics: the probe ran", False, res)

        # ================================================================== village life
        # Villagers used to run at whoever hit them. Now they run away, the village's iron golem
        # takes the matter up, animals can be bred, and every mob and block wears a painted skin.
        res = d.execute_async_script(r"""
            const done = arguments[arguments.length - 1];
            (async () => {
              try {
                const g = game, w = g.world, p = g.player, out = {};
                const x0 = Math.floor(p.pos.x) + 40, z0 = Math.floor(p.pos.z) + 30;   // inside the streamed chunks
                for (let cx = -1; cx <= 1; cx++) for (let cz = -1; cz <= 1; cz++) w.ensureChunk((x0 >> 4) + cx, (z0 >> 4) + cz);
                if (!w.readyAround(x0 + 0.5, z0 + 0.5)) return done({ error: 'arena chunks not ready' });
                UI.close(); g.state = 'playing'; g.mobs.spawnTimer = 1e9;
                // open air over a floor of stone at y = 59
                for (let x = -6; x <= 10; x++) for (let z = -8; z <= 12; z++) { for (let y = 58; y < WORLD_H; y++) w.setBlock(x0 + x, y, z0 + z, 0, { save: false }); w.setBlock(x0 + x, 59, z0 + z, blkId('stone'), { save: false }); }
                const F = 60.01;
                const run = (n, until) => { for (let i = 0; i < n && !(until && until()); i++) g._loop(1 / 60); };
                const place = (x, z, mode) => {
                    p.setGameMode(mode); p.dead = false; g._deathHandled = false; p.hp = 20; p.hunger = 20; p.fallStart = null; p.fireT = 0;
                    p.body.pos = { x: x0 + x, y: F, z: z0 + z }; p.body.vel = { x: 0, y: 0, z: 0 }; p.yaw = 0; p.pitch = 0;
                };

                // ---- a villager that is hit runs away from the player who hit it
                place(0.5, 3.5, 'survival');
                const v = g.mobs.spawn('villager', x0 + 0.5, F, z0 + 0.5); v.__t = true; v.home = { x: x0, z: z0 };
                const dz0 = v.pos.z - p.pos.z;
                v.takeDamage(1, { x: 0, z: -1 }, p);
                const fleeing = v.fleeT > 0;
                run(75);
                out.flee = { fleeing, dzBefore: +dz0.toFixed(2), dzAfter: +(v.pos.z - p.pos.z).toFixed(2), dxAfter: +(v.pos.x - p.pos.x).toFixed(2) };
                v.dead = true;

                // ---- a golem takes on any monster that comes near, and wins
                const gm = g.mobs.spawn('iron_golem', x0 + 0.5, F, z0 + 0.5); gm.__t = true; gm.home = { x: x0, z: z0 };
                const fo = g.mobs.spawn('spider', x0 + 5.5, F, z0 + 0.5); fo.__t = true;
                const hits = []; const oTD = fo.takeDamage.bind(fo); fo.takeDamage = (n, k, by) => { if (by === gm) hits.push(n); return oTD(n, k, by); };
                let targeted = false;
                run(600, () => { if (gm.target === fo) targeted = true; return fo.dieT >= 0; });
                out.defend = { targeted, hits: hits.length, monsterDead: fo.dieT >= 0 || fo.hp <= 0, golemHp: gm.hp };

                // ---- a player who hurts a villager in a golem's sight is chased off
                const v2 = g.mobs.spawn('villager', x0 + 1.5, F, z0 + 1.5), v3 = g.mobs.spawn('villager', x0 - 1.5, F, z0 + 1.5);
                v2.__t = v3.__t = true;
                place(0.5, 9.5, 'survival');
                gm.golemAnger = 0; gm.target = null;
                v2.takeDamage(1, null, p);
                const angry = gm.golemAnger, scatter = v3.fleeT > 0, hp0 = p.hp;
                let turned = false;
                run(420, () => { if (gm.target === p) turned = true; return p.hp < hp0; });
                out.anger = { golemAnger: angry, neighbourScatters: scatter, turned, playerHp: p.hp, hp0 };
                // ... until it calms down, and never on a creative player
                gm.golemAnger = 0.02; run(4);
                out.anger.calm = gm.golemAnger === 0 && gm.target !== p;
                place(0.5, 9.5, 'creative'); v3.fleeT = 0;
                v2.takeDamage(1, null, p);
                out.anger.creativeIgnored = !(gm.golemAnger > 0) && !(v3.fleeT > 0);

                // ---- a golem slain by a player drops iron
                p.setGameMode('survival');
                const n0 = g.drops.drops.length;
                gm.takeDamage(999, null, p);
                out.golemDrops = g.drops.drops.slice(n0).map(dr => dr.stack.id).sort();
                run(40);

                // ---- four blocks of iron under a pumpkin raise a golem - and the pumpkin has to go on last
                const iron = blkId('iron_block'), pumpkin = I.map.pumpkin;
                const golemsNear = (bx, bz) => g.mobs.mobs.filter(m => m.def.golem && !m.dead && Math.abs(m.pos.x - bx - 0.5) < 1 && Math.abs(m.pos.z - bz - 0.5) < 1).length;
                const build = (shape) => {
                    const bx = x0 - 4, bz = z0 + 4, by = 60;
                    for (let dx = -1; dx <= 1; dx++) for (let dy = 0; dy <= 5; dy++) w.setBlock(bx + dx, by + dy, bz, 0, { save: false });
                    if (shape !== 'none') { w.setBlock(bx, by, bz, iron); w.setBlock(bx, by + 1, bz, iron); }
                    if (shape === 'T') { w.setBlock(bx - 1, by, bz, iron); w.setBlock(bx + 1, by, bz, iron); }
                    p.setGameMode('survival'); p.inv.clear(); p.inv.add('pumpkin', 3); p.selected = 0;
                    // the player hovers straight above, looking down
                    p.body.pos = { x: bx + 0.5, y: by + (shape === 'none' ? 2.2 : 4.2), z: bz + 0.5 }; p.yaw = 0; p.pitch = -Math.PI / 2; p.body.vel = { x: 0, y: 0, z: 0 };
                    const hit = g.rayBlock(false);
                    if (!hit) return { error: 'no block in reach' };
                    g.placeBlock(hit, p.heldStack(), pumpkin);
                    const r = { face: [hit.x - bx, hit.y - by, hit.z - bz, hit.face.join('')], golems: golemsNear(bx, bz), base: B.list[w.getBlock(bx, by, bz)].name, top: B.list[w.getBlock(bx, by + 2, bz)].name, pumpkins: p.inv.count('pumpkin') };
                    if (shape === 'column') {
                        // the arms go on afterwards: the pumpkin is already sitting there, so nothing happens
                        w.setBlock(bx - 1, by, bz, iron, { save: false }); w.setBlock(bx + 1, by, bz, iron, { save: false });
                        r.golemsAfterArms = golemsNear(bx, bz);
                    }
                    return r;
                };
                out.buildT = build('T');
                out.advGolem = !!p.adv.golem;
                g.mobs.mobs.filter(m => m.def.golem && !m.dead).forEach(m => m.dead = true);
                run(40);                                   // the fallen golem is cleared away; no blocks go into a body
                out.buildColumn = build('column');
                out.buildNone = build('none');

                // ---- breeding: feed two animals and they run to each other; the baby is born between them
                place(9.5, 10.5, 'survival');
                const cowA = g.mobs.spawn('cow', x0 + 3.5, F, z0 + 6.5), cowB = g.mobs.spawn('cow', x0 + 7.5, F, z0 + 6.5);
                cowA.__t = cowB.__t = true;
                p.inv.clear(); p.inv.add('wheat', 3); p.inv.add('carrot', 1); p.selected = 0;
                const cows = () => g.mobs.mobs.filter(m => m.type === 'cow' && !m.dead && (m.__t || m.baby)).length;
                const cows0 = cows();
                const rWrong = g.mobInteract(cowA, p.inv.slots[1]);
                const lovedAfterWrong = cowA.loveT > 0;
                g.mobInteract(cowA, p.heldStack());
                const lovedA = cowA.loveT > 0;
                run(10);
                const stillTwo = cows();
                g.mobInteract(cowB, p.heldStack());
                const lovedB = cowB.loveT > 0, beforeMeeting = cows();
                run(400, () => cows() > cows0);
                const babies = g.mobs.mobs.filter(m => m.type === 'cow' && m.baby);
                const baby = babies[0];
                out.breed = { wrongFood: !rWrong && !lovedAfterWrong, lovedA, lovedB, noInstantBaby: stillTwo === cows0 && beforeMeeting === cows0, wheatLeft: p.inv.count('wheat'),
                              cowsBefore: cows0, cowsAfter: cows(), babies: babies.length, scale: baby && +baby.group.scale.x.toFixed(2), height: baby && +baby.body.h.toFixed(2), adultHeight: +cowA.body.h.toFixed(2),
                              adv: !!p.adv.bred, cooldown: cowA.breedCd > 0, moved: Math.hypot(cowA.pos.x - cowB.pos.x, cowA.pos.z - cowB.pos.z) < 2.5 };
                out.breed.babyCannotBreed = baby ? g.mobInteract(baby, p.heldStack()) !== true : false;
                if (baby) { baby.growT = 0.02; run(3); }
                out.breed.grown = !!baby && !baby.baby && baby.group.scale.x === 1 && baby.body.h === cowA.body.h;

                // ---- every mob is dressed in a painted skin
                out.skins = {};
                for (const t of Object.keys(MOB_DEFS)) {
                    const m = g.mobs.spawn(t, x0 + 2.5, F, z0 + 10.5);
                    let meshes = 0, skinned = 0;
                    m.group.traverse(o => { if (o.isMesh) { meshes++; if (o.material && o.material.map && o.material.map.image && o.material.map.image.width > 0) skinned++; } });
                    out.skins[t] = { meshes, skinned, head: !!(m.parts && m.parts.head && m.parts.head.material.map) };
                    m.dead = true;
                }

                // ---- block textures: every tile an opaque cube shows is fully painted and has some variety
                const actx = atlasCanvas.getContext('2d'), seen = new Set(), unpainted = [], flat = [];
                for (const bdef of B.list) {
                    if (!bdef || !bdef.id || bdef.shape !== 'cube' || !bdef.opaque) continue;
                    for (const tname of Object.values(bdef.tiles)) {
                        if (seen.has(tname)) continue; seen.add(tname);
                        const idx = typeof tname === 'number' ? tname : TileIndex[tname];
                        const data = actx.getImageData((idx % 16) * 16, (idx >> 4) * 16, 16, 16).data, tones = new Set();
                        let bare = 0;
                        for (let i = 0; i < data.length; i += 4) { if (data[i + 3] < 250) bare++; tones.add(data[i] + ',' + data[i + 1] + ',' + data[i + 2]); }
                        if (bare) unpainted.push(tname + ':' + bare);
                        if (tones.size < 4) flat.push(tname + ':' + tones.size);
                    }
                }
                out.tiles = { checked: seen.size, unpainted, flat };

                // tidy up: the test animals go, and the player is back where they started
                g.mobs.mobs.forEach(m => { if (m.__t || m.baby) m.dead = true; });
                place(0.5, 9.5, 'survival'); p.inv.clear();
                done(out);
              } catch (e) { done({ error: String(e) + ' @ ' + (e.stack || '').split('\n').slice(0, 3).join(' | ') }); }
            })();
        """)
        if ran(res):
            f = res["flee"]
            check("village life: a villager that is hit runs away from the player", f["fleeing"] and f["dzAfter"] < f["dzBefore"] - 1.5 and abs(f["dxAfter"]) < 2, f)
            df = res["defend"]
            check("village life: an iron golem attacks a monster that comes near, and kills it", df["targeted"] and df["hits"] >= 2 and df["monsterDead"] and df["golemHp"] > 0, df)
            a = res["anger"]
            check("village life: hurting a villager near a golem turns the golem on the player", a["golemAnger"] > 0 and a["neighbourScatters"] and a["turned"] and a["playerHp"] < a["hp0"], a)
            check("village life: the golem calms down again, and never turns on a creative player", a["calm"] and a["creativeIgnored"], a)
            check("village life: a golem slain by a player drops iron", "iron_ingot" in res["golemDrops"], res["golemDrops"])
            bo = res["buildT"]
            check("village life: a pumpkin set on four iron blocks raises a golem", bo["golems"] == 1 and bo["base"] == 'air' and bo["top"] == 'air' and bo["pumpkins"] == 2 and res["advGolem"], bo)
            if not (ran(res["buildColumn"]) and ran(res["buildNone"])):
                check("village life: the build probes ran", False, [res["buildColumn"], res["buildNone"]])
            bc = res["buildColumn"]
            check("village life: a pumpkin set before the iron is complete does nothing - even once it is", bc["golems"] == 0 and bc["top"] == 'pumpkin' and bc["golemsAfterArms"] == 0, bc)
            bn = res["buildNone"]
            check("village life: a pumpkin without iron is just a pumpkin", bn["golems"] == 0 and bn["base"] == 'pumpkin' and bn["pumpkins"] == 2, bn)
            br = res["breed"]
            check("village life: only the right food puts an animal in love", br["wrongFood"] and br["lovedA"] and br["lovedB"] and br["wheatLeft"] == 1 and br["noInstantBaby"], br)
            check("village life: two animals in love meet, and a baby is born between them", br["babies"] == 1 and br["cowsAfter"] == br["cowsBefore"] + 1 and br["moved"] and br["scale"] < 0.6 and br["height"] < br["adultHeight"] and br["adv"] and br["cooldown"], br)
            check("village life: a baby cannot breed, and grows up", br["babyCannotBreed"] and br["grown"], br)
            sk = res["skins"]
            check("village life: every mob wears a painted skin", all(v["head"] or v["skinned"] >= max(1, v["meshes"] // 2) for v in sk.values()),
                  ", ".join(f"{k} {v['skinned']}/{v['meshes']}" + ("" if v["head"] else " (head not skinned)") for k, v in sk.items()))
            t = res["tiles"]
            check("block textures: every tile an opaque cube shows is fully painted and varied", not t["unpainted"] and not t["flat"],
                  f"{t['checked']} tiles" + (f"; unpainted {t['unpainted']}, flat {t['flat']}" if t["unpainted"] or t["flat"] else ""))
        else:
            check("village life: the probe ran", False, res)

        # ================================================================== fluids and respawn
        # Nothing could climb out of lava at all - the step up onto a bank was not allowed from
        # it - nor out of any pool whose rim stood a block above the surface; and the flames you
        # died in were still burning when you respawned, because the death screen froze them.
        res = d.execute_async_script(r"""
            const done = arguments[arguments.length - 1];
            (async () => {
              try {
                const g = game, w = g.world, p = g.player, out = {};
                const x0 = Math.floor(p.pos.x) + 40, z0 = Math.floor(p.pos.z) + 30;   // inside the streamed chunks
                for (let cx = -1; cx <= 1; cx++) for (let cz = -1; cz <= 1; cz++) w.ensureChunk((x0 >> 4) + cx, (z0 >> 4) + cz);
                if (!w.readyAround(x0 + 0.5, z0 + 0.5)) return done({ error: 'arena chunks not ready' });
                UI.close(); g.state = 'playing'; g.mobs.spawnTimer = 1e9;
                const set = (x, y, z, id) => w.setBlock(x0 + x, y, z0 + z, id, { save: false, noNeighbor: true });
                const stone = blkId('stone');
                // a stone table with open air over it; the pools are cut into it, their top fluid cell is y = 60
                // and a level bank's top is y = 61
                for (let x = -14; x <= 14; x++) for (let z = -14; z <= 14; z++) for (let y = 54; y <= 74; y++) set(x, y, z, y <= 60 ? stone : 0);
                const run = (n, until) => { let i = 0; for (; i < n && !(until && until()); i++) g._loop(1 / 60); return i; };
                const release = () => { for (const k of Object.keys(g.keys)) g.keys[k] = false; };
                const dive = (x, z, y) => {
                    release();
                    p.setGameMode('creative'); p.flying = false; p.dead = false; p.fireT = 0; p.yaw = 0; p.pitch = 0; p.fallStart = null;
                    p.body.pos = { x, y, z }; p.body.vel = { x: 0, y: 0, z: 0 };
                    run(6);                                                     // let the body settle, so "on ground" is known
                };
                // A pool [x0, x1, z0, z1, fluid, depth, rim]. With push = true, forward and jump are held together;
                // with 'late', forward is held and jump only from the moment the wall is reached; with false,
                // jump alone. Returns the seconds until the player stands on the bank, or 'never'.
                const pool = ([ax, bx, az, bz, fluid, depth, rim], push) => {
                    for (let x = ax; x <= bx; x++) for (let z = az; z <= bz; z++) for (let y = 60; y > 60 - depth; y--) set(x, y, z, blkId(fluid));
                    for (let r = 0; r < rim; r++) for (let x = ax - 1; x <= bx + 1; x++) for (let z = az - 1; z <= bz + 1; z++) if (x === ax - 1 || x === bx + 1 || z === az - 1 || z === bz + 1) set(x, 61 + r, z, stone);
                    const top = 61 + rim;
                    dive(x0 + (ax + bx + 1) / 2, z0 + (az + bz + 1) / 2, 61 - depth + 0.01);
                    g.keys.KeyW = !!push; g.keys.Space = push !== 'late';
                    let wait = push === 'late' ? 100 : 0;
                    const frames = run(600, () => {
                        if (wait > 0 && --wait === 0) g.keys.Space = true;
                        return p.body.pos.y >= top - 0.01 && !p.body.inWater && !p.body.inLava && p.body.onGround;
                    });
                    release();
                    return frames >= 600 ? 'never' : +(frames / 60).toFixed(2);
                };
                out.deepWater = pool([-12, -8, -12, -8, 'water', 2, 0], true);
                out.shallowWater = pool([-5, -1, -12, -8, 'water', 1, 0], true);
                out.waterRim = pool([2, 6, -12, -8, 'water', 2, 1], true);
                out.waterLateJump = pool([-12, -8, -12, -8, 'water', 2, 0], 'late');
                out.deepLava = pool([-12, -8, 2, 6, 'lava', 2, 0], true);
                out.shallowLava = pool([-5, -1, 2, 6, 'lava', 1, 0], true);
                out.lavaRim = pool([2, 6, 2, 6, 'lava', 2, 1], true);
                out.waterNoPush = pool([9, 13, -12, -8, 'water', 2, 0], false);

                // a jump from the middle of a shallow pool, with no bank in reach, is a jump
                const jumpFrom = (fluid) => {
                    for (let x = 9; x <= 13; x++) for (let z = 2; z <= 6; z++) set(x, 60, z, blkId(fluid));
                    dive(x0 + 11.5, z0 + 4.5, 60.01);
                    const grounded = p.body.onGround, y0 = p.body.pos.y;
                    g.keys.Space = true;
                    let peak = y0;
                    for (let i = 0; i < 120; i++) { g._loop(1 / 60); peak = Math.max(peak, p.body.pos.y); }
                    release();
                    return { grounded, rise: +(peak - y0).toFixed(2) };
                };
                out.jumpWater = jumpFrom('water');
                out.jumpLava = jumpFrom('lava');
                // ... and swimming up still works where there is nothing to push against
                for (let x = 9; x <= 13; x++) for (let z = -12; z <= -8; z++) for (let y = 60; y > 58; y--) set(x, y, z, blkId('water'));
                dive(x0 + 11.5, z0 - 10.5, 59.01);
                g.keys.Space = true;
                run(150);
                release();
                out.swamUp = +(p.body.pos.y - 59.01).toFixed(2);

                // a death in lava is left behind on the respawn
                for (let x = -2; x <= 2; x++) for (let z = -2; z <= 2; z++) set(x, 61, z, blkId('lava'));
                const spawn0 = { ...p.spawn };
                p.spawn = { x: x0 + 12.5, y: 61.01, z: z0 + 12.5 };            // dry stone, well away from it
                release();
                p.setGameMode('survival'); p.dead = false; g._deathHandled = false; p.hp = 20; p.hunger = 20; p.fireT = 0; p.fallStart = null;
                p.body.pos = { x: x0 + 0.5, y: 61.05, z: z0 + 0.5 }; p.body.vel = { x: 0, y: 0, z: 0 };
                out.diedAfter = +(run(600, () => p.dead) / 60).toFixed(2);
                out.fireOnDeathScreen = +p.fireT.toFixed(2);
                g.respawnPlayer();
                run(5);
                out.afterRespawn = { fire: p.fireT, hp: p.hp, overlay: document.getElementById('fireOverlay').classList.contains('on'), y: +(p.body.pos.y - 61).toFixed(3) };
                const hp0 = p.hp;
                run(300);
                out.hpFiveSecondsLater = p.hp - hp0;
                p.spawn = spawn0;

                // tidy up: back on their feet where the world began
                release();
                p.setGameMode('survival'); p.dead = false; g._deathHandled = false; p.hp = 20; p.hunger = 20; p.fireT = 0;
                p.body.pos = { x: spawn0.x, y: spawn0.y, z: spawn0.z }; p.body.vel = { x: 0, y: 0, z: 0 };
                done(out);
              } catch (e) { done({ error: String(e) + ' @ ' + (e.stack || '').split('\n').slice(0, 3).join(' | ') }); }
            })();
        """)
        if ran(res):
            for key, label in (("deepWater", "deep water"), ("shallowWater", "shallow water"), ("waterRim", "water behind a rim a block above the surface"),
                               ("deepLava", "deep lava"), ("shallowLava", "shallow lava"), ("lavaRim", "lava behind a rim a block above the surface")):
                check(f"fluids: pushing at the bank with jump held, you climb out of {label} in a few seconds", isinstance(res[key], float) and res[key] <= 4, f"{res[key]} s")
            check("fluids: jump pressed only at the wall still gets you out of deep water", isinstance(res["waterLateJump"], float) and res["waterLateJump"] <= 5, f"{res['waterLateJump']} s")
            check("fluids: jump alone does not lift you out - there has to be something to push against", res["waterNoPush"] == 'never', res["waterNoPush"])
            for key, fluid in (("jumpWater", "water"), ("jumpLava", "lava")):
                j = res[key]
                check(f"fluids: from shallow {fluid}, a jump with no bank in reach is a jump", j["grounded"] and j["rise"] >= 1.2, j)
            check("fluids: you still swim up through deep water", res["swamUp"] >= 1.0, f"rose {res['swamUp']} m")
            a = res["afterRespawn"]
            check("respawn: a death in lava stays behind - no flames, full health, fire overlay off",
                  res["diedAfter"] < 10 and res["fireOnDeathScreen"] > 0 and a["fire"] == 0 and a["hp"] == 20 and not a["overlay"] and abs(a["y"]) < 0.1, a)
            check("respawn: nothing burns or hurts you in the seconds after", res["hpFiveSecondsLater"] == 0, f"lost {-res['hpFiveSecondsLater']} hp")
        else:
            check("fluids and respawn: the probe ran", False, res)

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
