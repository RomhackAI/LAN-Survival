#!/usr/bin/env python3
"""Take every screenshot the README shows, from the game as it is now.

    WS_TEST_PORT=8950 python3 tools/docs_shots.py [--out=DIR] [--only=name,name,...]

The pictures land in docs/ by default, under the names the README links. Every scene is fixed
(seed, place, time of day, what is in the inventory), so the whole gallery can be retaken in one
command whenever the game's looks change. Takes about four minutes. Needs what smoke_test.py needs.
"""
import argparse
import base64
import io
import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import visual_probe as vp  # noqa: E402
from visual_probe import JS, boot, cam, drain, load, quiet, set_time, snap  # noqa: E402,F401

from PIL import Image  # noqa: E402

DOCS = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'docs')
SIZE = (1280, 720)


class Shooter:
    def __init__(self, d, out, only):
        self.d, self.out, self.only = d, out, only
        self.js = JS(d)

    def wanted(self, name):
        return not self.only or name in self.only

    def game(self, name, settle=0.5, hush=True, hud=False, hand=False):
        """A picture of the 3D world (toasts and the selection wireframe cleared, the hand hidden)."""
        if not self.wanted(name):
            return
        self.js("UI.showHUD(%s); if (!%s) game.heldGroup.children.forEach(c => c.visible = false); return 1;" % ('true' if hud else 'false', 'true' if hand else 'false'))
        snap(self.d, self.raw(name), settle, hush)
        self.keep(name)

    def screen(self, name, settle=0.7):
        """A picture of a DOM screen."""
        if not self.wanted(name):
            return
        time.sleep(settle)
        self.d.save_screenshot(self.raw(name))
        self.keep(name)

    def raw(self, name):
        return f'/tmp/opencode/docs_raw_{name}.png'

    def keep(self, name):
        im = Image.open(self.raw(name)).convert('RGBA')
        im.save(os.path.join(self.out, f'screenshot_{name}.png'), optimize=True)
        print('shot', name, os.path.getsize(os.path.join(self.out, f'screenshot_{name}.png')))

    def frame_hook(self, body):
        """Run a function just before every render until called with None: for the few pictures that
        need the frame itself adjusted (a lightning flash, a wider lens). The game's own loop keeps
        running; a frame rendered by hand does not reliably reach the screen."""
        if body is None:
            self.js("window.__frameHook = null; return 1;")
            return
        self.js("""(function(){ const g = game;
            if (!g.__hookedRender) { const real = g.renderFrame.bind(g); g.renderFrame = (dt) => { if (window.__frameHook) window.__frameHook(g); real(dt); }; g.__hookedRender = true; }
            window.__frameHook = %s; return 1; })()""" % body)

    def time_of_day(self, t, wait=1.0):
        self.d.execute_script("game.world.time = %f; game.daynight.time = 0; return 1;" % t)
        time.sleep(wait)

    def weather(self, kind, intensity=1):
        self.d.execute_script("game.world.weather = { type: '%s', intensity: %f, timer: 9999 }; return 1;" % (kind, intensity))

    def look_from(self, p, t, **kw):
        kw.setdefault('hand', False)
        cam(self.d, p, t, **kw)


def wait_playing(d, seconds=90):
    t0 = time.time()
    while time.time() - t0 < seconds:
        if d.execute_script("return game ? game.state : 'nogame'") == 'playing':
            time.sleep(1.5)
            return True
        time.sleep(0.3)
    return False


