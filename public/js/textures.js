/* Procedural pixel-art: block atlas (256x256, 16px tiles), item icons, cracks, sky.
   Everything is painted at runtime - zero image assets. */
'use strict';

const TILE = 16;               // tile size in px
const ATLAS_TILES = 16;        // 16x16 tiles
const ATLAS_PX = TILE * ATLAS_TILES;

/* ------------------------------------------------------------- painter kit */
function mkPainter(rng) {
	const cv = document.createElement('canvas');
	cv.width = TILE; cv.height = TILE;
	const ctx = cv.getContext('2d');
	const img = ctx.createImageData(TILE, TILE);
	const d = img.data;
	const P = {
		canvas: cv, ctx,
		px(x, y, c, a) {
			if (x < 0 || y < 0 || x >= TILE || y >= TILE) return;
			const i = (y * TILE + x) * 4;
			d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2];
			d[i + 3] = a === undefined ? 255 : Math.round(a * 255);
		},
		get(x, y) {
			const i = (y * TILE + x) * 4;
			return [d[i], d[i + 1], d[i + 2], d[i + 3]];
		},
		/** Fill the tile; a = 0 gives a transparent background (for cutout tiles). */
		fill(c, a) { for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) P.px(x, y, c, a); },
		rect(x, y, w, h, c, a) { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) P.px(x + i, y + j, c, a); },
		/** Every pixel: base color + random jitter per channel. */
		speck(c, j, a) {
			for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
				const k = (rng() * 2 - 1) * j;
				P.px(x, y, [c[0] + k, c[1] + k, c[2] + k], a);
			}
		},
		/** Scatter n small blobs (2x2-ish) of color c. */
		blobs(c, n, s) {
			for (let i = 0; i < n; i++) {
				const bx = 1 + rng() * (TILE - 3) | 0, by = 1 + rng() * (TILE - 3) | 0;
				P.px(bx, by, c); P.px(bx + 1, by, c);
				if (s) { P.px(bx, by + 1, c); P.px(bx + 1, by + 1, c); }
			}
		},
		/** Transparent-out some pixels (for cutout foliage). */
		holes(p) {
			for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++)
				if (rng() < p) P.px(x, y, [0, 0, 0], 0);
		},
		vline(x, y0, y1, c) { for (let y = y0; y <= y1; y++) P.px(x, y, c); },
		hline(y, x0, x1, c) { for (let x = x0; x <= x1; x++) P.px(x, y, c); },
		border(c) { P.hline(0, 0, 15, c); P.hline(15, 0, 15, c); P.vline(0, 0, 15, c); P.vline(15, 0, 15, c); },
		/** Soft, seamless blotches: every pixel becomes a blend of two colours by tile noise. */
		mottle(cA, cB, cell, seed, lo = 0.3, hi = 0.7) {
			for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
				const t = Math.max(0, Math.min(1, (tileNoise(x, y, cell, seed) - lo) / (hi - lo)));
				P.px(x, y, mixT(cA, cB, t));
			}
		},
		/** Seamless light and shadow over what is already there (lumps in dirt, ripples in sand). */
		relief(cell, seed, amt) {
			for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
				const k = 1 + (tileNoise(x, y, cell, seed) - 0.5) * 2 * amt, i = (y * TILE + x) * 4;
				d[i] = clamp255(d[i] * k); d[i + 1] = clamp255(d[i + 1] * k); d[i + 2] = clamp255(d[i + 2] * k);
			}
		},
		/** Brighten (k > 1) or darken (k < 1) one pixel. */
		shade(x, y, k) { const i = (y * TILE + x) * 4; d[i] = clamp255(d[i] * k); d[i + 1] = clamp255(d[i + 1] * k); d[i + 2] = clamp255(d[i + 2] * k); },
		/** A hairline crack wandering from (x, y): a dark line with a lit edge, wrapping round the tile. */
		crack(x, y, len, dark, light) {
			let cx = x | 0, cy = y | 0;
			for (let i = 0; i < len; i++) {
				P.px(cx & 15, cy & 15, dark);
				if (light) P.px((cx + 1) & 15, cy & 15, light);
				cx += rng() < 0.6 ? 1 : 0;
				cy += rng() < 0.8 ? 1 : 0;
			}
		},
		shadeTop(c, k) { for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) { const i = (y * TILE + x) * 4; d[i] += c[0] * k * (1 - y / 4); d[i + 1] += c[1] * k * (1 - y / 4); d[i + 2] += c[2] * k * (1 - y / 4); } },
		done() { ctx.putImageData(img, 0, 0); return cv; }
	};
	return P;
}

const clamp255 = (v) => Math.max(0, Math.min(255, v | 0));

/* ------------------------------------------------------------------ seamless pattern kit
   Noise on a lattice that wraps around the 16-pixel tile: the pattern runs from one block
   into the next without a visible seam. */
const scl = (c, f) => [c[0] * f, c[1] * f, c[2] * f];
const mixT = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
function tileNoise(x, y, cell, seed) {
	const n = 16 / cell;                       // lattice cells across the tile
	const fx = x / cell, fy = y / cell;
	const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
	const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
	const h = (i, j) => {
		i = ((i % n) + n) % n; j = ((j % n) + n) % n;
		let v = Math.imul(i + 1, 374761393) ^ Math.imul(j + 1, 668265263) ^ Math.imul(seed | 0, 1274126177);
		v = Math.imul(v ^ (v >>> 13), 1103515245);
		return ((v ^ (v >>> 16)) >>> 0) / 4294967296;
	};
	const a = h(x0, y0), b = h(x0 + 1, y0), c = h(x0, y0 + 1), d = h(x0 + 1, y0 + 1);
	return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}
/** Distance between two coordinates measured around the tile's edges. */
const wrapDist = (a, b) => { const d = Math.abs(a - b) % 16; return d > 8 ? 16 - d : d; };
/** Stones packed into a mosaic: each pixel takes the tone of the nearest seed point (measured
    around the tile's edges), lit from the top left, with `gap` showing where two stones meet.
    Cobblestone, gravel and bedrock are all this at different scales and tones. */
function mosaic(P, rng, n, tone, gap, lit) {
	const pts = [];
	for (let i = 0; i < n; i++) pts.push([rng() * 16, rng() * 16, tone(rng)]);
	for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
		let d1 = 99, d2 = 99, q0 = null;
		for (const q of pts) {
			const d = Math.hypot(wrapDist(x, q[0]), wrapDist(y, q[1]));
			if (d < d1) { d2 = d1; d1 = d; q0 = q; } else if (d < d2) d2 = d;
		}
		if (d2 - d1 < 0.95) { P.px(x, y, gap); continue; }
		const k = 1.1 - (wrapDist(x, q0[0]) + wrapDist(y, q0[1])) * lit - d1 * 0.02;
		P.px(x, y, scl(q0[2], Math.max(0.6, Math.min(1.22, k + rng() * 0.07 - 0.035))));
	}
}

/* ------------------------------------------------------------- tile painters */
const GRASS = [106, 170, 64], DIRT = [134, 96, 67], STONE = [125, 125, 125], SAND = [219, 207, 163], SNOWC = [242, 246, 250];
const WOOD = [162, 131, 79], DARKWOOD = [102, 81, 50], PINEB = [58, 44, 28];
const LEAFO = [58, 132, 34], LEAFP = [42, 84, 48];
const IRONC = [216, 216, 220], GOLDC = [250, 226, 90], DIAC = [98, 231, 234], EMER = [50, 220, 110], LAPIS = [38, 85, 204], COPPER = [224, 128, 83];

const WOOL_PALETTE = [
	[233, 236, 236], [240, 118, 19], [189, 68, 179], [58, 175, 217], [248, 198, 39], [112, 185, 25],
	[237, 141, 172], [62, 68, 71], [142, 142, 134], [21, 137, 145], [121, 42, 172], [53, 57, 157],
	[114, 71, 40], [86, 110, 27], [161, 39, 35], [20, 21, 25]
];

