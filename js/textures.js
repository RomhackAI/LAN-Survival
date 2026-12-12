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
		/** Set the opacity of every pixel (semi-transparent tiles: water, ice). */
		alpha(a) { const v = Math.round(a * 255); for (let i = 3; i < d.length; i += 4) d[i] = v; },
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

/* ------------------------------------------------------------- crafted-tile kit
   One light for the whole atlas, from the upper left: whatever stands up is lit along its top
   and left and shaded along its bottom and right, whatever is hollow the other way round. Noise
   lives on the tile's torus (txNoise wraps at every lattice size), so a tile laid next to itself
   carries its pattern across; and the detail is clustered rather than scattered, because at a
   distance the atlas is mip-mapped down towards a tile's average and single-pixel speckle only
   turns to mud. */
const txClamp = (v, a, b) => v < a ? a : v > b ? b : v;
const txWrap = (v) => ((v % 16) + 16) % 16;
function txHash(i, j, n, seed) {
	i = ((i % n) + n) % n; j = ((j % n) + n) % n;
	let v = Math.imul(i + 1, 374761393) ^ Math.imul(j + 1, 668265263) ^ Math.imul(seed | 0, 1274126177);
	v = Math.imul(v ^ (v >>> 13), 1103515245);
	return ((v ^ (v >>> 16)) >>> 0) / 4294967296;
}
/** Value noise over the tile, seamless in both directions: `n` lattice cells across. */
function txNoise(x, y, n, seed) {
	const fx = x * n / 16, fy = y * n / 16, x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
	const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
	const a = txHash(x0, y0, n, seed), b = txHash(x0 + 1, y0, n, seed), c = txHash(x0, y0 + 1, n, seed), e = txHash(x0 + 1, y0 + 1, n, seed);
	return a + (b - a) * sx + (c - a) * sy + (a - b - c + e) * sx * sy;
}
/** Two or more octaves of it, 0..1. */
function txFbm(x, y, n, seed, oct) {
	let s = 0, a = 1, t = 0;
	for (let i = 0; i < (oct || 2); i++) { s += a * txNoise(x, y, n, seed + i * 7919); t += a; a *= 0.55; n *= 2; }
	return s / t;
}
/** A value's place in a ramp of `steps` tones: 0..steps-1. */
const txLevel = (v, steps) => Math.min(steps - 1, Math.max(0, v * steps)) | 0;
/** Fill the tile from a seamless field fn(x, y) -> 0..1 in the tones of `ramp` (dark to light).
    `cut` are the values where one tone gives way to the next (evenly spaced by default). `soft`
    dithers the edge of every patch into the next tone instead of leaving it hard; `rim` > 0 lights
    the upper-left edge of every step and shades the ground below it (a lone fourth number is
    taken for it). Returns the levels. */
function txBlotch(P, fn, ramp, cut, soft, rim) {
	if (typeof cut === 'number') { rim = cut; cut = null; }
	const h = new Int8Array(256);
	for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
		const v = fn(x, y);
		let l = 0;
		while (l < ramp.length - 1 && v >= (cut ? cut[l] : (l + 1) / ramp.length)) l++;
		h[y * 16 + x] = l;
	}
	const at = (x, y) => h[((y & 15) << 4) + (x & 15)];
	for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
		let l = at(x, y), k = 1;
		if (soft && ((x + y) & 1) && (at(x - 1, y) < l || at(x, y - 1) < l || at(x + 1, y) < l || at(x, y + 1) < l)) l--;
		if (rim) k = 1 + rim * (Math.max(0, l - at(x - 1, y)) + Math.max(0, l - at(x, y - 1)) - Math.max(0, at(x - 1, y) - l) - Math.max(0, at(x, y - 1) - l));
		P.px(x, y, scl(ramp[l], k));
	}
	return h;
}
/** Even rock: `base` shaded by slow seamless patches (never more than `amt` either way) and the
    finest grain. Calm at any distance, and it never repeats a recognisable shape from block to
    block. `seed` picks the patches, `n` their lattice. */
function txRock(P, base, seed, amt, n) {
	for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
		const lv = txLevel(txFbm(x, y, n || 2, seed, 3), 6);
		P.px(x, y, scl(base, 1 - amt + lv * amt * 0.4 + (txHash(x, y, 16, seed + 1) - 0.5) * 0.022));
	}
}
/** Fine grain without a pattern: every pixel darker or lighter by up to `amt`. */
function txGrain(P, amt, seed) {
	for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) P.shade(x, y, 1 + (txHash(x, y, 16, seed || 91) - 0.5) * 2 * amt);
}
/** Light a height field from the upper left: a pixel above its upper-left neighbours is lit, one
    below them shaded. `col` holds r,g,b per pixel. */
function txShade(P, col, h, amt) {
	const at = (x, y) => h[txWrap(y) * 16 + txWrap(x)];
	for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
		const v = at(x, y);
		const k = txClamp(1 + amt * ((v - at(x - 1, y)) + (v - at(x, y - 1)) + Math.min(0, at(x + 1, y) - v) + Math.min(0, at(x, y + 1) - v)), 0.45, 1.7);
		P.px(x, y, [col[(y * 16 + x) * 3] * k, col[(y * 16 + x) * 3 + 1] * k, col[(y * 16 + x) * 3 + 2] * k]);
	}
}
/** Voronoi cells over the torus: n seeds, moved once towards the centre of their own cell so the
    cells come out even; `ax` > 1 squeezes them sideways (tall plates). Returns { cell, edge, n }:
    the nearest seed per pixel and half its distance to the next cell (0 on a border). */
function txCells(rng, n, ax) {
	let pts = [];
	for (let i = 0; i < n; i++) pts.push([rng() * 16, rng() * 16]);
	const cell = new Int16Array(256), edge = new Float32Array(256), wd = (a, b) => { const q = Math.abs(a - b) % 16; return q > 8 ? 16 - q : q; };
	for (let pass = 0; pass < 3; pass++) {
		const sx = new Float32Array(pts.length), sy = new Float32Array(pts.length), cnt = new Float32Array(pts.length);
		for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
			let d1 = 99, d2 = 99, q0 = 0;
			for (let q = 0; q < pts.length; q++) {
				const dx = wd(x, pts[q][0]) * (ax || 1), dy = wd(y, pts[q][1]), dd = dx * dx + dy * dy;
				if (dd < d1) { d2 = d1; d1 = dd; q0 = q; } else if (dd < d2) d2 = dd;
			}
			cell[y * 16 + x] = q0; edge[y * 16 + x] = (Math.sqrt(d2) - Math.sqrt(d1)) / 2;
			sx[q0] += x - pts[q0][0] - 16 * Math.round((x - pts[q0][0]) / 16); sy[q0] += y - pts[q0][1] - 16 * Math.round((y - pts[q0][1]) / 16); cnt[q0]++;
		}
		if (pass === 0) pts = pts.filter((q, i) => cnt[i]);           // a seed without a cell of its own is dropped
		else if (pass === 1) pts = pts.map((q, i) => [txWrap(q[0] + sx[i] / cnt[i] * 0.8), txWrap(q[1] + sy[i] / cnt[i] * 0.8)]);   // the rest move to its centre
	}
	return { cell, edge, n: pts.length };
}
/** String art: 16 rows of up to 16 characters. '.' leaves the pixel alone, ' ' clears it to
    transparent, anything else is a key into `pal` ([r, g, b] or [r, g, b, a]). Drawn with the
    rows running left to right and top to bottom, as it will be read. */
function txStamp(P, rows, pal) {
	for (let y = 0; y < rows.length; y++) for (let x = 0; x < rows[y].length; x++) {
		const ch = rows[y][x];
		if (ch === '.') continue;
		const c = pal[ch];
		if (ch === ' ' || !c) P.px(x, y, [0, 0, 0], 0);
		else P.px(x, y, c, c.length > 3 ? c[3] / 255 : undefined);
	}
}
/** A line that wraps round the tile. */
function txLine(P, x0, y0, x1, y1, c) {
	const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
	for (let i = 0; i <= steps; i++) P.px(txWrap(Math.round(x0 + (x1 - x0) * i / steps)) | 0, txWrap(Math.round(y0 + (y1 - y0) * i / steps)) | 0, c);
}

/* ------------------------------------------------------------- tile painters */
const GRASS = [104, 186, 88], DIRT = [137, 100, 68], STONE = [132, 134, 139], SAND = [225, 212, 168], SNOWC = [243, 246, 252];
const WOOD = [172, 136, 84], DARKWOOD = [106, 84, 52], PINEB = [78, 58, 36];
const LEAFO = [74, 148, 42], LEAFP = [56, 108, 62];
const WOOL_PALETTE = [
	[233, 236, 236], [240, 118, 19], [189, 68, 179], [58, 175, 217], [248, 198, 39], [112, 185, 25],
	[237, 141, 172], [62, 68, 71], [142, 142, 134], [21, 137, 145], [121, 42, 172], [53, 57, 157],
	[114, 71, 40], [86, 110, 27], [161, 39, 35], [20, 21, 25]
];
const IRONC = [214, 216, 222], GOLDC = [250, 216, 76], DIAC = [104, 226, 230], EMER = [52, 212, 116], LAPIS = [44, 90, 214], COPPER = [216, 124, 78];

/* Tone ramps (dark ... light) of the natural blocks. Grass is a roughly neutral green: the mesher
   tints it (and the leaves) per biome. */
const TXC = {
	grass: [[74, 144, 64], [85, 158, 72], [95, 172, 82]], grassTip: [138, 206, 98], grassFoot: [52, 114, 46],
	sand: [[206, 192, 146], [219, 205, 160], [229, 216, 172]],
	snow: [[224, 232, 246], [238, 243, 251], [248, 250, 254]],
};

/** A small stone lying in earth: lit on its upper left, in its own shadow below. */
function txPebble(P, x, y, w, c) {
	for (let j = 0; j < 2; j++) for (let i = 0; i < w; i++) P.px(txWrap(x + i) | 0, txWrap(y + j) | 0, scl(c, 1.2 - i * 0.22 - j * 0.26));
}
/** Moss creeping over what is already painted: patches cut from seamless noise, lit along the
    edge where they climb over a rise. */
function txMoss(P, seed, thr, dark, mid, light) {
	const on = (x, y) => txFbm(txWrap(x), txWrap(y), 4, seed, 2) * 0.7 + txNoise(txWrap(x), txWrap(y), 8, seed + 5) * 0.3 > thr;
	for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
		if (!on(x, y)) continue;
		P.px(x, y, !on(x - 1, y) || !on(x, y - 1) ? light : on(x, y - 1) && on(x - 1, y) && on(x + 1, y) && on(x, y + 1) ? mid : dark);
	}
}
/** Wind ripples: `k` crests running across the tile at a gentle slope (so the tile wraps): the
    slope above a crest is lit, the one below it shaded. */
function txRipple(P, seed, k, lit, shade, gaps) {
	for (let x = 0; x < 16; x++) for (let c = 0; c < k; c++) {
		const y = txWrap(Math.round(c * 16 / k + x * k / 16 + Math.sin(x / 16 * Math.PI * 2 + seed) * 1.1 + Math.sin(x / 16 * Math.PI * 4 + seed * 2.7) * 0.5)) | 0;
		if (!gaps || txHash(x, y, 16, seed) > 0.22) P.px(x, y, shade);
		P.px(x, txWrap(y - 1) | 0, lit);
	}
}
/** Stones packed in a bed. Voronoi cells (narrowed sideways when `ax` > 1), each its own tone
    between `lo` and `hi`, coloured by `hue` (grey unless given), rounded along its rim and lit
    from the upper left. A one-pixel joint runs along every border between two cells (a share
    `joint` of them; `gap` widens them), showing the bed colour. `tint` shifts whole stones. */