def village_world(name='Docs', seed=777):
    """A browser with the seed's spawn village running, chunk meshes settled, its mobs out."""
    d = load('', None, SIZE)
    d.execute_script("game.startWorld({ name: '%s', seed: %d, mode: 'survival' })" % (name, seed))
    if not wait_playing(d):
        d.quit()
        raise RuntimeError('the world did not start')
    js = JS(d)
    js("""(function(){
        const g = game, p = g.player, w = g.world, gen = w.gen, v = gen.villagesNear(p.pos.x, p.pos.z, 200)[0];
        window.__v = v;
        const bx = Math.floor(v.cx / 16), bz = Math.floor(v.cz / 16);
        for (let cx = bx - 4; cx <= bx + 4; cx++) for (let cz = bz - 4; cz <= bz + 4; cz++) w.ensureChunk(cx, cz);
        return [v.cx, v.cz, v.level, v.houses.length]; })()""")
    drain(d)
    for i in range(5):
        js("const p = game.player; game.mobs.populateVillages(p, game.world.rng); game.mobs.populatePens(p); game.mobs.populateGolems(p); return 1;")
        time.sleep(0.3)
    quiet(d)
    time.sleep(4.0)                                   # the wake-up toast is allowed to pass
    return d


INVENTORY = """(function(){ const p = game.player;
    p.inv.clear();
    p.inv.set(0, { id: 'stone_pickaxe', count: 1, dur: 97 }); p.inv.set(1, { id: 'iron_sword', count: 1, dur: 250 }); p.inv.set(2, { id: 'torch', count: 42 });
    p.inv.set(3, { id: 'bread', count: 12 }); p.inv.set(4, { id: 'cobble', count: 57 }); p.inv.set(5, { id: 'bucket', count: 1, dur: 0 });
    p.inv.set(9, { id: 'log_oak', count: 23 }); p.inv.set(11, { id: 'coal', count: 18 }); p.inv.set(14, { id: 'iron_ore', count: 9 }); p.inv.set(17, { id: 'diamond', count: 3 });
    p.inv.set(20, { id: 'iron_helmet', count: 1, dur: 165 }); p.inv.set(24, { id: 'golden_apple', count: 2 }); p.inv.set(27, { id: 'bow', count: 1, dur: 384 });
    p.inv.set(30, { id: 'apple', count: 6 }); p.inv.set(33, { id: 'string', count: 31 });
    p.armor.set(0, { id: 'leather_helmet', count: 1, dur: 55 }); p.armor.set(2, { id: 'iron_leggings', count: 1, dur: 225 });
    p.adv = { wood: 1, planks: 1, table: 1, pick: 1, stone_pick: 1, sword: 1, furnace: 1, torch: 1, iron: 1, iron_pick: 1, village: 1, trade: 1, stone: 1, breed: 1, tamed: 1, golem: 1, slept: 1 };
    p.hp = 17; p.hunger = 16; p.selected = 0; p._lastStatsChanged = true; return 1; })()"""


def tooltip_js(selector, index):
    """Hover a slot (or recipe) so its tooltip shows, and place the tooltip next to it."""
    return """(function(){ const e = document.querySelectorAll(%s)[%d]; if (!e) return 'no element';
        e.dispatchEvent(new MouseEvent('mouseenter')); const r = e.getBoundingClientRect(); UI._tipX = r.right; UI._tipY = r.bottom; UI.placeTooltip(); return 1; })()""" % (json.dumps(selector), index)