function stonePaint(P, rng) {
	// grey rock: broad tonal patches, fine grain, a few pits and one or two hairline cracks
	P.fill(STONE);
	P.mottle([108, 108, 108], [136, 136, 136], 8, 11, 0.22, 0.78);
	P.mottle([102, 102, 102], [142, 142, 142], 4, 23, 0.24, 0.76);
	P.speck(STONE, 4);
	for (let i = 0; i < 5; i++) P.px(rng() * 16 | 0, rng() * 16 | 0, [100, 100, 100]);
	for (let c = 0; c < 2; c++) P.crack(rng() * 16 | 0, rng() * 16 | 0, 3 + (rng() * 5 | 0), [94, 94, 94], [146, 146, 146]);
}
/** Mineral in rock: a few clusters of facets, each lit at the top left and in shadow at the
    bottom right, with one bright sparkle. `c` is the mineral's colour, `n` how many clusters. */
function oreBlobs(P, rng, c, n) {
	const dark = scl(c, 0.6), light = [Math.min(255, c[0] * 1.2 + 30), Math.min(255, c[1] * 1.2 + 30), Math.min(255, c[2] * 1.2 + 30)];
	for (let i = 0; i < n; i++) {
		let x = 2 + (rng() * 12 | 0), y = 2 + (rng() * 12 | 0);
		const cells = [[x, y]], size = 3 + (rng() * 4 | 0);
		for (let k = 1; k < size; k++) {
			const [fx, fy] = cells[rng() * cells.length | 0];
			const step = [[1, 0], [0, 1], [-1, 0], [0, -1]][rng() * 4 | 0];
			const nx = fx + step[0], ny = fy + step[1];
			if (nx < 1 || nx > 14 || ny < 1 || ny > 14) continue;
			if (!cells.some(([qx, qy]) => qx === nx && qy === ny)) cells.push([nx, ny]);
		}
		for (const [qx, qy] of cells) {
			// the lower-right rim of the cluster sits in its own shadow, the rest is the mid tone
			const rim = !cells.some(([ex, ey]) => ex === qx + 1 && ey === qy) || !cells.some(([ex, ey]) => ex === qx && ey === qy + 1);
			P.px(qx, qy, rim ? dark : c);
			if (!rim) P.px(qx, qy, light);
		}
		const [sx0, sy0] = cells[0];
		P.px(sx0, sy0, [Math.min(255, c[0] * 1.35 + 60), Math.min(255, c[1] * 1.35 + 60), Math.min(255, c[2] * 1.35 + 60)]);
	}
}
function orePaint(P, rng, c, n) {
	stonePaint(P, rng);
	oreBlobs(P, rng, c, n);
}
/** Cobbled stones in a bed of mortar: `g0..g1` is the brightness range of the stones. */
function cobbleTile(P, rng, mortar, g0, g1) {
	mosaic(P, rng, 8 + (rng() * 3 | 0), (r) => { const g = g0 + (r() * (g1 - g0) | 0); return [g, g, g]; }, mortar, 0.055);
	P.relief(4, 19, 0.07);
}
const STONE_BRICK_PAL = { mortar: [112, 112, 112], brick: [138, 138, 138], hi: [164, 164, 164], lo: [104, 104, 104], crack: [88, 88, 88] };
function stoneBricksPaint(P, rng, cracked, pal) {
	pal = pal || STONE_BRICK_PAL;
	P.fill(pal.mortar);
	P.speck(pal.mortar, 4);
	for (let row = 0; row < 2; row++) {
		const y = row * 8, off = (row % 2) * 8;
		for (let b = 0; b < 2; b++) {
			const x = (off + b * 8) % 16;
			const tone = 0.94 + rng() * 0.12;                     // every brick is a little different
			for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) P.px(x + 1 + i, y + 1 + j, scl(pal.brick, tone * (0.95 + rng() * 0.1)));
			for (let i = 0; i < 6; i++) { P.px(x + 1 + i, y + 1, scl(pal.hi, tone)); P.px(x + 1 + i, y + 6, scl(pal.lo, tone)); }
			for (let j = 0; j < 6; j++) { P.px(x + 1, y + 1 + j, scl(pal.hi, tone * 0.97)); P.px(x + 6, y + 1 + j, scl(pal.lo, tone)); }
			if (cracked && ((row + b) % 2 === 0)) {
				let cx = x + 2 + (rng() * 3 | 0);
				for (let cy = y + 2; cy <= y + 5; cy++) { P.px(cx, cy, pal.crack); cx += rng() < 0.4 ? 1 : 0; }
			}
		}
	}
}
/** Planks four pixels high: each with its own tone, wandering grain, a lit top edge and a
    dark gap underneath, now and then a nail or a knot. */
function planksPaint(P, rng, base) {
	base = base || WOOD;
	for (let row = 0; row < 4; row++) {
		const y = row * 4;
		const b = scl(base, 0.92 + rng() * 0.16);
		for (let x = 0; x < 16; x++) for (let j = 0; j < 4; j++) P.px(x, y + j, scl(b, 0.95 + rng() * 0.1));
		for (const g of [1, 2]) {
			let gy = y + g;
			for (let x = 0; x < 16; x++) {
				if (rng() < 0.74) P.px(x, gy, scl(b, 0.84));
				if (rng() < 0.16) gy = Math.max(y + 1, Math.min(y + 2, gy + (rng() < 0.5 ? 1 : -1)));
			}
		}
		P.hline(y, 0, 15, scl(base, 1.1));
		P.hline(y + 3, 0, 15, scl(base, 0.6));
		if (rng() < 0.4) { const nx = 1 + (rng() * 14 | 0); P.px(nx, y + 1, [62, 48, 34]); P.px(nx, y + 2, [62, 48, 34]); }
		if (rng() < 0.25) { const kx = 3 + (rng() * 10 | 0); P.px(kx, y + 1, scl(base, 0.7)); P.px(kx + 1, y + 1, scl(base, 0.58)); P.px(kx, y + 2, scl(base, 0.54)); }
	}
}
/** Bark: ridges of varying depth lit from the left, with short horizontal breaks. */
function logSidePaint(P, rng, c) {
	for (let x = 0; x < 16; x++) {
		const n = tileNoise(x, 3, 1, 57) * 0.7 + tileNoise(x, 5, 2, 58) * 0.3;
		for (let y = 0; y < 16; y++) P.px(x, y, scl(c, 0.74 + n * 0.5 + rng() * 0.1 - 0.05));
		if (rng() < 0.35) for (let y = 0; y < 16; y++) P.px(x, y, scl(c, 1.06));
	}
	for (let i = 0; i < 10; i++) {
		const x = rng() * 16 | 0, y0 = rng() * 12 | 0, h = 3 + (rng() * 6 | 0);
		for (let y = y0; y < Math.min(16, y0 + h); y++) P.px(x, y, scl(c, 0.62));
	}
	for (let i = 0; i < 5; i++) {
		const x = rng() * 16 | 0, y = rng() * 15 | 0, w = 2 + (rng() * 3 | 0);
		for (let k = 0; k < w; k++) { P.px((x + k) & 15, y, scl(c, 0.58)); P.px((x + k) & 15, y + 1, scl(c, 1.1)); }
	}
}
function logTopPaint(P, rng, c) {
	// rings of growth inside a rim of bark
	P.fill(scl(c, 0.72));
	for (let ring = 7; ring > 0; ring -= 2) {
		const col = scl(c, 0.95 + (ring % 4) * 0.07);
		for (let a = 0; a < 80; a++) {
			const t = a / 80 * Math.PI * 2;
			P.px(Math.round(7.5 + Math.cos(t) * (ring + 0.4)), Math.round(7.5 + Math.sin(t) * (ring + 0.4)), col);
			P.px(Math.round(7.5 + Math.cos(t) * ring), Math.round(7.5 + Math.sin(t) * ring), scl(c, 0.84));
		}
	}
	P.border(scl(c, 0.6));
	P.rect(7, 7, 2, 2, scl(c, 0.62));
	P.px(7, 7, scl(c, 0.5));
}
function leafPaint(P, rng, c) {
	P.speck(c, 20);
	P.relief(2, 37, 0.3);
	P.blobs([c[0] - 34, c[1] - 34, c[2] - 26], 6, true);
	P.blobs([c[0] + 26, c[1] + 28, c[2] + 18], 4, true);
	P.holes(0.16);
}
function dirtPaint(P, rng) {
	P.fill(DIRT);
	P.mottle([112, 78, 52], [152, 110, 80], 4, 31, 0.24, 0.76);
	P.relief(2, 33, 0.1);
	P.speck(DIRT, 5);
	for (let i = 0; i < 7; i++) {                    // small pale stones
		const x = rng() * 15 | 0, y = rng() * 15 | 0, g = 104 + (rng() * 66 | 0);
		P.px(x, y, [g, g - 10, g - 22]); P.px(x + 1, y, [g - 22, g - 28, g - 36]);
	}
	for (let i = 0; i < 5; i++) P.px(rng() * 16 | 0, rng() * 16 | 0, [92, 62, 40]);
}
/** Earth under a fringe of grass or snow: the fringe is uneven, with a shadow beneath it
    and the odd blade hanging lower. */