function stonePack(P, rng, o) {
	const C = txCells(rng, o.n, o.ax), col = new Float32Array(768), h = new Float32Array(256), tone = [], off = [], hue = o.hue || ((k) => [k, k, k]), joint = new Uint8Array(256);
	for (let i = 0; i < C.n; i++) { tone.push(o.lo + rng() * (o.hi - o.lo)); off.push(o.tint ? o.tint[rng() * o.tint.length | 0] : [0, 0, 0]); }
	for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) for (const [dx, dy] of [[1, 0], [0, 1]]) {
		const i = y * 16 + x, j = ((y + dy) & 15) * 16 + ((x + dx) & 15);
		if (C.cell[i] !== C.cell[j] && txHash(i, j, 251, 3) < (o.joint === undefined ? 1 : o.joint)) joint[C.edge[i] < C.edge[j] ? i : j] = 1;
	}
	for (let i = 0; i < 256; i++) {
		const q = C.cell[i], c = joint[i] || C.edge[i] < o.gap ? o.bed : hue(tone[q] * (0.96 + txHash(i & 15, i >> 4, 16, 7) * 0.08));
		col[i * 3] = c[0] + off[q][0]; col[i * 3 + 1] = c[1] + off[q][1]; col[i * 3 + 2] = c[2] + off[q][2];
		h[i] = joint[i] ? 0 : Math.max(0, Math.min(C.edge[i], o.rim)) / o.rim;
	}
	txShade(P, col, h, o.amt || 0.17);
	return C;
}

function stonePaint(P, rng) {
	// calm rock: even grey over slow patches and one seam of strata that runs right across the block,
	// so that a wall carries it on from block to block instead of repeating a mark; nothing else to catch
	txRock(P, STONE, 11, 0.075);
	const y0 = 2 + (rng() * 12 | 0), ph = rng() * 6, amp = 1 + rng();
	for (let x = 0; x < 16; x++) {                           // the seam: a faint dark line with a lit line under it
		const y = txWrap(y0 + Math.round(Math.sin(x / 16 * Math.PI * 2 + ph) * amp)) | 0;
		P.shade(x, y, 0.9); P.shade(x, txWrap(y + 1) | 0, 1.05);
	}
}
/** Mineral in rock. Each mineral has a habit of its own - small stamps in its own colours
    (d dark, m mid, l lit, w sparkle, r rust, g verdigris) - scattered so that no two lie within
    `gap` pixels of each other. */
const ORE_HABIT = {
	coal: { n: 7, gap: 3.6, pal: { d: [22, 22, 26], m: [50, 50, 56], l: [88, 90, 98], w: [146, 150, 160] }, st: [['mm.', 'mdd', 'd..'], ['mmd', 'dd.', '.d.'], ['.mm', 'ddm', '.d.'], ['md', 'dm', 'md']] },
	iron: { n: 6, gap: 4, pal: { d: [150, 104, 80], m: [204, 164, 136], l: [232, 200, 172], w: [246, 228, 208], r: [170, 98, 62] }, st: [['.ll', 'lmr', 'dd.'], ['ll.', 'mmd', '.dr'], ['lmd', 'ddr'], ['.lw', 'lmd', '.dd']] },
	copper: { n: 6, gap: 4, pal: { d: [150, 70, 40], m: [216, 124, 78], l: [244, 168, 108], w: [255, 214, 164], g: [84, 176, 150] }, st: [['.ll', 'lmg', 'ddg'], ['lm.', 'dmg', 'dg.'], ['lwm', 'dmg', 'dg.']] },
	gold: { n: 7, gap: 3.6, pal: { d: [176, 120, 26], m: [240, 190, 52], l: [252, 226, 104], w: [255, 248, 196] }, st: [['.w.', 'lml', 'dd.'], ['wl', 'md'], ['lm', 'dm', 'd.']] },
	redstone: { n: 6, gap: 4, pal: { d: [104, 10, 10], m: [190, 24, 20], l: [236, 54, 40], w: [255, 120, 100] }, st: [['d.d', '.w.', 'd.d'], ['.l.', 'dmd', '.l.'], ['d.', '.w', 'd.']] },
	lapis: { n: 9, gap: 3.2, pal: { d: [22, 44, 140], m: [46, 86, 206], l: [92, 134, 240], w: [176, 204, 255] }, st: [['lm', 'dd'], ['l.', 'dm', 'd.'], ['.w', 'lm'], ['ml', 'd.']] },
	diamond: { n: 5, gap: 5, pal: { d: [46, 150, 168], m: [92, 214, 226], l: [164, 244, 248], w: [255, 255, 255] }, st: [['..w..', '.wll.', '.lmd.', '..d..'], ['.wl.', 'wlmd', '.md.', '..d.']] },
	emerald: { n: 5, gap: 5, pal: { d: [16, 128, 62], m: [44, 196, 100], l: [120, 236, 150], w: [208, 255, 220] }, st: [['.ll.', 'lwmd', 'lmdd', '.dd.'], ['lwl', 'mmd', '.d.']] },
};
function oreBlobs(P, rng, kind) {
	const H = ORE_HABIT[kind], put = [];
	for (let tries = 0; tries < 300 && put.length < H.n; tries++) {   // scattered, but never bunched
		const x = rng() * 16, y = rng() * 16;
		if (put.some(([px, py]) => wrapDist(px, x) < H.gap && wrapDist(py, y) < H.gap)) continue;
		put.push([x, y]);
		const st = H.st[rng() * H.st.length | 0];
		for (let j = 0; j < st.length; j++) for (let i = 0; i < st[j].length; i++) if (st[j][i] !== '.') P.px(txWrap(Math.round(x + i)) | 0, txWrap(Math.round(y + j)) | 0, H.pal[st[j][i]]);
	}
}
function orePaint(P, rng, kind, rock) {
	(rock || stonePaint)(P, rng);
	oreBlobs(P, rng, kind);
}
/** Cobbled stones in a bed of mortar: `g0..g1` is the brightness range of the stones. */
function cobbleTile(P, rng, mortar, g0, g1) { stonePack(P, rng, { n: 7 + (rng() * 2 | 0), lo: g0, hi: g1, bed: mortar, gap: 0, rim: 2.0, amt: 0.25 }); }
/** A brick of stone or ceramic: lit along its top and left, dark along its bottom and right. */
function brickFace(P, rng, x, y, w, h, c) {
	for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) P.px(txWrap(x + i) | 0, y + j, scl(c, 0.96 + txHash(x + i, y + j, 16, 21) * 0.08));
	P.hline(y, x, x + w - 1, scl(c, 1.15)); P.vline(txWrap(x) | 0, y, y + h - 1, scl(c, 1.07));
	P.hline(y + h - 1, x, x + w - 1, scl(c, 0.76)); P.vline(txWrap(x + w - 1) | 0, y, y + h - 1, scl(c, 0.83));
}
const STONE_BRICK_PAL = { mortar: [100, 102, 106], brick: [138, 140, 144], hi: [172, 174, 178], lo: [96, 98, 102], crack: [78, 80, 84] };
/** Stone bricks: four 7x7 bricks in a 16x16 course, bevelled, in a mortar joint that is darker
    along the beds (it lies in the bricks' shadow). `cracked`: a fracture through two of them. */
function stoneBricksPaint(P, rng, cracked, pal) {
	pal = pal || STONE_BRICK_PAL;
	P.fill(pal.mortar);
	txGrain(P, 0.03, 5);
	for (let row = 0; row < 2; row++) for (let b = 0; b < 2; b++) {
		const x = ((row % 2) * 8 + b * 8) % 16, y = row * 8;
		brickFace(P, rng, x, y, 7, 7, scl(pal.brick, 0.95 + rng() * 0.1));
		P.hline(y + 7, x, x + 6, scl(pal.mortar, 0.82));                            // the bed under the brick
	}
	if (cracked) {
		let cx = 3;
		for (let cy = 1; cy < 8; cy++) { P.px(cx, cy, pal.crack); if (rng() < 0.3) cx++; }
		cx = 12;
		for (let cy = 8; cy < 15; cy++) { P.px(cx, cy, pal.crack); if (rng() < 0.4) cx += rng() < 0.5 ? 1 : -1; }
		P.px(4, 4, scl(pal.hi, 1.05)); P.px(11, 11, scl(pal.hi, 1.05));
	}
}
/** Planks four pixels high: each its own tone with wandering grain, a lit top edge and a dark gap
    underneath, and now and then a butt joint, a nail pair or a knot. */
function planksPaint(P, rng, base) {
	base = base || WOOD;
	for (let row = 0; row < 4; row++) {
		const y = row * 4, b = scl(base, 0.93 + rng() * 0.14);
		for (let x = 0; x < 16; x++) for (let j = 0; j < 4; j++) P.px(x, y + j, scl(b, 0.96 + txHash(x, y + j, 16, 23) * 0.08));
		for (const g of [1, 2]) {
			let gy = y + g;
			for (let x = 0; x < 16; x++) {
				if (txHash(x, y + g, 16, 24) < 0.72) P.px(x, gy, scl(b, 0.86));
				if (txHash(x, y + g, 16, 25) < 0.18) gy = Math.max(y + 1, Math.min(y + 2, gy + (txHash(x, y, 16, 26) < 0.5 ? 1 : -1)));
			}
		}
		P.hline(y, 0, 15, scl(b, 1.12));
		P.hline(y + 3, 0, 15, scl(b, 0.6));
		if (rng() < 0.7) {                                     // butt joint with its nails
			const jx = 2 + (rng() * 12 | 0);
			for (let j = 0; j < 3; j++) P.px(jx, y + j, scl(b, 0.66));
			P.px(txWrap(jx + 1) | 0, y + 1, scl(b, 1.1));
			const side = rng() < 0.5 ? -1 : 2, nx = txWrap(jx + side) | 0;
			P.px(nx, y + 1, [70, 54, 38]); P.px(txWrap(nx + 5) | 0, y + 2, [70, 54, 38]);
		} else if (rng() < 0.45) {                             // a knot
			const kx = 3 + (rng() * 10 | 0);
			P.px(kx, y + 1, scl(b, 0.72)); P.px(kx + 1, y + 1, scl(b, 0.6)); P.px(kx, y + 2, scl(b, 0.58)); P.px(kx - 1, y + 2, scl(b, 0.8));
		}
	}
}
/** Oak bark: long vertical ridges in three depths, each lit along its left flank and dark in the
    groove to its right, swelling and pinching along their length, broken by short cross scars. */
function logSidePaint(P, rng, c) {
	const h = new Uint8Array(16);
	for (let x = 0; x < 16; x++) h[x] = txLevel(txNoise(x, 0, 8, 57) * 0.6 + txNoise(x, 0, 16, 58) * 0.4, 3);
	for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
		let k = 0.84 + h[x] * 0.1 + (txNoise(x, y, 8, 60) - 0.5) * 0.16;
		if (h[x] > h[(x + 15) % 16]) k *= 1.12;
		if (h[x] < h[(x + 15) % 16] || h[x] < h[(x + 1) % 16]) k *= 0.74;
		P.px(x, y, scl(c, k));
	}
	for (let i = 0; i < 9; i++) {                            // cross scars: a dark nick, a lit lip under it
		const x = rng() * 16 | 0, y = rng() * 15 | 0, w = 2 + (rng() * 3 | 0);
		for (let k = 0; k < w; k++) { P.px((x + k) & 15, y, scl(c, 0.52)); P.px((x + k) & 15, y + 1, scl(c, 1.16)); }
	}
	for (let i = 0; i < 6; i++) P.px(rng() * 16 | 0, rng() * 16 | 0, scl(c, 1.22));
}
/** Pine bark: scaly plates, each a facet lit along the top and left, in deep cracks. */
function pineBarkPaint(P, rng) {
	stonePack(P, rng, { n: 9, ax: 1.5, lo: 0.8, hi: 1.22, bed: scl(PINEB, 0.5), gap: 0.2, rim: 1.3, amt: 0.3, hue: (k) => scl(PINEB, k) });
}
/** The sawn end of a log: a rim of bark, growth rings round a heart. */
function logTopPaint(P, rng, c) {
	const inner = scl(c, 1.62);
	for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
		const d = Math.hypot(x - 7.5, y - 7.5);
		if (d > 6.5) {                                         // bark rim, lit at the top and left
			const k = (y < 8 ? 1.06 : 0.84) * (x < 8 ? 1.03 : 0.92) * (0.94 + txHash(x, y, 16, 64) * 0.12);
			P.px(x, y, d > 7.4 ? scl(c, k * 0.7) : scl(c, k)); continue;
		}
		// the rings drift off centre towards the top left and wobble, as growth rings do
		const th = Math.atan2(y - 7.4, x - 7.2);
		const ring = Math.hypot(x - 7.2, (y - 7.4) * 1.1) + 0.5 * Math.sin(th * 3 + 1.3) + 0.3 * Math.sin(th * 5 + 0.4) + (txNoise(x, y, 4, 63) - 0.5) * 1.6;
		let k = (ring | 0) & 1 ? 0.74 : 1.05;
		if (d > 6.0) k *= x + y < 15 ? 1.1 : 0.72;             // lit against the rim at the top left, in its shadow at the bottom right
		else if (ring < 1.3) k *= 0.7;                         // the heart
		P.px(x, y, scl(inner, k * (0.98 + txHash(x, y, 16, 65) * 0.04)));
	}
	txLine(P, 9, 9, 12, 12, scl(inner, 0.7));                  // a drying crack
}
/** Leaves. Oak: rounded clumps of leaflets, each its own shade, lit towards the top left and
    where it faces the light, with gaps between the clumps. Pine: dense needles with sprigs,
    darker, with pinprick gaps. */