def village_gallery(out, only):
    d = village_world()
    try:
        s = Shooter(d, out, only)
        js = s.js
        cx, cz, L = js("const v = window.__v; return [v.cx, v.cz, v.level];")

        # ---------------------------------------------------------------- the screens
        js(INVENTORY)
        s.time_of_day(0.25, 0.8)
        js("(function(){ UI._bookOpen = true; UI.buildInventoryScreen(game.player, false); UI.show('inv'); return 1; })()")
        if s.wanted('recipebook'):
            js("""(function(){ const e = [...document.querySelectorAll('#invScreen .recipeEntry')].find(e => e.querySelector('img') && e.querySelector('img').src === itemIconURL('stone_pickaxe'));
                if (e) { e.dispatchEvent(new MouseEvent('mouseenter')); const r = e.getBoundingClientRect(); UI._tipX = r.right; UI._tipY = r.bottom; UI.placeTooltip(); } return 1; })()""")
            s.screen('recipebook')
        js("(function(){ UI._bookOpen = false; UI.buildInventoryScreen(game.player, false); UI.show('inv'); return 1; })()")
        if s.wanted('inventory'):
            js(tooltip_js('#invScreen .slot', 14))
            s.screen('inventory')
        if s.wanted('chest'):
            js("""(function(){ const g = game, p = g.player, w = g.world, v = window.__v, h = v.houses[0], r = h.rect;
                const bx = r.x1 + 3, by = h.level, bz = r.z0;
                for (let dx = -1; dx <= 2; dx++) for (let dz = -2; dz <= 1; dz++) { for (let y = by + 6; y > by; y--) w.setBlock(bx + dx, y, bz + dz, 0, { save: false }); w.setBlock(bx + dx, by, bz + dz, v.M.lawn, { save: false }); }
                w.setBlock(bx, by + 1, bz, blkId('chest')); w.setBlock(bx + 1, by + 1, bz, blkId('chest'));
                const k = bx + ',' + (by + 1) + ',' + bz, e = w.entities.get(k);
                const items = { 0: ['cobble', 64], 1: ['cobble', 13], 3: ['coal', 44], 5: ['iron_ingot', 22], 9: ['bread', 7], 13: ['gold_ingot', 5], 17: ['diamond', 12], 20: ['redstone', 33], 24: ['iron_ore', 31], 30: ['oak_sapling', 6], 35: ['gunpowder', 9], 40: ['wheat', 21], 44: ['lapis', 14], 48: ['emerald', 3] };
                for (const i in items) e.items[+i] = { id: items[i][0], count: items[i][1], dur: 0 };
                UI.buildChestScreen(p, k); UI.show('chest'); return 1; })()""")
            if s.wanted('chest'):
                js(tooltip_js('#chestScreen .chestGrid .slot', 17))
                s.screen('chest')
        js("(function(){ const p = game.player; UI.close(); p.setGameMode('creative'); UI.buildCreativeScreen(p); UI.show('creative'); return 1; })()")
        s.screen('creative')
        js("(function(){ const p = game.player; UI.close(); p.setGameMode('survival'); game.setPaused(true); document.getElementById('btnAdv').onclick(); return 1; })()")
        s.screen('advancements')
        js("UI.close(); game.state = 'playing'; return 1;")

        # ---------------------------------------------------------------- the village by day
        js("game.player.setGameMode('creative'); game.player.selected = 0; return 1;")
        s.time_of_day(0.25, 0.8)
        s.look_from([cx + 21, L + 17, cz + 24], [cx - 1, L + 2, cz - 1], fly=True)
        time.sleep(1.4)
        s.game('village')
        # open ground at the edge of the village, a little above it, looking in over the roofs
        spot = js(r"""(function(){ const v = window.__v, w = game.world;
            for (let r = 36; r >= 24; r -= 2) for (let k = 0; k < 24; k++) {
                const a = k / 24 * Math.PI * 2, x = Math.round(v.cx + Math.cos(a) * r), z = Math.round(v.cz + Math.sin(a) * r);
                if (v.rects.some(q => x >= q.x0 - 5 && x <= q.x1 + 5 && z >= q.z0 - 5 && z <= q.z1 + 5)) continue;
                const h = w.gen.heightAt(x, z);
                if (h < v.level + 1 || h > v.level + 9) continue;
                for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) for (let y = h + 4; y > h; y--) w.setBlock(x + dx, y, z + dz, 0, { save: false });   // no trunk or leaves in the way
                return [x + 0.5, w.gen.heightAt(x, z) + 1.01, z + 0.5];
            }
            return null; })()""")
        if spot:
            s.look_from(spot, [cx, L + 3, cz], mode='survival')
            time.sleep(1.4)
            s.game('day', hud=True)
        # from a doorstep, toward the well: the compass, the coordinates and the goal over the street
        s.look_from([cx + 9.5, L + 1.01, cz + 13.5], [cx, L + 3, cz], mode='survival')
        for name, mode3d, hand in (('thirdperson', 2, True), ('birdseye', 1, False)):
            if not s.wanted(name):
                continue
            js("game.cameraMode = %d; UI.showHUD(true); game.heldGroup.children.forEach(c => c.visible = %s); return 1;" % (mode3d, 'true' if hand else 'false'))
            time.sleep(1.2)
            snap(d, s.raw(name), 0.5, hush=False)
            s.keep(name)
        js("game.cameraMode = 0; return 1;")
        # from a doorstep, toward the well: the compass, the coordinates and the goal over the street
        hud = js("const v = window.__v, DIRS = [[0,1],[1,0],[0,-1],[-1,0]], h = v.houses[0], dir = DIRS[h.side]; return { p: [h.door[0] + 0.5 + dir[0] * 1.2, h.level + 1.01, h.door[1] + 0.5 + dir[1] * 1.2], t: [v.cx + 0.5, v.level + 2.2, v.cz + 0.5] };")
        s.look_from(hud['p'], hud['t'], mode='survival')
        time.sleep(1.2)
        s.game('hud', hud=True)
        # a villager under the porch of a house, met from its walkway
        info = js(r"""(function(){
            const g = game, v = window.__v, DIRS = [[0,1],[1,0],[0,-1],[-1,0]];
            const h = v.houses.find(h => h.porch) || v.houses[0];
            const dir = DIRS[h.side], perp = [dir[1], dir[0]];
            const cam = [h.door[0] + 0.5 + dir[0] * 8.5 - perp[0] * 0.7, h.level + 1.01, h.door[1] + 0.5 + dir[1] * 8.5 - perp[1] * 0.7];
            const vx = h.door[0] + 0.5 + dir[0] * 1.3 + perp[0] * 1.2, vz = h.door[1] + 0.5 + dir[1] * 1.3 + perp[1] * 1.2;
            g.mobs.mobs.filter(m => m.__doc).forEach(m => m.dead = true);
            // no stray animal wandering into the frame: everything near the house steps out
            g.mobs.mobs.forEach(m => { if (!m.def.villager && !m.def.golem && Math.hypot(m.pos.x - h.door[0], m.pos.z - h.door[1]) < 14) m.dead = true; });
            const m = g.mobs.spawn('villager', vx, h.level + 1.01, vz, { profession: h.profession === 'none' ? 'farmer' : h.profession });
            m.__doc = true; m.update = () => {}; m.body.pos = { x: vx, y: h.level + 1.01, z: vz }; m.group.position.set(vx, h.level + 1.01, vz);
            m.group.rotation.y = Math.atan2(-(cam[0] - vx), -(cam[2] - vz)); m.wander = null; m.hurtT = 0;
            window.__docMob = m;
            return { cam, t: [h.door[0] + 0.5, h.level + 1.8, h.door[1] + 0.5] }; })()""")
        s.look_from(info['cam'], info['t'], mode='survival')
        time.sleep(1.3)
        s.game('village_house', hud=True)
        if s.wanted('trading'):
            js("UI.buildTradeScreen(window.__docMob); UI.show('trades'); return 1;")
            s.screen('trading')
        js("UI.close(); game.state = 'playing'; game.__noSel = true; return 1;")
        # the loft of a tall house, a little wider than the eye
        loft = js(r"""(function(){ const v = window.__v;
            const h = v.houses.find(h => h.tall); if (!h) return null;
            const r = h.rect, hl = h.level;
            const lad = v.writes.filter(wr => wr[3] === 'ladder' && wr[0] > r.x0 && wr[0] < r.x1 && wr[2] > r.z0 && wr[2] < r.z1 && wr[1] === hl + 4)[0];
            if (!lad) return null;
            const ux0 = r.x0 + 1, ux1 = r.x1 - 1, uz0 = r.z0 + 1, uz1 = r.z1 - 1;
            return { p: [(lad[0] === ux1 ? ux0 : ux1) + 0.5, hl + 5.01, (lad[2] === uz1 ? uz0 : uz1) + 0.5], t: [lad[0] + 0.5, hl + 4.75, lad[2] + 0.5] }; })()""")
        if loft and s.wanted('village_interior'):
            s.look_from(loft['p'], loft['t'], mode='survival')
            time.sleep(1.2)
            s.frame_hook("(g) => { g.camera.fov = 88; g.camera.updateProjectionMatrix(); }")   # a wider lens for this one picture
            snap(d, s.raw('village_interior'), 0.5, hush=False)
            s.frame_hook(None)
            s.keep('village_interior')

        # ---------------------------------------------------------------- sky and weather
        high = js(r"""(function(){ const g = game, p = g.player, gen = g.world.gen; let best = null;
            for (let r = 20; r <= 70 && !best; r += 4) for (let k = 0; k < 16 && !best; k++) {
                const a = k / 16 * Math.PI * 2, x = Math.round(p.pos.x + Math.cos(a) * r), z = Math.round(p.pos.z + Math.sin(a) * r), h = gen.heightAt(x, z);
                if (gen.biomeAt(x, z) !== 'ocean') best = { x: x + 0.5, z: z + 0.5, y: h + 1 };
            }
            return best; })()""")
        if high:
            for name, t in (('sky', 0.25), ('dusk', 0.5)):
                if not s.wanted(name):
                    continue
                s.time_of_day(t, 0.9)
                s.look_from([high['x'], high['y'] + 3, high['z']], [high['x'] - 40, high['y'] + 16, high['z'] - 40], fly=True)
                time.sleep(1.2)
                s.game(name)
        # rain, watched from under a porch; then the same in a storm, lit by lightning
        s.time_of_day(0.3, 0.6)
        js("const v = window.__v, DIRS = [[0,1],[1,0],[0,-1],[-1,0]], h = window.__v.houses[0], dir = DIRS[h.side]; window.__porch = { p: [h.door[0] + 0.5 + dir[0] * 1.2, h.level + 1.01, h.door[1] + 0.5 + dir[1] * 1.2], t: [v.cx + 0.5, v.level + 3.5, v.cz + 0.5] }; return 1;")
        rain = js("return window.__porch;")
        s.weather('rain')
        s.look_from(rain['p'], rain['t'], mode='survival')
        time.sleep(3.0)
        s.game('rain', hud=True)
        if s.wanted('storm'):
            s.weather('storm')
            time.sleep(2.5)
            s.frame_hook("(g) => { if (g.daynight && 'flash' in g.daynight) g.daynight.flash = 0.85; }")   # a lightning flash, held for the capture
            snap(d, s.raw('storm'), 0.5, hush=False)
            s.frame_hook(None)
            s.keep('storm')
            s.weather('clear')

        # ---------------------------------------------------------------- night
        s.time_of_day(0.8, 1.2)
        s.look_from([cx + 13, L + 9, cz + 15], [cx - 2, L + 2, cz - 3], fly=True)
        time.sleep(1.4)
        s.game('night')
        s.look_from([cx + 9.5, L + 1.01, cz + 13.5], [cx, L + 3, cz], mode='survival', sel=2, hand=True)
        time.sleep(1.2)
        s.game('night_torch', hush=False, hand=True)
        quiet(d)

        # ---------------------------------------------------------------- the title, with the world listed
        if s.wanted('title'):
            js("game.world.time = 0.3; game.heldGroup.children.forEach(c => c.visible = false); return 1;")
            time.sleep(1.0)
            js("game.quitToTitle(); game.heldGroup.visible = false; game.heldGroup.children.forEach(c => c.visible = false); return 1;")
            time.sleep(1.6)
            d.save_screenshot(s.raw('title'))
            s.keep('title')
        return not js.errors()
    finally:
        d.quit()