function earthSide(P, rng, top, dark) {
	dirtPaint(P, rng);
	for (let x = 0; x < 16; x++) {
		const h = 1 + Math.round(tileNoise(x, 7, 2, 35) * 3.4);
		for (let y = 0; y < h; y++) P.px(x, y, mixT(top, scl(top, 0.84), tileNoise(x, y, 2, 36) * 0.8));
		P.px(x, h, dark);
		if (rng() < 0.16) P.px(x, h + 1, scl(top, 0.9));
	}
}
function grassTopPaint(P, rng) {
	P.fill(GRASS);
	P.mottle([92, 154, 54], [124, 192, 76], 4, 21, 0.2, 0.8);
	P.relief(8, 27, 0.12);
	for (let i = 0; i < 24; i++) {                   // blades: short strokes, darker and lighter
		const x = rng() * 16 | 0, y0 = rng() * 13 | 0, h = 1 + (rng() * 2 | 0);
		P.vline(x, y0, y0 + h, rng() < 0.5 ? [78, 136, 46] : [140, 206, 86]);
	}
}
/** Bricks: each one its own tone, lit along its top and shadowed underneath, in pale mortar. */
function bricksPaint(P, rng) {
	P.fill([178, 168, 158]);
	P.speck([178, 168, 158], 5);
	for (let row = 0; row < 4; row++) {
		const y = row * 4, off = (row % 2) * 4;
		for (let b = -1; b < 3; b++) {
			const x = (((off + b * 8) % 16) + 16) % 16;
			const c = scl([154, 96, 80], 0.88 + rng() * 0.24);
			for (let i = 0; i < 7; i++) for (let j = 0; j < 3; j++) P.px((x + i) % 16, y + j, scl(c, 0.95 + rng() * 0.1));
			for (let i = 0; i < 7; i++) { P.px((x + i) % 16, y, scl(c, 1.12)); P.px((x + i) % 16, y + 2, scl(c, 0.8)); }
		}
	}
}
function doorPaint(P, rng, top) {
	planksPaint(P, rng, [150, 116, 68]);
	P.border([110, 84, 48]);
	if (top) { // window panes
		P.rect(3, 3, 4, 3, [120, 170, 200], 0.85);
		P.rect(9, 3, 4, 3, [120, 170, 200], 0.85);
		P.hline(5, 3, 12, [90, 90, 60]); P.vline(7, 3, 5, [90, 90, 60]); P.vline(8, 3, 5, [90, 90, 60]);
	} else {
		P.rect(3, 4, 10, 3, [130, 100, 58]);
		P.rect(3, 9, 10, 3, [130, 100, 58]);
	}
}
function furnaceFront(P, rng, lit, side) {
	if (side) { P.speck([110, 110, 110], 8); P.blobs([98, 98, 98], 4, true); return; }
	P.speck([110, 110, 110], 8);
	P.rect(4, 8, 8, 6, [40, 40, 40]);
	if (lit) {
		for (let x = 5; x < 11; x++) {
			P.px(x, 12, [255, 170, 40]); P.px(x, 13, [255, 120, 20]);
			if (x % 2 === 0) { P.px(x, 11, [255, 220, 90]); P.px(x, 10, [255, 170, 40]); }
		}
	} else { P.rect(5, 9, 6, 2, [25, 25, 25]); }
	P.rect(3, 2, 10, 2, [95, 95, 95]);
}

