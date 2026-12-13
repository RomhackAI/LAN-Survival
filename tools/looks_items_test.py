#!/usr/bin/env python3
"""Headless-Firefox test for the item icons.

Every item must have a 32x32 pixel-art icon on a transparent background, drawn with several
colours and (unless it is a block) a dark outline round its silhouette; block icons are lit
isometric cubes; icons paint the same every time; the whole set paints quickly at a start; and
the screens show them at 32x32.

Usage: python3 tools/looks_items_test.py [--page=websurvival.html]
Needs selenium + Firefox + geckodriver (same as smoke_test.py).
"""
import json
import os
import sys
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_test import serve, PORT, make_driver  # noqa: E402

# Runs in the page's own global scope (through window.eval: the icon caches are not properties
# of window). Returns a report: `errors` for icons that are missing or broken, `style` for icons
# that break the one light and the one line weight.
SURVEY = r"""(function(){
    const report = { errors: [], style: [], n: I.list.length, items: 0, cubes: 0 };
    const lum = (d, i) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    const solid = (d, N, x, y) => x >= 0 && y >= 0 && x < N && y < N && d[(y * N + x) * 4 + 3] >= 128;
    const clearCaches = () => { for (const k in _iconCanvasCache) delete _iconCanvasCache[k]; for (const k in _iconURLCache) delete _iconURLCache[k]; for (const k in _iconTexCache) delete _iconTexCache[k]; };
    for (const def of I.list) {
        const cv = itemIconCanvas(def.name);
        if (!cv) { report.errors.push(def.name + ': no icon'); continue; }
        report.items++;
        if (cv.width !== 32 || cv.height !== 32) { report.errors.push(def.name + ': icon is ' + cv.width + 'x' + cv.height); continue; }
        const N = cv.width, d = cv.getContext('2d').getImageData(0, 0, N, N).data;
        let opaque = 0, edge = 0, darkEdge = 0;
        const colors = new Set();
        for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
            const i = (y * N + x) * 4;
            if (d[i + 3] < 128) continue;
            opaque++;
            colors.add(((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4));
            // the silhouette: an opaque pixel with a clear one beside it, or beside the edge of the icon
            if (!solid(d, N, x - 1, y) || !solid(d, N, x + 1, y) || !solid(d, N, x, y - 1) || !solid(d, N, x, y + 1)) {
                edge++;
                if (Math.max(d[i], d[i + 1], d[i + 2]) < 120) darkEdge++;
            }
        }
        if (opaque < 40) report.errors.push(def.name + ': only ' + opaque + ' px drawn');
        if (opaque > N * N - 100) report.errors.push(def.name + ': no transparent background');
        const bdef = def.place ? B.map[def.place] : null;
        if (!bdef && colors.size < 4) report.errors.push(def.name + ': only ' + colors.size + ' colours');   // a flat plant is its block tile
        if (bdef && bdef.shape === 'cube' && bdef.opaque) {
            // a full cube: lit from above, the face at the lower left next, the one at the lower right darkest
            report.cubes++;
            if (opaque < 700) report.errors.push(def.name + ': cube has only ' + opaque + ' px');
            // the mean light of the middle of each face (single texels differ with the texture). Only
            // a cube whose three visible faces share one tile says anything about the light: a block
            // with a top of its own (TNT's fuse, an end frame's eye) is as bright as its own texture.
            const sideTile = bdef.tiles.side || bdef.tiles.all;
            const oneTile = (bdef.tiles.top || bdef.tiles.all) === sideTile && (bdef.tiles.bottom || bdef.tiles.all) === sideTile;
            const mean = (x0, y0) => { let s = 0; for (let y = y0; y < y0 + 8; y++) for (let x = x0; x < x0 + 8; x++) s += lum(d, (y * N + x) * 4); return s / 64; };
            if (oneTile) {
                const top = mean(12, 4), left = mean(4, 18), right = mean(20, 18);
                if (!(top > left && top > right && (bdef.frontTile || left > right))) report.style.push(def.name + ': faces are not lit top, left, right (' + [top, left, right].map(Math.round) + ')');
            }
        } else if (!bdef && edge >= 20 && darkEdge < edge * 0.7) {
            // a drawn object has a dark outline round its silhouette (blocks are not outlined)
            report.style.push(def.name + ': outline too light (' + darkEdge + ' of ' + edge + ' edge px are dark)');
        }
    }
    // the same picture every time the icons are painted
    const first = I.list.map((def) => itemIconURL(def.name));
    clearCaches();
    const again = I.list.map((def) => itemIconURL(def.name));
    const differing = I.list.filter((def, k) => first[k] !== again[k]).map((def) => def.name);
    if (differing.length) report.errors.push('painted differently a second time: ' + differing.slice(0, 6).join(', '));
    // data URLs and textures
    const badUrl = I.list.filter((def) => !/^data:image\/png;base64,/.test(itemIconURL(def.name) || '')).map((def) => def.name);
    if (badUrl.length) report.errors.push('no icon data URL: ' + badUrl.slice(0, 6).join(', '));
    const tex = itemIconTexture(I.list[0].name);
    if (!(tex && tex.image && tex.image.width === 32 && tex.image.height === 32 && tex.magFilter === THREE.NearestFilter)) report.errors.push('itemIconTexture does not give a 32x32 nearest-filtered texture');
    // what a start spends on the icons: every canvas, data URL and texture, three times over
    report.buildMs = [];
    for (let k = 0; k < 3; k++) {
        clearCaches();
        const t0 = performance.now();
        for (const def of I.list) itemIconCanvas(def.name);
        for (const def of I.list) itemIconURL(def.name);
        for (const def of I.list) itemIconTexture(def.name);
        report.buildMs.push(Math.round(performance.now() - t0));
    }
    return report;
})()"""

