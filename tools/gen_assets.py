#!/usr/bin/env python3
"""
Asset generator for LAN Survival.

Generates every PNG sprite / tile / icon and every WAV sound effect used by the
game.  Pure Python (zlib + struct only) so it runs anywhere, no Pillow needed.

    python3 tools/gen_assets.py            # regenerate everything
    python3 tools/gen_assets.py --sheet    # also write a contact sheet for inspection

Pixel art is drawn procedurally with small helpers (rect / ellipse / polygon /
outline / dither).  Feel free to tweak colours in PAL and re-run.
"""
import zlib
import struct
import os
import sys
import math
import random

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
SHEET = "--sheet" in sys.argv


def out(path):
    p = os.path.join(ROOT, path)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    return p


# --------------------------------------------------------------------------- #
#  Minimal image + PNG helpers
# --------------------------------------------------------------------------- #
class Img:
    def __init__(self, w, h):
        self.w, self.h = w, h
        self.px = [[None] * w for _ in range(h)]

    def set(self, x, y, c):
        if 0 <= x < self.w and 0 <= y < self.h and c is not None:
            self.px[y][x] = (c[0], c[1], c[2], c[3] if len(c) == 4 else 255)

    def get(self, x, y):
        if 0 <= x < self.w and 0 <= y < self.h:
            return self.px[y][x]
        return None

    def fill(self, c):
        for y in range(self.h):
            for x in range(self.w):
                self.px[y][x] = (c[0], c[1], c[2], c[3] if len(c) == 4 else 255)

    def rect(self, x, y, w, h, c):
        for yy in range(y, y + h):
            for xx in range(x, x + w):
                if c is None:
                    if 0 <= xx < self.w and 0 <= yy < self.h:
                        self.px[yy][xx] = None
                else:
                    self.set(xx, yy, c)

    def frame(self, x, y, w, h, c):
        self.rect(x, y, w, 1, c)
        self.rect(x, y + h - 1, w, 1, c)
        self.rect(x, y, 1, h, c)
        self.rect(x + w - 1, y, 1, h, c)

    def ellipse(self, cx, cy, rx, ry, c):
        for y in range(int(cy - ry) - 1, int(cy + ry) + 2):
            for x in range(int(cx - rx) - 1, int(cx + rx) + 2):
                if ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1.0:
                    self.set(x, y, c)

    def in_ellipse(self, x, y, cx, cy, rx, ry):
        return ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1.0

    def circle(self, cx, cy, r, c):
        self.ellipse(cx, cy, r, r, c)

    def line(self, x0, y0, x1, y1, c, thick=1):
        dx, dy = abs(x1 - x0), abs(y1 - y0)
        sx = 1 if x0 < x1 else -1
        sy = 1 if y0 < y1 else -1
        err = dx - dy
        while True:
            for t in range(thick):
                self.set(x0 + t, y0 + t, c)
            if x0 == x1 and y0 == y1:
                break
            e2 = 2 * err
            if e2 > -dy:
                err -= dy
                x0 += sx
            if e2 < dx:
                err += dx
                y0 += sy

    def poly(self, pts, c):
        ys = [p[1] for p in pts]
        n = len(pts)
        for y in range(int(math.floor(min(ys))), int(math.ceil(max(ys))) + 1):
            xs = []
            for i in range(n):
                x0, y0 = pts[i]
                x1, y1 = pts[(i + 1) % n]
                if y0 == y1:
                    continue
                if min(y0, y1) <= y < max(y0, y1):
                    xs.append(x0 + (y - y0) * (x1 - x0) / (y1 - y0))
            xs.sort()
            for i in range(0, len(xs) - 1, 2):
                for x in range(int(round(xs[i])), int(round(xs[i + 1]))):
                    self.set(x, y, c)

    def speckle(self, rng, c, n, w=1, h=1, margin=0):
        for _ in range(n):
            self.rect(rng.randrange(margin, self.w - w - margin), rng.randrange(margin, self.h - h - margin), w, h, c)

    def outline(self, c, diagonal=False):
        """Outline every opaque pixel that touches transparency (or the border)."""
        marks = []
        for y in range(self.h):
            for x in range(self.w):
                if self.px[y][x] is None:
                    continue
                nb = [(x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)]
                if diagonal:
                    nb += [(x + 1, y + 1), (x - 1, y + 1), (x + 1, y - 1), (x - 1, y - 1)]
                if any(self.get(nx, ny) is None for nx, ny in nb):
                    marks.append((x, y))
        for x, y in marks:
            self.px[y][x] = (c[0], c[1], c[2], c[3] if len(c) == 4 else 255)
        return self

    def under(self, other):
        """Composite: self on top of other (other shows through transparent pixels)."""
        for y in range(min(self.h, other.h)):
            for x in range(min(self.w, other.w)):
                if self.px[y][x] is None and other.px[y][x] is not None:
                    self.px[y][x] = other.px[y][x]
        return self

    def blit(self, other, ox, oy):
        for y in range(other.h):
            for x in range(other.w):
                p = other.px[y][x]
                if p is not None:
                    self.set(ox + x, oy + y, p)

    def scaled(self, k):
        im = Img(self.w * k, self.h * k)
        for y in range(self.h):
            for x in range(self.w):
                p = self.px[y][x]
                if p is not None:
                    im.rect(x * k, y * k, k, k, p)
        return im

    def save(self, path):
        save_png(self, out(path))


def save_png(img, path):
    raw = bytearray()
    for y in range(img.h):
        raw.append(0)
        for x in range(img.w):
            p = img.px[y][x]
            if p is None:
                raw += b"\x00\x00\x00\x00"
            else:
                raw += bytes(p)
    def chunk(t, data):
        return struct.pack(">I", len(data)) + t + data + struct.pack(">I", zlib.crc32(t + data) & 0xFFFFFFFF)
    with open(path, "wb") as f:
        f.write(b"\x89PNG\r\n\x1a\n")
        f.write(chunk(b"IHDR", struct.pack(">IIBBBBB", img.w, img.h, 8, 6, 0, 0, 0)))
        f.write(chunk(b"IDAT", zlib.compress(bytes(raw), 9)))
        f.write(chunk(b"IEND", b""))
    print("  wrote", os.path.relpath(path, ROOT), f"{img.w}x{img.h}")


# --------------------------------------------------------------------------- #
#  Palette
# --------------------------------------------------------------------------- #
def rgb(h):
    return ((h >> 16) & 255, (h >> 8) & 255, h & 255)


PAL = dict(
    outline=rgb(0x1b1b22),
    # water
    deep=rgb(0x1f4e8c), deep_d=rgb(0x173d6e), deep_l=rgb(0x2a5ea6),
    shallow=rgb(0x3b7fc4), shallow_d=rgb(0x2f6caa), shallow_l=rgb(0x5f93d4),
    foam=rgb(0xe8f4ff),
    # ground
    sand=rgb(0xe3d39a), sand_d=rgb(0xd0be82), sand_l=rgb(0xefe3b2), sand_dd=rgb(0xbda66e),
    grass=rgb(0x5da345), grass_d=rgb(0x4f8f3a), grass_l=rgb(0x6fb551), grass_dd=rgb(0x3f7a2e),
    forest=rgb(0x3f7f3a), forest_d=rgb(0x356b31), forest_l=rgb(0x4c8f42),
    rock=rgb(0x8a8f94), rock_d=rgb(0x767b81), rock_l=rgb(0x9ca1a6), rock_dd=rgb(0x5f646a),
    snow=rgb(0xeef3f7), snow_d=rgb(0xd4dfe8), snow_l=rgb(0xffffff),
    dirt=rgb(0x9b7653), dirt_d=rgb(0x86633f), dirt_l=rgb(0xad8a66),
    brick=rgb(0xa9a9b3), brick_d=rgb(0x8c8c99), brick_l=rgb(0xc0c0c8), mortar=rgb(0x5e5e69),
    camp=rgb(0x7f6a4a), camp_d=rgb(0x6b5a3f), camp_l=rgb(0x8f7a58),
    # wood
    trunk=rgb(0x6e4b2a), trunk_d=rgb(0x4e3319), trunk_l=rgb(0x8b6238), plank=rgb(0xc4955e),
    plank_d=rgb(0xa47a46), plank_l=rgb(0xd6ab74),
    # foliage
    leaf=rgb(0x3e8a3a), leaf_d=rgb(0x2d6b2b), leaf_l=rgb(0x57a847), leaf_dd=rgb(0x1f4d20),
    pine=rgb(0x2f6f45), pine_d=rgb(0x245938), pine_l=rgb(0x3f8a57),
    berry=rgb(0xd8365a), berry_l=rgb(0xf07a90),
    # metal / stone items
    iron=rgb(0xb8c0c8), iron_d=rgb(0x8a929b), iron_l=rgb(0xe2e8ee), rust=rgb(0xd96b3b), rust_l=rgb(0xf0a070),
    gold=rgb(0xe8c547), gold_d=rgb(0xb8962a),
    # creatures
    wolf=rgb(0x8b8f98), wolf_d=rgb(0x5c6069), wolf_l=rgb(0xb3b7be), eye=rgb(0xf2c74e),
    zskin=rgb(0x7fa06b), zskin_d=rgb(0x56734a), zshirt=rgb(0x5b4a6e), zeye=rgb(0xff5a4a),
    boar=rgb(0x8a5a3c), boar_d=rgb(0x5f3b26), boar_l=rgb(0xa9744f), tusk=rgb(0xf0e9d2),
    # player
    skin=rgb(0xf0c8a0), skin_d=rgb(0xc99870), hair=rgb(0x4a2e1c), pants=rgb(0x3a4a6b), pants_d=rgb(0x2b3853),
    shoe=rgb(0x2a2a33),
    # misc
    white=rgb(0xffffff), black=rgb(0x000000), flame=rgb(0xe8762e), flame_l=rgb(0xf6c445), flame_c=rgb(0xfff3c4),
    ash=rgb(0x6f6f78), meat_raw=rgb(0xe06a6a), meat_raw_l=rgb(0xf29a9a), meat_cook=rgb(0xa0522d), meat_cook_l=rgb(0xc47a50),
    bone=rgb(0xf4efe4), water_item=rgb(0x5fa8e6), leaf_item=rgb(0x4aa04a), leaf_item_l=rgb(0x6cc35e),
    red=rgb(0xd8453e), blue=rgb(0x3e78d8), green=rgb(0x44a85a), yellow=rgb(0xe8c547), purple=rgb(0x8a4fd0),
    orange=rgb(0xe87a2e), teal=rgb(0x2eb5b0), pink=rgb(0xe070b5),
)
SHIRTS = [PAL["red"], PAL["blue"], PAL["green"], PAL["yellow"], PAL["purple"], PAL["orange"], PAL["teal"], PAL["pink"]]
SHIRT_D = [tuple(int(c * 0.7) for c in s) for s in SHIRTS]