/* Tile registry: name -> painter. */
const TILE_PAINTERS = {
	grass_top: grassTopPaint,
	grass_side: (P, r) => earthSide(P, r, GRASS, [74, 118, 40]),
	dirt: dirtPaint,
	stone: stonePaint,
	cobble: (P, r) => cobbleTile(P, r, [72, 72, 72], 98, 152),
	mossy: (P, r) => {
		cobbleTile(P, r, [72, 72, 72], 98, 152);
		// moss creeps over the stones from a few patches
		for (let i = 0; i < 9; i++) {
			const x = r() * 16 | 0, y = r() * 16 | 0, c = [[92, 132, 62], [74, 112, 48], [110, 150, 74]][r() * 3 | 0];
			P.px(x, y, c); P.px(x + 1, y, c); P.px(x, y + 1, c);
			if (r() < 0.5) { P.px(x - 1, y, c); P.px(x + 1, y + 1, c); }
		}
	},
	bricks: bricksPaint,
	stonebricks: (P, r) => stoneBricksPaint(P, r, false),
	stonebricks_cracked: (P, r) => stoneBricksPaint(P, r, true),
	sand: (P, r) => {
		// fine grain, and ripples of wind: a shadow line with a lit line just under it
		P.fill(SAND);
		P.mottle(scl(SAND, 0.95), scl(SAND, 1.03), 4, 43, 0.28, 0.72);
		P.speck(SAND, 5);
		for (const y0 of [2, 7, 12]) for (let x = 0; x < 16; x++) {
			const y = (y0 + Math.round(Math.sin((x + y0 * 2) / 16 * Math.PI * 2) * 1.3) + 16) % 16;
			P.px(x, y, [202, 188, 140]);
			P.px(x, (y + 1) % 16, [234, 223, 178]);
		}
		for (let i = 0; i < 9; i++) P.px(r() * 16 | 0, r() * 16 | 0, [190, 176, 128]);
	},
	sandstone_top: (P, r) => { P.fill([218, 205, 157]); P.mottle([208, 195, 146], [226, 213, 166], 4, 45, 0.3, 0.7); P.speck([218, 205, 157], 3); },
	sandstone_side: (P, r) => {
		// laid down in layers: strata of slightly different tone, with a band of chips at the base
		P.fill([218, 205, 157]);
		let y = 0;
		for (const [h, k] of [[3, 1.03], [4, 0.98], [3, 1.04], [3, 0.97], [3, 1.0]]) {
			for (let j = 0; j < h; j++) for (let x = 0; x < 16; x++) P.px(x, (y + j) % 16, scl([218, 205, 157], k * (0.98 + r() * 0.04)));
			for (let x = 0; x < 16; x++) P.px(x, (y + h - 1) % 16, scl([218, 205, 157], k * 0.9));
			y += h;
		}
		for (let i = 0; i < 7; i++) P.px(r() * 16 | 0, 13 + (r() * 3 | 0), [196, 182, 134]);
		P.hline(0, 0, 15, [232, 220, 174]);
	},
	gravel: (P, r) => mosaic(P, r, 15, (q) => { const g = 76 + (q() * 96 | 0); return q() < 0.3 ? [g + 8, g - 2, g - 10] : [g + 4, g + 2, g]; }, [72, 68, 66], 0.11),
	snow: (P, r) => {
		P.fill(SNOWC);
		P.mottle([228, 236, 246], [248, 250, 253], 8, 47, 0.25, 0.75);
		P.relief(2, 48, 0.03);
		for (let i = 0; i < 7; i++) P.px(r() * 16 | 0, r() * 16 | 0, [255, 255, 255]);
		P.px(r() * 16 | 0, r() * 16 | 0, [214, 226, 242]);
	},
	snow_side: (P, r) => earthSide(P, r, SNOWC, [206, 218, 234]),
	log_oak: (P, r) => logSidePaint(P, r, DARKWOOD),
	log_oak_top: (P, r) => logTopPaint(P, r, DARKWOOD),
	log_pine: (P, r) => logSidePaint(P, r, PINEB),
	log_pine_top: (P, r) => logTopPaint(P, r, PINEB),
	leaves_oak: (P, r) => leafPaint(P, r, LEAFO),
	leaves_pine: (P, r) => leafPaint(P, r, LEAFP),
	planks: (P, r) => planksPaint(P, r),
	bookshelf: (P, r) => {
		planksPaint(P, r);
		P.rect(0, 0, 16, 2, [140, 110, 66]); P.rect(0, 7, 16, 2, [140, 110, 66]); P.rect(0, 14, 16, 2, [140, 110, 66]);
		const spineCols = [[170, 60, 50], [70, 100, 160], [90, 140, 70], [150, 120, 60], [120, 70, 140], [200, 180, 90]];
		for (const y0 of [2, 9]) { let x = 1; while (x < 15) { const c = spineCols[r() * spineCols.length | 0]; const w = 1 + (r() * 2 | 0); P.rect(x, y0, w, 5, c); P.px(x, y0 + 4, [c[0] * 0.7, c[1] * 0.7, c[2] * 0.7]); x += w + 1; } }
	},
	glass: (P, r) => { P.fill([0, 0, 0], 0); P.border([220, 235, 240], 0.85); P.px(3, 2, [255, 255, 255], 0.6); P.px(4, 3, [255, 255, 255], 0.6); P.px(5, 4, [255, 255, 255], 0.6); P.px(2, 3, [255, 255, 255], 0.4); P.px(3, 4, [255, 255, 255], 0.4); },
	water: (P, r) => { for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) { const k = Math.sin((x + y * 2) * 0.8) * 10; P.px(x, y, [52 + k, 110 + k, 205 + k * 0.5], 0.72); } },
	ice: (P, r) => {
		P.fill([148, 186, 238], 0.9);
		P.mottle([136, 176, 232], [166, 202, 246], 8, 51, 0.28, 0.72);
		for (let i = 0; i < 3; i++) { const x = r() * 16 | 0, y = r() * 16 | 0, len = 4 + (r() * 6 | 0); let cx = x, cy = y; for (let k = 0; k < len; k++) { P.px(cx & 15, cy & 15, [206, 228, 252], 0.9); cx++; if (k % 3 === 2) cy++; } }
		for (let i = 0; i < 5; i++) P.px(r() * 16 | 0, r() * 16 | 0, [255, 255, 255], 0.7);
	},
	packed_ice: (P, r) => P.speck([160, 196, 240], 5),
	// ores: stone with clusters of the mineral, each facet lit and in shadow
	coal_ore: (P, r) => orePaint(P, r, [32, 32, 32], 6),
	iron_ore: (P, r) => orePaint(P, r, [216, 175, 147], 6),
	gold_ore: (P, r) => orePaint(P, r, [250, 220, 96], 6),
	diamond_ore: (P, r) => orePaint(P, r, [92, 220, 228], 5),
	redstone_ore: (P, r) => orePaint(P, r, [232, 46, 38], 6),
	lapis_ore: (P, r) => orePaint(P, r, [40, 88, 206], 6),
	emerald_ore: (P, r) => orePaint(P, r, [28, 200, 100], 5),
	copper_ore: (P, r) => {
		// orange metal flecked with the green of weathering
		orePaint(P, r, [200, 104, 64], 6);
		for (let i = 0; i < 6; i++) P.px(2 + (r() * 12 | 0), 2 + (r() * 12 | 0), [86, 176, 164]);
	},
	obsidian: (P, r) => obsidianPaint(P, r),
	bedrock: (P, r) => mosaic(P, r, 11, (q) => { const g = 28 + (q() * 74 | 0); return [g, g, g + 2]; }, [22, 22, 24], 0.05),
	glowstone: (P, r) => {
		// cells of warm light in a darker crust
		mosaic(P, r, 9, (q) => { const k = 0.94 + q() * 0.14; return [252 * k, 214 * k, 128 * k]; }, [206, 138, 52], -0.03);
		for (let i = 0; i < 10; i++) P.px(r() * 16 | 0, r() * 16 | 0, [255, 250, 206]);
	},
	lantern_side: (P, r) => { P.fill([0, 0, 0], 0); P.rect(3, 0, 10, 2, [60, 60, 66]); P.rect(4, 2, 8, 8, [255, 220, 120]); P.rect(6, 3, 4, 6, [255, 250, 200]); P.rect(3, 10, 10, 2, [60, 60, 66]); P.px(3, 12, [60, 60, 66]); P.px(12, 12, [60, 60, 66]); },
	lantern_top: (P, r) => { P.fill([0, 0, 0], 0); P.rect(4, 4, 8, 8, [255, 230, 140]); P.rect(6, 6, 4, 4, [255, 252, 214]); P.border([60, 60, 66]); },
	torch: (P, r) => { P.fill([0, 0, 0], 0); P.rect(7, 6, 2, 10, [110, 88, 55]); P.rect(7, 8, 1, 8, [90, 70, 42]); P.rect(7, 3, 2, 3, [255, 220, 120]); P.rect(7, 4, 2, 1, [255, 255, 200]); P.px(6, 4, [255, 160, 40]); P.px(9, 4, [255, 160, 40]); },
	table_top: (P, r) => { planksPaint(P, r); P.border([100, 76, 44]); P.rect(3, 3, 10, 10, [172, 140, 84]); P.border([120, 92, 54]); P.hline(8, 4, 11, [110, 84, 48]); P.vline(8, 4, 11, [110, 84, 48]); },
	table_front: (P, r) => { planksPaint(P, r, [150, 116, 68]); P.rect(3, 3, 3, 2, [70, 70, 74]); P.rect(9, 3, 4, 1, [70, 70, 74]); P.rect(10, 4, 2, 2, [70, 70, 74]); P.rect(4, 9, 8, 3, [120, 92, 54]); },
	furnace_top: (P, r) => { P.speck([112, 112, 112], 6); P.border([90, 90, 90]); },
	furnace_side: (P, r) => furnaceFront(P, r, false, true),
	furnace_front: (P, r) => furnaceFront(P, r, false),
	furnace_front_lit: (P, r) => furnaceFront(P, r, true),
	smoker_side: (P, r) => { P.speck([72, 60, 46], 6); P.hline(0, 0, 15, [50, 42, 32]); P.hline(15, 0, 15, [50, 42, 32]); P.vline(1, 2, 13, [58, 48, 36]); P.vline(14, 2, 13, [58, 48, 36]); },
	smoker_front: (P, r) => { TILE_PAINTERS.smoker_side(P, r); P.rect(4, 6, 8, 8, [30, 30, 30]); P.vline(6, 7, 12, [60, 60, 60]); P.vline(9, 7, 12, [60, 60, 60]); },
	smoker_front_lit: (P, r) => { TILE_PAINTERS.smoker_front(P, r); for (let x = 5; x < 11; x += 2) { P.px(x, 11, [255, 170, 40]); P.px(x, 12, [255, 120, 20]); } },
	blast_side: (P, r) => { P.speck([86, 86, 92], 6); P.blobs([70, 70, 76], 4, true); P.border([60, 60, 66]); },
	blast_front: (P, r) => { TILE_PAINTERS.blast_side(P, r); P.rect(4, 8, 8, 6, [30, 30, 34]); P.rect(5, 9, 6, 2, [50, 50, 55]); },
	blast_front_lit: (P, r) => { TILE_PAINTERS.blast_front(P, r); for (let x = 5; x < 11; x++) P.px(x, 12, [255, 150, 30]); },
	chest_top: (P, r) => { P.speck([140, 105, 60], 6); P.border([90, 66, 38]); },
	chest_side: (P, r) => { P.speck([140, 105, 60], 6); P.border([90, 66, 38]); P.hline(5, 1, 14, [110, 82, 46]); },
	chest_front: (P, r) => { P.speck([140, 105, 60], 6); P.border([90, 66, 38]); P.hline(5, 1, 14, [110, 82, 46]); P.rect(7, 4, 2, 3, [160, 160, 165]); P.px(7, 5, [90, 90, 95]); },
	barrel_top: (P, r) => { P.speck([130, 98, 56], 6); P.border([80, 60, 34]); P.rect(5, 5, 6, 6, [110, 82, 46]); },
	barrel_side: (P, r) => { P.speck([130, 98, 56], 5); for (const y of [1, 13]) P.hline(y, 0, 15, [70, 70, 74]); for (const y of [2, 12]) P.hline(y, 0, 15, [100, 100, 104]); },
	ladder: (P, r) => { P.fill([0, 0, 0], 0); P.rect(2, 0, 2, 16, [140, 105, 60]); P.rect(12, 0, 2, 16, [140, 105, 60]); for (const y of [2, 7, 12]) P.rect(2, y, 12, 2, [162, 131, 79]); },
	trapdoor: (P, r) => { planksPaint(P, r); P.border([104, 80, 46]); P.vline(7, 1, 14, [110, 84, 48]); P.hline(7, 1, 14, [110, 84, 48]); },
	door_top: (P, r) => doorPaint(P, r, true),
	door_bottom: (P, r) => doorPaint(P, r, false),
	door_side: (P, r) => { planksPaint(P, r, [150, 116, 68]); P.vline(0, 0, 15, [110, 84, 48]); P.vline(15, 0, 15, [110, 84, 48]); },
	tnt_side: (P, r) => { P.speck([190, 57, 40], 8); P.rect(0, 6, 16, 4, [230, 225, 215]); const letters = [[2, 7], [4, 7], [6, 7], [8, 7], [10, 7], [12, 7]]; for (const [lx, ly] of letters) P.rect(lx, ly + 1, 1, 2, [40, 40, 40]); P.hline(0, 0, 15, [150, 40, 30]); P.hline(15, 0, 15, [150, 40, 30]); },
	tnt_top: (P, r) => { P.speck([190, 57, 40], 8); P.rect(4, 4, 8, 8, [230, 225, 215]); P.rect(7, 7, 2, 2, [60, 60, 60]); },
	tnt_bottom: (P, r) => { P.speck([160, 45, 32], 8); },
	spawner: (P, r) => { P.fill([30, 32, 40]); for (let i = 0; i <= 16; i += 3) { P.vline(i, 0, 15, [58, 60, 72]); P.hline(i, 0, 15, [58, 60, 72]); } P.blobs([80, 84, 100], 5, true); },
	campfire_log: (P, r) => { P.speck([70, 50, 30], 6); P.hline(0, 0, 15, [50, 36, 22]); P.hline(8, 0, 15, [50, 36, 22]); P.rect(2, 3, 4, 2, [90, 66, 40]); P.rect(10, 10, 4, 2, [90, 66, 40]); },
	flame: (P, r) => { P.fill([0, 0, 0], 0); for (let i = 0; i < 40; i++) { const t = r(); const x = 8 + (r() * 8 - 4) * t; const y = 15 - (1 - t) * 12 - r() * 2; P.px(x | 0, y | 0, [255, 170 - t * 60, 40 + t * 60]); } P.rect(7, 12, 2, 4, [255, 240, 160]); },
	bed_head_top: (P, r) => { P.speck([176, 46, 38], 6); P.rect(1, 1, 14, 5, [235, 235, 235]); P.rect(1, 6, 14, 1, [200, 200, 205]); },
	bed_foot_top: (P, r) => P.speck([176, 46, 38], 6),
	bed_side: (P, r) => { P.speck([176, 46, 38], 6); P.rect(0, 10, 16, 6, [120, 90, 50]); P.hline(9, 0, 15, [150, 40, 33]); },
	terracotta: (P, r) => { P.fill([154, 96, 68]); P.mottle([146, 90, 62], [164, 106, 76], 8, 53, 0.3, 0.7); P.speck([154, 96, 68], 4); },
	clay: (P, r) => { P.fill([159, 164, 177]); P.mottle([150, 155, 168], [168, 172, 186], 4, 55, 0.3, 0.7); P.speck([159, 164, 177], 3); },
	iron_block: (P, r) => metalPaint(P, r, IRONC, 0),
	gold_block: (P, r) => metalPaint(P, r, GOLDC, 1),
	diamond_block: (P, r) => metalPaint(P, r, [96, 222, 226], 2),
	emerald_block: (P, r) => metalPaint(P, r, [46, 206, 102], 2),
	coal_block: (P, r) => { P.mottle([22, 22, 22], [52, 52, 52], 4, 57, 0.25, 0.75); P.relief(2, 58, 0.16); for (let i = 0; i < 5; i++) P.px(r() * 16 | 0, r() * 16 | 0, [78, 78, 78]); P.border([16, 16, 16]); },
	lapis_block: (P, r) => {
		P.mottle([30, 66, 176], [58, 104, 224], 4, 59, 0.26, 0.74);
		for (let i = 0; i < 7; i++) P.px(r() * 16 | 0, r() * 16 | 0, [224, 190, 92]);     // flecks of pyrite in the stone
		P.relief(2, 60, 0.1);
		P.border([20, 44, 128]);
	},
	flower_poppy: (P, r) => { P.fill([0, 0, 0], 0); P.vline(8, 7, 15, [60, 120, 40]); P.px(7, 10, [60, 120, 40]); P.px(9, 9, [60, 120, 40]); P.rect(6, 3, 5, 4, [200, 40, 30]); P.px(8, 4, [90, 20, 15]); P.px(6, 3, [230, 70, 50]); P.px(10, 6, [230, 70, 50]); },
	flower_dandelion: (P, r) => { P.fill([0, 0, 0], 0); P.vline(8, 7, 15, [60, 120, 40]); P.rect(6, 3, 5, 4, [250, 220, 50]); P.px(8, 4, [255, 245, 180]); },
	flower_blue: (P, r) => { P.fill([0, 0, 0], 0); P.vline(8, 7, 15, [60, 120, 40]); P.rect(6, 3, 5, 4, [80, 120, 235]); P.px(8, 4, [130, 170, 255]); },
	tallgrass: (P, r) => { P.fill([0, 0, 0], 0); for (let i = 0; i < 7; i++) { const x = 1 + (r() * 14 | 0); const h = 6 + (r() * 9 | 0); for (let y = 0; y < h; y++) P.px(x + ((y * 7) % 3 === 0 ? 1 : 0), 15 - y, [70 + r() * 30, 130 + r() * 40, 40], 1); } },
	mushroom_brown: (P, r) => { P.fill([0, 0, 0], 0); P.rect(7, 9, 3, 7, [200, 190, 160]); P.rect(5, 5, 7, 4, [145, 105, 75]); P.hline(5, 5, 11, [160, 120, 88]); },
	mushroom_red: (P, r) => { P.fill([0, 0, 0], 0); P.rect(7, 9, 3, 7, [200, 190, 160]); P.rect(4, 5, 8, 4, [200, 50, 40]); P.px(6, 6, [255, 255, 255]); P.px(9, 5, [255, 255, 255]); P.px(10, 7, [255, 255, 255]); },
	sapling_oak: (P, r) => { P.fill([0, 0, 0], 0); P.vline(8, 8, 15, [110, 88, 55]); P.rect(5, 3, 7, 5, [58, 132, 34]); P.px(6, 2, [58, 132, 34]); P.px(10, 2, [58, 132, 34]); P.px(8, 8, [48, 110, 28]); },
	sapling_pine: (P, r) => { P.fill([0, 0, 0], 0); P.vline(8, 10, 15, [90, 68, 40]); for (let i = 0; i < 4; i++) { const w = 1 + i; P.rect(8 - w, 9 - i * 2, w * 2, 2, [42, 84, 48]); } },
	sugarcane: (P, r) => { P.fill([0, 0, 0], 0); for (const x of [4, 8, 12]) { for (let y = 0; y < 16; y++) P.px(x, y, [150, 200, 90]); for (const y of [5, 10]) P.px(x, y, [110, 160, 60]); } },
	cactus_side: (P, r) => { P.speck([70, 130, 42], 8); for (const x of [0, 5, 10, 15]) P.vline(x, 0, 15, [50, 100, 30]); P.blobs([100, 160, 70], 6, false); },
	cactus_top: (P, r) => { P.speck([70, 130, 42], 6); P.border([50, 100, 30]); P.rect(6, 6, 4, 4, [90, 150, 55]); },
	farmland: (P, r) => { P.speck([110, 76, 50], 7); for (const y of [1, 5, 9, 13]) P.hline(y, 0, 15, [88, 58, 38]); },
	wheat_0: (P, r) => { P.fill([0, 0, 0], 0); for (const x of [2, 6, 10, 14]) P.vline(x, 12, 15, [90, 160, 60]); },
	wheat_1: (P, r) => { P.fill([0, 0, 0], 0); for (const x of [2, 5, 8, 11, 14]) P.vline(x, 8, 15, [110, 170, 60]); },
	wheat_2: (P, r) => { P.fill([0, 0, 0], 0); for (const x of [1, 4, 7, 10, 13]) { P.vline(x, 3, 15, [150, 180, 70]); P.px(x, 2, [190, 200, 90]); } },
	wheat_3: (P, r) => { P.fill([0, 0, 0], 0); for (const x of [1, 3, 5, 8, 11, 13]) { P.vline(x, 0, 15, [200, 180, 80]); P.rect(x - 1, 0, 1, 4, [230, 210, 120]); } },
	// a pumpkin's ribs: rounded ridges, lit on one side and in the groove on the other
	pumpkin_side: (P, r) => { for (let x = 0; x < 16; x++) { const n = 0.5 + 0.5 * Math.sin(x / 16 * Math.PI * 8); for (let y = 0; y < 16; y++) P.px(x, y, scl([224, 142, 36], 0.74 + n * 0.34 + r() * 0.05)); } },
	pumpkin_top: (P, r) => {
		for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
			const a = Math.atan2(y - 7.5, x - 7.5), n = 0.5 + 0.5 * Math.sin(a * 8);
			P.px(x, y, scl([224, 142, 36], 0.8 + n * 0.28 + r() * 0.05));
		}
		P.rect(6, 6, 4, 4, [122, 132, 52]); P.px(7, 7, [96, 108, 40]); P.px(8, 8, [96, 108, 40]);
	},
	pumpkin_face: (P, r) => { TILE_PAINTERS.pumpkin_side(P, r); P.rect(3, 4, 3, 3, [60, 35, 10]); P.rect(10, 4, 3, 3, [60, 35, 10]); for (let x = 4; x < 12; x++) P.px(x, 10 + (x % 2), [60, 35, 10]); P.rect(6, 8, 4, 2, [60, 35, 10]); },
	melon_side: (P, r) => { P.speck([108, 158, 42], 6); for (const x of [1, 4, 7, 10, 13]) P.vline(x, 0, 15, [144, 200, 72]); },
	melon_top: (P, r) => { P.speck([108, 158, 42], 6); P.blobs([144, 200, 72], 6, true); },
};
for (let i = 0; i < 16; i++) {
	// wool: a plain weave of two threads, light where they cross
	TILE_PAINTERS['wool_' + i] = ((idx) => (P, r) => {
		const c = WOOL_PALETTE[idx];
		for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
			const over = ((x >> 1) + (y >> 1)) % 2 === 0, thread = over ? y % 2 : x % 2;
			P.px(x, y, scl(c, (over ? 1.0 : 0.92) + (thread ? 0.05 : -0.02) + r() * 0.05 - 0.025));
		}
	})(i);
}
/** Obsidian: volcanic glass, near black with a violet sheen along slanting streaks. */
function obsidianPaint(P, rng) {
	P.fill([20, 17, 30]);
	P.mottle([14, 12, 22], [42, 32, 62], 4, 67, 0.3, 0.7);
	for (let i = 0; i < 4; i++) {
		let x = rng() * 16 | 0, y = rng() * 16 | 0;
		for (let k = 0; k < 5 + (rng() * 5 | 0); k++) { P.px(x & 15, y & 15, [82, 56, 126]); x++; if (k % 2) y--; }
	}
	for (let i = 0; i < 3; i++) P.px(rng() * 16 | 0, rng() * 16 | 0, [120, 90, 170]);
	P.relief(2, 68, 0.14);
}
/** A block of metal: brushed surface, a rim lit at the top and left and in shadow at the
    bottom and right. style 1 adds polished streaks, style 2 cut facets. */
