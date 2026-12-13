#!/usr/bin/env python3
"""Looks of the interface: a headless-Firefox check that the redesigned HUD and screens hold up.

It takes no pictures (tools/visual_probe.py ui does); it checks what the looks depend on and what
the playability test leaves alone: the wordmark and the death title are painted, the HUD icons are
nine-pixel art (so they stay crisp when the HUD scales), the armour row really has icons, every
screen's panel fits the window at 1280x720 without scrolling or growing sideways (also at
1024x640 and 1920x1080), the compass keeps its markers readable against its plate, the HUD grows
on a big display, and the small conveniences (the sign's live preview, the loading percentage,
the furnace's socket labels, the offer table's head) are there.

Usage: WS_TEST_PORT=8964 python3 tools/looks_interface_test.py [--page=websurvival.html]
Needs selenium + Firefox + geckodriver (same as smoke_test.py).
"""
import json
import sys
import threading
import time

from smoke_test import serve, PORT, make_driver  # noqa: E402

# the inventory the probe rig photographs, and a world for the screens that need blocks
SETUP = r"""(function(){ const p = game.player, w = game.world;
    p.inv.clear(); p.setGameMode('survival'); p.hp = 17; p.hunger = 16; p.armor.set(0, null);
    p.inv.set(0, { id: 'stone_pickaxe', count: 1, dur: 97 }); p.inv.set(1, { id: 'iron_sword', count: 1, dur: 250 }); p.inv.set(2, { id: 'torch', count: 42 });
    p.inv.set(3, { id: 'bread', count: 12 }); p.inv.set(4, { id: 'cobble', count: 57 }); p.inv.set(5, { id: 'bucket', count: 1, dur: 0 });
    p.inv.set(9, { id: 'log_oak', count: 23 }); p.inv.set(11, { id: 'coal', count: 18 }); p.inv.set(14, { id: 'iron_ore', count: 9 }); p.inv.set(17, { id: 'diamond', count: 3 });
    p.armor.set(0, { id: 'leather_helmet', count: 1, dur: 55 }); p.armor.set(2, { id: 'iron_leggings', count: 1, dur: 225 });
    p.changed = true; game._lastStatsChanged = true;
    const bx = Math.floor(p.pos.x) + 3, by = Math.floor(p.pos.y), bz = Math.floor(p.pos.z) - 2;
    w.setBlock(bx, by, bz, blkId('chest')); w.setBlock(bx + 1, by, bz, blkId('chest'));
    const ck = bx + ',' + by + ',' + bz, ent = w.entities.get(ck);
    if (ent) { ent.items[0] = { id: 'cobble', count: 64, dur: 0 }; ent.items[3] = { id: 'coal', count: 44, dur: 0 }; ent.items[10] = { id: 'diamond', count: 12, dur: 0 }; }
    const fx = Math.floor(p.pos.x) - 3;
    w.setBlock(fx, by, bz, blkId('furnace'));
    w.entities.set(fx + ',' + by + ',' + bz, { type: 'furnace', input: { id: 'iron_ore', count: 7, dur: 0 }, fuel: { id: 'coal', count: 12, dur: 0 },
        output: { id: 'iron_ingot', count: 3, dur: 0 }, burn: 1100, burnMax: 1600, cook: 6 });
    window.__looks = { chest: ent ? ck : null, furnace: fx + ',' + by + ',' + bz };
    return 1; })()"""

OPEN = {
    'inv': "UI._bookOpen = false; UI.buildInventoryScreen(game.player, false); UI.show('inv');",
    'table': "UI._bookOpen = true; UI.buildInventoryScreen(game.player, true); UI.show('table');",
    'chest': "UI.buildChestScreen(game.player, window.__looks.chest); UI.show('chest');",
    'furnace': "UI.buildFurnaceScreen(game.player, window.__looks.furnace); UI.show('furnace'); UI.updateFurnace();",
    'creative': "UI.close(); game.player.setGameMode('creative'); UI.buildCreativeScreen(game.player); UI.show('creative'); game.player.setGameMode('survival');",
    'adv': "UI.buildAdvancementsScreen(); UI.show('adv');",
    'help': "UI.buildHelpScreen('pause'); UI.show('help');",
    'pause': "UI.show('pause');",
    'settings': "UI.show('settings');",
    'death': "UI.show('death');",
    'sign': "UI.openSign('1,2,3', ''); UI.show('sign');",
    'loading': "UI.showLoading(true, 'Generating world...'); UI.show('loading'); UI.setLoadProgress(0.62); UI.showLoading(false);",
    'trades': "(function(){ let m = game.mobs.mobs.find((x) => x.type === 'villager') || game.mobs.spawn('villager', game.player.pos.x + 3, game.player.pos.y, game.player.pos.z); UI.buildTradeScreen(m); UI.show('trades'); })()",
}
SCREEN = {'inv': 'invScreen', 'table': 'tableScreen', 'chest': 'chestScreen', 'furnace': 'furnaceScreen', 'creative': 'creativeScreen',
          'adv': 'advScreen', 'help': 'helpScreen', 'pause': 'pauseScreen', 'settings': 'settingsScreen', 'death': 'deathScreen',
          'sign': 'signScreen', 'loading': 'loadingScreen', 'trades': 'tradeScreen'}