function leafPaint(P, rng, c, oak) {
	const m = new Uint8Array(256), at = (x, y) => m[txWrap(y) * 16 + txWrap(x)], k = new Float32Array(256), own = new Int8Array(256);
	if (oak) {
		const clumps = [];
		for (let gy = 0; gy < 3; gy++) for (let gx = 0; gx < 3; gx++) clumps.push([gx * 5.33 + 2.67 + (rng() - 0.5) * 3, gy * 5.33 + 2.67 + (rng() - 0.5) * 3, 2.7 + rng() * 1.0, 0.9 + rng() * 0.2]);
		for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
			let best = 99, r = 3, tilt = 0, id = 0;
			for (let ci = 0; ci < clumps.length; ci++) {
				const [cx, cy, cr] = clumps[ci], dx = x - cx - 16 * Math.round((x - cx) / 16), dy = y - cy - 16 * Math.round((y - cy) / 16), dd = Math.hypot(dx, dy);
				if (dd < best) { best = dd; r = cr; tilt = -(dx + dy) / cr; id = ci; }
			}
			if (best < r * (0.74 + txFbm(x, y, 8, 71, 2) * 0.6)) {
				m[y * 16 + x] = 1; own[y * 16 + x] = id;
				k[y * 16 + x] = (0.8 + txLevel(txNoise(x, y, 8, 72) * 0.6 + txHash(x, y, 16, 73) * 0.4, 4) * 0.09 + tilt * 0.06) * clumps[id][3];
			}
		}
	} else {
		for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) if (txFbm(x, y, 8, 81, 2) < 0.69) { m[y * 16 + x] = 1; k[y * 16 + x] = 0.84 + txLevel(txNoise(x, y, 8, 82) * 0.7 + txHash(x, y, 16, 83) * 0.3, 3) * 0.1; }
		for (let i = 0; i < 26; i++) {                         // sprigs: three needles fanning down and out
			const x = rng() * 16 | 0, y = rng() * 13 | 0, s = rng() < 0.5 ? 1 : -1, len = 2 + (rng() * 2 | 0);
			for (let q = 0; q <= len; q++) for (const [sx, kk] of [[s * q, 1.24], [-s * q, 1.1], [0, 1.16]]) { const px = txWrap(x + sx), py = txWrap(y + q); if (m[py * 16 + px]) k[py * 16 + px] = Math.max(k[py * 16 + px], kk); }
		}
	}
	const idAt = (x, y) => own[txWrap(y) * 16 + txWrap(x)];
	for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
		if (!at(x, y)) continue;
		const lit = !at(x - 1, y) || !at(x, y - 1), dark = !at(x + 1, y) || !at(x, y + 1);
		const meets = oak && (idAt(x - 1, y) !== idAt(x, y) || idAt(x, y - 1) !== idAt(x, y));   // in the shade of the clump that overlaps it
		P.px(x, y, scl(c, k[y * 16 + x] * (lit ? 1.16 : dark ? 0.74 : meets ? 0.82 : 1)));
	}
	if (oak) for (let i = 0; i < 9; i++) {                    // leaflets catching the light
		const x = rng() * 16 | 0, y = rng() * 16 | 0;
		if (at(x, y) && at(x - 1, y) && at(x, y - 1)) { P.px(x, y, scl(c, 1.3)); if (at(x + 1, y + 1)) P.px(x + 1, y + 1, scl(c, 0.72)); }
	}
}
function dirtPaint(P, rng) {
	// soil: soft dark and light patches, crumbs of earth, pale pebbles, now and then a root
	txBlotch(P, (x, y) => txFbm(x, y, 3, 31, 2), [[106, 74, 50], [122, 88, 60], [135, 99, 67], [148, 110, 76]], [0.4, 0.5, 0.63], true);
	for (let i = 0; i < 16; i++) {                            // crumbs: lumps of earth lit at the top left
		const x = rng() * 16 | 0, y = rng() * 16 | 0, k = rng() < 0.5 ? 1.16 : 0.8;
		P.px(x, y, scl(DIRT, k));
		if (rng() < 0.6) P.px(txWrap(x + 1) | 0, y, scl(DIRT, k * 0.93));
		if (rng() < 0.4) P.px(x, txWrap(y + 1) | 0, scl(DIRT, k * 0.88));
	}
	for (let i = 0; i < 3; i++) txPebble(P, rng() * 16 | 0, rng() * 16 | 0, rng() < 0.5 ? 1 : 2, [142, 126, 110]);
	if (rng() < 0.6) {                                       // a root
		let x = rng() * 16 | 0;
		const y = rng() * 12 | 0, len = 3 + (rng() * 3 | 0);
		for (let k = 0; k < len; k++) { P.px(x, (y + k) & 15, k & 1 ? [182, 154, 112] : [156, 128, 92]); if (rng() < 0.5) x = (x + 1) & 15; }
	}
	for (let i = 0; i < 6; i++) P.px(rng() * 16 | 0, rng() * 16 | 0, [96, 66, 44]);
}
/** Earth under a fringe of turf or snow. The fringe hangs over in lobes `depth` rows deep, lit
    along its top edge and darker where it curls under, and throws a shadow on the ground. */
function earthSide(P, rng, ramp, shadow, depth, lush) {
	dirtPaint(P, rng);
	const h = new Uint8Array(16);
	for (let x = 0; x < 16; x++) h[x] = depth + Math.round((txNoise(x, 0, 3, 35) * 0.6 + txNoise(x, 0, 5, 36) * 0.4) * (lush ? 2.5 : 1.5));
	for (let x = 0; x < 16; x++) {
		for (let y = 0; y < h[x]; y++) P.px(x, y, y === 0 ? ramp[2] : y === h[x] - 1 ? ramp[0] : ramp[1 + (txHash(x, y, 16, 37) > 0.78 ? 1 : 0)]);
		P.px(x, h[x], shadow);
		if (h[x] >= depth + 2) P.px(x, h[x] + 1, scl(shadow, 1.45));
		if (lush && txHash(x, 0, 16, 38) > 0.7) { P.px(x, h[x], ramp[0]); P.px(x, h[x] + 1, ramp[0]); if (txHash(x, 1, 16, 39) > 0.5) P.px(x, h[x] + 2, scl(ramp[0], 0.8)); }
	}
}
const TUFTS = [['t..t', '.tl.', '.f.'], ['.t..', 'tl.t', 'ff.f'], ['..t.', '.tl.', '..f.'], ['t...', 'lt..', 'f...'], ['.tt.', 'tll.', '.ff.']];   // t tip, l leaf, f foot
function grassTopPaint(P, rng) {
	// turf: gently mottled green, with tufts of blades lit at the tips and dark at the foot
	txBlotch(P, (x, y) => txFbm(x, y, 4, 21, 2), TXC.grass, [0.42, 0.62], true);
	for (let i = 0; i < 7; i++) {
		const x = rng() * 16 | 0, y = rng() * 16 | 0, form = TUFTS[rng() * TUFTS.length | 0];
		for (let j = 0; j < form.length; j++) for (let i2 = 0; i2 < form[j].length; i2++) {
			const ch = form[j][i2];
			if (ch !== '.') P.px(txWrap(x + i2) | 0, txWrap(y + j) | 0, ch === 't' ? TXC.grassTip : ch === 'l' ? TXC.grass[2] : TXC.grassFoot);
		}
	}
	for (let i = 0; i < 7; i++) {                                            // single blades
		const x = rng() * 16 | 0, y = 1 + (rng() * 15 | 0);
		P.px(x, y - 1, TXC.grassTip); P.px(x, y, TXC.grass[0]);
	}
	txGrain(P, 0.02, 22);
}
/** Bricks: each one its own tone, lit along its top and shadowed underneath, in pale mortar. */
function bricksPaint(P, rng) {
	const mortar = [190, 182, 170];
	P.fill(mortar);
	txGrain(P, 0.02, 44);
	for (let row = 0; row < 4; row++) {
		const y = row * 4, off = (row % 2) * 4;
		for (let b = -1; b < 3; b++) {
			const x = off + b * 8;
			brickFace(P, rng, x, y, 7, 3, scl([166, 88, 66], 0.88 + rng() * 0.26));
			P.hline(y + 3, x, x + 6, scl(mortar, 0.84));
		}
	}
}

/** A piece of iron - a rivet, a latch, a band: lit along its top and left, dark along its bottom
    and right. */
function txIron(P, x, y, w, h, c) {
	c = c || [150, 154, 164];
	if (w === 1 && h === 1) { P.px(x, y, scl(c, 1.28)); return; }
	P.rect(x, y, w, h, c);
	P.hline(y, x, x + w - 1, scl(c, 1.34)); P.vline(x, y, y + h - 1, scl(c, 1.18));
	if (h > 1) P.hline(y + h - 1, x, x + w - 1, scl(c, 0.6));
	if (w > 1) P.vline(x + w - 1, y, y + h - 1, scl(c, 0.72));
}
/** Boards running upright: `w` pixels wide each, lit down their left edge, a dark groove to
    their right. */
function txBoards(P, base, w, seed) {
	for (let x = 0; x < 16; x++) {
		const b = scl(base, 0.93 + txHash(x - (x % w), 0, 16, seed) * 0.14), edge = (x + 1) % w === 0;
		for (let y = 0; y < 16; y++) P.px(x, y, scl(b, (edge ? 0.66 : x % w === 0 ? 1.1 : 1) * (0.96 + txHash(x, y, 16, seed + 1) * 0.08)));
	}
}
/** An opening in a block: dark within, its lintel lit, its jambs in shade. `fire` fills it. */
function txMouth(P, x, y, w, h, stone, fire) {
	const d = [26, 26, 30];
	P.rect(x - 1, y, 1, h, scl(stone, 0.78)); P.rect(x + w, y, 1, h, scl(stone, 0.7));
	P.hline(y - 1, x - 1, x + w, scl(stone, 1.22)); P.hline(y + h, x - 1, x + w, scl(stone, 0.72));
	P.rect(x, y, w, h, d);
	if (!fire) { for (let yy = y + 1; yy < y + h; yy += 2) P.hline(yy, x + 1, x + w - 2, [42, 42, 48]); return; }
	for (let yy = y + 2; yy < y + h; yy++) for (let i = 0; i < w; i++) {
		const rise = (yy - y) / h + ((i * 7 + 3) % 5) * 0.07;                 // flames stand higher on some columns
		P.px(x + i, yy, rise > 0.95 ? [255, 244, 190] : rise > 0.72 ? [255, 214, 92] : rise > 0.5 ? [250, 160, 44] : [226, 92, 22]);
	}
	P.hline(y + h, x + 1, x + w - 2, [214, 124, 62]);                        // the sill, glowing
}
/** A leaf of a wooden door. Upper half: two panes in a frame; lower half: two recessed panels
    and a latch. */
