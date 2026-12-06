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
		shadeTop(c, k) { for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) { const i = (y * TILE + x) * 4; d[i] += c[0] * k * (1 - y / 4); d[i + 1] += c[1] * k * (1 - y / 4); d[i + 2] += c[2] * k * (1 - y / 4); } },
		done() { ctx.putImageData(img, 0, 0); return cv; }
	};
	return P;
}

const clamp255 = (v) => Math.max(0, Math.min(255, v | 0));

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

function cobblePaint(P, rng) {
	P.fill(STONE);
	for (let i = 0; i < 9; i++) {
		const x = rng() * 13 | 0, y = rng() * 13 | 0, w = 3 + (rng() * 3 | 0), h = 3 + (rng() * 2 | 0);
		const g = 100 + (rng() * 55 | 0);
		P.rect(x, y, w, h, [g, g, g]);
		P.hline(y, x, x + w - 1, [g + 20, g + 20, g + 20]);
		P.hline(y + h - 1, x, x + w - 1, [g - 30, g - 30, g - 30]);
	}
}
function stonePaint(P, rng) { P.speck(STONE, 7); P.blobs([110, 110, 110], 4, true); P.blobs([138, 138, 138], 3, true); }
function orePaint(P, rng, c, n) {
	stonePaint(P, rng);
	oreBlobs(P, rng, c, n);
}
/** Mineral specks laid over whichever rock the painter already put down. */
function oreBlobs(P, rng, c, n) {
	for (let i = 0; i < n; i++) {
		const x = 1 + (rng() * 12 | 0), y = 1 + (rng() * 12 | 0);
		P.rect(x, y, 2, 2, c);
		P.px(x, y, [clamp255(c[0] + 45), clamp255(c[1] + 45), clamp255(c[2] + 45)]);   // sparkle
		P.px(x + 1, y + 1, [clamp255(c[0] - 30), clamp255(c[1] - 30), clamp255(c[2] - 30)]);
	}
}
/** Cobbled stones: `g0..g1` is the brightness range of the stones, mortar shows between them. */
function cobbleTile(P, rng, mortar, g0, g1) {
	P.fill(mortar);
	for (let i = 0; i < 10; i++) {
		const x = (rng() * 13 | 0), y = (rng() * 13 | 0), w = 3 + (rng() * 3 | 0), h = 3 + (rng() * 2 | 0);
		const g = g0 + (rng() * (g1 - g0) | 0);
		P.rect(x, y, w, h, [g, g, g]);
		P.hline(y, x, x + w - 1, [g + 22, g + 22, g + 22]);
		P.vline(x, y, y + h - 1, [g + 14, g + 14, g + 14]);
		P.hline(y + h - 1, x, x + w - 1, [g - 28, g - 28, g - 28]);
	}
}
const STONE_BRICK_PAL = { mortar: [122, 122, 122], brick: [138, 138, 138], hi: [150, 150, 150], lo: [110, 110, 110], crack: [95, 95, 95] };
function stoneBricksPaint(P, rng, cracked, pal) {
	pal = pal || STONE_BRICK_PAL;
	P.fill(pal.mortar);
	for (let row = 0; row < 2; row++) {
		const y = row * 8;
		const off = (row % 2) * 8;
		for (let b = 0; b < 2; b++) {
			const x = (off + b * 8) % 16;
			P.rect(x + 1, y + 1, 6, 6, pal.brick);
			P.hline(y + 1, x + 1, x + 6, pal.hi);
			P.hline(y + 6, x + 1, x + 6, pal.lo);
			if (cracked && ((row + b) % 2 === 0)) { P.vline(x + 3, y + 2, y + 5, pal.crack); P.vline(x + 4, y + 3, y + 5, pal.crack); }
		}
	}
}
function planksPaint(P, rng, base) {
	base = base || WOOD;
	P.speck(base, 6);
	for (let r = 0; r < 4; r++) {
		const y = r * 4;
		P.hline(y + 3, 0, 15, [base[0] - 40, base[1] - 40, base[2] - 40]);
		P.hline(y, 0, 15, [base[0] + 14, base[1] + 14, base[2] + 14]);
		const nx = rng() * 15 | 0;
		P.px(nx, y + 1, [70, 55, 40]); P.px(nx, y + 2, [70, 55, 40]);
	}
}
function logSidePaint(P, rng, c) {
	P.fill([c[0] - 8, c[1] - 8, c[2] - 8]);
	// bark streaks
	for (let x = 0; x < 16; x++) {
		const k = ((x * 7919) % 5) - 2;
		P.vline(x, 0, 15, [c[0] + k * 9, c[1] + k * 9, c[2] + k * 9]);
		if (x % 3 === 0) P.vline(x, 3, 12, [c[0] + k * 9 - 22, c[1] + k * 9 - 22, c[2] + k * 9 - 20]);
	}
	P.blobs([c[0] - 35, c[1] - 35, c[2] - 35], 3, true);
	// a knot
	const kx = 3 + (rng() * 10 | 0), ky = 3 + (rng() * 8 | 0);
	P.rect(kx, ky, 2, 3, [c[0] - 42, c[1] - 42, c[2] - 42]);
	P.px(kx, ky, [c[0] - 55, c[1] - 55, c[2] - 55]);
}
function logTopPaint(P, rng, c) {
	P.fill([c[0] - 20, c[1] - 20, c[2] - 20]);
	for (let ring = 7; ring > 0; ring -= 2) {
		for (let a = 0; a < 60; a++) {
			const t = a / 60 * Math.PI * 2;
			P.px(Math.round(8 + Math.cos(t) * ring), Math.round(8 + Math.sin(t) * ring), [c[0] + ring * 3, c[1] + ring * 3, c[2] + ring * 3]);
		}
	}
	P.px(8, 8, [60, 45, 30]); P.px(7, 8, [60, 45, 30]); P.px(8, 7, [50, 38, 26]);
}
function leafPaint(P, rng, c) {
	P.speck(c, 22);
	// layered depth: dark clusters + light clusters
	P.blobs([c[0] - 30, c[1] - 30, c[2] - 24], 7, true);
	P.blobs([c[0] + 22, c[1] + 24, c[2] + 16], 5, true);
	P.holes(0.16);
}
function bricksPaint(P, rng) {
	P.fill([180, 168, 158]);
	for (let row = 0; row < 4; row++) {
		const y = row * 4;
		const off = (row % 2) * 8;
		for (let b = 0; b < 2; b++) {
			const x = (off + b * 8) % 16;
			P.rect(x, y + 1, 7, 3, [150, 97, 83]);
			P.rect(x, y + 1, 7, 1, [160, 107, 93]);
		}
	}
}
function stoneBricksPaint(P, rng, cracked) {
	P.fill([122, 122, 122]);
	for (let row = 0; row < 2; row++) {
		const y = row * 8;
		const off = (row % 2) * 8;
		for (let b = 0; b < 2; b++) {
			const x = (off + b * 8) % 16;
			P.rect(x + 1, y + 1, 6, 6, [138, 138, 138]);
			P.hline(y + 1, x + 1, x + 6, [150, 150, 150]);
			P.hline(y + 6, x + 1, x + 6, [110, 110, 110]);
			if (cracked && ((row + b) % 2 === 0)) { P.vline(x + 3, y + 2, y + 5, [95, 95, 95]); P.vline(x + 4, y + 3, y + 5, [95, 95, 95]); }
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
	grass_top: (P, r) => {
		P.speck(GRASS, 13);
		P.blobs([92, 152, 52], 6, true);
		P.blobs([122, 190, 74], 5, true);
		for (let i = 0; i < 26; i++) {
			const x = r() * 15 | 0, y0 = r() * 12 | 0, h = 2 + (r() * 3 | 0);
			P.vline(x, y0, y0 + h, r() < 0.5 ? [88, 146, 50] : [128, 196, 78]);
		}
	},
	grass_top: (P, r) => {
		P.speck(GRASS, 13);
		P.blobs([92, 152, 52], 6, true);
		P.blobs([122, 190, 74], 5, true);
		// grass blade streaks
		for (let i = 0; i < 26; i++) {
			const x = r() * 15 | 0, y0 = r() * 12 | 0, h = 2 + (r() * 3 | 0);
			P.vline(x, y0, y0 + h, r() < 0.5 ? [88, 146, 50] : [128, 196, 78]);
		}
	},
	grass_side: (P, r) => {
		P.speck(DIRT, 9);
		P.blobs([110, 76, 50], 5, true);
		P.blobs([150, 110, 80], 4, true);
		for (let x = 0; x < 16; x++) {
			const h = 2 + (r() * 3 | 0);
			for (let y = 0; y < h; y++) P.px(x, y, [GRASS[0] + (r() * 16 - 8), GRASS[1] + (r() * 16 - 8), GRASS[2] + (r() * 10 - 5)]);
			if (r() < 0.4) P.px(x, h, [GRASS[0] - 12, GRASS[1] - 10, GRASS[2] - 6]);
		}
	},
	dirt: (P, r) => {
		P.speck(DIRT, 9);
		P.blobs([110, 76, 50], 6, true);
		P.blobs([150, 110, 80], 5, true);
		for (let i = 0; i < 6; i++) P.px(r() * 16 | 0, r() * 16 | 0, [128, 116, 100]);
	},
	stone: (P, r) => {
		P.speck(STONE, 7);
		P.blobs([112, 112, 112], 4, true);
		P.blobs([138, 138, 138], 4, true);
		// faint cracks
		for (let c = 0; c < 2; c++) {
			let x = r() * 16 | 0, y = r() * 16 | 0;
			for (let s = 0; s < 5; s++) { P.px(x, y, [98, 98, 98]); x += r() < 0.5 ? 1 : 0; y += r() < 0.7 ? 1 : 0; }
		}
	},
	cobble: (P, r) => cobbleTile(P, r, [78, 78, 78], 100, 155),
	mossy: (P, r) => { cobblePaint(P, r); for (let i = 0; i < 22; i++) P.px(r() * 16 | 0, r() * 16 | 0, [88, 120, 60]); },
	bricks: bricksPaint,
	stonebricks: (P, r) => stoneBricksPaint(P, r, false),
	stonebricks_cracked: (P, r) => stoneBricksPaint(P, r, true),
	sand: (P, r) => {
		P.speck(SAND, 7);
		// wind ripples
		for (const y of [3, 8, 13]) {
			for (let x = 0; x < 16; x++) {
				if ((x + y) % 4 !== 3) P.px(x, (y + (x % 3 === 0 ? 1 : 0)) % 16, [206, 193, 146]);
			}
		}
		P.blobs([228, 216, 170], 3, false);
	},
	sandstone_top: (P, r) => P.speck([216, 203, 155], 4),
	sandstone_side: (P, r) => { P.speck([216, 203, 155], 5); P.hline(0, 0, 15, [190, 176, 128]); P.hline(15, 0, 15, [190, 176, 128]); P.hline(7, 0, 15, [200, 187, 139]); P.rect(0, 8, 16, 1, [204, 191, 143]); },
	gravel: (P, r) => {
		P.fill([128, 120, 118]);
		for (let i = 0; i < 22; i++) {
			const x = r() * 14 | 0, y = r() * 14 | 0;
			const g = 85 + (r() * 80 | 0);
			P.rect(x, y, 2, 2, [g, g - 4, g - 8]);
			P.px(x, y, [g + 20, g + 16, g + 12]);
			P.px(x + 1, y + 1, [g - 22, g - 26, g - 30]);
		}
	},
	snow: (P, r) => {
		P.speck(SNOWC, 4);
		// sparkle dots
		for (let i = 0; i < 8; i++) P.px(r() * 16 | 0, r() * 16 | 0, [255, 255, 255]);
		P.blobs([228, 236, 246], 3, true);
	},
	snow_side: (P, r) => { P.speck(DIRT, 9); for (let x = 0; x < 16; x++) { const h = 3 + (r() * 2 | 0); for (let y = 0; y < h; y++) P.px(x, y, [SNOWC[0] - (r() * 6), SNOWC[1] - (r() * 4), SNOWC[2]]); } },
	log_oak: (P, r) => logSidePaint(P, r, DARKWOOD),
	log_oak_top: (P, r) => logTopPaint(P, r, DARKWOOD),
	log_pine: (P, r) => logSidePaint(P, r, PINEB),
	log_pine_top: (P, r) => logTopPaint(P, r, PINEB),
	leaves_oak: (P, r) => leafPaint(P, r, LEAFO),
	leaves_pine: (P, r) => leafPaint(P, r, LEAFP),
	planks: (P, r) => {
		const base = WOOD;
		P.speck(base, 6);
		for (let row = 0; row < 4; row++) {
			const y = row * 4;
			P.hline(y, 0, 15, [base[0] - 42, base[1] - 42, base[2] - 42]);
			P.hline(y + 1, 0, 15, [base[0] + 12, base[1] + 12, base[2] + 12]);
			// wavy grain
			let gy = y + 2;
			for (let x = 0; x < 16; x++) {
				P.px(x, gy, [base[0] - 18, base[1] - 18, base[2] - 18]);
				if (r() < 0.3) gy = Math.max(y + 2, Math.min(y + 3, gy + (r() < 0.5 ? 1 : -1)));
			}
			const nx = row % 2 === 0 ? 2 : 13;
			P.px(nx, y + 1, [70, 55, 40]); P.px(nx, y + 2, [70, 55, 40]);
		}
	},
	bookshelf: (P, r) => {
		planksPaint(P, r);
		P.rect(0, 0, 16, 2, [140, 110, 66]); P.rect(0, 7, 16, 2, [140, 110, 66]); P.rect(0, 14, 16, 2, [140, 110, 66]);
		const spineCols = [[170, 60, 50], [70, 100, 160], [90, 140, 70], [150, 120, 60], [120, 70, 140], [200, 180, 90]];
		for (const y0 of [2, 9]) { let x = 1; while (x < 15) { const c = spineCols[r() * spineCols.length | 0]; const w = 1 + (r() * 2 | 0); P.rect(x, y0, w, 5, c); P.px(x, y0 + 4, [c[0] * 0.7, c[1] * 0.7, c[2] * 0.7]); x += w + 1; } }
	},
	glass: (P, r) => { P.fill([0, 0, 0], 0); P.border([220, 235, 240], 0.85); P.px(3, 2, [255, 255, 255], 0.6); P.px(4, 3, [255, 255, 255], 0.6); P.px(5, 4, [255, 255, 255], 0.6); P.px(2, 3, [255, 255, 255], 0.4); P.px(3, 4, [255, 255, 255], 0.4); },
	water: (P, r) => { for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) { const k = Math.sin((x + y * 2) * 0.8) * 10; P.px(x, y, [52 + k, 110 + k, 205 + k * 0.5], 0.72); } },
	ice: (P, r) => { P.speck([145, 183, 235], 6, 0.9); P.px(4, 3, [255, 255, 255], 0.5); P.px(5, 4, [255, 255, 255], 0.4); P.vline(10, 8, 13, [190, 215, 245], 0.6); },
	packed_ice: (P, r) => P.speck([160, 196, 240], 5),
	coal_ore: (P, r) => orePaint(P, r, [35, 35, 35], 5),
	iron_ore: (P, r) => orePaint(P, r, [216, 175, 147], 5),
	gold_ore: (P, r) => orePaint(P, r, [252, 222, 112], 5),
	diamond_ore: (P, r) => orePaint(P, r, [93, 236, 245], 4),
	redstone_ore: (P, r) => orePaint(P, r, [255, 60, 50], 5),
	lapis_ore: (P, r) => orePaint(P, r, [38, 85, 204], 5),
	emerald_ore: (P, r) => orePaint(P, r, [23, 217, 111], 3),
	copper_ore: (P, r) => orePaint(P, r, COPPER, 5),
	obsidian: (P, r) => { P.speck([18, 16, 28], 5); P.blobs([70, 45, 110], 4, true); P.blobs([45, 30, 75], 3, false); },
	bedrock: (P, r) => { for (let y = 0; y < 16; y += 2) for (let x = 0; x < 16; x += 2) { const g = 40 + (r() * 55 | 0); P.rect(x, y, 2, 2, [g, g, g]); } },
	glowstone: (P, r) => { P.speck([252, 217, 137], 12); P.blobs([249, 144, 66], 5, true); P.blobs([255, 255, 210], 4, true); },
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
	terracotta: (P, r) => P.speck([152, 94, 67], 6),
	clay: (P, r) => P.speck([159, 164, 177], 5),
	iron_block: (P, r) => { P.speck(IRONC, 4); P.border([180, 180, 185]); P.blobs([205, 205, 210], 3, true); },
	gold_block: (P, r) => { P.speck(GOLDC, 5); P.border([215, 190, 60]); P.blobs([255, 245, 160], 3, true); },
	diamond_block: (P, r) => { P.speck([110, 210, 215], 4); P.blobs(DIAC, 6, true); P.border([70, 160, 165]); },
	emerald_block: (P, r) => { P.speck([60, 170, 90], 4); P.blobs(EMER, 6, true); P.border([40, 130, 65]); },
	coal_block: (P, r) => { P.speck([28, 28, 28], 4); P.blobs([45, 45, 45], 4, true); P.border([18, 18, 18]); },
	lapis_block: (P, r) => { P.speck([38, 85, 204], 8); P.blobs([90, 130, 225], 5, true); P.blobs([25, 60, 160], 4, true); },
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
	pumpkin_side: (P, r) => { P.speck([227, 144, 34], 8); for (const x of [2, 6, 10, 14]) P.vline(x, 0, 15, [200, 118, 24]); },
	pumpkin_top: (P, r) => { P.speck([227, 144, 34], 8); P.border([200, 118, 24]); P.rect(6, 6, 4, 4, [120, 130, 50]); },
	pumpkin_face: (P, r) => { TILE_PAINTERS.pumpkin_side(P, r); P.rect(3, 4, 3, 3, [60, 35, 10]); P.rect(10, 4, 3, 3, [60, 35, 10]); for (let x = 4; x < 12; x++) P.px(x, 10 + (x % 2), [60, 35, 10]); P.rect(6, 8, 4, 2, [60, 35, 10]); },
	melon_side: (P, r) => { P.speck([108, 158, 42], 6); for (const x of [1, 4, 7, 10, 13]) P.vline(x, 0, 15, [144, 200, 72]); },
	melon_top: (P, r) => { P.speck([108, 158, 42], 6); P.blobs([144, 200, 72], 6, true); },
};
for (let i = 0; i < 16; i++) {
	TILE_PAINTERS['wool_' + i] = ((idx) => (P, r) => { const c = WOOL_PALETTE[idx]; P.speck(c, 10); P.blobs([c[0] - 20, c[1] - 20, c[2] - 20], 6, true); P.blobs([c[0] + 15, c[1] + 15, c[2] + 15], 5, true); })(i);
}

/* ------------------------------------------------------------- deepslate & later tiles
   Appended after the original tiles, so every tile that existed keeps its index. */
const DEEP = [86, 86, 88], DEEP_D = [60, 60, 62], DEEP_L = [108, 108, 110];
const TUFF = [104, 104, 97];
function deepslatePaint(P, rng, top) {
	P.speck(DEEP, 4);
	if (top) { P.blobs(DEEP_D, 7, true); P.blobs(DEEP_L, 5, true); return; }
	// vertical striations, as if the rock had been squeezed from below
	for (let x = 0; x < 16; x++) {
		const k = (((x * 5 + 2) % 7) - 3) * 4;
		P.vline(x, 0, 15, [DEEP[0] + k, DEEP[1] + k, DEEP[2] + k]);
	}
	for (let i = 0; i < 7; i++) {
		const x = rng() * 16 | 0, y0 = rng() * 9 | 0, h = 4 + (rng() * 7 | 0);
		P.vline(x, y0, Math.min(15, y0 + h), DEEP_D);
	}
	P.blobs(DEEP_L, 3, false);
}
const deepOre = (c, n) => (P, r) => { deepslatePaint(P, r); oreBlobs(P, r, c, n); };

Object.assign(TILE_PAINTERS, {
	deepslate: (P, r) => deepslatePaint(P, r),
	deepslate_top: (P, r) => deepslatePaint(P, r, true),
	cobbled_deepslate: (P, r) => cobbleTile(P, r, [40, 40, 42], 60, 96),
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
	tuff: (P, r) => { P.speck(TUFF, 7); P.blobs([84, 84, 78], 6, true); P.blobs([122, 122, 114], 4, true); },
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