def shade(c, f):
    return tuple(max(0, min(255, int(v * f))) for v in c)


def shadow(img, cx, cy, rx, ry, alpha=70):
    sh = Img(img.w, img.h)
    sh.ellipse(cx, cy, rx, ry, (0, 0, 0, alpha))
    return img.under(sh)


# --------------------------------------------------------------------------- #
#  Ground tiles (32x32)
# --------------------------------------------------------------------------- #
T = 32


def t_water(base, dark, light, rng, frame, waves):
    im = Img(T, T)
    im.fill(base)
    for (x, y, w) in waves:
        xx = (x + frame * 3) % (T - 10)
        im.rect(xx, y, w, 1, light)
    for _ in range(5):
        x, y = rng.randrange(1, T - 6), rng.randrange(1, T - 2)
        im.rect(x, y, rng.randint(3, 5), 1, dark)
    return im


def t_sand(rng):
    im = Img(T, T)
    im.fill(PAL["sand"])
    im.speckle(rng, PAL["sand_d"], 26)
    im.speckle(rng, PAL["sand_l"], 18)
    im.speckle(rng, PAL["sand_dd"], 10)
    for _ in range(3):  # tiny ripples
        x, y = rng.randrange(2, T - 10), rng.randrange(2, T - 2)
        im.rect(x, y, rng.randint(5, 8), 1, PAL["sand_d"])
        im.rect(x + 1, y + 1, rng.randint(3, 6), 1, PAL["sand_l"])
    return im


def t_grass(rng, base, dark, light, darkest):
    im = Img(T, T)
    im.fill(base)
    for _ in range(34):
        x, y = rng.randrange(0, T - 1), rng.randrange(0, T - 2)
        im.rect(x, y, 1, 2, light if rng.random() < 0.5 else dark)
    for _ in range(10):
        x, y = rng.randrange(1, T - 2), rng.randrange(1, T - 2)
        im.rect(x, y, 2, 1, darkest)
    return im


def t_forest(rng):
    im = t_grass(rng, PAL["forest"], PAL["forest_d"], PAL["forest_l"], rgb(0x2a5a27))
    for _ in range(8):  # fallen leaves / twigs
        x, y = rng.randrange(1, T - 2), rng.randrange(1, T - 2)
        im.rect(x, y, 2, 1, rng.choice([rgb(0x7a5a2e), rgb(0x8f6a3a), rgb(0x5e4524)]))
    return im


def t_rock(rng):
    im = Img(T, T)
    im.fill(PAL["rock"])
    for _ in range(5):
        cx, cy = rng.randrange(0, T), rng.randrange(0, T)
        pts = [(cx + rng.randint(-9, 9), cy + rng.randint(-9, 9)) for _ in range(3)]
        im.poly(pts, rng.choice([PAL["rock_l"], PAL["rock_d"]]))
    for _ in range(7):  # cracks
        x, y = rng.randrange(1, T - 6), rng.randrange(1, T - 6)
        im.line(x, y, x + rng.randint(2, 6), y + rng.randint(-2, 2), PAL["rock_dd"])
    im.speckle(rng, PAL["rock_dd"], 8)
    return im


def t_snow(rng):
    im = Img(T, T)
    im.fill(PAL["snow"])
    im.speckle(rng, PAL["snow_d"], 14, 2, 1)
    im.speckle(rng, PAL["snow_l"], 10, 2, 1)
    return im


def t_dirt(rng):
    im = Img(T, T)
    im.fill(PAL["dirt"])
    im.speckle(rng, PAL["dirt_d"], 22)
    im.speckle(rng, PAL["dirt_l"], 16)
    im.speckle(rng, PAL["dirt_d"], 6, 2, 1)
    return im


def t_brick():
    im = Img(T, T)
    im.fill(PAL["mortar"])
    for row in range(4):
        y = row * 8
        off = 0 if row % 2 == 0 else 8
        for bx in range(-1, 3):
            x = bx * 16 + off
            im.rect(x + 1, y + 1, 14, 6, PAL["brick"])
            im.rect(x + 1, y + 1, 14, 1, PAL["brick_l"])
            im.rect(x + 1, y + 6, 14, 1, PAL["brick_d"])
    return im


def t_camp(rng):
    im = t_dirt(rng)
    im.ellipse(16, 16, 11, 9, PAL["camp"])
    im.ellipse(16, 16, 7, 5, PAL["camp_d"])
    im.speckle(rng, PAL["camp_l"], 12)
    for (x, y) in [(6, 10), (24, 12), (9, 23), (22, 24)]:
        im.ellipse(x, y, 2, 1.5, PAL["rock_d"])
    return im


def edge_band(im, mask, draw_side):
    """draw_side(im, x_range, depth_fn) is applied per side present in mask."""
    sides = [(1, "N"), (2, "E"), (4, "S"), (8, "W")]
    for bit, side in sides:
        if mask & bit:
            draw_side(im, side)


def foam_side(im, side):
    for i in range(T):
        for depth in range(4):
            if depth == 0:
                c = PAL["foam"] if (i % 7) < 4 else PAL["shallow_l"]
            elif depth == 1:
                c = PAL["sand_d"]
            elif depth == 2:
                c = PAL["sand_d"] if i % 2 == 0 else PAL["sand"]
            else:
                c = PAL["sand_dd"] if i % 4 == 0 else PAL["sand"]
            if side == "N":
                im.set(i, depth, c)
            elif side == "S":
                im.set(i, T - 1 - depth, c)
            elif side == "W":
                im.set(depth, i, c)
            else:
                im.set(T - 1 - depth, i, c)


def dither_side(im, side, c_out):
    for i in range(T):
        for depth in range(4):
            if depth == 0:
                c = c_out
            elif depth == 1:
                c = c_out if i % 2 == 0 else None
            elif depth == 2:
                c = c_out if i % 4 == 0 else None
            else:
                c = c_out if i % 8 == 2 else None
            if c is None:
                continue
            if side == "N":
                im.set(i, depth, c)
            elif side == "S":
                im.set(i, T - 1 - depth, c)
            elif side == "W":
                im.set(depth, i, c)
            else:
                im.set(T - 1 - depth, i, c)


def build_tileset():
    rng = random.Random(7)
    atlas = Img(16 * T, 4 * T)

    def put(im, col, row):
        atlas.blit(im, col * T, row * T)

    # Row 0
    waves = [(rng.randrange(2, 26), rng.randrange(2, 30), rng.randint(4, 8)) for _ in range(6)]
    put(t_water(PAL["deep"], PAL["deep_d"], PAL["deep_l"], rng, 0, waves), 0, 0)
    put(t_water(PAL["deep"], PAL["deep_d"], PAL["deep_l"], rng, 1, waves), 1, 0)
    waves = [(rng.randrange(2, 26), rng.randrange(2, 30), rng.randint(4, 8)) for _ in range(7)]
    put(t_water(PAL["shallow"], PAL["shallow_d"], PAL["shallow_l"], rng, 0, waves), 2, 0)
    put(t_water(PAL["shallow"], PAL["shallow_d"], PAL["shallow_l"], rng, 1, waves), 3, 0)
    for i in range(3):
        put(t_sand(rng), 4 + i, 0)
    for i in range(3):
        put(t_grass(rng, PAL["grass"], PAL["grass_d"], PAL["grass_l"], PAL["grass_dd"]), 7 + i, 0)
    for i in range(2):
        put(t_forest(rng), 10 + i, 0)
    for i in range(2):
        put(t_rock(rng), 12 + i, 0)
    put(t_snow(rng), 14, 0)
    put(t_dirt(rng), 15, 0)
    # Row 1
    put(t_brick(), 0, 1)
    put(t_camp(rng), 1, 1)
    # Row 2: sand shore edges (mask of water neighbours: N=1 E=2 S=4 W=8)
    for mask in range(16):
        im = t_sand(rng)
        edge_band(im, mask, lambda i, s: foam_side(i, s))
        put(im, mask, 2)
    # Row 3: grass edges next to sand (mask of sand neighbours)
    for mask in range(16):
        im = t_grass(rng, PAL["grass"], PAL["grass_d"], PAL["grass_l"], PAL["grass_dd"])
        edge_band(im, mask, lambda i, s: dither_side(i, s, PAL["sand"]))
        put(im, mask, 3)
    atlas.save("Assets/Environment/tileset.png")