function doorPaint(P, rng, top) {
	const frame = [94, 68, 40];
	txBoards(P, [176, 138, 84], 5, 301);
	if (top) {
		for (const x0 of [3, 9]) {
			P.rect(x0 - 1, 1, 6, 6, frame);
			P.rect(x0, 2, 4, 4, [150, 198, 228]);
			P.px(x0 + 1, 3, [236, 250, 255]); P.px(x0 + 2, 4, [236, 250, 255]); P.px(x0, 5, [112, 164, 204]); P.px(x0 + 3, 2, [112, 164, 204]);
			P.hline(6, x0, x0 + 3, scl(frame, 0.7));
		}
		P.rect(1, 8, 14, 1, scl(frame, 1.1)); P.hline(9, 1, 14, scl(frame, 0.72));    // the rail between the halves
	} else {
		for (const x0 of [2, 9]) {                                               // two recessed panels
			P.rect(x0, 2, 5, 5, scl(frame, 0.7)); P.rect(x0 + 1, 3, 3, 3, [160, 122, 72]);
			P.hline(3, x0 + 1, x0 + 3, scl(frame, 0.6)); P.vline(x0 + 1, 3, 5, scl(frame, 0.66)); P.hline(5, x0 + 2, x0 + 3, [198, 160, 100]);
		}
		P.px(12, 4, [186, 190, 200]); P.px(13, 4, [128, 132, 142]); P.px(12, 5, [112, 116, 126]); P.px(13, 5, [72, 76, 86]);   // the latch
		P.rect(1, 9, 14, 1, scl(frame, 1.08)); P.hline(10, 1, 14, scl(frame, 0.72));
		P.rect(1, 13, 14, 3, scl(frame, 0.9)); P.hline(13, 1, 14, scl(frame, 1.12));
	}
	P.border(frame);
	P.hline(1, 1, 14, [132, 100, 58]); P.vline(1, 1, 14, [124, 94, 54]);
}
/** The stone of a furnace: big cobbles in a dark bed, the block itself bevelled at its edges. */
function furnaceStone(P, rng) {
	cobbleTile(P, rng, [58, 60, 66], 108, 150);
	P.border([66, 68, 74]); P.hline(1, 1, 14, [156, 158, 164]); P.vline(1, 1, 14, [146, 148, 154]);
}
function furnaceFront(P, rng, lit, side) {
	furnaceStone(P, rng);
	if (side) return;
	txMouth(P, 4, 8, 8, 6, [124, 126, 132], lit);
}
/** Obsidian: volcanic glass, near black with a violet sheen along slanting streaks. */
function obsidianPaint(P, rng) {
	txBlotch(P, (x, y) => 0.5 + (txFbm(x, y, 4, 67, 2) - 0.5) * 2.0, [[15, 12, 26], [24, 18, 40], [34, 25, 56], [48, 35, 78]], null, false, 0.05);
	for (let i = 0; i < 5; i++) {
		let x = rng() * 16 | 0, y = 4 + (rng() * 12 | 0);
		const len = 4 + (rng() * 5 | 0);
		for (let k = 0; k < len; k++) { P.px(txWrap(x + k) | 0, txWrap(y - (k >> 1)) | 0, k === 0 ? [136, 100, 196] : [88, 60, 150]); }
	}
	for (let i = 0; i < 6; i++) P.px(rng() * 16 | 0, rng() * 16 | 0, [112, 80, 176]);
}
/** A block of metal: a rim lit at the top and left and in shadow at the bottom and right over a
    surface that is brushed (style 0) or polished (1); style 2 cuts the whole face into gems. */
function metalPaint(P, rng, base, style) {
	P.fill(base);
	if (style === 2) {
		// cut stone: four gems set point to point in dark grooves, each in four facets
		for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
			const dx = (x & 7) - 3.5, dy = (y & 7) - 3.5;
			if (Math.abs(dx) + Math.abs(dy) > 4.6) { P.px(x, y, scl(base, 0.56)); continue; }
			P.px(x, y, scl(base, dy < 0 ? Math.abs(dy) >= Math.abs(dx) ? 1.16 : 1.05 : Math.abs(dx) >= Math.abs(dy) ? (dx < 0 ? 1.06 : 0.9) : 0.8));
		}
		for (const [x, y] of [[3, 0], [11, 0], [3, 8], [11, 8]]) { P.px(x, y, scl(base, 1.34)); P.px(x, y + 1, scl(base, 1.26)); }
		P.px(2, 9, [255, 255, 255]); P.px(12, 3, [255, 255, 255]);
	} else {
		for (let y = 1; y < 15; y++) {
			const k = 1 + (txHash(0, y, 16, 151) - 0.5) * (style === 1 ? 0.05 : 0.07);
			for (let x = 1; x < 15; x++) P.px(x, y, scl(base, k * (style === 1 ? 1 + (x - y === 4 || x - y === 5 ? 0.1 : 0) : 1)));
		}
		if (style === 1) { P.px(3, 3, [255, 252, 214]); P.px(4, 3, [255, 252, 214]); P.px(3, 4, [255, 252, 214]); }
		else for (let i = 0; i < 4; i++) P.hline(2 + (rng() * 12 | 0), 2 + (rng() * 8 | 0), 7 + (rng() * 7 | 0), scl(base, 1.08));
	}
	if (style !== 2) {
		P.border(scl(base, 0.6));
		P.hline(1, 1, 14, scl(base, 1.1)); P.vline(1, 1, 14, scl(base, 1.06));
		P.hline(14, 1, 14, scl(base, 0.78)); P.vline(14, 1, 14, scl(base, 0.8));
	}
}
/** Deepslate: dark, hard rock. Its sides are faintly striated from top to bottom, as if squeezed
    from below; its top is calm. */
function deepslatePaint(P, rng, top) {
	txRock(P, DEEP, top ? 72 : 71, top ? 0.06 : 0.08, 3);
	if (top) return;
	for (let x = 0; x < 16; x++) {                          // the striation: long, narrow, a shade off
		const k = 0.95 + txLevel(txNoise(x, 0, 8, 73), 3) * 0.05;
		for (let y = 0; y < 16; y++) P.shade(x, y, k);
	}
}
/** A tuft of blades fanning up from the foot of the block: `blades` are [lean, height, foot], each
    blade bending further out towards its tip. */
function grassTuft(P, blades, tip, mid, dark) {
	for (const [lean, h, bx] of blades) for (let k = 0; k <= h; k++) {
		const t = k / h;
		P.px(txWrap(Math.round(bx + lean * t * t)) | 0, 15 - k, t > 0.72 ? tip : t < 0.2 ? dark : mid);
	}
}
/** Wheat at a stage of growth: sprouts, then leafy stems, then stems in ear, then ripe gold. */
function wheatPaint(P, rng, stage) {
	P.fill([0, 0, 0], 0);
	const ripe = stage === 3, old = stage === 2;
	const stem = ripe ? [200, 166, 70] : old ? [148, 180, 72] : [104, 172, 64], stemD = scl(stem, 0.72), tip = ripe ? [246, 218, 122] : old ? [200, 208, 108] : [160, 214, 102];
	const n = [4, 6, 6, 7][stage];
	for (let i = 0; i < n; i++) {
		const x = 2 + Math.round(i * 12 / (n - 1)), h = [3, 7, 11, 11][stage] + (i % 2 ? 1 : 0) - (i % 3 === 1 ? 1 : 0), top = 15 - h;
		for (let y = top; y <= 15; y++) P.px(x, y, y === 15 ? stemD : y > top + 3 ? stem : tip);
		const ly = top + 3 + (i % 3), side = i % 2 ? 1 : -1;                       // a leaf slanting down and out
		P.px(x + side, ly, stem); P.px(x + 2 * side, ly + 1, stemD);
		if (stage === 0) { P.px(x + side, top - 1, tip); continue; }
		if (!ripe && !old) continue;
		for (let e = 0; e < (ripe ? 4 : 2); e++) {                                // the ear: grains alternating up the stem
			const y = top + 1 - e;
			P.px(x, y, e % 2 ? tip : stemD);
			if (e % 2 === 1) P.px(x - 1, y, tip); else if (e > 0) P.px(x + 1, y, ripe ? [226, 192, 98] : stem);
		}
		if (ripe) { P.px(x, top - 2, tip); P.px(x, top - 3, stem); }               // the crown, with an awn above it
	}
}
/** A ribbed gourd: `k` vertical ribs, each lit down its left flank and dark in the groove to its
    right, the ribs wandering a little on their way up. */
function gourdSide(P, rng, base, k) {
	for (let y = 0; y < 16; y++) {
		const off = Math.round((txNoise(0, y, 4, 505) - 0.5) * 1.4), w = 16 / k;
		for (let x = 0; x < 16; x++) {
			const p = (((x - off) % w) + w) % w;
			P.px(x, y, scl(base, (p === w - 1 ? 0.74 : p === 0 ? 1.1 : p === 1 ? 1.03 : 0.9) * (0.97 + txHash(x, y, 16, 501) * 0.06)));
		}
	}
	for (let i = 0; i < 8; i++) P.px(rng() * 16 | 0, rng() * 16 | 0, scl(base, 1.06));
}

