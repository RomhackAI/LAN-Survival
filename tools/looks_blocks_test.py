#!/usr/bin/env python3
"""Headless-Firefox checks on the block texture atlas (js/textures.js): its layout, that it is
painted the same every time, how fast, that cutout tiles stayed cutout and the rest stayed solid,
the torch layout the mesher cuts its box from, and that the light comes from the upper left.

Usage: python3 tools/looks_blocks_test.py [--page=websurvival.html]   (the single-file build instead)
Needs selenium + Firefox + geckodriver (same as smoke_test.py). Run from the repo root.
"""
import sys
import time
import threading

sys.path.insert(0, __file__.rsplit('/', 1)[0] if '/' in __file__ else '.')
from smoke_test import serve, PORT, make_driver  # noqa: E402

# Every tile, in the order of the atlas (saved worlds store tile names; the order is the layout)
TILES = ("grass_top grass_side dirt stone cobble mossy bricks stonebricks stonebricks_cracked sand sandstone_top sandstone_side gravel snow snow_side log_oak "
         "log_oak_top log_pine log_pine_top leaves_oak leaves_pine planks bookshelf glass water ice packed_ice coal_ore iron_ore gold_ore diamond_ore redstone_ore "
         "lapis_ore emerald_ore copper_ore obsidian bedrock glowstone lantern_side lantern_top torch table_top table_front furnace_top furnace_side furnace_front "
         "furnace_front_lit smoker_side smoker_front smoker_front_lit blast_side blast_front blast_front_lit chest_top chest_side chest_front barrel_top barrel_side "
         "ladder trapdoor door_top door_bottom door_side tnt_side tnt_top tnt_bottom spawner campfire_log flame bed_head_top bed_foot_top bed_side terracotta clay "
         "iron_block gold_block diamond_block emerald_block coal_block lapis_block flower_poppy flower_dandelion flower_blue tallgrass mushroom_brown mushroom_red "
         "sapling_oak sapling_pine sugarcane cactus_side cactus_top farmland wheat_0 wheat_1 wheat_2 wheat_3 pumpkin_side pumpkin_top pumpkin_face melon_side melon_top "
         + ' '.join('wool_%d' % i for i in range(16)) +
         " deepslate deepslate_top cobbled_deepslate polished_deepslate deepslate_bricks deepslate_tiles chiseled_deepslate reinforced_deepslate tuff polished_tuff "
         "tuff_bricks stonebricks_mossy deepslate_coal_ore deepslate_copper_ore deepslate_iron_ore deepslate_gold_ore deepslate_lapis_ore deepslate_redstone_ore "
         "deepslate_diamond_ore deepslate_emerald_ore cut_sandstone chiseled_sandstone smooth_sandstone orange_terracotta blue_terracotta netherrack magma "
         "crying_obsidian lava pressure_plate white_carpet iron_bars cobweb end_frame_side end_frame_top end_frame_eye_top end_frame_bottom end_portal").split()
# tiles with transparent pixels (cutouts), and roughly how much of each is cut out, in percent
CUTOUT = {'glass': (40, 90), 'lantern_side': (20, 70), 'lantern_top': (50, 95), 'torch': (80, 95), 'ladder': (20, 70), 'flame': (40, 90),
          'flower_poppy': (50, 95), 'flower_dandelion': (50, 95), 'flower_blue': (50, 95), 'tallgrass': (40, 95), 'mushroom_brown': (40, 95), 'mushroom_red': (40, 95),
          'sapling_oak': (50, 95), 'sapling_pine': (50, 95), 'sugarcane': (30, 90), 'wheat_0': (60, 98), 'wheat_1': (40, 95), 'wheat_2': (30, 92), 'wheat_3': (20, 88),
          'leaves_oak': (6, 30), 'leaves_pine': (3, 25), 'cobweb': (50, 95)}