# --------------------------------------------------------------------------- #
#  World objects
# --------------------------------------------------------------------------- #
def canopy(im, circles, base, dark, light, darkest):
    xs = [c[0] for c in circles]
    ys = [c[1] for c in circles]
    inside = lambda x, y: any(im.in_ellipse(x, y, cx, cy, rx, ry) for cx, cy, rx, ry in circles)
    for y in range(0, im.h):
        for x in range(0, im.w):
            if inside(x, y):
                im.set(x, y, base)
    # shade lower-right, light upper-left
    cx = sum(xs) / len(xs)
    cy = sum(ys) / len(ys)
    for y in range(im.h):
        for x in range(im.w):
            if inside(x, y):
                v = (x - cx) * 0.6 + (y - cy)
                if v > 9:
                    im.set(x, y, dark)
                elif v < -7 and (x + y) % 3 != 0:
                    im.set(x, y, light)
    # leafy texture
    rng = random.Random(len(circles) * 31 + xs[0])
    for _ in range(40):
        x, y = rng.randrange(0, im.w), rng.randrange(0, im.h)
        if inside(x, y) and im.get(x, y) == base:
            im.set(x, y, dark if rng.random() < 0.5 else light)
    for _ in range(10):
        x, y = rng.randrange(0, im.w), rng.randrange(0, im.h)
        if inside(x, y) and (x + y) > cx + cy:
            im.set(x, y, darkest)


def draw_tree(variant, rng):
    im = Img(48, 64)
    if variant == 0:
        trunk(im, 21, 44, 7, 18)
        circles = [(24, 24, 18, 16), (13, 31, 11, 10), (35, 31, 11, 10), (24, 36, 13, 9)]
        canopy(im, circles, PAL["leaf"], PAL["leaf_d"], PAL["leaf_l"], PAL["leaf_dd"])
    else:
        trunk(im, 21, 44, 7, 18)
        circles = [(24, 22, 19, 15), (14, 30, 12, 10), (34, 29, 12, 11), (22, 34, 14, 10), (30, 18, 9, 8)]
        canopy(im, circles, PAL["leaf"], PAL["leaf_d"], PAL["leaf_l"], PAL["leaf_dd"])
        rng2 = random.Random(3)
        for _ in range(5):  # a few apples / seeds
            x, y = rng2.randrange(10, 38), rng2.randrange(12, 36)
            if im.get(x, y) in (PAL["leaf"], PAL["leaf_d"]):
                im.set(x, y, PAL["gold"])
    im.outline(PAL["outline"])
    return shadow(im, 24, 61, 13, 3)


def trunk(im, x, y, w, h):
    im.rect(x, y, w, h, PAL["trunk"])
    im.rect(x, y, 2, h, PAL["trunk_l"])
    im.rect(x + w - 2, y, 2, h, PAL["trunk_d"])
    im.rect(x - 1, y + h - 2, w + 2, 2, PAL["trunk_d"])


def draw_pine(rng):
    im = Img(48, 64)
    trunk(im, 22, 50, 5, 12)
    layers = [(24, 30, 52, 18), (24, 17, 41, 14), (24, 6, 29, 10)]
    for apex_x, apex_y, base_y, hw in layers:
        pts = [(apex_x, apex_y), (apex_x - hw, base_y), (apex_x + hw, base_y)]
        im.poly(pts, PAL["pine"])
        for y in range(apex_y, base_y + 1):
            t = (y - apex_y) / max(1, base_y - apex_y)
            half = hw * t
            for x in range(int(apex_x - half), apex_x):
                if im.get(x, y) == PAL["pine"]:
                    im.set(x, y, PAL["pine_l"] if (x + y) % 4 else PAL["pine"])
        # jagged bottom edge
        for x in range(apex_x - hw, apex_x + hw):
            if (x % 3) == 0 and im.get(x, base_y) is not None:
                im.set(x, base_y + 1, PAL["pine_d"])
        for x in range(apex_x, apex_x + hw):
            if im.get(x, base_y) is not None:
                im.set(x, base_y, PAL["pine_d"])
    im.outline(PAL["outline"])
    return shadow(im, 24, 62, 11, 3)


def boulder_shape(im, circles, clip_y):
    inside = lambda x, y: y <= clip_y and any(im.in_ellipse(x, y, cx, cy, rx, ry) for cx, cy, rx, ry in circles)
    for y in range(im.h):
        for x in range(im.w):
            if inside(x, y):
                im.set(x, y, PAL["rock"])
    cx = sum(c[0] for c in circles) / len(circles)
    cy = sum(c[1] for c in circles) / len(circles)
    for y in range(im.h):
        for x in range(im.w):
            if inside(x, y):
                if (x - cx) * 0.7 + (y - cy) > 3:
                    im.set(x, y, PAL["rock_d"])
                elif (x - cx) * 0.7 + (y - cy) < -4 and (x + y) % 3:
                    im.set(x, y, PAL["rock_l"])
    return inside


def draw_rock(variant, iron=False):
    im = Img(T, T)
    if variant == 0:
        circles = [(16, 21, 11, 8), (10, 25, 6, 4), (22, 25, 6, 4)]
    else:
        circles = [(15, 22, 12, 7), (22, 19, 7, 6)]
    inside = boulder_shape(im, circles, 30)
    im.line(14, 16, 17, 24, PAL["rock_dd"])
    im.line(17, 24, 21, 26, PAL["rock_dd"])
    if iron:
        rng = random.Random(5)
        for _ in range(6):
            x, y = rng.randrange(8, 24), rng.randrange(14, 28)
            if inside(x, y):
                im.rect(x, y, 2, 2, PAL["rust"])
                im.set(x, y, PAL["rust_l"])
    im.outline(PAL["outline"])
    return shadow(im, 16, 30, 11, 2.5)


def draw_boulder():
    im = Img(48, 48)
    circles = [(24, 28, 18, 13), (14, 34, 10, 7), (34, 34, 10, 7), (30, 22, 10, 8)]
    boulder_shape(im, circles, 44)
    im.line(18, 18, 24, 32, PAL["rock_dd"])
    im.line(24, 32, 31, 36, PAL["rock_dd"])
    im.outline(PAL["outline"])
    return shadow(im, 24, 45, 17, 3)


def draw_bush(berries):
    im = Img(T, T)
    circles = [(11, 22, 7, 6), (21, 22, 7, 6), (16, 17, 7, 6)]
    canopy(im, circles, PAL["leaf"], PAL["leaf_d"], PAL["leaf_l"], PAL["leaf_dd"])
    if berries:
        for (x, y) in [(10, 21), (17, 14), (21, 23), (14, 25), (23, 17), (8, 17)]:
            im.rect(x, y, 2, 2, PAL["berry"])
            im.set(x, y, PAL["berry_l"])
    im.outline(PAL["outline"])
    return shadow(im, 16, 29, 10, 2)


def draw_decor(kind, rng):
    im = Img(T, T)
    if kind == "tuft":
        for (dx, h, c) in [(-5, 7, PAL["grass_l"]), (-2, 9, PAL["grass_d"]), (1, 10, PAL["grass_l"]), (4, 6, PAL["grass_d"]), (6, 8, PAL["grass_l"])]:
            im.line(16 + dx, 30, 16 + dx + (1 if dx > 0 else -1), 30 - h, c)
    elif kind == "flower":
        for (dx, h, c) in [(-4, 6, PAL["grass_l"]), (0, 8, PAL["grass_d"]), (3, 7, PAL["grass_l"])]:
            im.line(16 + dx, 30, 16 + dx, 30 - h, c)
        for (x, y, c) in [(12, 23, PAL["pink"]), (16, 21, PAL["yellow"]), (19, 22, PAL["white"])]:
            im.rect(x, y, 2, 2, c)
            im.set(x + 1, y + 1, PAL["gold"])
    elif kind == "stone":
        im.ellipse(16, 28, 5, 3, PAL["rock"])
        im.ellipse(14, 27, 2, 1, PAL["rock_l"])
        im.outline(PAL["outline"])
    elif kind == "shell":
        im.ellipse(16, 28, 4, 3, rgb(0xf6c4d0))
        im.line(16, 25, 16, 30, rgb(0xe08aa0))
        im.line(13, 27, 14, 30, rgb(0xe08aa0))
        im.line(19, 27, 18, 30, rgb(0xe08aa0))
    elif kind == "mushroom":
        im.rect(15, 26, 2, 4, PAL["bone"])
        im.ellipse(16, 25, 5, 3, PAL["red"])
        im.set(14, 24, PAL["white"])
        im.set(18, 25, PAL["white"])
    elif kind == "driftwood":
        im.line(8, 28, 24, 26, PAL["trunk_l"], 2)
        im.line(8, 29, 24, 27, PAL["trunk_d"])
        im.line(18, 26, 21, 23, PAL["trunk_l"])
    elif kind == "reed":
        for (dx, h) in [(-3, 10), (0, 13), (3, 9)]:
            im.line(16 + dx, 30, 16 + dx, 30 - h, PAL["grass_d"])
            im.rect(15 + dx, 30 - h - 2, 2, 3, rgb(0x8a6a3a))
    return im