/* Tile registry: name -> painter. */
const TILE_PAINTERS = {
	grass_top: grassTopPaint,
	grass_side: (P, r) => earthSide(P, r, TXC.grass, [88, 58, 38], 3, true),
	dirt: dirtPaint,
	stone: stonePaint,
	cobble: (P, r) => cobbleTile(P, r, [58, 58, 62], 112, 164),
	mossy: (P, r) => { cobbleTile(P, r, [58, 58, 62], 112, 164); txMoss(P, 141, 0.58, [58, 92, 42], [84, 128, 58], [122, 166, 82]); },
	bricks: bricksPaint,
	stonebricks: (P, r) => stoneBricksPaint(P, r, false),
	stonebricks_cracked: (P, r) => stoneBricksPaint(P, r, true),
	sand: (P, r) => {
		// fine grain, and ripples of wind: a shaded trough with a lit crest just above it
		txBlotch(P, (x, y) => 0.5 + (txFbm(x, y, 4, 43, 2) - 0.5) * 1.4, TXC.sand, 0);
		txGrain(P, 0.018, 45);
		txRipple(P, 1.3, 3, [242, 230, 188], [200, 184, 136], true);
		for (let i = 0; i < 8; i++) P.px(r() * 16 | 0, r() * 16 | 0, [190, 174, 126]);
	},
	sandstone_top: (P, r) => { txBlotch(P, (x, y) => 0.5 + (txFbm(x, y, 4, 46, 2) - 0.5) * 1.2, [[214, 200, 152], [224, 211, 163], [232, 220, 175]], 0); txGrain(P, 0.012, 47); },
	sandstone_side: (P, r) => {
		// laid down in layers: strata of slightly different tone, a band of chips at the base
		const base = [222, 209, 160];
		P.fill(base);
		let y = 0;
		for (const [h, k] of [[3, 1.03], [4, 0.97], [3, 1.04], [3, 0.96], [3, 0.9]]) {
			for (let j = 0; j < h; j++) for (let x = 0; x < 16; x++) P.px(x, y + j, scl(base, k * (0.985 + txHash(x, y + j, 16, 48) * 0.03)));
			P.hline(y + h - 1, 0, 15, scl(base, k * 0.86));
			if (y) P.hline(y, 0, 15, scl(base, k * 1.05));
			y += h;
		}
		for (let i = 0; i < 9; i++) P.px(r() * 16 | 0, 13 + (r() * 3 | 0), [184, 168, 120]);
		P.hline(0, 0, 15, [240, 229, 184]);
	},
	gravel: (P, r) => stonePack(P, r, { n: 24 + (r() * 5 | 0), lo: 92, hi: 158, bed: [52, 48, 46], gap: 0, joint: 0.4, rim: 1.0, amt: 0.24, tint: [[8, 3, -6], [16, 9, -2], [-6, -5, 8], [0, 0, 0], [0, 0, 0], [0, 0, 0]] }),
	snow: (P, r) => {
		// soft drifts: two faint ripples over blue-shadowed hollows, a few sparkles
		txBlotch(P, (x, y) => 0.5 + (txFbm(x, y, 4, 47, 2) - 0.5) * 1.6, TXC.snow, 0);
		txRipple(P, 4.1, 2, [253, 254, 255], [226, 234, 247], true);
		for (let i = 0; i < 7; i++) P.px(r() * 16 | 0, r() * 16 | 0, [255, 255, 255]);
	},
	snow_side: (P, r) => earthSide(P, r, TXC.snow, [124, 114, 112], 2, false),
	log_oak: (P, r) => logSidePaint(P, r, DARKWOOD),
	log_oak_top: (P, r) => logTopPaint(P, r, DARKWOOD),
	log_pine: (P, r) => pineBarkPaint(P, r),
	log_pine_top: (P, r) => logTopPaint(P, r, PINEB),
	leaves_oak: (P, r) => leafPaint(P, r, LEAFO, true),
	leaves_pine: (P, r) => leafPaint(P, r, LEAFP, false),
	planks: (P, r) => planksPaint(P, r),
	bookshelf: (P, r) => {
		// two shelves of books between three boards
		planksPaint(P, r);
		for (const y of [0, 7, 14]) { P.rect(0, y, 16, 2, [146, 112, 68]); P.hline(y, 0, 15, [194, 156, 100]); P.hline(y + 1, 0, 15, [116, 86, 50]); }
		const spines = [[172, 58, 48], [66, 100, 164], [92, 142, 74], [200, 162, 68], [122, 74, 146], [62, 136, 138], [216, 200, 154], [134, 92, 58]];
		for (const y0 of [2, 9]) {
			P.rect(0, y0 + 4, 16, 1, [50, 36, 24]);                           // the shadow inside the shelf
			let x = 0;
			while (x < 16) {
				const c = spines[r() * spines.length | 0], w = 1 + (r() * 2 | 0), h = 4 - (r() < 0.25 ? 1 : 0);
				P.rect(x, y0, w, h, c); P.vline(x, y0, y0 + h - 1, scl(c, 1.22)); if (w > 1) P.vline(x + w - 1, y0, y0 + h - 1, scl(c, 0.68));
				P.hline(y0 + 1, x, x + w - 1, scl(c, 1.38)); P.hline(y0 + 2, x, x + w - 1, scl(c, 0.8));  // a label band
				x += w + (r() < 0.2 ? 1 : 0);
			}
		}
	},
	glass: (P, r) => {
		// a pane in a frame of glass: lit at the top and left, cool in shade at the bottom and right, with streaks of light
		P.fill([0, 0, 0], 0);
		P.hline(0, 0, 15, [246, 253, 255], 0.92); P.vline(0, 0, 15, [246, 253, 255], 0.92);
		P.hline(15, 0, 15, [150, 190, 212], 0.92); P.vline(15, 0, 15, [150, 190, 212], 0.92);
		for (let k = 0; k < 5; k++) P.px(2 + k, 7 - k, [255, 255, 255], 0.78);
		for (let k = 0; k < 3; k++) { P.px(9 + k, 7 - k, [255, 255, 255], 0.55); P.px(4 + k, 12 - k, [255, 255, 255], 0.45); }
	},
	water: (P, r) => {
		// calm water: broad soft swells running diagonally (the shader moves and tints it)
		for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
			const w = Math.sin((x + y * 0.5) / 16 * Math.PI * 2) * 0.6 + Math.sin((x * 0.5 - y) / 16 * Math.PI * 2) * 0.4;
			P.px(x, y, [36 + w * 12, 94 + w * 18, 194 + w * 20], 0.72);
		}
	},
	ice: (P, r) => {
		// cloudy ice with white seams freezing across it
		txBlotch(P, (x, y) => 0.5 + (txFbm(x, y, 4, 51, 2) - 0.5) * 1.8, [[132, 172, 230], [150, 188, 238], [166, 202, 244]], 0);
		for (let i = 0; i < 4; i++) {
			let x = r() * 16 | 0, y = r() * 16 | 0;
			for (let k = 0, len = 4 + (r() * 6 | 0); k < len; k++) { P.px(x, y, k % 3 === 2 ? [236, 246, 255] : [204, 226, 250]); x = (x + 1) & 15; if (k % 3 === 2) y = (y + 1) & 15; }
		}
		P.alpha(0.9);
	},
	packed_ice: (P, r) => {
		txBlotch(P, (x, y) => 0.5 + (txFbm(x, y, 4, 52, 2) - 0.5) * 1.6, [[138, 178, 234], [156, 194, 242], [172, 208, 248]], 0);
		for (let i = 0; i < 3; i++) { let x = r() * 16 | 0, y = r() * 16 | 0; for (let k = 0, len = 3 + (r() * 5 | 0); k < len; k++) { P.px(x, y, [214, 234, 252]); x = (x + 1) & 15; y = (y + 1) & 15; } }
	},
	// ores: stone with clusters of the mineral, each in its own habit
	coal_ore: (P, r) => orePaint(P, r, 'coal'),
	iron_ore: (P, r) => orePaint(P, r, 'iron'),
	gold_ore: (P, r) => orePaint(P, r, 'gold'),
	diamond_ore: (P, r) => orePaint(P, r, 'diamond'),
	redstone_ore: (P, r) => orePaint(P, r, 'redstone'),
	lapis_ore: (P, r) => orePaint(P, r, 'lapis'),
	emerald_ore: (P, r) => orePaint(P, r, 'emerald'),
	copper_ore: (P, r) => orePaint(P, r, 'copper'),
	obsidian: (P, r) => obsidianPaint(P, r),
	bedrock: (P, r) => stonePack(P, r, { n: 6, lo: 40, hi: 108, bed: [18, 18, 20], gap: 0.25, rim: 1.2, amt: 0.26 }),
	glowstone: (P, r) => {
		// cells of warm light in an orange crust
		const C = txCells(r, 9), tone = [];
		for (let i = 0; i < C.n; i++) tone.push(0.9 + r() * 0.14);
		for (let i = 0; i < 256; i++) {
			const e = C.edge[i];
			P.px(i & 15, i >> 4, e < 0.7 ? scl([238, 150, 52], 0.9 + e * 0.2) : scl([252, 224, 140], tone[C.cell[i]] * (0.96 + txHash(i & 15, i >> 4, 16, 9) * 0.08)));
		}
		for (let i = 0; i < 8; i++) P.px(r() * 16 | 0, r() * 16 | 0, [255, 250, 222]);
	},
	lantern_side: (P, r) => txStamp(P, [
		'......ii........', '.....i..i.......', '.....iIIi.......', '...IIIIIIIIII...', '..iIiiiiiiiiii..', '..Iygggggggggd..', '..IyggGGGGgggd..', '..IyggGGGGgggd..',
		'..IyggGGGGgggd..', '..Iygggggggggd..', '..iiiiiiiiiiii..', '...IIIIIIIIII...', '................', '................', '................', '................',
	], { i: [48, 50, 60], I: [108, 112, 126], d: [40, 42, 48], y: [252, 238, 176], g: [255, 222, 128], G: [255, 250, 216] }),
	lantern_top: (P, r) => txStamp(P, [
		'................', '................', '................', '................', '................', '.....IIIIII.....', '.....Iggggi.....', '.....IgGGgi.....',
		'.....IgGGgi.....', '.....Iggggi.....', '.....iiiiii.....', '................', '................', '................', '................', '................',
	], { i: [48, 50, 60], I: [108, 112, 126], g: [255, 222, 128], G: [255, 250, 216] }),
	// the stick in columns 7-8 from row 6 down, the flame in rows 3-5: the torch is meshed from just those
	torch: (P, r) => txStamp(P, [
		'................', '................', '................', '.......ab.......', '.......ab.......', '.......cd.......', '.......ef.......', '.......gh.......', '.......gh.......',
		'.......gh.......', '.......gh.......', '.......gh.......', '.......gj.......', '.......gh.......', '.......gh.......', '.......gh.......',
	], { a: [255, 248, 206], b: [255, 226, 128], c: [255, 190, 70], d: [244, 138, 34], e: [78, 58, 40], f: [56, 42, 30], g: [152, 120, 74], h: [108, 82, 50], j: [124, 94, 56] }),
	table_top: (P, r) => {
		planksPaint(P, r);
		P.border([104, 78, 46]); P.hline(1, 1, 14, [208, 172, 112]); P.vline(1, 1, 14, [198, 162, 104]);
		for (const k of [5, 10]) {                                             // the 3x3 grid, each line a groove with a lit lip
			P.vline(k, 2, 13, [112, 84, 48]); P.vline(k + 1, 2, 13, [208, 172, 112]);
			P.hline(k, 2, 13, [112, 84, 48]); P.hline(k + 1, 2, 13, [208, 172, 112]);
		}
		P.rect(2, 3, 2, 1, [158, 160, 168]); P.px(3, 4, [116, 86, 50]); P.px(3, 5, [116, 86, 50]);    // a hammer
		P.px(8, 8, [188, 190, 198]); P.px(9, 9, [150, 152, 160]); P.px(10, 10, [110, 112, 120]);       // a nail
		P.px(12, 12, [86, 128, 70]); P.px(13, 12, [86, 128, 70]); P.px(13, 11, [116, 164, 92]);        // a sprig
	},
	table_front: (P, r) => {
		planksPaint(P, r, [168, 130, 78]);
		P.rect(0, 0, 2, 16, [108, 80, 46]); P.rect(14, 0, 2, 16, [92, 68, 38]); P.vline(0, 0, 15, [150, 116, 70]);
		P.rect(3, 5, 6, 2, [182, 184, 192]); P.px(3, 6, [128, 130, 138]); P.px(5, 6, [128, 130, 138]); P.px(7, 6, [128, 130, 138]);   // a saw
		P.rect(9, 4, 2, 3, [120, 88, 52]); P.px(9, 4, [164, 128, 80]);
		P.rect(11, 4, 3, 2, [156, 158, 166]); P.px(11, 4, [200, 202, 210]); P.vline(12, 6, 9, [140, 104, 60]); P.px(12, 9, [104, 76, 44]);   // a hammer
	},
	furnace_top: (P, r) => {
		cobbleTile(P, r, [66, 68, 74], 118, 158);
		P.border([78, 80, 86]); P.hline(1, 1, 14, [170, 172, 178]); P.vline(1, 1, 14, [160, 162, 168]);
	},
	furnace_side: (P, r) => furnaceFront(P, r, false, true),
	furnace_front: (P, r) => furnaceFront(P, r, false),
	furnace_front_lit: (P, r) => furnaceFront(P, r, true),
	smoker_side: (P, r) => {
		// dark boards banded with iron
		txBoards(P, [96, 70, 44], 4, 321);
		P.rect(0, 0, 16, 2, [58, 58, 66]); P.hline(0, 0, 15, [98, 98, 108]); P.hline(1, 0, 15, [40, 40, 46]);
		P.rect(0, 14, 16, 2, [58, 58, 66]); P.hline(14, 0, 15, [86, 86, 96]);
	},
	smoker_front: (P, r) => {
		TILE_PAINTERS.smoker_side(P, r);
		txMouth(P, 5, 5, 6, 8, [104, 106, 114], false);
		P.vline(7, 6, 12, [92, 94, 102]); P.vline(8, 6, 12, [60, 62, 70]);
	},
	smoker_front_lit: (P, r) => {
		TILE_PAINTERS.smoker_front(P, r);
		txMouth(P, 5, 5, 6, 8, [104, 106, 114], true);
		P.vline(7, 6, 12, [72, 74, 82]); P.vline(8, 6, 12, [52, 54, 62]);
	},
	blast_side: (P, r) => {
		// riveted iron plates
		const base = [128, 130, 138];
		P.fill(base);
		for (let y = 1; y < 15; y++) { const k = 1 + (txHash(0, y, 16, 331) - 0.5) * 0.06; for (let x = 1; x < 15; x++) P.px(x, y, scl(base, k)); }
		P.border([74, 76, 84]); P.hline(1, 1, 14, [166, 168, 176]);
		P.vline(7, 2, 13, [94, 96, 104]); P.vline(8, 2, 13, [152, 154, 162]);
		for (const [x, y] of [[3, 3], [11, 3], [3, 12], [11, 12]]) { P.px(x, y, [172, 174, 182]); P.px(x + 1, y, [100, 102, 110]); P.px(x, y + 1, [100, 102, 110]); }
	},
	blast_front: (P, r) => { TILE_PAINTERS.blast_side(P, r); txMouth(P, 4, 9, 8, 4, [128, 130, 138], false); },
	blast_front_lit: (P, r) => { TILE_PAINTERS.blast_side(P, r); txMouth(P, 4, 9, 8, 4, [128, 130, 138], true); },
	chest_top: (P, r) => chestWood(P, r, false),
	chest_side: (P, r) => chestWood(P, r, true),
	chest_front: (P, r) => {
		chestWood(P, r, true);
		P.rect(6, 5, 4, 6, [70, 72, 80]);                                      // the lock plate
		txIron(P, 7, 5, 2, 5, [166, 170, 180]); P.px(7, 8, [44, 44, 52]); P.px(8, 8, [44, 44, 52]);
	},
	barrel_top: (P, r) => {
		planksPaint(P, r, [152, 112, 66]);
		P.border([66, 68, 78]); P.hline(1, 1, 14, [112, 114, 126]); P.vline(1, 1, 14, [104, 106, 118]);
		P.hline(14, 1, 14, [84, 86, 96]); P.vline(14, 1, 14, [84, 86, 96]);
	},
	barrel_side: (P, r) => {
		txBoards(P, [152, 112, 66], 4, 341);
		for (const y of [3, 11]) { P.rect(0, y, 16, 3, [70, 72, 82]); P.hline(y, 0, 15, [116, 118, 130]); P.hline(y + 2, 0, 15, [46, 48, 56]); for (const x of [2, 6, 10, 14]) P.px(x, y + 1, [140, 142, 152]); }
	},
	ladder: (P, r) => {
		// two rails and three rungs, each lit along its top edge
		P.fill([0, 0, 0], 0);
		for (const x of [2, 12]) { P.vline(x, 0, 15, [186, 150, 92]); P.vline(x + 1, 0, 15, [124, 92, 54]); }
		for (const y of [1, 7, 12]) { P.hline(y, 2, 13, [200, 164, 104]); P.hline(y + 1, 2, 13, [156, 120, 70]); P.hline(y + 2, 3, 12, [110, 82, 48]); }
	},
	trapdoor: (P, r) => {
		planksPaint(P, r, [160, 122, 72]);
		P.border([102, 76, 44]); P.hline(1, 1, 14, [196, 158, 100]);
		P.rect(7, 1, 2, 14, [116, 88, 50]); P.rect(1, 7, 14, 2, [116, 88, 50]);
		P.px(8, 2, [206, 168, 108]); P.px(2, 8, [206, 168, 108]);
		for (const [x, y] of [[2, 2], [13, 2], [2, 13], [13, 13]]) P.px(x, y, [76, 58, 38]);
	},
	door_top: (P, r) => doorPaint(P, r, true),
	door_bottom: (P, r) => doorPaint(P, r, false),
	door_side: (P, r) => { planksPaint(P, r, [160, 122, 72]); P.vline(0, 0, 15, [96, 70, 40]); P.vline(1, 0, 15, [120, 90, 52]); P.vline(15, 0, 15, [96, 70, 40]); P.vline(14, 0, 15, [116, 88, 50]); },
	tnt_side: (P, r) => tntSide(P),
	tnt_top: (P, r) => tntEnd(P, true),
	tnt_bottom: (P, r) => tntEnd(P, false),
	spawner: (P, r) => {
		// a cage of bars, dark inside
		P.fill([22, 24, 32]);
		for (let i = 1; i < 16; i += 5) {
			for (let k = 0; k < 16; k++) { P.px(i, k, [78, 84, 108]); P.px(i + 1, k, [14, 16, 22]); P.px(k, i, [92, 98, 122]); P.px(k, i + 1, [14, 16, 22]); }
		}
		P.border([96, 102, 126]); P.hline(0, 0, 15, [128, 134, 158]); P.vline(0, 0, 15, [118, 124, 148]);
	},
	campfire_log: (P, r) => {
		// two charred logs over a bed of embers
		P.fill([44, 32, 26]);
		for (let i = 0; i < 26; i++) P.px(r() * 16 | 0, r() * 16 | 0, r() < 0.5 ? [226, 96, 24] : [150, 56, 18]);
		for (const y of [2, 9]) {
			P.rect(0, y, 16, 5, [96, 70, 44]);
			P.hline(y, 0, 15, [144, 110, 66]); P.hline(y + 4, 0, 15, [48, 32, 22]);
			for (let i = 0; i < 5; i++) P.px(r() * 16 | 0, y + 1 + (r() * 3 | 0), [68, 48, 30]);
			P.rect(0, y, 2, 5, [170, 134, 84]); P.px(0, y + 1, [200, 164, 108]); P.px(1, y + 2, [122, 92, 58]);
		}
	},
	flame: (P, r) => txStamp(P, [
		'................', '................', '................', '.......o........', '......oo........', '......oyo.......', '.....ooyo.......', '.....oyyo.......',
		'....oyyyyo......', '....oyYyyo......', '...oyyYYyyo.....', '...oyyYWyyo.....', '...oyyYWyyo.....', '...ooyYYyoo.....', '....ooyyyo......', '.....oooo.......',
	], { o: [222, 84, 18], y: [250, 158, 40], Y: [255, 214, 82], W: [255, 248, 204] }),
	bed_head_top: (P, r) => {
		// the blanket and the pillow
		blanket(P, r);
		P.rect(2, 2, 12, 5, [232, 236, 242]); P.hline(2, 2, 13, [250, 251, 253]); P.hline(6, 2, 13, [196, 202, 212]); P.hline(7, 2, 13, [142, 32, 28]);
		P.px(3, 4, [214, 220, 230]); P.px(12, 3, [214, 220, 230]);
	},
	bed_foot_top: (P, r) => {
		blanket(P, r);
		P.hline(0, 0, 15, [214, 84, 70]); P.hline(1, 0, 15, [150, 36, 32]);         // the fold
	},
	bed_side: (P, r) => {
		blanket(P, r);
		P.hline(6, 0, 15, [150, 36, 32]); P.hline(7, 0, 15, [206, 80, 66]);
		P.rect(0, 8, 16, 8, [150, 112, 66]); P.hline(8, 0, 15, [104, 78, 46]); P.hline(9, 0, 15, [182, 142, 86]);
	},
	terracotta: (P, r) => terracottaPaint(P, r, [[138, 84, 58], [150, 92, 66], [158, 98, 70], [168, 106, 76]]),
	clay: (P, r) => {
		txBlotch(P, (x, y) => 0.5 + (txFbm(x, y, 4, 55, 2) - 0.5) * 1.5, [[148, 153, 168], [158, 163, 177], [168, 172, 186]], 0);
		txGrain(P, 0.012, 56);
		for (let i = 0; i < 2; i++) { let x = r() * 16 | 0; const y = 2 + (r() * 11 | 0); for (let k = 0, len = 3 + (r() * 4 | 0); k < len; k++) { P.px(txWrap(x + k) | 0, txWrap(y + (k * 5 / len | 0)) | 0, [136, 142, 158]); } }
	},
	iron_block: (P, r) => metalPaint(P, r, IRONC, 0),
	gold_block: (P, r) => metalPaint(P, r, GOLDC, 1),
	diamond_block: (P, r) => metalPaint(P, r, [100, 222, 226], 2),
	emerald_block: (P, r) => metalPaint(P, r, [50, 208, 112], 2),
	coal_block: (P, r) => {
		// pressed coal: dark facets with a dull shine
		const C = txCells(r, 8), tone = [];
		for (let i = 0; i < C.n; i++) tone.push(0.7 + r() * 0.7);
		for (let i = 0; i < 256; i++) { const e = C.edge[i]; P.px(i & 15, i >> 4, scl([46, 46, 52], e < 0.6 ? 0.45 : tone[C.cell[i]] * (0.94 + txHash(i & 15, i >> 4, 16, 571) * 0.12))); }
		for (let i = 0; i < 7; i++) P.px(r() * 16 | 0, r() * 16 | 0, [104, 106, 116]);
		P.border([18, 18, 22]);
	},
	lapis_block: (P, r) => {
		txBlotch(P, (x, y) => 0.5 + (txFbm(x, y, 4, 59, 2) - 0.5) * 1.8, [[26, 56, 160], [36, 72, 186], [48, 90, 210]], null, false, 0.05);
		for (let i = 0; i < 6; i++) P.px(r() * 16 | 0, r() * 16 | 0, [228, 194, 100]);     // flecks of pyrite in the stone
		P.border([20, 42, 124]); P.hline(1, 1, 14, [78, 126, 236]);
	},
	flower_poppy: (P, r) => txStamp(P, [
		'................', '................', '................', '......hrrr......', '.....rRRRRr.....', '....rRkkkRRr....', '....rRkkkRRr....', '.....rRRRRr.....',
		'......rrr.......', '.......g........', '.......g........', '...s...g...s....', '....s..g..s.....', '.....sssgss.....', '.......g........', '.......g........',
	], { h: [246, 108, 92], R: [214, 46, 36], r: [158, 28, 24], k: [48, 20, 16], g: [62, 124, 44], s: [88, 158, 58] }),
	flower_dandelion: (P, r) => txStamp(P, [
		'................', '................', '................', '.......YY.......', '......yYYy......', '.....yYYYYo.....', '.....yYYyo......', '......ooo.......',
		'.......g........', '.......g........', '.......g........', '...s...g........', '....s..g..s.....', '.....ssgss......', '.......g........', '.......g........',
	], { Y: [255, 240, 132], y: [250, 212, 54], o: [220, 160, 30], g: [62, 124, 44], s: [88, 158, 58] }),
	flower_blue: (P, r) => txStamp(P, [
		'................', '................', '................', '.......Bb.......', '......BwBb......', '.....bBwBBb.....', '......bBBb......', '.......bb.......',
		'.......g........', '.......g........', '.......g........', '.......g........', '...s...g........', '....s..g..s.....', '.....ssgss......', '.......g........',
	], { B: [98, 142, 250], b: [58, 92, 204], w: [216, 230, 255], g: [62, 124, 44], s: [88, 158, 58] }),
	tallgrass: (P, r) => {
		P.fill([0, 0, 0], 0);
		grassTuft(P, [[-4, 10, 8], [-2.6, 13, 8], [-1, 8, 7], [0.6, 14, 8], [2, 11, 9], [3.8, 8, 9], [-0.4, 5, 9]], [156, 216, 100], [98, 174, 66], [58, 124, 44]);
	},
	mushroom_brown: (P, r) => txStamp(P, [
		'................', '................', '................', '................', '.....mmmmm......', '....mMMMMMm.....', '...mMMhMMMMm....', '...mMMMMMMMm....',
		'....dmmmmmd.....', '......sts.......', '......sts.......', '......sts.......', '......sts.......', '.....sstss......', '.....stsss......', '................',
	], { m: [150, 108, 76], M: [176, 130, 92], h: [200, 156, 112], d: [104, 72, 50], s: [190, 178, 150], t: [226, 216, 192] }),
	mushroom_red: (P, r) => txStamp(P, [
		'................', '................', '................', '................', '.....mMMmM......', '....mRwMRMMm....', '...mRRRRwRRm....', '...mMRRRRRMm....',
		'....dmmmmmd.....', '......sts.......', '......sts.......', '......sts.......', '......sts.......', '.....sstss......', '.....stsss......', '................',
	], { m: [164, 34, 30], M: [228, 66, 54], R: [208, 48, 40], w: [246, 240, 236], d: [120, 24, 22], s: [222, 214, 190], t: [246, 240, 224] }),
	sapling_oak: (P, r) => txStamp(P, [
		'................', '................', '................', '......LLL.......', '.....lLLLl......', '....LLdLLLL.....', '.....LLlLL......', '......dLd.......',
		'.......t........', '....l..t..l.....', '.....lLtLl......', '......Lt........', '......tt........', '.......t........', '.......t........', '................',
	], { L: [84, 160, 52], l: [116, 190, 72], d: [56, 120, 40], t: [112, 86, 52] }),
	sapling_pine: (P, r) => txStamp(P, [
		'................', '................', '.......P........', '......pPp.......', '.......p........', '......PPP.......', '.....pPPPp......', '....ppPPPpp.....',
		'.......t........', '.....ppPt.......', '....pPPPppp.....', '...ppPPPPPpp....', '.......t........', '.......t........', '.......t........', '................',
	], { P: [70, 134, 78], p: [46, 100, 60], t: [96, 72, 44] }),
	sugarcane: (P, r) => {
		P.fill([0, 0, 0], 0);
		for (const x of [3, 7, 11]) {
			P.vline(x, 0, 15, [158, 208, 100]); P.vline(x + 1, 0, 15, [108, 162, 66]);
			for (const y of [(x * 5) % 7 + 3, (x * 5) % 7 + 10]) { P.px(x, y, [96, 148, 58]); P.px(x + 1, y, [82, 128, 50]); }
			P.px(x + 2, (x * 3) % 9 + 2, [128, 186, 80]); P.px(x + 3, (x * 3) % 9 + 1, [150, 200, 92]);
			P.px(x - 1, (x * 7) % 8 + 5, [128, 186, 80]);
		}
	},
	cactus_side: (P, r) => {
		// ribbed: each rib lit on its left flank, with pale spines
		for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) P.px(x, y, scl([78, 138, 48], 0.94 + txHash(x, y, 16, 361) * 0.12));
		for (const x of [2, 6, 10, 14]) {
			P.vline(x, 0, 15, [48, 100, 30]); P.vline(txWrap(x + 3) | 0, 0, 15, [112, 178, 70]);
			for (let y = (x * 3) % 4; y < 16; y += 4) { P.px(x, y, [214, 230, 172]); }
		}
	},
	cactus_top: (P, r) => {
		P.fill([84, 146, 52]);
		for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) if ((x + y) & 1) P.shade(x, y, 1.04);
		P.border([44, 94, 28]); P.hline(1, 1, 14, [120, 186, 76]); P.vline(1, 1, 14, [108, 172, 70]);
		P.rect(6, 6, 4, 4, [122, 180, 84]); P.px(6, 6, [150, 200, 100]); P.px(9, 9, [96, 152, 60]);
		for (const [x, y] of [[3, 3], [12, 3], [3, 12], [12, 12], [7, 3], [3, 8]]) P.px(x, y, [214, 230, 172]);
	},
	farmland: (P, r) => {
		// tilled soil: a furrow every four rows, dark in the trough and lit on the ridge below it
		txBlotch(P, (x, y) => 0.5 + (txFbm(x, y, 4, 91, 2) - 0.5) * 1.8, [[82, 54, 34], [98, 68, 44], [112, 80, 52], [126, 92, 60]], null, false, 0.04);
		for (const y of [1, 5, 9, 13]) { P.hline(y, 0, 15, [70, 46, 30]); P.hline(y + 1, 0, 15, [134, 100, 66]); }
		for (let i = 0; i < 5; i++) P.px(r() * 16 | 0, r() * 16 | 0, [62, 42, 28]);
	},
	wheat_0: (P, r) => wheatPaint(P, r, 0),
	wheat_1: (P, r) => wheatPaint(P, r, 1),
	wheat_2: (P, r) => wheatPaint(P, r, 2),
	wheat_3: (P, r) => wheatPaint(P, r, 3),
	pumpkin_side: (P, r) => gourdSide(P, r, [228, 146, 40], 4),
	pumpkin_top: (P, r) => {
		// ribs running out from the stalk
		for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
			const a = Math.atan2(y - 7.5, x - 7.5), d = Math.hypot(x - 7.5, y - 7.5);
			P.px(x, y, scl([228, 146, 40], 0.78 + (0.5 + 0.5 * Math.cos(a * 8)) * 0.3 - d * 0.006 + (txHash(x, y, 16, 502) - 0.5) * 0.06));
		}
		P.border([170, 98, 24]); P.hline(1, 1, 14, [250, 184, 74]);
		P.rect(6, 6, 4, 4, [112, 128, 56]); P.rect(7, 7, 2, 2, [82, 100, 40]); P.px(6, 6, [148, 162, 80]); P.px(9, 9, [66, 82, 34]);
	},
	pumpkin_face: (P, r) => {
		gourdSide(P, r, [228, 146, 40], 4);
		txStamp(P, [
			'................', '................', '................', '................', '..X...X.........', '.XXX.XXX........', 'XXXX.XXXX.......', '......XX........',
			'.....XXXX.......', '.X..X..X..X.....', '.XXXXXXXXXXXX...', '..X.XXXXXX.X....', '................', '................', '................', '................',
		], { X: [70, 34, 10] });
		P.px(3, 7, [252, 196, 96]); P.px(10, 7, [252, 196, 96]); P.px(5, 9, [252, 196, 96]); P.px(2, 11, [252, 196, 96]);   // the lit rims of the cuts
	},
	melon_side: (P, r) => melonPaint(P, r, false),
	melon_top: (P, r) => melonPaint(P, r, true),
};
for (let i = 0; i < 16; i++) {
	// wool: a basket weave of two-pixel threads, two over and two under, each lit along its upper
	// edge and dark underneath; dark wool shows its weave more strongly
	TILE_PAINTERS['wool_' + i] = ((idx) => (P, r) => {
		const c = WOOL_PALETTE[idx], lift = 0.055 + 0.06 * (1 - (c[0] + c[1] + c[2]) / 765);
		for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
			const horiz = (((x >> 2) + (y >> 2)) & 1) === 0, over = ((horiz ? y : x) & 1) === 0;
			P.px(x, y, scl(c, (over ? 1 + lift : 1 - lift) * (horiz ? 1.02 : 0.98) + (txHash(x, y, 16, 600 + idx) - 0.5) * 0.045));
		}
	})(i);
}
/** A red blanket with a fine quilted weave. */
function blanket(P, rng) {
	P.fill([182, 46, 40]);
	for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) P.px(x, y, scl([182, 46, 40], 1 + (((x + y) & 3) === 0 ? -0.07 : 0) + (txHash(x, y, 16, 551) - 0.5) * 0.06));
}
/** Fired clay in quiet horizontal courses. */
function terracottaPaint(P, rng, ramp) {
	txBlotch(P, (x, y) => 0.5 + (txFbm(x, y, 4, 53, 2) * 0.6 + txNoise(x, y * 2, 4, 54) * 0.4 - 0.5) * 1.7, ramp, null, false, 0.03);
	txGrain(P, 0.02, 53);
	for (const y of [3, 8, 12]) P.hline(y, 0, 15, scl(ramp[1], 0.93));
}
/** A chest: oak boards in a dark frame, `seam` drawing the split between the lid and the body.
    The chest is 14/16 high, so its faces show rows 2 to 15 of the tile. */