function metalPaint(P, rng, base, style) {
	P.fill(base);
	if (style === 2) {
		// cut stone: triangular facets, some lighter, some darker
		for (let i = 0; i < 9; i++) {
			const x = rng() * 12 | 0, y = rng() * 12 | 0, s = 3 + (rng() * 3 | 0), k = rng() < 0.5 ? 0.86 : 1.1;
			for (let j = 0; j < s; j++) for (let i2 = 0; i2 <= j; i2++) P.px(x + i2, y + j, scl(base, k));
			P.px(x, y, scl(base, 1.3));
		}
	} else {
		for (let y = 0; y < 16; y++) {
			const k = 0.96 + rng() * (style === 1 ? 0.12 : 0.06);
			for (let x = 0; x < 16; x++) P.px(x, y, scl(base, k));
		}
		if (style === 1) for (let i = 0; i < 4; i++) { const y = 1 + (rng() * 14 | 0), x = rng() * 10 | 0; P.hline(y, x, x + 3 + (rng() * 4 | 0), scl(base, 1.14)); }
	}
	P.hline(0, 0, 15, scl(base, 0.7)); P.vline(0, 0, 15, scl(base, 0.7));
	P.hline(15, 0, 15, scl(base, 0.56)); P.vline(15, 0, 15, scl(base, 0.56));
	P.hline(1, 1, 15, scl(base, 1.14)); P.vline(1, 1, 15, scl(base, 1.1));
	P.hline(14, 0, 14, scl(base, 0.82)); P.vline(14, 0, 14, scl(base, 0.82));
}