def draw_tent():
    im = Img(48, 48)
    pts = [(24, 6), (4, 44), (44, 44)]
    im.poly(pts, rgb(0xb8743e))
    for y in range(6, 45):
        t = (y - 6) / 38.0
        half = 20 * t
        for x in range(int(24 - half), 24):
            if im.get(x, y) == rgb(0xb8743e):
                im.set(x, y, rgb(0xd08a50) if (x + y) % 5 else rgb(0xb8743e))
    im.poly([(24, 22), (16, 44), (32, 44)], rgb(0x3a2416))
    im.line(24, 6, 24, 22, rgb(0x8a5a2e))
    im.outline(PAL["outline"])
    return shadow(im, 24, 45, 20, 3)


def draw_ruin_wall(variant):
    im = Img(T, T)
    heights = {0: 8, 1: 5, 2: 10, 3: 7} if variant == 0 else {0: 11, 1: 6, 2: 4, 3: 9}
    im.fill(PAL["mortar"])
    for col in range(4):
        top = heights[col]
        x = col * 8
        im.rect(x, top, 8, T - top, PAL["brick"])
        im.rect(x, top, 8, 1, PAL["brick_l"])
        im.rect(x + 7, top, 1, T - top, PAL["brick_d"])
        for row in range(top + 7, T, 8):
            im.rect(x, row, 8, 1, PAL["mortar"])
    im.outline(PAL["outline"])
    return shadow(im, 16, 31, 14, 1.5, 60)


def build_objects():
    rng = random.Random(11)
    draw_tree(0, rng).save("Assets/Environment/tree_oak.png")
    draw_tree(1, rng).save("Assets/Environment/tree_oak2.png")
    draw_pine(rng).save("Assets/Environment/tree_pine.png")
    draw_rock(0).save("Assets/Environment/rock.png")
    draw_rock(1).save("Assets/Environment/rock2.png")
    draw_rock(0, iron=True).save("Assets/Environment/iron.png")
    draw_boulder().save("Assets/Environment/boulder.png")
    draw_bush(True).save("Assets/Environment/bush_berries.png")
    draw_bush(False).save("Assets/Environment/bush_empty.png")
    for k in ["tuft", "flower", "stone", "shell", "mushroom", "driftwood", "reed"]:
        draw_decor(k, rng).save(f"Assets/Environment/decor_{k}.png")
    draw_tent().save("Assets/Environment/tent.png")
    draw_ruin_wall(0).save("Assets/Environment/ruin_wall.png")
    draw_ruin_wall(1).save("Assets/Environment/ruin_wall2.png")


# --------------------------------------------------------------------------- #
#  Buildings
# --------------------------------------------------------------------------- #
def wall_block(im, door=False, open_door=False):
    im.rect(0, 0, T, T, PAL["trunk"])
    im.rect(0, 0, T, 5, PAL["trunk_l"])
    for x in [7, 15, 23, 31]:
        im.rect(x, 0, 1, T, PAL["trunk_d"])
    for y in [5, 30]:
        im.rect(0, y, T, 1, PAL["trunk_d"])
    im.rect(0, 31, T, 1, PAL["trunk_d"])
    for x in [3, 11, 19, 27]:
        im.set(x, 2, PAL["trunk_d"])
        im.set(x, 27, PAL["trunk_d"])
    if door:
        if open_door:
            im.rect(0, 0, T, T, None)
            im.rect(0, 0, 5, T, PAL["trunk"])
            im.rect(27, 0, 5, T, PAL["trunk"])
            im.rect(0, 0, T, 6, PAL["trunk_l"])
            im.rect(0, 5, T, 1, PAL["trunk_d"])
            im.rect(4, 0, 1, T, PAL["trunk_d"])
            im.rect(27, 0, 1, T, PAL["trunk_d"])
            im.rect(2, 0, 1, T, PAL["trunk_l"])
            im.rect(29, 0, 1, T, PAL["trunk_d"])
        else:
            im.rect(6, 8, 20, 24, PAL["trunk_d"])
            im.rect(7, 9, 18, 22, rgb(0x9c6b3a))
            for x in [12, 17, 22]:
                im.rect(x, 9, 1, 22, rgb(0x7a5027))
            im.rect(7, 9, 18, 1, rgb(0xb88350))
            im.rect(21, 19, 2, 2, PAL["gold"])
            im.set(21, 19, PAL["gold_d"])


def draw_wall():
    im = Img(T, T)
    wall_block(im)
    im.outline(PAL["outline"])
    return shadow(im, 16, 31, 15, 2, 50)


def draw_door(open_door):
    im = Img(T, T)
    wall_block(im, door=True, open_door=open_door)
    im.outline(PAL["outline"])
    return shadow(im, 16, 31, 15, 2, 50)


def draw_floor():
    im = Img(T, T)
    im.fill(PAL["plank"])
    for y in [7, 15, 23, 31]:
        im.rect(0, y, T, 1, PAL["plank_d"])
        im.rect(0, y - 1, T, 1, PAL["plank_l"])
    for (x, y0, y1) in [(10, 0, 7), (22, 8, 15), (6, 16, 23), (18, 24, 31)]:
        im.rect(x, y0, 1, y1 - y0 + 1, PAL["plank_d"])
    for _ in range(6):
        im.set(random.Random(_).randrange(0, T), random.Random(_ + 9).randrange(0, T), PAL["plank_d"])
    return im


def draw_chest(open_lid):
    im = Img(T, T)
    body = (6, 15, 20, 15)
    if open_lid:
        im.rect(6, 7, 20, 7, rgb(0xa06a34))
        im.rect(6, 7, 20, 1, rgb(0xc48a50))
        im.rect(6, 13, 20, 1, PAL["trunk_d"])
        im.rect(7, 15, 18, 5, rgb(0x1e140c))
        im.rect(6, 20, 20, 10, rgb(0xa06a34))
        im.rect(6, 20, 20, 1, rgb(0xc48a50))
    else:
        im.rect(6, 15, 20, 15, rgb(0xa06a34))
        im.rect(6, 15, 20, 5, rgb(0xb87a40))
        im.rect(6, 15, 20, 1, rgb(0xc48a50))
        im.rect(6, 20, 20, 1, PAL["trunk_d"])
    im.rect(14, 7 if open_lid else 15, 4, 23 - (7 if open_lid else 15), PAL["iron_d"])
    im.rect(14, 7 if open_lid else 15, 1, 23 - (7 if open_lid else 15), PAL["iron"])
    im.rect(14, 20, 4, 4, PAL["gold"])
    im.set(15, 21, PAL["gold_d"])
    im.outline(PAL["outline"])
    return shadow(im, 16, 31, 12, 2)


def draw_campfire(frame):
    im = Img(T, T)
    for (x, y) in [(7, 20), (10, 25), (15, 27), (20, 26), (24, 22), (23, 17), (16, 14), (10, 16)]:
        im.ellipse(x, y, 3, 2, PAL["rock"])
        im.set(x - 1, y - 1, PAL["rock_l"])
    im.ellipse(16, 21, 6, 3, PAL["ash"])
    im.line(11, 22, 21, 19, PAL["trunk_l"], 2)
    im.line(11, 19, 21, 22, PAL["trunk"], 2)
    if frame >= 0:
        rng = random.Random(100 + frame)
        for (cx, h, c) in [(16, 12, PAL["flame"]), (13, 8, PAL["flame"]), (19, 9, PAL["flame"])]:
            top = 20 - h + (rng.randint(-1, 1) if frame else 0)
            pts = [(cx, top), (cx - 3, 19), (cx + 3, 19)]
            im.poly(pts, c)
        for (cx, h, c) in [(16, 8, PAL["flame_l"]), (14, 5, PAL["flame_l"]), (18, 6, PAL["flame_l"])]:
            top = 20 - h + (rng.randint(-1, 1) if frame else 0)
            pts = [(cx, top), (cx - 2, 19), (cx + 2, 19)]
            im.poly(pts, c)
        im.ellipse(16, 18, 1.5, 2, PAL["flame_c"])
        for (x, y) in ([(14, 6), (19, 9)] if frame == 0 else [(17, 5), (13, 9)]):
            im.set(x, y, PAL["flame_l"])
    im.outline(PAL["outline"])
    return shadow(im, 16, 30, 11, 2)


def draw_torch(frame):
    im = Img(T, T)
    im.rect(15, 12, 2, 18, PAL["trunk"])
    im.rect(15, 12, 1, 18, PAL["trunk_l"])
    im.rect(14, 10, 4, 4, PAL["trunk_d"])
    if frame >= 0:
        im.poly([(16, 2 + frame), (12, 11), (20, 11)], PAL["flame"])
        im.poly([(16, 5 + frame), (13, 11), (19, 11)], PAL["flame_l"])
        im.rect(15, 9, 2, 2, PAL["flame_c"])
    im.outline(PAL["outline"])
    return shadow(im, 16, 30, 5, 1.5)


def build_buildings():
    draw_wall().save("Assets/Buildings/wall.png")
    draw_door(False).save("Assets/Buildings/door_closed.png")
    draw_door(True).save("Assets/Buildings/door_open.png")
    draw_floor().save("Assets/Buildings/floor.png")
    draw_chest(False).save("Assets/Buildings/chest_closed.png")
    draw_chest(True).save("Assets/Buildings/chest_open.png")
    for f in (0, 1):
        draw_campfire(f).save(f"Assets/Buildings/campfire_{f}.png")
    draw_campfire(-1).save("Assets/Buildings/campfire_unlit.png")
    for f in (0, 1):
        draw_torch(f).save(f"Assets/Buildings/torch_{f}.png")