function chestWood(P, rng, seam) {
	for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) P.px(x, y, scl([176, 132, 78], (y < 8 ? 1.05 : 1) * (0.95 + txHash(x, y, 16, 371) * 0.1)));
	P.border([92, 64, 36]); P.hline(1, 1, 14, [216, 174, 114]); P.vline(1, 2, 14, [204, 162, 104]);
	if (seam) {
		P.hline(7, 1, 14, [66, 46, 26]); P.hline(8, 1, 14, [206, 164, 104]);
		P.px(2, 2, [120, 86, 48]); P.px(13, 2, [120, 86, 48]); P.px(2, 14, [120, 86, 48]); P.px(13, 14, [120, 86, 48]);   // corner braces
	}
}
/** The side of a TNT block: four sticks taped round with a white band that carries the name. */
function tntSide(P) {
	for (let x = 0; x < 16; x++) {
		const edge = x % 4 === 3, lit = x % 4 === 0;
		for (const y of [0, 1, 2, 3, 4, 11, 12, 13, 14, 15]) P.px(x, y, scl([198, 60, 44], (edge ? 0.62 : lit ? 1.1 : 1) * (y === 0 || y === 15 ? 0.78 : 1)));
	}
	P.rect(0, 5, 16, 6, [232, 228, 216]); P.hline(5, 0, 15, [250, 248, 240]); P.hline(10, 0, 15, [186, 180, 166]);
	txStamp(P, ['................', '................', '................', '................', '................', '................', '..TTT.N..N.TTT..', '..T...NN.N..T...',
		'..T...N.NN..T...', '..T...N..N..T...', '................', '................', '................', '................', '................', '................'], { T: [36, 30, 32], N: [36, 30, 32] });
}
/** The ends of the sticks; from above, round the fuse. */
function tntEnd(P, top) {
	const base = top ? [198, 60, 44] : [170, 48, 36];
	for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
		const ex = x === 7 || x === 15, ey = y === 7 || y === 15, lx = x === 0 || x === 8, ly = y === 0 || y === 8;
		P.px(x, y, scl(base, (ex || ey ? 0.66 : 1) * (lx || ly ? 1.1 : 1) * (0.96 + txHash(x, y, 16, 391) * 0.08)));
	}
	if (top) {
		P.rect(5, 5, 6, 6, [60, 40, 34]); P.rect(6, 6, 4, 4, [236, 226, 206]); P.hline(6, 6, 9, [252, 248, 236]);
		P.rect(7, 7, 2, 2, [50, 36, 32]); P.px(8, 7, [120, 96, 60]);
	} else txGrain(P, 0.03, 392);
}
/** A melon: light stripes winding up a dark green rind. */
function melonPaint(P, rng, top) {
	for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
		const s = top ? y : x, wob = Math.round((txNoise(top ? x : y, 0, 4, 401) - 0.5) * 1.6), k = (s + wob) % 4;
		P.px(x, y, k === 1 || k === 2 ? scl([150, 204, 78], 0.93 + txHash(x, y, 16, 402) * 0.12) : scl([60, 118, 36], 0.9 + txHash(x, y, 16, 403) * 0.2));
	}
	if (top) { P.border([44, 92, 28]); P.hline(1, 1, 14, [128, 182, 70]); P.rect(6, 6, 2, 2, [92, 70, 40]); }
}
const DEEP = [86, 86, 88], DEEP_D = [60, 60, 62], DEEP_L = [108, 108, 110];
const TUFF = [110, 110, 102];
const deepOre = (kind) => (P, r) => { deepslatePaint(P, r); oreBlobs(P, r, kind); };