/* ------------------------------------------------------------- deepslate & later tiles
   Appended after the original tiles, so every tile that existed keeps its index. */
const DEEP = [86, 86, 88], DEEP_D = [60, 60, 62], DEEP_L = [108, 108, 110];
const TUFF = [104, 104, 97];
function deepslatePaint(P, rng, top) {
	// deepslate: dark, hard rock. Its sides are striated, as if squeezed from below; its top is smoother
	P.fill(DEEP);
	P.mottle(DEEP_D, DEEP_L, 8, 71, 0.24, 0.76);
	P.speck(DEEP, 3);
	if (top) { P.relief(4, 72, 0.1); return; }
	for (let x = 0; x < 16; x++) {
		const n = tileNoise(x, 4, 1, 73) * 0.65 + tileNoise(x, 6, 2, 74) * 0.35;
		for (let y = 0; y < 16; y++) P.shade(x, y, 0.84 + n * 0.34);
	}
	for (let i = 0; i < 9; i++) {
		const x = rng() * 16 | 0, y0 = rng() * 9 | 0, h = 4 + (rng() * 7 | 0), c = rng() < 0.6 ? 0.76 : 1.2;
		for (let y = y0; y < Math.min(16, y0 + h); y++) P.shade(x, y, c);
	}
}
const deepOre = (c, n) => (P, r) => { deepslatePaint(P, r); oreBlobs(P, r, c, n); };