def structure_gallery(out, only, seed=1):
    """The structures that are not villages, on a seed that has them all, and two underground views."""
    names = ['pyramid', 'outpost', 'igloo', 'ruined_portal', 'mineshaft', 'deepslate', 'stronghold']
    if only and not any(n in only for n in names):
        return True
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from structure_test import HELPERS
    d = boot(seed, mode='survival', port=None, size=SIZE)
    d.execute_script(HELPERS)
    try:
        s = Shooter(d, out, set(names) if not only else {n for n in names if n in only})
        js = s.js
        js("""(function(){ const g = game; g.player.setGameMode('creative'); g.mobs.spawnTimer = 1e9; UI.close(); g.state = 'playing';
            window.__day = () => { g.world.time = 0.25; g.daynight.time = 0; }; window.__day(); return 1; })()""")

        # Trees grow where the seed and the world generator put them, so a camera that stood in the
        # open last time can be inside a canopy now. Start from the planned spot and step up, back
        # and round, and keep the first place with the clearest view: nothing solid or leafy round
        # the lens, no leaves in front of the structure, no hill before it.
        VANTAGE = r"""(function(cfg){
            const w = game.world, EYE = 1.62, c = cfg.c, p = cfg.p, T = cfg.t;
            const at = (x, y, z) => { w.ensureChunk(Math.floor(x / 16), Math.floor(z / 16)); return w.getBlock(Math.floor(x), Math.floor(y), Math.floor(z)); };
            const leafy = (b) => b !== 0 && /leaves/.test(B.list[b].name);
            // what a ray from the lens meets before it has gone `reach` of its way to its end
            const ray = (a, b, reach) => {
                const d = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), n = Math.ceil(d * 4);
                let bad = 0, solidAt = 1;
                for (let i = 1; i <= n; i++) {
                    const k = i / n; if (k > reach) break;
                    const bl = at(a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k);
                    if (leafy(bl)) bad += 3; else if (bl !== 0 && SOLID[bl] && solidAt === 1) solidAt = k;
                }
                return bad + (solidAt < reach * 0.45 ? 10 : 0);
            };
            // nothing solid or leafy in the blocks round the lens that lie in front of it
            const clearAhead = (e, dir) => {
                for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
                    const len = Math.hypot(dx, dy, dz); if (!len || (dx * dir[0] + dy * dir[1] + dz * dir[2]) / len < 0) continue;
                    const bl = at(e[0] + dx, e[1] + dy, e[2] + dz); if (bl !== 0 && (SOLID[bl] || leafy(bl))) return false;
                }
                return true;
            };
            const score = (feet) => {
                const e = [feet[0], feet[1] + EYE, feet[2]], dx = T[0] - e[0], dy = T[1] - e[1], dz = T[2] - e[2], d = Math.hypot(dx, dy, dz);
                const dir = [dx / d, dy / d, dz / d], side = Math.hypot(dx, dz) > 0.01 ? [-dz / Math.hypot(dx, dz), 0, dx / Math.hypot(dx, dz)] : [1, 0, 0];
                let bad = clearAhead(e, dir) ? 0 : 12;
                bad += ray(e, T, 1);                                    // the structure itself may stand at the end of this one
                for (const o of [[0, 2.5, 0], [0, -2.5, 0], [side[0] * 3.5, 0, side[2] * 3.5], [-side[0] * 3.5, 0, -side[2] * 3.5]]) bad += ray(e, [T[0] + o[0], T[1] + o[1], T[2] + o[2]], 0.6);
                return bad;
            };
            let best = null;
            const reach = Math.hypot(p[0], p[2]), face = Math.atan2(p[2], p[0]);
            for (const up of [0, 2, 4, 6, 9]) for (const back of [1, 1.3, 1.7, 2.2]) for (const turn of [0, 0.4, -0.4, 0.8, -0.8]) {
                const a = face + turn, feet = [c[0] + Math.cos(a) * reach * back, c[1] + p[1] + up, c[2] + Math.sin(a) * reach * back];
                const bad = score(feet), cost = up + (back - 1) * 6 + Math.abs(turn) * 3;
                if (!best || bad < best.bad || (bad === best.bad && cost < best.cost)) best = { p: feet, bad, cost };
                if (bad === 0 && cost === 0) break;
            }
            return { p: best.p, bad: best.bad, moved: Math.hypot(best.p[0] - c[0] - p[0], best.p[1] - c[1] - p[1], best.p[2] - c[2] - p[2]) };
        })(__CFG__)"""

        def surface(kind, p, t, dusk=False):
            info = js("""(function(t){ const s = __T.nearest(t, null, Math.floor(game.player.pos.x), Math.floor(game.player.pos.z), 14, 3);
                if (s) s.found = true;                       // no discovery toast
                return s ? [s.cx, s.cz, s.level] : null; })(%s)""" % json.dumps(kind))
            if not info:
                print('no', kind, 'in reach')
                return
            time.sleep(0.3)
            s.time_of_day(0.505 if dusk else 0.25, 1.2 if dusk else 0.4)
            cx, cz, L = info
            cfg = dict(c=[cx, L, cz], p=p, t=[cx + t[0], L + t[1], cz + t[2]])
            spot = js(VANTAGE.replace('__CFG__', json.dumps(cfg)))
            if spot['moved'] > 0.5 or spot['bad']:
                print(kind, 'camera moved %.1f blocks; %d still in the way' % (spot['moved'], spot['bad']))
            s.look_from(spot['p'], cfg['t'], fly=True)
            time.sleep(2.2)
            s.game({'desert_pyramid': 'pyramid', 'pillager_outpost': 'outpost'}.get(kind, kind), hud=False)

        surface('desert_pyramid', (17, 13, 19), (-1, 2, -1))
        surface('pillager_outpost', (12, 4.5, 15), (0, 5, -1))
        surface('igloo', (9, 4.5, 11), (0, 2.5, 0))
        surface('ruined_portal', (9, 4.5, 10), (0, 2.5, 0), dusk=True)

        # underground: a mineshaft corridor, a gallery opening onto a lava lake, the end portal room
        ms = js(r"""(function(){
            const w = game.world, s = __T.nearest('mineshaft', null, Math.floor(game.player.pos.x), Math.floor(game.player.pos.z), 8, 3);
            if (!s) return null;
            s.found = true;
            const l = s.lines.slice().sort((a, b) => (b.to - b.from) - (a.to - a.from))[0];
            for (let k = Math.floor(Math.min(l.from, l.at) / 16) - 2; k <= Math.floor(Math.max(l.to, l.at) / 16) + 2; k++) {
                if (l.axis === 'x') { w.ensureChunk(k, Math.floor(l.at / 16)); w.ensureChunk(k, Math.floor(l.at / 16) - 1); w.ensureChunk(k, Math.floor(l.at / 16) + 1); }
                else { w.ensureChunk(Math.floor(l.at / 16), k); w.ensureChunk(Math.floor(l.at / 16) - 1, k); w.ensureChunk(Math.floor(l.at / 16) + 1, k); }
            }
            return { axis: l.axis, at: l.at, from: l.from, to: l.to, y: s.y }; })()""")
        print('mineshaft', ms)
        if ms:
            y, at, frm, to = ms['y'], ms['at'], ms['from'], ms['to']
            js("game.player.inv.set(2, { id: 'torch', count: 12, dur: 0 }); return 1;")
            if ms['axis'] == 'x':
                p, t = [frm + 2.5, y + 1.01, at + 0.5], [to, y + 1.4, at + 0.5]
            else:
                p, t = [at + 0.5, y + 1.01, frm + 2.5], [at + 0.5, y + 1.4, to]
            s.look_from(p, t, mode='survival', sel=2, hand=True)
            time.sleep(2.0)
            s.game('mineshaft')
            # a cave with a clear line of sight onto a lava lake
            gal = js(r"""(function(cfg){
                const w = game.world, lava = blkId('lava'), p = game.player, sx = Math.floor(p.pos.x), sz = Math.floor(p.pos.z);
                const bx = Math.floor(sx / 16), bz = Math.floor(sz / 16);
                for (let cx = bx - 3; cx <= bx + 3; cx++) for (let cz = bz - 3; cz <= bz + 3; cz++) w.ensureChunk(cx, cz);
                const air = (x, y, z) => w.getBlock(x, y, z) === 0;
                let best = null;
                for (let i = 0; i < 20000 && !best; i++) {
                    const x = sx - 40 + Math.floor(Math.random() * 81), z = sz - 40 + Math.floor(Math.random() * 81), y = 9 + Math.floor(Math.random() * 5);
                    if (w.getBlock(x, y, z) !== lava || !air(x, y + 1, z) || !air(x, y + 2, z)) continue;
                    const seen = new Set([x + ',' + (y + 1) + ',' + z]), q = [[x, y + 1, z, 0]], far = [];
                    while (q.length) {
                        const [qx, qy, qz, dd] = q.shift();
                        if (dd >= 16) continue;
                        for (const [dx, dy, dz] of [[1,0,0],[-1,0,0],[0,0,1],[0,0,-1],[0,1,0],[0,-1,0]]) {
                            const nx = qx + dx, ny = qy + dy, nz = qz + dz, k = nx + ',' + ny + ',' + nz;
                            if (seen.has(k) || !air(nx, ny, nz)) continue;
                            seen.add(k); q.push([nx, ny, nz, dd + 1]);
                            if (dd + 1 >= 6 && air(nx, ny + 1, nz) && SOLID[w.getBlock(nx, ny - 1, nz)]) far.push([nx, ny, nz, dd + 1]);
                        }
                    }
                    far.sort((a, b) => b[3] - a[3]);
                    for (const f of far.slice(0, 40)) {
                        const ex = f[0] + 0.5, ey = f[1] + 1.62, ez = f[2] + 0.5, tx = x + 0.5, ty = y + 0.9, tz = z + 0.5;
                        const dist = Math.hypot(tx - ex, ty - ey, tz - ez);
                        if (dist < 1) continue;
                        if (w.raycast(ex, ey, ez, (tx - ex) / dist, (ty - ey) / dist, (tz - ez) / dist, dist - 0.4, { fluids: true })) continue;
                        best = { p: [f[0] + 0.5, f[1] + 0.01, f[2] + 0.5], t: [tx, ty, tz] };
                        break;
                    }
                }
                return best; })()""")
            print('gallery', gal)
            if gal and s.wanted('deepslate'):
                s.look_from(gal['p'], gal['t'], mode='survival', sel=2, hand=True)
                time.sleep(2.5)
                s.game('deepslate')
        st = js(r"""(function(){
            const w = game.world, s = __T.nearest('stronghold', null, Math.floor(game.player.pos.x), Math.floor(game.player.pos.z), 4, 4);
            if (!s || !s.portal) return null;
            s.found = true;
            const pc = s.portal.pc;
            for (let cx = Math.floor(pc.bx0 / 16) - 2; cx <= Math.floor(pc.bx1 / 16) + 2; cx++) for (let cz = Math.floor(pc.bz0 / 16) - 2; cz <= Math.floor(pc.bz1 / 16) + 2; cz++) w.ensureChunk(cx, cz);
            return { y: s.y, p: [pc.ox + pc.dx * 1.5 + 0.5, s.y + 1.01, pc.oz + pc.dz * 1.5 + 0.5], t: [pc.wx(0, 6) + 0.5, s.y + 1.6, pc.wz(0, 6) + 0.5] }; })()""")
        print('stronghold', st)
        if st:
            s.look_from(st['p'], st['t'], mode='survival', sel=2, hand=True)
            time.sleep(2.2)
            s.game('stronghold')
        return not js.errors()
    finally:
        d.quit()


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--out', default=DOCS)
    ap.add_argument('--only', default='', help='comma-separated names (see the README image links)')
    a = ap.parse_args()
    only = {n.strip() for n in a.only.split(',') if n.strip()}
    os.makedirs(a.out, exist_ok=True)
    ok = village_gallery(a.out, only)
    ok = structure_gallery(a.out, only) and ok
    print('RESULT:', 'ok' if ok else 'JS ERRORS - see above')
    sys.exit(0 if ok else 1)


if __name__ == '__main__':
    main()