/* ------------------------------------------------------------- deepslate & later tiles
   Appended after the original tiles, so every tile that existed keeps its index. */
Object.assign(TILE_PAINTERS, {
	deepslate: (P, r) => deepslatePaint(P, r),
	deepslate_top: (P, r) => deepslatePaint(P, r, true),
	cobbled_deepslate: (P, r) => stonePack(P, r, { n: 8, lo: 64, hi: 108, bed: [36, 36, 38], gap: 0, rim: 2.0, amt: 0.2 }),
	polished_deepslate: (P, r) => {
		P.fill([86, 86, 90]);
		for (let y = 1; y < 15; y++) for (let x = 1; x < 15; x++) P.px(x, y, scl([86, 86, 90], 0.97 + txNoise(x, y * 3, 4, 761) * 0.06));
		P.border([62, 62, 66]); P.hline(1, 1, 14, [112, 112, 116]); P.vline(1, 1, 14, [106, 106, 110]);
		P.hline(14, 1, 14, [72, 72, 76]); P.vline(14, 1, 14, [72, 72, 76]);
	},
	deepslate_bricks: (P, r) => stoneBricksPaint(P, r, false, { mortar: [46, 46, 48], brick: [88, 88, 92], hi: [104, 104, 108], lo: [68, 68, 72], crack: [56, 56, 60] }),
	deepslate_tiles: (P, r) => {
		// sixteen small tiles, each bevelled, in a dark joint
		P.fill([42, 42, 44]);
		for (let row = 0; row < 4; row++) for (let cell = 0; cell < 4; cell++) brickFace(P, r, cell * 4, row * 4, 3, 3, scl([86, 86, 90], 0.9 + r() * 0.2));
	},
	chiseled_deepslate: (P, r) => {
		deepslatePaint(P, r); P.border(DEEP_L);
		P.rect(2, 2, 12, 12, [52, 52, 56]); P.hline(2, 2, 13, [34, 34, 38]); P.vline(2, 2, 13, [34, 34, 38]); P.hline(13, 2, 13, [76, 76, 80]); P.vline(13, 2, 13, [76, 76, 80]);
		txStamp(P, ['................', '................', '................', '................', '................', '.......hh.......', '......hLLh......', '.....hLLLLh.....',
			'.....LLLLLL.....', '......LLLL......', '.......LL.......', '................', '................', '................', '................', '................'], { h: [134, 134, 138], L: [100, 100, 104] });
	},
	reinforced_deepslate: (P, r) => {
		P.fill([56, 56, 60]);
		for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) if ((x * 3 + y * 5) % 7 < 2) P.shade(x, y, 1.12);
		P.border([104, 104, 110]); P.rect(2, 2, 12, 12, [38, 38, 42]);
		P.hline(2, 2, 13, [28, 28, 32]); P.vline(2, 2, 13, [28, 28, 32]); P.hline(13, 2, 13, [48, 48, 52]);
		P.rect(4, 4, 8, 8, [62, 62, 66]); P.hline(4, 4, 11, [84, 84, 88]);
		for (const [x, y] of [[3, 3], [12, 3], [3, 12], [12, 12]]) { P.px(x, y, [156, 156, 162]); P.px(x + 1, y, [116, 116, 122]); P.px(x, y + 1, [116, 116, 122]); }
	},
	tuff: (P, r) => {
		// volcanic tuff: even ash-grey over slow patches, flecked with pale crystals and dark grit
		txRock(P, TUFF, 75, 0.1, 3);
		for (let i = 0; i < 8; i++) { const x = r() * 16 | 0, y = r() * 16 | 0; P.px(x, y, [160, 160, 152]); if (r() < 0.5) P.px(x + 1, y + 1, [80, 80, 74]); }
		for (let i = 0; i < 7; i++) P.px(r() * 16 | 0, r() * 16 | 0, [76, 76, 70]);
	},
	polished_tuff: (P, r) => {
		P.fill([112, 112, 105]);
		for (let y = 1; y < 15; y++) for (let x = 1; x < 15; x++) P.px(x, y, scl([112, 112, 105], 0.97 + txNoise(x, y * 3, 4, 771) * 0.06));
		P.border([88, 88, 82]); P.hline(1, 1, 14, [132, 132, 124]);
		P.hline(14, 1, 14, [96, 96, 90]); P.vline(14, 1, 14, [96, 96, 90]);
	},
	tuff_bricks: (P, r) => stoneBricksPaint(P, r, false, { mortar: [80, 80, 74], brick: [114, 114, 106], hi: [128, 128, 120], lo: [92, 92, 86], crack: [78, 78, 72] }),
	stonebricks_mossy: (P, r) => { stoneBricksPaint(P, r, false); txMoss(P, 151, 0.6, [62, 96, 46], [88, 132, 60], [124, 168, 84]); },
	deepslate_coal_ore: deepOre('coal'),
	deepslate_copper_ore: deepOre('copper'),
	deepslate_iron_ore: deepOre('iron'),
	deepslate_gold_ore: deepOre('gold'),
	deepslate_lapis_ore: deepOre('lapis'),
	deepslate_redstone_ore: deepOre('redstone'),
	deepslate_diamond_ore: deepOre('diamond'),
	deepslate_emerald_ore: deepOre('emerald'),
	cut_sandstone: (P, r) => {
		// four squares, each raised and bevelled
		P.fill([198, 184, 136]);
		for (let row = 0; row < 2; row++) for (let cell = 0; cell < 2; cell++) brickFace(P, r, cell * 8, row * 8, 7, 7, scl([220, 207, 158], 0.97 + r() * 0.06));
		P.hline(15, 0, 15, [176, 162, 116]); P.vline(15, 0, 15, [176, 162, 116]);
	},
	chiseled_sandstone: (P, r) => {
		P.fill([222, 209, 160]);
		txGrain(P, 0.02, 81);
		P.border([196, 182, 134]); P.hline(1, 1, 14, [238, 226, 180]); P.vline(1, 1, 14, [234, 222, 176]);
		P.hline(14, 1, 14, [184, 170, 124]); P.vline(14, 1, 14, [184, 170, 124]);
		// a face cut in relief, the way the old builders signed their work
		txStamp(P, ['................', '................', '................', '................', '....LL....LL....', '....LL....LL....', '....hh.LL.hh....', '.....LLLLLL.....',
			'.....LLLLLL.....', '.....LL..LL.....', '.....hL..Lh.....', '................', '................', '................', '................', '................'], { L: [172, 156, 108], h: [242, 231, 186] });
	},
	smooth_sandstone: (P, r) => {
		P.fill([228, 215, 166]);
		for (let y = 1; y < 15; y++) for (let x = 0; x < 16; x++) P.px(x, y, scl([228, 215, 166], (y % 4 === 3 ? 0.95 : 1) * (0.985 + txHash(x, y, 16, 82) * 0.03)));
		P.hline(0, 0, 15, [242, 231, 186]); P.hline(15, 0, 15, [198, 184, 138]);
	},
	orange_terracotta: (P, r) => terracottaPaint(P, r, [[144, 70, 30], [156, 80, 34], [164, 86, 38], [174, 94, 44]]),
	blue_terracotta: (P, r) => terracottaPaint(P, r, [[58, 45, 76], [68, 53, 86], [74, 59, 91], [84, 68, 102]]),
	netherrack: (P, r) => {
		// flesh-red rock, pocked and veined
		txBlotch(P, (x, y) => 0.5 + (txFbm(x, y, 3, 85, 2) - 0.5) * 2.0, [[66, 22, 24], [86, 32, 32], [102, 42, 40], [120, 54, 50]], null, false, 0.06);
		txGrain(P, 0.03, 86);
		for (let i = 0; i < 5; i++) { const x = r() * 16 | 0, y = r() * 15 | 0; P.px(x, y, [52, 14, 18]); P.px(x + 1, y + 1, [134, 64, 56]); }
	},
	magma: (P, r) => {
		// a dark crust cracked open on to the melt: the cracks glow hottest
		const C = txCells(r, 8), tone = [];
		for (let i = 0; i < C.n; i++) tone.push(0.8 + r() * 0.5);
		for (let i = 0; i < 256; i++) {
			const e = C.edge[i];
			P.px(i & 15, i >> 4, e < 0.62 ? mixT([255, 214, 104], [232, 96, 16], e / 0.62) : scl([56, 24, 14], tone[C.cell[i]] * (0.92 + txHash(i & 15, i >> 4, 16, 87) * 0.16)));
		}
	},
	crying_obsidian: (P, r) => {
		obsidianPaint(P, r);
		for (let i = 0; i < 5; i++) {
			const x = r() * 16 | 0, y0 = r() * 7 | 0, len = 3 + (r() * 6 | 0), end = Math.min(15, y0 + len);
			P.vline(x, y0, end, [148, 84, 220]); P.px(x, y0, [196, 140, 250]);
			P.px(x, end, [216, 164, 255]); if (x < 15) P.px(x + 1, y0 + 1, [110, 58, 170]);
		}
	},
	lava: (P, r) => {
		// the melt: a crust of darker red drifting on orange, with yellow where it is hottest
		txBlotch(P, (x, y) => 0.5 + (txFbm(x, y, 3, 131, 2) - 0.5) * 2.0, [[168, 40, 8], [222, 78, 10], [246, 120, 16], [254, 174, 38], [255, 222, 104]], null, false, 0.05);
	},
	pressure_plate: (P, r) => {
		P.fill([100, 102, 108]);
		P.rect(1, 1, 14, 14, [134, 136, 144]);
		txGrain(P, 0.02, 141);
		P.hline(1, 1, 14, [172, 174, 182]); P.vline(1, 1, 14, [164, 166, 174]);
		P.hline(14, 1, 14, [96, 98, 106]); P.vline(14, 1, 14, [102, 104, 112]);
	},
	white_carpet: (P, r) => TILE_PAINTERS.wool_0(P, r),
	// every part of this tile is metal: the bar boxes sample whatever piece of it they cover
	iron_bars: (P, r) => {
		// stripes two pixels wide, a lit one and a shaded one, so that any two columns the bars cut
		// from it read as a round of iron
		for (let x = 0; x < 16; x++) {
			const k = ((x >> 1) & 1 ? 1.08 : 0.86) * (0.97 + txHash(x >> 1, 0, 16, 161) * 0.08);
			for (let y = 0; y < 16; y++) P.px(x, y, scl([146, 148, 156], k * (0.985 + txHash(x, y, 16, 162) * 0.03)));
		}
	},
	cobweb: (P, r) => {
		// threads flung from the top left corner, strung round with two arcs
		P.fill([0, 0, 0], 0);
		const a = [242, 244, 250], b = [212, 216, 228];
		for (let i = 0; i < 16; i++) { P.px(i, Math.round(i * 3 / 15), a); P.px(i, i, a); P.px(Math.round(i * 3 / 15), i, a); }
		for (const R of [5.5, 10.5]) for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
			if (Math.abs(Math.hypot(x, y) - R) < 0.5 && y <= x / 5 + 1 && x <= y / 5 + 1) P.px(x, y, b);
		}
	},
	end_frame_side: (P, r) => {
		// pale end stone above, a course of green-grey stone below
		txBlotch(P, (x, y) => 0.5 + (txFbm(x, y, 4, 171, 2) - 0.5) * 1.5, [[206, 210, 150], [218, 222, 164], [230, 234, 180]], 0);
		P.rect(0, 11, 16, 5, [104, 112, 100]); P.hline(11, 0, 15, [62, 68, 60]); P.hline(12, 0, 15, [132, 140, 126]);
		P.hline(14, 0, 15, [84, 92, 82]); P.hline(15, 0, 15, [70, 76, 68]);
	},
	end_frame_top: (P, r) => {
		txBlotch(P, (x, y) => 0.5 + (txFbm(x, y, 4, 172, 2) - 0.5) * 1.5, [[206, 210, 150], [218, 222, 164], [230, 234, 180]], 0);
		P.border([190, 194, 138]); P.hline(1, 1, 14, [242, 246, 196]);
		P.rect(4, 4, 8, 8, [44, 92, 62]); P.rect(5, 5, 6, 6, [26, 66, 44]); P.hline(5, 5, 10, [16, 44, 30]); P.vline(5, 5, 10, [16, 44, 30]);
	},
	end_frame_eye_top: (P, r) => {
		TILE_PAINTERS.end_frame_top(P, r);
		P.rect(5, 6, 6, 4, [170, 226, 186]); P.rect(6, 7, 4, 2, [196, 240, 204]);
		P.rect(7, 7, 2, 2, [18, 50, 34]); P.px(6, 7, [240, 252, 236]);
	},
	end_frame_bottom: (P, r) => {
		txBlotch(P, (x, y) => 0.5 + (txFbm(x, y, 4, 173, 2) - 0.5) * 1.5, [[88, 96, 86], [100, 108, 98], [112, 120, 108]], 0);
		P.border([74, 80, 72]);
	},
	end_portal: (P, r) => {
		// a starfield
		P.fill([8, 7, 16]);
		const cols = [[96, 226, 206], [170, 118, 236], [244, 240, 226], [104, 210, 130], [234, 164, 204], [70, 150, 230]];
		for (let i = 0; i < 40; i++) P.px(r() * 16 | 0, r() * 16 | 0, cols[r() * cols.length | 0]);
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