Object.assign(TILE_PAINTERS, {
	deepslate: (P, r) => deepslatePaint(P, r),
	deepslate_top: (P, r) => deepslatePaint(P, r, true),
	cobbled_deepslate: (P, r) => cobbleTile(P, r, [36, 36, 38], 56, 94),
	polished_deepslate: (P, r) => {
		P.speck([88, 88, 90], 3); P.border([66, 66, 68]);
		P.hline(1, 1, 14, [102, 102, 104]); P.vline(1, 1, 14, [102, 102, 104]);
		P.hline(14, 1, 14, [76, 76, 78]); P.vline(14, 1, 14, [76, 76, 78]);
	},
	deepslate_bricks: (P, r) => stoneBricksPaint(P, r, false, { mortar: [48, 48, 50], brick: [88, 88, 90], hi: [102, 102, 104], lo: [70, 70, 72], crack: [60, 60, 62] }),
	deepslate_tiles: (P, r) => {
		P.fill([50, 50, 52]);
		for (let row = 0; row < 4; row++) {
			const y = row * 4, off = (row % 2) * 2;
			for (let cell = 0; cell < 4; cell++) {
				const x0 = cell * 4 + off, g = 84 + (r() * 10 | 0);
				for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) {
					const xx = (x0 + i) % 16;
					if (i === 3) continue;   // mortar joint
					P.px(xx, y + j, [g + (j === 0 ? 12 : 0), g + (j === 0 ? 12 : 0), g + (j === 0 ? 14 : 2)]);
				}
			}
		}
	},
	chiseled_deepslate: (P, r) => {
		deepslatePaint(P, r); P.border(DEEP_L);
		P.rect(2, 2, 12, 1, DEEP_D); P.rect(2, 13, 12, 1, DEEP_D); P.rect(2, 2, 1, 12, DEEP_D); P.rect(13, 2, 1, 12, DEEP_D);
		P.rect(5, 4, 6, 8, DEEP_L); P.rect(6, 6, 4, 4, DEEP_D);
	},
	reinforced_deepslate: (P, r) => {
		P.speck([62, 62, 66], 3); P.border([104, 104, 108]); P.rect(2, 2, 12, 12, [44, 44, 48]);
		P.rect(4, 4, 8, 8, [62, 62, 66]);
		for (const [x, y] of [[2, 2], [12, 2], [2, 12], [12, 12]]) { P.px(x, y, [140, 140, 144]); P.px(x + 1, y, [104, 104, 108]); P.px(x, y + 1, [104, 104, 108]); }
	},
	tuff: (P, r) => {
		// volcanic tuff: packed ash, mottled, flecked with pale crystals
		P.fill(TUFF);
		P.mottle([86, 86, 80], [118, 118, 110], 4, 75, 0.26, 0.74);
		P.speck(TUFF, 6);
		for (let i = 0; i < 11; i++) P.px(r() * 16 | 0, r() * 16 | 0, [140, 140, 132]);
		for (let i = 0; i < 6; i++) P.px(r() * 16 | 0, r() * 16 | 0, [72, 72, 68]);
	},
	polished_tuff: (P, r) => { P.speck([110, 110, 103], 3); P.border([92, 92, 86]); P.hline(1, 1, 14, [122, 122, 115]); },
	tuff_bricks: (P, r) => stoneBricksPaint(P, r, false, { mortar: [84, 84, 78], brick: [114, 114, 106], hi: [126, 126, 118], lo: [94, 94, 88], crack: [80, 80, 74] }),
	stonebricks_mossy: (P, r) => {
		stoneBricksPaint(P, r, false);
		for (let i = 0; i < 16; i++) {
			const x = r() * 15 | 0, y = r() * 15 | 0;
			P.px(x, y, [88, 124, 62]); P.px(x + 1, y, [70, 104, 52]); if (r() < 0.5) P.px(x, y + 1, [70, 104, 52]);
		}
	},
	deepslate_coal_ore: deepOre([35, 35, 35], 5),
	deepslate_copper_ore: deepOre(COPPER, 5),
	deepslate_iron_ore: deepOre([216, 175, 147], 5),
	deepslate_gold_ore: deepOre([252, 222, 112], 5),
	deepslate_lapis_ore: deepOre([38, 85, 204], 5),
	deepslate_redstone_ore: deepOre([255, 60, 50], 5),
	deepslate_diamond_ore: deepOre([93, 236, 245], 4),
	deepslate_emerald_ore: deepOre([23, 217, 111], 3),
	cut_sandstone: (P, r) => {
		P.speck([216, 203, 155], 4);
		const d = [188, 174, 126];
		P.vline(0, 0, 15, d); P.vline(8, 0, 15, d); P.hline(0, 0, 15, d); P.hline(8, 0, 15, d);
		P.hline(1, 1, 7, [230, 218, 172]); P.hline(9, 9, 15, [230, 218, 172]);
	},
	chiseled_sandstone: (P, r) => {
		P.speck([216, 203, 155], 4); P.border([190, 176, 128]);
		P.rect(2, 2, 12, 1, [232, 220, 174]); P.rect(2, 2, 1, 12, [232, 220, 174]);
		P.rect(3, 13, 11, 1, [198, 184, 136]); P.rect(13, 3, 1, 11, [198, 184, 136]);
		// a worn guardian face, the way the old builders signed their work
		P.rect(4, 5, 2, 2, [186, 172, 124]); P.rect(10, 5, 2, 2, [186, 172, 124]);
		P.rect(6, 9, 4, 3, [186, 172, 124]); P.px(7, 9, [216, 203, 155]); P.px(8, 9, [216, 203, 155]);
	},
	smooth_sandstone: (P, r) => { P.speck([222, 209, 160], 3); P.hline(0, 0, 15, [204, 191, 143]); P.hline(15, 0, 15, [204, 191, 143]); P.hline(1, 0, 15, [232, 220, 174]); },
	orange_terracotta: (P, r) => P.speck([161, 83, 37], 6),
	blue_terracotta: (P, r) => P.speck([74, 59, 91], 6),
	netherrack: (P, r) => { P.speck([98, 40, 40], 10); P.blobs([66, 22, 24], 7, true); P.blobs([128, 58, 54], 4, false); },
	magma: (P, r) => {
		P.speck([58, 25, 12], 6);
		for (let i = 0; i < 6; i++) {
			let x = r() * 16 | 0, y = r() * 16 | 0;
			const len = 4 + (r() * 5 | 0);
			for (let k = 0; k < len; k++) {
				P.px(x & 15, y & 15, [246, 118, 20]);
				if (k % 2 === 0) P.px((x + 1) & 15, y & 15, [252, 200, 70]);
				x += r() < 0.6 ? 1 : 0; y += r() < 0.5 ? 1 : (r() < 0.3 ? -1 : 0);
			}
		}
	},
	crying_obsidian: (P, r) => {
		P.speck([18, 16, 28], 5); P.blobs([70, 45, 110], 4, true); P.blobs([45, 30, 75], 3, false);
		for (let i = 0; i < 5; i++) {
			const x = r() * 16 | 0, y0 = r() * 8 | 0, len = 3 + (r() * 6 | 0);
			P.vline(x, y0, Math.min(15, y0 + len), [150, 86, 220]);
			P.px(x, Math.min(15, y0 + len), [208, 154, 255]);
		}
	},
	lava: (P, r) => {
		P.speck([236, 104, 18], 10);
		P.blobs([252, 196, 64], 7, true); P.blobs([250, 150, 30], 6, true); P.blobs([196, 56, 10], 5, true); P.blobs([255, 232, 130], 3, false);
	},
	pressure_plate: (P, r) => { P.speck([128, 128, 128], 5); P.border([92, 92, 92]); P.rect(2, 2, 12, 1, [146, 146, 146]); P.rect(2, 2, 1, 12, [146, 146, 146]); P.rect(2, 13, 12, 1, [108, 108, 108]); P.rect(13, 2, 1, 12, [108, 108, 108]); },
	white_carpet: (P, r) => { P.speck([234, 236, 236], 5); P.blobs([214, 216, 216], 6, true); P.blobs([248, 250, 250], 4, false); },
	// every part of this tile is metal: the bar boxes sample whatever piece of it they cover
	iron_bars: (P, r) => { P.speck([146, 146, 152], 4); P.vline(0, 0, 15, [186, 186, 192]); P.vline(15, 0, 15, [112, 112, 118]); },
	cobweb: (P, r) => {
		P.fill([0, 0, 0], 0);
		const a = [238, 238, 240], b = [206, 206, 212];
		for (let k = 0; k < 16; k++) { P.px(k, k, a); P.px(15 - k, k, b); }
		for (let ring = 3; ring <= 7; ring += 4) for (let x = 0; x < 16; x++) for (let y = 0; y < 16; y++) {
			const d = Math.abs(x - 7.5) + Math.abs(y - 7.5);
			if (Math.abs(d - ring) < 0.6) P.px(x, y, ring === 3 ? b : a);
		}
		for (const [x, y0, y1] of [[2, 0, 2], [13, 0, 3], [3, 12, 15], [12, 13, 15]]) P.vline(x, y0, y1, b);
	},
	end_frame_side: (P, r) => { P.speck([219, 223, 165], 5); P.rect(0, 11, 16, 5, [88, 88, 92]); P.hline(11, 0, 15, [60, 60, 64]); P.hline(12, 0, 15, [108, 108, 112]); },
	end_frame_top: (P, r) => { P.speck([219, 223, 165], 4); P.border([196, 200, 150]); P.rect(5, 5, 6, 6, [40, 96, 66]); P.rect(6, 6, 4, 4, [24, 64, 44]); },
	end_frame_eye_top: (P, r) => { P.speck([219, 223, 165], 4); P.border([196, 200, 150]); P.rect(5, 5, 6, 6, [20, 60, 40]); P.rect(6, 7, 4, 2, [196, 240, 170]); P.px(7, 7, [16, 36, 28]); P.px(8, 7, [16, 36, 28]); },
	end_frame_bottom: (P, r) => { P.speck([100, 100, 104], 5); P.border([78, 78, 82]); },
	end_portal: (P, r) => {
		P.fill([8, 7, 16]);
		const cols = [[80, 220, 200], [160, 110, 230], [240, 236, 220], [90, 200, 120], [230, 160, 200]];
		for (let i = 0; i < 46; i++) P.px(r() * 16 | 0, r() * 16 | 0, cols[r() * cols.length | 0]);
	},
});