# a panel that fits: inside the window, nothing to scroll up or down (the help screen may scroll on
# a window under 1100 pixels wide: its guide wraps there; its Back button then stays in reach), nothing to scroll sideways
FIT = r"""(function(id, strict){ const p = document.querySelector('#' + id + ' .panel'); if (!p) return { missing: true };
    const r = p.getBoundingClientRect(), W = innerWidth, H = innerHeight;
    const back = p.querySelector('button.primary'), b = back ? back.getBoundingClientRect() : null;
    return { rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)], window: [W, H],
        inside: r.left >= -0.5 && r.top >= -0.5 && r.right <= W + 0.5 && r.bottom <= H + 0.5,
        scrolls: strict && p.scrollHeight > p.clientHeight + 2, sideways: p.scrollWidth > p.clientWidth + 2,
        backInReach: !strict || !b || (b.top >= r.top - 0.5 && b.bottom <= Math.min(r.bottom, H) + 0.5) }; })(__A__, __B__)"""


def fits(d, screen_id, strict):
    a, b = screen_id, 'true' if strict else 'false'
    return d.execute_script('return ' + FIT.replace('__A__', repr(a)).replace('__B__', b))


def main():
    page = ''
    for a in sys.argv[1:]:
        if a.startswith('--page="') or a.startswith("--page="):
            page = a.split('=', 1)[1].strip('"')
    threading.Thread(target=serve, daemon=True).start()
    time.sleep(0.4)
    d = make_driver()
    errors = []

    def check(expr, desc, detail=None):
        try:
            val = d.execute_script(f"return ({expr});")
            print(f"[{'ok' if val is True else 'FAIL'}] {desc}" + (f"   ({detail})" if val is True and detail is not None else '') + (f" -> {val}" if val is not True else ''))
            if val is not True:
                errors.append(f"check failed: {desc}")
            return val
        except Exception as e:
            print(f"[ERR] {desc}: {e}")
            errors.append(f"{desc}: {e}")
            return None

    try:
        d.get(f"http://127.0.0.1:{PORT}/{page}")
        time.sleep(2.0)
        d.set_window_size(1280, 720)
        time.sleep(0.5)

        # ---- the title screen, before any world exists
        painted = lambda id_: f"""(function(){{ const cv = document.getElementById('{id_}'); if (!cv || !cv.width) return false;
            const data = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data; let n = 0;
            for (let i = 3; i < data.length; i += 4) if (data[i] > 0) n++; return n > 2000; }})()"""
        check(painted('logoCanvas'), "the wordmark is painted as pixel letters")
        check("!!document.querySelector('#titleScreen .titleSky') && document.querySelectorAll('#titleScreen .cloud').length >= 4", "the title has its landscape and drifting clouds")
        check("(document.querySelector('link[rel=\"icon\"]') || {}).href.startsWith('data:image/svg+xml')", "the favicon is an inline data URI")
        check("[...document.querySelectorAll('#titleScreen .titleFloaters img')].filter((i, k) => { const n = ['grass', 'torch', 'crafting_table', 'iron_pickaxe', 'diamond', 'apple'][k]; return i.getAttribute('src') === itemIconURL(n) && i.naturalWidth === itemIconCanvas(n).width; }).length === 6", "the things floating round the wordmark carry the game's own item icons")
        check("['worldName', 'worldSeed', 'worldMode', 'worldDifficulty', 'btnNewWorld', 'btnSettings', 'btnControls', 'difficultyBlurb', 'titleWorlds'].every((id) => document.getElementById(id))", "the title keeps every control")

        # ---- a world
        d.execute_script("game.startWorld({ name: 'LooksTest', seed: 4242, mode: 'survival' })")
        deadline = time.time() + 90
        state = None
        while time.time() < deadline:
            state = d.execute_script("return game ? game.state : 'nogame'")
            if state == 'playing':
                break
            time.sleep(0.5)
        check("game.state === 'playing'", "world entered playing state")
        time.sleep(2.0)
        d.execute_script(SETUP)
        time.sleep(0.6)

        # ---- the HUD
        check("document.querySelectorAll('#hotbar .slot').length === 9 && document.querySelectorAll('#hotbar .slot.selected').length === 1", "the hotbar shows nine sockets and one slot in hand")
        check("[...UI._heartImgs, ...UI._hungerImgs, ...UI._armorImgs, ...UI._airImgs].length === 40 && [...UI._heartImgs, ...UI._hungerImgs, ...UI._armorImgs].every((i) => i.src.startsWith('data:image') && i.naturalWidth === 9 && i.naturalHeight === 9)", "hearts, hunger and armour are nine-pixel art")
        check("Math.round(UI._heartImgs[0].getBoundingClientRect().width) === 18 && Math.round(UI._armorImgs[0].getBoundingClientRect().height) === 18", "a HUD pixel is two units at 1280x720")
        armor = d.execute_script("""return (function(){ UI.updateHUD(game.player); return [...UI._armorImgs].filter((i) => i.style.visibility === 'visible').length; })()""")
        check(f"{json.dumps(armor)} === 3", "the armour row shows the three points a helmet and leggings give", armor)
        cv = d.execute_script("const c = document.getElementById('compass'); return [c.width, c.height, c.getBoundingClientRect().width, getComputedStyle(document.querySelector('#hearts img')).imageRendering]")
        check(f"{cv[0]} === 680 && {cv[1]} === 84 && {cv[2]} === 340", "the compass is drawn at twice the resolution it is shown at", cv)

        # ---- every screen fits the 1280x720 window (the help screen has to: playability_test.py measures it too)
        for name, script in OPEN.items():
            d.execute_script("UI.close(); game.state = 'playing'; UI.showHUD(true);")
            if name == 'inv':
                d.execute_script("UI._bookOpen = false;")
            d.execute_script(script)
            time.sleep(0.25)
            strict = name != 'trades'
            r = fits(d, SCREEN[name], strict)
            ok = isinstance(r, dict) and r.get('inside') and not r.get('scrolls') and not r.get('sideways') and r.get('backInReach')
            print(f"[{'ok' if ok else 'FAIL'}] the {name} panel fits at 1280x720" + ('' if ok else f' -> {r}'))
            if not ok:
                errors.append(f"check failed: the {name} panel fits at 1280x720")

        # ---- the small conveniences
        sign = d.execute_script("""return (function(){ const ta = document.getElementById('signText'); ta.value = 'Welcome to our village'; ta.dispatchEvent(new Event('input'));
            return [...document.querySelectorAll('#signPreview i')].map((i) => i.textContent).join('|') + ' # ' + document.getElementById('signCount').textContent; })()""")
        check(f"{sign!r} === 'Welcome to our|village|| # 22 / 120'", "the sign screen previews the text as the sign in the world breaks it", sign)
        d.execute_script(OPEN['furnace'])
        labels = d.execute_script("return [...document.querySelectorAll('#furnaceScreen .slotLabel')].map((e) => e.textContent).join('|')")
        check(f"{labels!r} === 'Input|Fuel|Result'", "the furnace's three sockets are named", labels)
        d.execute_script(OPEN['loading'])
        check("document.getElementById('loadPct').textContent === '62%' && document.getElementById('loadBar').style.width === '62%'", "the loading bar says how far it is")
        d.execute_script("UI.close(); UI.showLoading(false);")
        check(painted('deathTitle'), "the death screen's title is painted as pixel letters")

        # ---- the compass keeps a marker that is behind you readable at the edge of the strip
        res = d.execute_script('return ' + r"""(function(){ const g = game, p = g.player, cv = document.getElementById('compass'), ctx = cv.getContext('2d');
            p.waypoint = { x: Math.floor(p.pos.x) + 0.5, y: p.pos.y, z: Math.floor(p.pos.z) - 30.5 }; p.deathPoint = null;
            const cyan = () => { const d = ctx.getImageData(0, 0, cv.width, cv.height).data; let n = 0, sx = 0;
                for (let i = 0; i < d.length; i += 4) if (d[i + 2] > 140 && d[i + 1] > 110 && d[i] < 150 && d[i + 2] - d[i] > 50) { n++; sx += (i / 4) % cv.width; }
                return { n, x: n ? Math.round(sx / n) : -1 }; };
            p.yaw = 0; g.updateCamera(0.016); UI.updateCompass(g); const ahead = cyan();
            p.yaw = Math.PI * 0.9; g.updateCamera(0.016); UI.updateCompass(g); const behind = cyan();
            p.waypoint = null; UI.updateCompass(g);
            return { ahead: ahead.n >= 20 && Math.abs(ahead.x - cv.width / 2) < 20, behind: behind.n >= 4 && (behind.x < 26 || behind.x > cv.width - 26) }; })()""")
        js = lambda v: json.dumps(v)
        check(f"{js(res)}.ahead && {js(res)}.behind", "the compass shows a waypoint ahead at the centre and one behind at the edge")

        # ---- nothing in the HUD runs off the window
        d.execute_script("if (!UI.minimapVisible) UI.toggleMinimap(); UI.updateMinimap(game); UI.updateCompass(game); UI.setClickHint(true); UI.toast('The sun is setting.');")
        hud = d.execute_script("""return (['compass', 'coords', 'goal', 'advToast', 'hotbar', 'hearts', 'hunger', 'minimapFrame', 'dayHud', 'toast', 'clickHint'].every((id) => {
            const e = document.getElementById(id), r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.left >= -0.5 && r.top >= -0.5 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5; }))""")
        check(f"{js(hud)}", "the HUD's parts all sit inside a 1280x720 window")
        overlap = d.execute_script("return (function(){ const a = document.getElementById('goal').getBoundingClientRect(), b = document.getElementById('compass').getBoundingClientRect(); return a.right <= b.left + 0.5; })()")
        check(f"{js(overlap)}", "the goal card does not run under the compass")
        d.execute_script("UI.setClickHint(false); UI.toggleMinimap();")

        # ---- a small window and a big one
        for w, h in ((1024, 640), (1920, 1080)):
            d.set_window_size(w, h)
            time.sleep(0.8)
            for name in ('inv', 'chest', 'furnace', 'settings', 'pause', 'title'):
                if name == 'title':
                    d.execute_script("UI.close(); UI.show('title');")
                elif name == 'inv':
                    d.execute_script("UI._bookOpen = false; UI.buildInventoryScreen(game.player, false); UI.show('inv');")   # the crafting table's book empties the inventory screen
                else:
                    d.execute_script("UI.show('" + name + "');")
                time.sleep(0.25)
                r = fits(d, SCREEN.get(name, 'titleScreen'), False)
                ok = isinstance(r, dict) and r.get('inside') and not r.get('sideways')
                print(f"[{'ok' if ok else 'FAIL'}] the {name} panel is inside a {w}x{h} window" + ('' if ok else f' -> {r}'))
                if not ok:
                    errors.append(f"check failed: the {name} panel is inside a {w}x{h} window")
            if w == 1920:
                check("getComputedStyle(document.documentElement).getPropertyValue('--u').trim() === '1.5px' && Math.round(UI._heartImgs[0].getBoundingClientRect().width) === 27", "on a 1920x1080 display the HUD grows by half and its icons stay whole pixels")
                d.execute_script("UI.close(); game.state = 'playing'; UI.showHUD(true); UI.updateHUD(game.player);")
                time.sleep(0.3)
                icon = d.execute_script("return Math.round(document.querySelector('#hotbar .slot img').getBoundingClientRect().width)")
                check(f"{icon} === 48", f"a hotbar item is 48 pixels there (three to a pixel of its art)", icon)
        d.set_window_size(1280, 720)
    finally:
        for e in d.execute_script("return window.__errors || [];"):
            print('[JS-ERROR]', e)
            errors.append(e)
        d.quit()

    print()
    if errors:
        print(f"RESULT: FAIL ({len(errors)} errors)")
        sys.exit(1)
    print('RESULT: PASS')
    sys.exit(0)


if __name__ == '__main__':
    main()
