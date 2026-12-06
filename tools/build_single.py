#!/usr/bin/env python3
"""Build a single self-contained websurvival.html from the game sources.

All classic scripts + CSS are inlined in load order (see index.html), so the
result runs from a double-clicked file with no server at all.

Usage: python3 tools/build_single.py [out=websurvival.html]
"""
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

SCRIPTS = [
    "js/three.min.js", "js/rng.js", "js/blocks.js", "js/textures.js",
    "js/items.js", "js/worldgen.js", "js/structures.js", "js/world.js", "js/mesher.js",
    "js/crafting.js", "js/sfx.js", "js/player.js", "js/drops.js",
    "js/effects.js", "js/daynight.js", "js/projectiles.js", "js/mobs.js",
    "js/save.js", "js/ui.js", "js/gameplay.js", "js/main.js",
]


def main():
    out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "websurvival.html")
    html = open(os.path.join(ROOT, "index.html"), encoding="utf-8").read()
    css = open(os.path.join(ROOT, "css/style.css"), encoding="utf-8").read()

    # inline CSS
    html = re.sub(
        r'<link rel="stylesheet" href="css/style.css">',
        "<style>\n" + css.replace("</", "<\\/") + "\n</style>",
        html,
    )
    # inline scripts (drop the early error-capture script - keep it, it is inline already)
    parts = []
    for s in SCRIPTS:
        code = open(os.path.join(ROOT, s), encoding="utf-8").read()
        parts.append(f"/* ===== {s} ===== */\n{code}")
    scripts_block = "<script>\n" + "\n".join(parts).replace("</script>", "<\\/script>") + "\n</script>"

    # remove all script tags that reference js/
    html = re.sub(r'<script src="js/[^"]+"></script>\s*', "", html)
    html = html.replace("<!-- ============================ scripts ============================ -->", scripts_block)

    with open(out, "w", encoding="utf-8") as f:
        f.write(html)
    size = os.path.getsize(out)
    print(f"built {out} ({size / 1024:.0f} KB)")


if __name__ == "__main__":
    main()