/* ------------------------------------------------------------- build atlas */
const TileIndex = {};      // name -> index
const TileAvg = {};        // name -> [r,g,b] average (for particles)
let atlasCanvas = null, atlasTexture = null;
const iconCache = {};      // icon canvas cache by item id
const iconTextures = {};   // THREE textures by item id

function buildAtlas() {
	atlasCanvas = document.createElement('canvas');
	atlasCanvas.width = ATLAS_PX; atlasCanvas.height = ATLAS_PX;
	const actx = atlasCanvas.getContext('2d');
	const names = Object.keys(TILE_PAINTERS);
	let idx = 0;
	for (const name of names) {
		if (idx >= ATLAS_TILES * ATLAS_TILES) { console.warn('atlas overflow at', name); break; }
		const rng = mulberry32(0x9E37 + idx * 131);
		const P = mkPainter(rng);
		TILE_PAINTERS[name](P, rng);
		const cv = P.done();
		const cx = (idx % ATLAS_TILES) * TILE, cy = Math.floor(idx / ATLAS_TILES) * TILE;
		actx.drawImage(cv, cx, cy);
		TileIndex[name] = idx;
		// average color
		const d = cv.getContext('2d').getImageData(0, 0, TILE, TILE).data;
		let r = 0, g = 0, b = 0, n = 0;
		for (let i = 0; i < d.length; i += 4) { if (d[i + 3] > 60) { r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; } }
		TileAvg[name] = n ? [r / n | 0, g / n | 0, b / n | 0] : [128, 128, 128];
		idx++;
	}
	atlasTexture = new THREE.CanvasTexture(atlasCanvas);
	atlasTexture.magFilter = THREE.NearestFilter;
	atlasTexture.minFilter = THREE.NearestFilter;
	atlasTexture.generateMipmaps = false;
	return atlasCanvas;
}

/** UV rect of a tile, inset half a pixel to avoid bleeding. */
function tileUV(idx) {
	const cx = idx % ATLAS_TILES, cy = Math.floor(idx / ATLAS_TILES);
	const u0 = (cx * TILE + 0.35) / ATLAS_PX;
	const u1 = ((cx + 1) * TILE - 0.35) / ATLAS_PX;
	const v1 = 1 - (cy * TILE + 0.35) / ATLAS_PX;     // top of tile art
	const v0 = 1 - ((cy + 1) * TILE - 0.35) / ATLAS_PX; // bottom
	return { u0, v0, u1, v1 };
}
const tileUVByName = (name) => tileUV(TileIndex[name] || 0);

/* ------------------------------------------------------------- item icons */
/** Paint a 16x16 icon with fn(P, rng). Returns canvas. */
function makeIcon(fn, seed) {
	const rng = mulberry32(seed || (Math.random() * 1e9) | 0);
	const P = mkPainter(rng);
	fn(P, rng);
	return P.done();
}
function iconCanvas(itemId, fn) {
	if (!iconCache[itemId]) {
		const rng = mulberry32(0x51D5 + hashStr(itemId));
		const P = mkPainter(rng);
		fn(P, rng);
		iconCache[itemId] = P.done();
	}
	return iconCache[itemId];
}
function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function iconDataURL(itemId, fn) { return iconCanvas(itemId, fn).toDataURL(); }
function iconTexture(itemId, fn) {
	if (!iconTextures[itemId]) {
		const t = new THREE.CanvasTexture(iconCanvas(itemId, fn));
		t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter; t.generateMipmaps = false;
		iconTextures[itemId] = t;
	}
	return iconTextures[itemId];
}
/** Average color of an icon canvas (for particles / tinting). */
function iconAvgColor(cv) {
	const d = cv.getContext('2d').getImageData(0, 0, TILE, TILE).data;
	let r = 0, g = 0, b = 0, n = 0;
	for (let i = 0; i < d.length; i += 4) { if (d[i + 3] > 60) { r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; } }
	return n ? [r / n | 0, g / n | 0, b / n | 0] : [128, 128, 128];
}

/* ------------------------------------------------------------- crack stages */
const N_CRACKS = 8;
const crackTextures = [];
function buildCracks() {
	for (let s = 0; s < N_CRACKS; s++) {
		const rng = mulberry32(0xC4ac + s * 7);
		const cv = document.createElement('canvas');
		cv.width = TILE; cv.height = TILE;
		const ctx = cv.getContext('2d');
		ctx.clearRect(0, 0, TILE, TILE);
		const lines = 2 + s * 2;
		ctx.strokeStyle = 'rgba(0,0,0,0.75)';
		ctx.lineWidth = 1;
		for (let i = 0; i < lines; i++) {
			ctx.beginPath();
			let x = rng() * 16, y = rng() * 16;
			ctx.moveTo(x, y);
			for (let k = 0; k < 3; k++) { x += rng() * 8 - 4; y += rng() * 8 - 4; ctx.lineTo(x, y); }
			ctx.stroke();
		}
		const t = new THREE.CanvasTexture(cv);
		t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter; t.generateMipmaps = false;
		crackTextures.push(t);
	}
	return crackTextures;
}

/* ------------------------------------------------------------- sky textures */
function makeCloudTexture() {
	const N = 64;
	const cv = document.createElement('canvas');
	cv.width = N; cv.height = N;
	const ctx = cv.getContext('2d');
	const img = ctx.createImageData(N, N);
	for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
		const n = fbm2(x / 9, y / 9, 777, 3) * 0.7 + noise2(x / 22, y / 22, 991) * 0.3;
		const on = n > 0.56;
		const i = (y * N + x) * 4;
		img.data[i] = 255; img.data[i + 1] = 255; img.data[i + 2] = 255;
		img.data[i + 3] = on ? 190 : 0;
	}
	ctx.putImageData(img, 0, 0);
	const t = new THREE.CanvasTexture(cv);
	t.wrapS = t.wrapT = THREE.RepeatWrapping;
	t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter;
	t.repeat.set(6, 6);
	return t;
}
function makeSunTexture() {
	const cv = document.createElement('canvas'); cv.width = 32; cv.height = 32;
	const ctx = cv.getContext('2d');
	ctx.fillStyle = '#fdf4c9'; ctx.fillRect(4, 4, 24, 24);
	ctx.fillStyle = '#f9e8a0'; ctx.fillRect(6, 6, 20, 20);
	ctx.fillStyle = '#ffffff'; ctx.fillRect(10, 10, 12, 12);
	const t = new THREE.CanvasTexture(cv);
	t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter;
	return t;
}
function makeMoonTexture() {
	const cv = document.createElement('canvas'); cv.width = 32; cv.height = 32;
	const ctx = cv.getContext('2d');
	ctx.fillStyle = '#e8e8dc'; ctx.fillRect(6, 6, 20, 20);
	ctx.fillStyle = '#cfcfc2'; ctx.fillRect(8, 8, 16, 16);
	ctx.fillStyle = '#b8b8ab';
	ctx.fillRect(10, 10, 4, 4); ctx.fillRect(18, 14, 5, 5); ctx.fillRect(12, 19, 3, 3);
	const t = new THREE.CanvasTexture(cv);
	t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter;
	return t;
}
