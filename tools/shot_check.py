#!/usr/bin/env python3
"""Analyse a screenshot without PIL: decode PNG with zlib, report regions,
average colours, variance and distinct colours so a rendering can be judged
programmatically (sky gradient, terrain tones, UI overlays)."""
import struct, sys, zlib


def read_png(path):
    d = open(path, "rb").read()
    assert d[:8] == b"\x89PNG\r\n\x1a\n", "not a png"
    pos = 8
    width = height = None
    bit_depth = color_type = None
    idat = b""
    palette = None
    while pos < len(d):
        length = struct.unpack(">I", d[pos:pos + 4])[0]
        ctype = d[pos + 4:pos + 8]
        data = d[pos + 8:pos + 8 + length]
        if ctype == b"IHDR":
            width, height, bit_depth, color_type = struct.unpack(">IIBB", data[:10])
        elif ctype == b"IDAT":
            idat += data
        elif ctype == b"PLTE":
            palette = data
        pos += 12 + length
    raw = zlib.decompress(idat)
    channels = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}[color_type]
    assert bit_depth == 8, f"bit depth {bit_depth}"
    stride = width * channels
    rows = []
    prev = bytearray(stride)
    ptr = 0
    for y in range(height):
        filter_b = raw[ptr]
        ptr += 1
        line = bytearray(raw[ptr:ptr + stride])
        ptr += stride
        if filter_b == 1:
            for i in range(channels, stride):
                line[i] = (line[i] + line[i - channels]) & 0xFF
        elif filter_b == 2:
            for i in range(stride):
                line[i] = (line[i] + prev[i]) & 0xFF
        elif filter_b == 3:
            for i in range(stride):
                left = line[i - channels] if i >= channels else 0
                line[i] = (line[i] + (left + prev[i]) // 2) & 0xFF
        elif filter_b == 4:
            for i in range(stride):
                a = line[i - channels] if i >= channels else 0
                b = prev[i]
                c = prev[i - channels] if i >= channels else 0
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                line[i] = (line[i] + pr) & 0xFF
        rows.append(bytes(line))
        prev = line
    return width, height, channels, rows, palette


def px(rows, x, y, channels, palette):
    r = rows[y]
    if channels == 3:
        return (r[x * 3], r[x * 3 + 1], r[x * 3 + 2])
    if channels == 4:
        return (r[x * 4], r[x * 4 + 1], r[x * 4 + 2], r[x * 4 + 3])
    if channels == 1:
        v = r[x]
        if palette:
            return tuple(palette[v * 3:v * 3 + 3])
        return (v, v, v)
    return (0, 0, 0)


def region_stats(rows, x0, y0, x1, y1, channels, palette, step=4):
    n = 0
    sr = sg = sb = 0
    var = 0
    distinct = set()
    samples = []
    for y in range(y0, y1, step):
        for x in range(x0, x1, step):
            p = px(rows, x, y, channels, palette)
            sr += p[0]
            sg += p[1]
            sb += p[2]
            distinct.add((p[0] // 8, p[1] // 8, p[2] // 8))
            samples.append(p)
            n += 1
    avg = (sr / n, sg / n, sb / n)
    for p in samples:
        var += (p[0] - avg[0]) ** 2 + (p[1] - avg[1]) ** 2 + (p[2] - avg[2]) ** 2
    return avg, (var / n) ** 0.5, len(distinct)


def main():
    path = sys.argv[1]
    width, height, channels, rows, palette = read_png(path)
    print(f"{path}: {width}x{height} channels={channels}")
    bands = [("top fifth (sky)", 0, 0, width, height // 5),
             ("upper middle", 0, height // 5, width, 2 * height // 5),
             ("middle", 0, 2 * height // 5, width, 3 * height // 5),
             ("lower middle", 0, 3 * height // 5, width, 4 * height // 5),
             ("bottom fifth (UI)", 0, 4 * height // 5, width, height)]
    for name, x0, y0, x1, y1 in bands:
        avg, sd, distinct = region_stats(rows, x0, y0, x1, y1, channels, palette)
        print(f"  {name:22s} avg=({avg[0]:6.1f},{avg[1]:6.1f},{avg[2]:6.1f}) "
              f"sd={sd:6.1f} distinct~{distinct}")
    # horizontal gradient check in the sky band (3D sky fades)
    w = width
    left_avg, _, _ = region_stats(rows, 0, 0, w // 4, height // 8, channels, palette)
    right_avg, _, _ = region_stats(rows, 3 * w // 4, 0, w, height // 8, channels, palette)
    print(f"  sky left=({left_avg[0]:.0f},{left_avg[1]:.0f},{left_avg[2]:.0f}) "
          f"right=({right_avg[0]:.0f},{right_avg[1]:.0f},{right_avg[2]:.0f})")


if __name__ == "__main__":
    main()