# --------------------------------------------------------------------------- #
#  Player
# --------------------------------------------------------------------------- #
def draw_player_frame(direction, frame, shirt, skin=None, hair=None, pants=None, zombie=False):
    """direction: 0 down, 1 up, 2 left.  frame: 0 idle, 1/2 walk. 32x32, feet at y=31."""
    skin = skin or PAL["skin"]
    hair = hair or PAL["hair"]
    pants = pants or PAL["pants"]
    im = Img(T, T)
    bob = 1 if frame in (1, 2) else 0
    if zombie:
        bob = 1 if frame == 1 else 0
    top = 8 - bob

    def leg(x, y, w, h, col):
        im.rect(x, y, w, h, col)
        im.rect(x, y + h, w, 1, PAL["shoe"])

    if direction == 2:  # side view (facing left)
        if frame == 0:
            leg(14, 24 - bob, 3, 6, pants)
            leg(17, 24 - bob, 3, 6, shade(pants, 0.85))
        elif frame == 1:
            leg(12, 24 - bob, 3, 6, pants)
            leg(18, 24 - bob, 3, 6, shade(pants, 0.85))
        else:
            leg(15, 24 - bob, 3, 6, pants)
            leg(17, 25 - bob, 3, 6, shade(pants, 0.85))
    else:
        lw = 3
        if frame == 0:
            leg(12, 24 - bob, lw, 6, pants)
            leg(17, 24 - bob, lw, 6, pants)
        elif frame == 1:
            leg(12, 24 - bob, lw, 5, pants)
            leg(17, 24 - bob, lw, 6, pants)
        else:
            leg(12, 24 - bob, lw, 6, pants)
            leg(17, 24 - bob, lw, 5, pants)
    # body
    im.rect(11, top + 8, 10, 8, shirt)
    im.rect(11, top + 14, 10, 2, shade(shirt, 0.85))
    if zombie:
        for x in (12, 16, 19):
            im.set(x, top + 15, skin)
    # arms
    if direction == 2:
        if zombie:
            im.rect(4, top + 9, 7, 3, shirt)
            im.rect(3, top + 9, 2, 3, skin)
        elif frame == 1:
            im.rect(8, top + 9, 3, 4, shirt)
            im.rect(8, top + 12, 2, 2, skin)
            im.rect(20, top + 10, 2, 4, shade(shirt, 0.8))
        elif frame == 2:
            im.rect(21, top + 8, 3, 4, shirt)
            im.rect(22, top + 11, 2, 2, skin)
            im.rect(10, top + 10, 2, 4, shade(shirt, 0.8))
        else:
            im.rect(9, top + 9, 2, 5, shirt)
            im.rect(9, top + 13, 2, 2, skin)
    else:
        im.rect(10, top + 9, 1, 5, shirt)
        im.rect(21, top + 9, 1, 5, shirt)
        im.rect(10, top + 13, 1, 2, skin)
        im.rect(21, top + 13, 1, 2, skin)
    # head
    hy = top
    im.rect(11, hy, 10, 8, skin)
    im.rect(11, hy + 7, 10, 1, PAL["skin_d"] if not zombie else PAL["zskin_d"])
    if direction == 0:
        im.rect(11, hy, 10, 3, hair)
        im.rect(11, hy + 3, 1, 2, hair)
        im.rect(20, hy + 3, 1, 2, hair)
        im.set(13, hy + 4, PAL["zeye"] if zombie else PAL["outline"])
        im.set(18, hy + 4, PAL["zeye"] if zombie else PAL["outline"])
    elif direction == 1:
        im.rect(11, hy, 10, 6, hair)
        im.rect(11, hy + 6, 2, 1, hair)
        im.rect(19, hy + 6, 1, 1, hair)
    else:
        im.rect(11, hy, 10, 3, hair)
        im.rect(17, hy + 3, 4, 5, hair)
        im.set(13, hy + 4, PAL["zeye"] if zombie else PAL["outline"])
        im.set(10, hy + 5, skin)
    im.outline(PAL["outline"])
    return shadow(im, 16, 30, 7, 2)


def build_players():
    for i, shirt in enumerate(SHIRTS):
        sheet = Img(T * 3, T * 3)
        for d in range(3):
            for f in range(3):
                fr = draw_player_frame(d, f, shirt)
                sheet.blit(fr, f * T, d * T)
        sheet.save(f"Assets/Player/player_{i}.png")
    # zombie: 2 frames, side view inside a 48x32 frame
    sheet = Img(48 * 2, T)
    for f in range(2):
        fr = draw_player_frame(2, f + 1, PAL["zshirt"], skin=PAL["zskin"], hair=PAL["zskin_d"],
                               pants=rgb(0x3b3247), zombie=True)
        sheet.blit(fr, 8 + f * 48, 0)
    sheet.save("Assets/Enemies/zombie.png")


# --------------------------------------------------------------------------- #
#  Animals (48x32 frames, facing left, feet at y=31)
# --------------------------------------------------------------------------- #
def four_legs(im, xs, frame, col, paw):
    for i, x in enumerate(xs):
        off = 0
        if frame == 1:
            off = -1 if i % 2 == 0 else 1
        elif frame == 2:
            off = 1 if i % 2 == 0 else -1
        im.rect(x + off, 24, 2, 6, col)
        im.rect(x + off, 29, 2, 2, paw)


def draw_wolf(frame):
    im = Img(48, 32)
    im.ellipse(26, 20, 12, 5.5, PAL["wolf"])
    im.rect(16, 22, 20, 2, PAL["wolf_l"])
    im.ellipse(12, 17, 6, 5, PAL["wolf"])
    im.rect(5, 19, 5, 3, PAL["wolf_d"])
    im.set(5, 19, PAL["outline"])
    im.poly([(9, 11), (11, 16), (13, 11)], PAL["wolf_d"])
    im.poly([(14, 10), (16, 15), (18, 10)], PAL["wolf_d"])
    im.set(12, 16, PAL["eye"])
    im.line(37, 18, 43, 12, PAL["wolf_d"], 2)
    four_legs(im, [17, 21, 30, 34], frame, PAL["wolf_d"], PAL["outline"])
    im.outline(PAL["outline"])
    return shadow(im, 24, 31, 15, 1.5)


def draw_boar(frame):
    im = Img(48, 32)
    im.ellipse(26, 21, 12, 6, PAL["boar"])
    im.rect(18, 24, 16, 2, PAL["boar_l"])
    for x in range(20, 34, 3):
        im.rect(x, 15, 1, 3, PAL["boar_d"])
    im.ellipse(12, 21, 6, 5.5, PAL["boar"])
    im.rect(5, 21, 4, 4, PAL["boar_l"])
    im.set(6, 22, PAL["boar_d"])
    im.set(8, 23, PAL["boar_d"])
    im.poly([(9, 15), (11, 19), (13, 15)], PAL["boar_d"])
    im.poly([(14, 15), (16, 19), (18, 15)], PAL["boar_d"])
    im.set(12, 19, PAL["outline"])
    im.rect(8, 19, 2, 1, PAL["tusk"])
    im.rect(8, 25, 2, 1, PAL["tusk"])
    im.line(37, 18, 40, 14, PAL["boar_d"])
    four_legs(im, [17, 21, 30, 34], frame, PAL["boar_d"], PAL["outline"])
    im.outline(PAL["outline"])
    return shadow(im, 24, 31, 15, 1.5)


def build_enemies():
    sheet = Img(96, 32)
    sheet.blit(draw_wolf(1), 0, 0)
    sheet.blit(draw_wolf(2), 48, 0)
    sheet.save("Assets/Enemies/wolf.png")
    sheet = Img(96, 32)
    sheet.blit(draw_boar(1), 0, 0)
    sheet.blit(draw_boar(2), 48, 0)
    sheet.save("Assets/Enemies/boar.png")


def build_fx():
    # attack arc: ring segment centred on the player (24,24), opening upwards
    im = Img(48, 48)
    for y in range(48):
        for x in range(48):
            dx, dy = x - 24 + 0.5, y - 24 + 0.5
            d = math.hypot(dx, dy)
            ang = math.degrees(math.atan2(dy, dx))
            if 13 <= d <= 20 and -140 <= ang <= -40:
                a = int(255 * (1 - (d - 13) / 7.0))
                im.set(x, y, (255, 255, 255, a))
    im.save("Assets/Fx/slash.png")
    w = Img(4, 4)
    w.fill(PAL["white"])
    w.save("Assets/Fx/white.png")
    # radial light texture
    L = 128
    im = Img(L, L)
    for y in range(L):
        for x in range(L):
            d = math.hypot(x - L / 2 + 0.5, y - L / 2 + 0.5) / (L / 2)
            if d < 1.0:
                a = int(255 * (0.5 + 0.5 * math.cos(math.pi * d)) ** 1.2)
                im.set(x, y, (255, 255, 255, a))
    im.save("Assets/Fx/light.png")
    # floating damage text uses the default font; nothing else needed


# --------------------------------------------------------------------------- #
#  Item icons (16x16)
# --------------------------------------------------------------------------- #
def handle(im, x0=3, y0=14, x1=11, y1=6, col=None):
    col = col or PAL["trunk"]
    im.line(x0, y0, x1, y1, col, 2)
    im.line(x0, y0 - 1, x1, y1 - 1, PAL["trunk_l"])