# Every icon a screen shows must be the 32x32 picture (not a broken or stale image).
SHOWN = r"""(function(){
    // the icons of the creative screen (the HUD's hearts and such are 16x16 pictures)
    const root = document.getElementById('creativeGrid') || document.getElementById('creativeScreen') || document;
    const imgs = [...root.querySelectorAll('img')].filter((im) => (im.src || '').startsWith('data:image/png'));
    return { shown: imgs.length, wrong: imgs.filter((im) => im.naturalWidth !== 32 || im.naturalHeight !== 32).length, loading: imgs.filter((im) => !im.complete).length };
})()"""


def page(driver, code):
    """Run code in the page's own global scope and return its JSON-able result."""
    return driver.execute_script("return window.eval(%s);" % json.dumps(code))


def main():
    args = dict(a.split("=", 1) for a in sys.argv[1:] if a.startswith("--"))
    page_name = args.get("page", "")   # e.g. --page=websurvival.html to test the single-file build

    threading.Thread(target=serve, daemon=True).start()
    time.sleep(0.4)
    driver = make_driver()
    errors = []

    def check(val, desc):
        ok = val is True
        print(f"[{'ok' if ok else 'FAIL'}] {desc}" + (f" -> {val}" if not ok else ""))
        if not ok:
            errors.append(f"check failed: {desc}")
        return val

    try:
        driver.get(f"http://127.0.0.1:{PORT}/{page_name}")
        time.sleep(2.0)
        check(driver.execute_script("return typeof game === 'object' && game.state === 'title';"), "game booted to the title screen")
        report = page(driver, SURVEY)
        load_errors = driver.execute_script("return (window.__errors || []).slice(0, 3);")
        check(load_errors == [], "no script errors while loading" + ("" if not load_errors else " -> " + " | ".join(load_errors)))
        print("    icon build, all %d icons (canvas + data URL + texture), three runs: %s ms" % (report["n"], report["buildMs"]))
        check(report["n"] > 100 and report["items"] == report["n"] and not [e for e in report["errors"] if 'no icon' in e or 'icon is' in e], f"every one of the {report['n']} items has a 32x32 icon")
        drawn = [e for e in report["errors"] if 'px drawn' in e or 'colours' in e or 'transparent' in e or 'cube has' in e]
        check(drawn == [], "every icon is drawn, with at least four colours, on a transparent background" + ("" if not drawn else " -> " + " | ".join(drawn[:5])))
        style = [e for e in report["style"]]
        check(style == [], "drawn objects have a dark outline, cubes are lit top, left, right" + ("" if not style else " -> " + " | ".join(style[:5])))
        other = [e for e in report["errors"] if e not in drawn]
        check(other == [], "icons paint the same every time; data URLs and textures resolve" + ("" if not other else " -> " + " | ".join(other[:5])))
        check(min(report["buildMs"]) < 100, f"the whole icon set paints in well under 100 ms (best of three: {min(report['buildMs'])} ms)")
        check(report["cubes"] > 50, f"{report['cubes']} full blocks are drawn as isometric cubes")

        # start a world and open the creative screen: every icon goes through the real pipeline
        driver.execute_script("game.startWorld({name: 'IconTest', seed: 4242, mode: 'creative'})")
        deadline = time.time() + 90
        while time.time() < deadline and driver.execute_script("return game.state") != "playing":
            time.sleep(0.3)
        check(driver.execute_script("return game.state === 'playing'"), "world entered playing state")
        driver.execute_script("UI.buildCreativeScreen(game.player); UI.show('creative');")
        time.sleep(1.0)
        shown = page(driver, SHOWN)
        check(shown["wrong"] == 0 and shown["loading"] == 0 and shown["shown"] >= report["n"], f"the creative screen shows all {report['n']} icons as 32x32 pictures (found {shown['shown']}, {shown['wrong']} of the wrong size)")
        driver.execute_script("UI.close();")
    finally:
        try:
            for e in driver.execute_script("return window.__errors || [];"):
                print("[JS-ERROR]", e)
                errors.append(e)
        except Exception as e:
            errors.append(f"could not read the page's errors: {e}")
        driver.quit()

    print()
    if errors:
        print(f"RESULT: FAIL ({len(errors)} errors)")
        sys.exit(1)
    print("RESULT: PASS")
    sys.exit(0)


if __name__ == "__main__":
    main()