def main():
    args = dict(a.split('=', 1) for a in sys.argv[1:] if a.startswith('--'))
    page = args.get('page', '')

    threading.Thread(target=serve, daemon=True).start()
    time.sleep(0.4)

    driver = make_driver()
    errors = []
    try:
        run_checks(driver, errors, page)
    finally:
        for e in js_errors(driver):
            print("[JS-ERROR]", e)
            errors.append(e)
        driver.quit()

    print()
    if errors:
        print(f"RESULT: FAIL ({len(errors)} errors)")
        sys.exit(1)
    print("RESULT: PASS")
    sys.exit(0)


def js_errors(driver):
    try:
        return driver.execute_script("return window.__errors || [];")
    except Exception:
        return []


def run_checks(driver, errors, page=""):
    driver.get(f"http://127.0.0.1:{PORT}/{page}")
    time.sleep(2.0)

    def check(expr, desc):
        """The script must return True. Anything else - False, a string naming the trouble, a list - fails."""
        try:
            val = driver.execute_script(f"return ({expr});")
            print(f"[{'ok' if val is True else 'FAIL'}] {desc}" + ('' if val is True else f" -> {val}"))
            if val is not True:
                errors.append(f"check failed: {desc}")   # a FAIL line must fail the run
            return val
        except Exception as e:
            print(f"[ERR] {desc}: {e}")
            errors.append(f"{desc}: {e}")
            return None

    def info(expr):
        try:
            return driver.execute_script(f"return ({expr});")
        except Exception as e:
            print(f"[ERR] {e}")
            errors.append(str(e))
            return None

    # only what main.js copies onto window can be reached from here (buildAtlas, atlasCanvas, tileUV, B, ...)
    check("typeof buildAtlas === 'function' && typeof atlasCanvas === 'object' && typeof tileUV === 'function'", "textures.js loaded")

    # ---- layout: 256x256, every tile where it always was
    check("""(function(){
        const names = Object.keys(TileIndex);
        return atlasCanvas.width === 256 && atlasCanvas.height === 256 && names.length === %d && names.every((n, i) => TileIndex[n] === i) && names.join(' ') === %s;
    })()""" % (len(TILES), repr(' '.join(TILES))), f"the atlas is 16x16 tiles of 16 px and holds the same {len(TILES)} tiles in the same order")
    check("""(function(){
        const missing = [];
        for (const def of B.list) { if (!def || !def.tiles) continue; for (const k in def.tiles) if (TileIndex[def.tiles[k]] === undefined) missing.push(def.name + '.' + k); }
        return missing.length === 0 ? true : missing.join(', ');
    })()""", "every tile a block names is in the atlas")

    # ---- a world starts and shows the atlas in play: nothing threw while meshing with the new tiles
    check("""(function(){
        game.startWorld({ name: 'Atlas', seed: 4242, mode: 'creative' });
        return true;
    })()""", "a world starts")
    t0 = time.time()
    state = None
    while time.time() - t0 < 90:
        state = driver.execute_script("return game ? game.state : 'nogame'")
        if state == 'playing':
            break
        time.sleep(0.3)
    check(f"{state!r} === 'playing'", "the world is playing")
    time.sleep(1.0)
    check("""(function(){ let n = 0; for (const c of game.world.chunks.values()) if (c.meshO) n++; return n > 0; })()""", "chunks are meshed with the atlas")

    # ---- the same picture every start, and quickly
    times = info("""(function(){ const t = []; for (let i = 0; i < 5; i++) { const a = performance.now(); buildAtlas(); t.push(+(performance.now() - a).toFixed(1)); } return t; })()""")
    print('   buildAtlas, ms (first run included):', times)
    check(f"Array.isArray({times!r}) && {times!r}.slice(1).every((t) => t < 150)", "the atlas is built in well under 150 ms")
    check("""(function(){
        const first = atlasCanvas.toDataURL('image/png');           // the one the game painted at start
        return first === buildAtlas().toDataURL('image/png') && first === buildAtlas().toDataURL('image/png');
    })()""", "two more builds paint the same atlas as the first (same seed every start)")

    # ---- cutouts stayed cutouts, solid tiles stayed solid
    res = info("""(function(){
        const ctx = buildAtlas().getContext('2d'), out = [], cut = %s;
        for (const name of Object.keys(TileIndex)) {
            const i = TileIndex[name], d = ctx.getImageData((i %% 16) * 16, Math.floor(i / 16) * 16, 16, 16).data;
            let clear = 0, black = 0;
            for (let k = 0; k < d.length; k += 4) {
                if (d[k + 3] < 40) clear++;
                else if (d[k] < 8 && d[k + 1] < 8 && d[k + 2] < 8) black++;
            }
            const pct = Math.round(clear / 2.56);
            if (cut[name]) { if (pct < cut[name][0] || pct > cut[name][1]) out.push(name + ' cut out ' + pct + '%%'); }
            else if (clear) out.push(name + ' has ' + pct + '%% transparent');
            if (black) out.push(name + ' opaque black ' + black);
        }
        const w = TileIndex.water, wa = ctx.getImageData((w %% 16) * 16 + 5, Math.floor(w / 16) * 16 + 5, 1, 1).data[3];
        if (wa < 170 || wa > 200) out.push('water alpha ' + wa);
        return out;
    })()""" % repr(CUTOUT))
    check(f"Array.isArray({res!r}) && {res}.length === 0", "cutout tiles are cut out, all other tiles solid, water still 72% opaque")

    # ---- the torch: the mesher cuts a 2 x 13 box from columns 7-8, rows 3-15 (stick below, flame above)
    check("""(function(){
        const i = TileIndex.torch, d = buildAtlas().getContext('2d').getImageData((i % 16) * 16, Math.floor(i / 16) * 16, 16, 16).data;
        for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
            const on = d[(y * 16 + x) * 4 + 3] > 200, need = (x === 7 || x === 8) && y >= 3 && y <= 15;
            if (on !== need) return 'pixel ' + x + ',' + y;
        }
        return true;
    })()""", "the torch tile is a 2-pixel stick in columns 7-8 from row 6 down, with the flame in rows 3-5")

    # ---- one light for the atlas, from the upper left: bevelled blocks are lit along their top (and
    # where they have a vertical bevel, their left) and dark along their bottom and right
    check("""(function(){
        const ctx = buildAtlas().getContext('2d'), bad = [];
        for (const [name, y0, y1, x0, x1] of [['stonebricks', 1, 14, 1, 14], ['deepslate_bricks', 1, 14, 1, 14], ['tuff_bricks', 1, 14, 1, 14], ['cut_sandstone', 0, 14, 0, 14],
                                             ['iron_block', 1, 14, 1, 14], ['gold_block', 1, 14, 1, 14], ['polished_deepslate', 1, 14, 1, 14], ['reinforced_deepslate', 1, 2, null, null],
                                             ['planks', 0, 15, null, null], ['bookshelf', 0, 15, null, null], ['bricks', 0, 2, null, null]]) {
            const i = TileIndex[name], d = ctx.getImageData((i % 16) * 16, Math.floor(i / 16) * 16, 16, 16).data, lum = (x, y) => { const k = (y * 16 + x) * 4; return d[k] + d[k + 1] + d[k + 2]; };
            let top = 0, bottom = 0, left = 0, right = 0;
            for (let x = 0; x < 16; x++) { top += lum(x, y0); bottom += lum(x, y1); }
            for (let y = 0; y < 16; y++) { left += lum(x0, y); right += lum(x1, y); }
            if (top <= bottom * 1.04 || (x0 !== null && left <= right * 1.02)) bad.push(name + ' top/bottom ' + top + '/' + bottom + ' left/right ' + left + '/' + right);
        }
        return bad.length ? bad.join('; ') : true;
    })()""", "built blocks are lit from the upper left (top edge brighter than bottom, left than right)")

if __name__ == "__main__":
    main()