def icon(fn):
    im = Img(16, 16)
    fn(im)
    return im


def ic_wood(im):
    im.rect(1, 5, 14, 7, PAL["trunk"])
    im.rect(1, 5, 14, 1, PAL["trunk_l"])
    im.rect(1, 11, 14, 1, PAL["trunk_d"])
    im.ellipse(2.5, 8.5, 2.5, 3.5, PAL["trunk_l"])
    im.ellipse(2.5, 8.5, 1, 1.5, PAL["plank_l"])
    for x in (6, 9, 12):
        im.rect(x, 8, 2, 1, PAL["trunk_d"])


def ic_stone(im):
    im.ellipse(8, 9, 6, 4.5, PAL["rock"])
    im.ellipse(6, 7, 3, 2, PAL["rock_l"])
    im.rect(9, 10, 4, 2, PAL["rock_d"])
    im.set(6, 12, PAL["rock_d"])


def ic_leaves(im):
    for (x, y) in [(5, 5), (11, 8), (6, 11)]:
        im.ellipse(x, y, 3.5, 2.5, PAL["leaf_item"])
        im.ellipse(x - 1, y - 1, 1.5, 1, PAL["leaf_item_l"])
    im.line(2, 14, 13, 3, PAL["trunk_l"])


def ic_iron(im):
    im.poly([(3, 5), (12, 5), (14, 11), (1, 11)], PAL["iron"])
    im.rect(3, 5, 9, 1, PAL["iron_l"])
    im.rect(2, 10, 12, 1, PAL["iron_d"])


def ic_berries(im):
    im.line(8, 2, 8, 9, PAL["trunk_l"], 2)
    im.ellipse(6, 4, 3, 2, PAL["leaf_item"])
    for (x, y) in [(5, 9), (11, 8), (8, 12)]:
        im.ellipse(x, y, 3, 3, PAL["berry"])
        im.ellipse(x - 1, y - 1, 1.2, 1.2, PAL["berry_l"])


def meat(im, c, cl):
    im.ellipse(9, 7, 5, 4.5, c)
    im.ellipse(8, 6, 2.5, 2, cl)
    im.line(6, 10, 3, 13, PAL["bone"], 2)
    im.rect(1, 12, 3, 3, PAL["bone"])
    im.set(3, 15, PAL["bone"])


def ic_meat_raw(im):
    meat(im, PAL["meat_raw"], PAL["meat_raw_l"])


def ic_meat_cook(im):
    meat(im, PAL["meat_cook"], PAL["meat_cook_l"])


def skin_pouch(im, full):
    im.rect(7, 1, 3, 4, PAL["trunk_d"])
    im.rect(7, 0, 3, 1, PAL["trunk_l"])
    im.ellipse(8, 10, 5.5, 6, PAL["trunk"])
    im.ellipse(6.5, 9, 2.5, 3, PAL["trunk_l"])
    im.rect(3, 6, 10, 1, PAL["trunk_d"])
    if full:
        im.ellipse(8.5, 11, 3.5, 3.5, PAL["water_item"])
        im.set(7, 10, rgb(0xa8d8f6))


def ic_waterskin(im):
    skin_pouch(im, False)


def ic_waterskin_full(im):
    skin_pouch(im, True)


def ic_bandage(im):
    im.rect(2, 4, 12, 8, PAL["bone"])
    im.rect(2, 4, 12, 1, PAL["white"])
    im.ellipse(8, 8.5, 3.5, 2, rgb(0xc9c9c0))
    im.rect(12, 11, 3, 3, PAL["bone"])


def axe_head(im, c, cl, cd, wooden=False):
    pts = [(9, 1), (15, 3), (14, 11), (8, 9)]
    im.poly(pts, c)
    im.line(9, 1, 15, 3, cl)
    im.line(14, 11, 8, 9, cd)
    im.line(15, 3, 14, 11, cd)


def pick_head(im, c, cl):
    pts = [(1, 9), (4, 3), (12, 3), (15, 9), (13, 10), (11, 6), (5, 6), (3, 10)]
    im.poly(pts, c)
    im.line(4, 3, 12, 3, cl)
    im.line(1, 9, 4, 4, cl)
    im.line(11, 6, 13, 10, PAL["rock_dd"] if c == PAL["rock"] else PAL["iron_d"])


def ic_axe_wood(im):
    handle(im)
    axe_head(im, PAL["trunk_l"], PAL["plank_l"], PAL["trunk_d"], True)


def ic_axe_stone(im):
    handle(im)
    axe_head(im, PAL["rock"], PAL["rock_l"], PAL["rock_dd"])


def ic_axe_iron(im):
    handle(im)
    axe_head(im, PAL["iron"], PAL["iron_l"], PAL["iron_d"])


def ic_pick_stone(im):
    handle(im, 7, 15, 7, 7)
    pick_head(im, PAL["rock"], PAL["rock_l"])


def ic_pick_iron(im):
    handle(im, 7, 15, 7, 7)
    pick_head(im, PAL["iron"], PAL["iron_l"])


def sword(im, blade, bladel, guard):
    im.line(4, 12, 11, 5, blade, 3)
    im.line(5, 11, 12, 4, bladel, 2)
    im.line(13, 2, 14, 3, bladel)
    im.line(2, 9, 7, 14, guard, 2)
    im.line(2, 14, 3, 13, PAL["trunk_l"], 2)
    im.set(2, 15, PAL["trunk_l"])


def ic_sword_stone(im):
    sword(im, PAL["rock_l"], PAL["rock_dd"], PAL["trunk_d"])


def ic_sword_iron(im):
    sword(im, PAL["iron"], PAL["iron_l"], PAL["gold"])


def ic_campfire(im):
    im.line(2, 14, 14, 10, PAL["trunk_l"], 3)
    im.line(2, 10, 14, 14, PAL["trunk"], 3)
    im.poly([(8, 2), (3, 11), (13, 11)], PAL["flame"])
    im.poly([(8, 6), (5, 11), (11, 11)], PAL["flame_l"])
    im.rect(7, 9, 2, 2, PAL["flame_c"])


def ic_wall(im):
    im.rect(1, 1, 14, 14, PAL["trunk"])
    im.rect(1, 1, 14, 4, PAL["trunk_l"])
    for x in (5, 10):
        im.rect(x, 1, 1, 14, PAL["trunk_d"])
    im.rect(1, 14, 14, 1, PAL["trunk_d"])
    im.rect(1, 4, 14, 1, PAL["trunk_d"])


def ic_door(im):
    im.rect(1, 0, 14, 16, PAL["trunk"])
    im.rect(3, 2, 10, 14, rgb(0x9c6b3a))
    im.rect(3, 2, 10, 1, rgb(0xb88350))
    for x in (6, 9):
        im.rect(x, 2, 1, 14, rgb(0x7a5027))
    im.rect(10, 8, 2, 2, PAL["gold"])


def ic_floor(im):
    im.rect(1, 1, 14, 14, PAL["plank"])
    for y in (5, 10):
        im.rect(1, y, 14, 1, PAL["plank_d"])
    im.rect(8, 1, 1, 4, PAL["plank_d"])
    im.rect(5, 6, 1, 4, PAL["plank_d"])
    im.rect(11, 11, 1, 4, PAL["plank_d"])


def ic_chest(im):
    im.rect(1, 5, 14, 10, rgb(0xa06a34))
    im.rect(1, 5, 14, 4, rgb(0xb87a40))
    im.rect(1, 5, 14, 1, rgb(0xc48a50))
    im.rect(7, 5, 2, 10, PAL["iron_d"])
    im.rect(7, 9, 2, 2, PAL["gold"])


def ic_torch(im):
    im.line(8, 15, 8, 7, PAL["trunk_l"], 3)
    im.poly([(8, 0), (4, 7), (12, 7)], PAL["flame"])
    im.poly([(8, 3), (6, 7), (10, 7)], PAL["flame_l"])


ICONS = {
    "wood": ic_wood, "stone": ic_stone, "leaves": ic_leaves, "iron": ic_iron, "berries": ic_berries,
    "raw_meat": ic_meat_raw, "cooked_meat": ic_meat_cook, "waterskin": ic_waterskin, "waterskin_full": ic_waterskin_full,
    "bandage": ic_bandage, "wooden_axe": ic_axe_wood, "stone_axe": ic_axe_stone, "iron_axe": ic_axe_iron,
    "stone_pickaxe": ic_pick_stone, "iron_pickaxe": ic_pick_iron, "stone_sword": ic_sword_stone, "iron_sword": ic_sword_iron,
    "campfire": ic_campfire, "wall": ic_wall, "door": ic_door, "floor": ic_floor, "chest": ic_chest, "torch": ic_torch,
}


def build_icons():
    for name, fn in ICONS.items():
        icon(fn).outline(PAL["outline"]).save(f"Assets/Items/{name}.png")


# --------------------------------------------------------------------------- #
#  UI: menu background + project icon
# --------------------------------------------------------------------------- #
def build_ui():
    W, H = 640, 360
    im = Img(W, H)
    top = (44, 30, 80)
    mid = (190, 80, 110)
    hor = (245, 150, 80)
    horizon = 200
    for y in range(horizon):
        if y < 120:
            t = y / 120.0
            a, b = top, mid
        else:
            t = (y - 120) / 80.0
            a, b = mid, hor
        band = int(t * 24)
        for x in range(W):
            # ordered dithering between neighbouring gradient bands
            k = band + (1 if ((x + y) % 2 == 0 and (t * 24 - band) > 0.5) else 0)
            k = min(24, k)
            c = tuple(int(a[i] + (b[i] - a[i]) * (k / 24.0)) for i in range(3))
            im.set(x, y, c)
    # stars
    rng = random.Random(42)
    for _ in range(90):
        x, y = rng.randrange(0, W), rng.randrange(0, 110)
        im.set(x, y, (255, 240, 220, 255) if rng.random() < 0.3 else (200, 190, 230, 255))
    # sun
    sx, sy = 320, 150
    for y in range(sy - 34, sy + 34):
        for x in range(sx - 34, sx + 34):
            d = math.hypot(x - sx, y - sy)
            if d < 30 and not (y > sy - 2 and y % 7 < 3 and d > 14):
                c = (250, 200, 110) if d < 18 else (240, 150, 90)
                im.set(x, y, c)
    # clouds
    for (cx, cy, w) in [(120, 70, 90), (520, 100, 70), (300, 40, 60)]:
        for yy in range(-3, 4):
            im.rect(cx - w // 2 + abs(yy) * 4, cy + yy, w - abs(yy) * 8, 1, (120, 85, 150))
        im.rect(cx - w // 2 + 6, cy - 4, w // 2, 1, (150, 105, 170))
    # sea
    for y in range(horizon, H):
        t = (y - horizon) / (H - horizon)
        c = (int(40 + 20 * (1 - t)), int(70 + 40 * (1 - t)), int(130 + 60 * (1 - t)))
        im.rect(0, y, W, 1, c)
    for _ in range(140):
        y = rng.randrange(horizon + 2, H)
        x = rng.randrange(0, W)
        w = rng.randint(3, 9) + int((y - horizon) / 20)
        c = (90, 150, 210) if rng.random() < 0.6 else (30, 50, 100)
        im.rect(x, y, w, 1, c)
    for y in range(horizon + 1, H, 9):  # sun reflection
        for x in range(sx - 20 + (y - horizon) // 4, sx + 20 - (y - horizon) // 4, 7):
            im.rect(x, y, 4, 1, (240, 170, 110))
    # island silhouette
    land = []
    for x in range(W):
        hgt = int(10 * math.exp(-((x - 320) / 180.0) ** 2) + 4 * math.sin(x / 40.0) + 3)
        land.append(hgt)
    for x in range(W):
        for y in range(horizon - land[x], horizon + 6):
            im.set(x, y, (26, 46, 40) if y < horizon + 2 else (20, 35, 32))
    for (tx, th, kind) in [(150, 26, "pine"), (190, 20, "pine"), (230, 30, "tree"), (400, 28, "pine"), (440, 22, "tree"), (470, 32, "pine"), (520, 20, "pine")]:
        base = horizon - land[tx]
        if kind == "pine":
            for i in range(th):
                half = int(i * 0.45)
                im.rect(tx - half, base - th + i, half * 2 + 1, 1, (18, 34, 30))
            im.rect(tx, base, 2, 4, (18, 34, 30))
        else:
            im.rect(tx, base - 6, 2, 6, (18, 34, 30))
            for y in range(base - th - 4, base - 4):
                for x in range(tx - 10, tx + 12):
                    if math.hypot(x - tx, y - (base - th + 4)) < 9:
                        im.set(x, y, (18, 34, 30))
    # campfire on the beach
    fx, fy = 320, horizon + 4
    for (dx, dy, c) in [(0, 0, (255, 220, 120)), (0, -1, (250, 160, 60)), (-1, -2, (240, 120, 40)), (1, -2, (240, 120, 40)), (0, -3, (230, 100, 40))]:
        im.set(fx + dx, fy + dy, c)
    for y in range(fy - 6, fy + 6):
        for x in range(fx - 10, fx + 10):
            d = math.hypot(x - fx, y - fy + 2)
            if 1.5 < d < 9 and (x + y) % 2 == 0:
                r, g, b = im.get(x, y)[:3]
                im.set(x, y, (min(255, r + int(60 * (1 - d / 9))), min(255, g + int(40 * (1 - d / 9))), b, 255))
    im.save("Assets/UI/menu_bg.png")

    # Project icon: tree + campfire on a dark green tile, drawn at 32x32 and scaled 4x
    ic = Img(32, 32)
    ic.fill(rgb(0x2a5a3a))
    for y in range(32):
        for x in range(32):
            if (x * 7 + y * 13) % 11 == 0:
                ic.set(x, y, rgb(0x356a45))
    circles = [(14, 13, 9, 8), (8, 17, 5, 5), (20, 17, 5, 5)]
    canopy(ic, circles, PAL["leaf"], PAL["leaf_d"], PAL["leaf_l"], PAL["leaf_dd"])
    ic.rect(12, 20, 4, 9, PAL["trunk"])
    ic.rect(12, 20, 1, 9, PAL["trunk_l"])
    ic.outline(PAL["outline"])
    ic.ellipse(23, 27, 5, 2, PAL["ash"])
    ic.poly([(23, 17), (19, 26), (27, 26)], PAL["flame"])
    ic.poly([(23, 20), (21, 26), (25, 26)], PAL["flame_l"])
    ic.outline(PAL["outline"])
    ic.scaled(4).save("icon.png")


# --------------------------------------------------------------------------- #
#  Sound effects (22050 Hz, 16-bit mono WAV)
# --------------------------------------------------------------------------- #
SR = 22050


def write_wav(name, samples):
    data = b"".join(struct.pack("<h", int(max(-1, min(1, s)) * 32767)) for s in samples)
    path = out(f"Assets/Sfx/{name}.wav")
    with open(path, "wb") as f:
        f.write(b"RIFF")
        f.write(struct.pack("<I", 36 + len(data)))
        f.write(b"WAVEfmt ")
        f.write(struct.pack("<IHHIIHH", 16, 1, 1, SR, SR * 2, 2, 16))
        f.write(b"data")
        f.write(struct.pack("<I", len(data)))
        f.write(data)
    print("  wrote", os.path.relpath(path, ROOT), f"{len(samples)/SR:.2f}s")


def lowpass(s, k):
    out = []
    acc = 0.0
    for v in s:
        acc += (v - acc) * k
        out.append(acc)
    return out


def highpass(s, k):
    lp = lowpass(s, k)
    return [a - b for a, b in zip(s, lp)]


def n_samples(dur):
    return int(SR * dur)


def sine(f, t):
    return math.sin(2 * math.pi * f * t)


def square(f, t):
    return 1.0 if math.sin(2 * math.pi * f * t) >= 0 else -1.0


def saw(f, t):
    return 2.0 * ((f * t) % 1.0) - 1.0


def noise(rng):
    return rng.uniform(-1, 1)


def env_ad(n, a, d, curve=3.0):
    """attack (samples) then exponential decay to the end."""
    out = []
    for i in range(n):
        if i < a:
            out.append(i / max(1, a))
        else:
            t = (i - a) / max(1, n - a)
            out.append(math.exp(-curve * t))
    return out


def mix(*tracks):
    n = max(len(t) for t in tracks)
    out = [0.0] * n
    for t in tracks:
        for i, v in enumerate(t):
            out[i] += v
    return out


def shifted(track, seconds):
    return [0.0] * n_samples(seconds) + track


def silence_pad(track, dur):
    return track + [0.0] * max(0, n_samples(dur) - len(track))


def build_sfx():
    rng = random.Random(99)

    def chop():
        n = n_samples(0.14)
        click = lowpass([noise(rng) for _ in range(n)], 0.25)
        thud = [sine(110 - 300 * (i / n), i / SR) for i in range(n)]
        s = [0.8 * click[i] * math.exp(-25 * i / n) + 0.9 * thud[i] * math.exp(-18 * i / n) for i in range(n)]
        return s

    write_wav("chop", chop())

    def mine():
        n = n_samples(0.2)
        click = highpass([noise(rng) for _ in range(n)], 0.6)
        ring = [sine(1500, i / SR) * math.exp(-22 * i / n) + 0.5 * sine(2300, i / SR) * math.exp(-30 * i / n) for i in range(n)]
        s = [0.7 * click[i] * math.exp(-60 * i / n) + 0.5 * ring[i] for i in range(n)]
        return s

    write_wav("mine", mine())

    def pickup():
        n = n_samples(0.12)
        return [0.5 * sine(700 + 6000 * (i / n) ** 2, i / SR) * env_ad(n, 50, 0)[i] for i in range(n)]

    write_wav("pickup", pickup())

    def hit():
        n = n_samples(0.15)
        nz = lowpass([noise(rng) for _ in range(n)], 0.5)
        tone = [sine(180 - 700 * (i / n), i / SR) for i in range(n)]
        return [0.7 * nz[i] * math.exp(-20 * i / n) + 0.6 * tone[i] * math.exp(-14 * i / n) for i in range(n)]

    write_wav("hit", hit())

    def hurt():
        n = n_samples(0.22)
        return [0.5 * square(200 - 450 * (i / n), i / SR) * env_ad(n, 40, 0, 3.5)[i] for i in range(n)]

    write_wav("hurt", hurt())

    def craft():
        n = n_samples(0.25)
        a = [0.5 * sine(523, i / SR) * math.exp(-10 * i / n) for i in range(n)]
        b = shifted([0.5 * sine(784, i / SR) * math.exp(-12 * i / n) for i in range(n)], 0.08)
        return silence_pad(mix(a, b), 0.25)

    write_wav("craft", craft())

    def eat():
        n = n_samples(0.2)
        nz = lowpass([noise(rng) for _ in range(n)], 0.12)
        e = [nz[i] * (math.exp(-60 * (i / n)) + (math.exp(-60 * ((i / n) - 0.45)) if i / n > 0.45 else 0)) for i in range(n)]
        return [2.5 * v for v in e]

    write_wav("eat", eat())

    def drink():
        n = n_samples(0.3)
        return [0.45 * sine(300 + 120 * math.sin(2 * math.pi * 7 * i / SR) + 400 * (i / n), i / SR) * env_ad(n, 200, 0, 3)[i] for i in range(n)]

    write_wav("drink", drink())

    def place():
        n = n_samples(0.18)
        thud = [sine(90 - 40 * (i / n), i / SR) for i in range(n)]
        nz = lowpass([noise(rng) for _ in range(n)], 0.2)
        return [0.9 * thud[i] * math.exp(-16 * i / n) + 0.5 * nz[i] * math.exp(-30 * i / n) for i in range(n)]

    write_wav("place", place())
    write_wav("build_hit", [0.6 * v for v in place()])

    def door():
        n = n_samples(0.22)
        s = [saw(170 + 90 * (i / n), i / SR) for i in range(n)]
        s = lowpass(s, 0.15)
        return [2.0 * s[i] * env_ad(n, 400, 0, 2.5)[i] for i in range(n)]

    write_wav("door", door())

    def click():
        n = n_samples(0.06)
        return [0.5 * sine(900, i / SR) * env_ad(n, 20, 0, 5)[i] for i in range(n)]

    write_wav("click", click())

    def error():
        n = n_samples(0.16)
        return [0.35 * square(170, i / SR) * env_ad(n, 30, 0, 3)[i] for i in range(n)]

    write_wav("error", error())

    def swing():
        n = n_samples(0.14)
        nz = highpass([noise(rng) for _ in range(n)], 0.08)
        return [1.4 * nz[i] * math.sin(math.pi * i / n) for i in range(n)]

    write_wav("swing", swing())

    def zombie():
        n = n_samples(0.45)
        s = [saw(85 + 8 * math.sin(2 * math.pi * 5 * i / SR), i / SR) for i in range(n)]
        s = lowpass(s, 0.08)
        return [3.0 * s[i] * env_ad(n, 2000, 0, 2.5)[i] for i in range(n)]

    write_wav("zombie", zombie())

    def wolf():
        n = n_samples(0.7)
        f = [(380 + 250 * math.sin(math.pi * min(1.0, i / (0.6 * n))) + 10 * math.sin(2 * math.pi * 6 * i / SR)) for i in range(n)]
        return [0.45 * sine(f[i], i / SR) * env_ad(n, 3000, 0, 2.2)[i] for i in range(n)]

    write_wav("wolf", wolf())

    def boar():
        n = n_samples(0.22)
        s = lowpass([saw(140 + 30 * math.sin(2 * math.pi * 20 * i / SR), i / SR) for i in range(n)], 0.3)
        return [2.0 * s[i] * env_ad(n, 100, 0, 4)[i] for i in range(n)]

    write_wav("boar", boar())

    def death():
        n = n_samples(0.7)
        return [0.45 * sine(600 * (1 - i / n) + 90, i / SR) * env_ad(n, 50, 0, 2)[i] for i in range(n)]

    write_wav("death", death())

    def chest():
        n = n_samples(0.2)
        s = lowpass([saw(240 - 60 * (i / n), i / SR) for i in range(n)], 0.2)
        return [2.0 * s[i] * env_ad(n, 200, 0, 3)[i] for i in range(n)]

    write_wav("chest", chest())

    def levelup():
        n = n_samples(0.5)
        notes = [0.0] * n
        for k, (f, st) in enumerate([(440, 0.0), (554, 0.12), (659, 0.24), (880, 0.36)]):
            t = [0.4 * sine(f, i / SR) * math.exp(-6 * i / n) for i in range(n)]
            t = shifted(t, st)[:n]
            notes = mix(notes, t)
        return silence_pad(notes, 0.5)

    write_wav("levelup", levelup())

    def cook():
        n = n_samples(0.35)
        s = [0.0] * n
        for _ in range(9):
            st = rng.uniform(0, 0.3)
            m = n_samples(0.02)
            pop = [noise(rng) * math.exp(-40 * i / m) for i in range(m)]
            t = shifted(pop, st)
            s = mix(s, t + [0.0] * (n - len(t)))[:n]
        return [2.0 * v for v in lowpass(s, 0.4)]

    write_wav("cook", cook())


# --------------------------------------------------------------------------- #
#  Contact sheet (for eyeballing the generated art)
# --------------------------------------------------------------------------- #
def contact_sheet():
    files = [
        "Assets/Environment/tileset.png", "Assets/Player/player_0.png", "Assets/Player/player_3.png",
        "Assets/Enemies/wolf.png", "Assets/Enemies/boar.png", "Assets/Enemies/zombie.png",
        "Assets/Environment/tree_oak.png", "Assets/Environment/tree_oak2.png", "Assets/Environment/tree_pine.png",
        "Assets/Environment/rock.png", "Assets/Environment/rock2.png", "Assets/Environment/iron.png",
        "Assets/Environment/boulder.png", "Assets/Environment/bush_berries.png", "Assets/Environment/bush_empty.png",
        "Assets/Environment/tent.png", "Assets/Environment/ruin_wall.png", "Assets/Environment/ruin_wall2.png",
        "Assets/Buildings/wall.png", "Assets/Buildings/door_closed.png", "Assets/Buildings/door_open.png",
        "Assets/Buildings/floor.png", "Assets/Buildings/chest_closed.png", "Assets/Buildings/chest_open.png",
        "Assets/Buildings/campfire_0.png", "Assets/Buildings/campfire_1.png", "Assets/Buildings/campfire_unlit.png",
        "Assets/Buildings/torch_0.png", "Assets/Fx/slash.png",
    ]
    files += [f"Assets/Items/{n}.png" for n in ICONS]
    files += [f"Assets/Environment/decor_{k}.png" for k in ["tuft", "flower", "stone", "shell", "mushroom", "driftwood", "reed"]]
    k = 3
    cols = 6
    cw = max(96, 64 * k)
    rows = (len(files) + cols - 1) // cols
    sheet = Img(cols * cw, rows * cw)
    # checkerboard background so transparency is visible
    for y in range(sheet.h):
        for x in range(sheet.w):
            sheet.set(x, y, (70, 70, 90) if ((x // 12) + (y // 12)) % 2 == 0 else (90, 90, 110))
    for i, rel in enumerate(files):
        im = load_png(os.path.join(ROOT, rel))
        if im is None:
            continue
        sc = im.scaled(k)
        ox = (i % cols) * cw + (cw - sc.w) // 2
        oy = (i // cols) * cw + (cw - sc.h) // 2
        sheet.blit(sc, ox, oy)
    sheet.save(os.path.join(ROOT, "tools", "contact_sheet.png"))


def load_png(path):
    """Tiny PNG decoder (8-bit RGBA, non-interlaced) – enough for our own output."""
    with open(path, "rb") as f:
        data = f.read()
    assert data[:8] == b"\x89PNG\r\n\x1a\n"
    pos = 8
    idat = b""
    w = h = 0
    while pos < len(data):
        ln = struct.unpack(">I", data[pos:pos + 4])[0]
        typ = data[pos + 4:pos + 8]
        body = data[pos + 8:pos + 8 + ln]
        if typ == b"IHDR":
            w, h, bd, ct, _, _, il = struct.unpack(">IIBBBBB", body)
            assert bd == 8 and ct == 6 and il == 0
        elif typ == b"IDAT":
            idat += body
        pos += 12 + ln
    raw = zlib.decompress(idat)
    im = Img(w, h)
    stride = w * 4
    prev = bytearray(stride)
    p = 0
    for y in range(h):
        filt = raw[p]
        p += 1
        line = bytearray(raw[p:p + stride])
        p += stride
        if filt == 1:
            for i in range(4, stride):
                line[i] = (line[i] + line[i - 4]) & 255
        elif filt == 2:
            for i in range(stride):
                line[i] = (line[i] + prev[i]) & 255
        elif filt == 3:
            for i in range(stride):
                a = line[i - 4] if i >= 4 else 0
                line[i] = (line[i] + ((a + prev[i]) >> 1)) & 255
        elif filt == 4:
            for i in range(stride):
                a = line[i - 4] if i >= 4 else 0
                b = prev[i]
                c = prev[i - 4] if i >= 4 else 0
                pa, pb, pc = abs(b - c), abs(a - c), abs(a + b - 2 * c)
                pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                line[i] = (line[i] + pr) & 255
        prev = line
        for x in range(w):
            r, g, b, a = line[x * 4:x * 4 + 4]
            im.px[y][x] = (r, g, b, a) if a > 0 else None
    return im


if __name__ == "__main__":
    print("Generating LAN Survival assets ...")
    print("tiles")
    build_tileset()
    print("objects")
    build_objects()
    print("buildings")
    build_buildings()
    print("players")
    build_players()
    print("enemies")
    build_enemies()
    print("fx")
    build_fx()
    print("icons")
    build_icons()
    print("ui")
    build_ui()
    print("sfx")
    build_sfx()
    if SHEET:
        print("contact sheet")
        contact_sheet()
    print("done")
