/* Mobs: boxy Minecraft-style models in painted skins, AI, spawning, drops. */
'use strict';

/* ------------------------------------------------------------------ skin kit */
/* Every part of a mob is a box wearing a pixel-art skin. One small canvas holds the six
   faces of a part, painted here in code and shared by every mob of the species; each face
   is shaded by its direction through vertex colours (bright top, darker sides, dark
   underside). The scene lights nothing, so that shading is what makes a boxy model read
   as a solid body. Only the tint - hurt flash, daylight, a villager's robe - is per mob.
   The faces are painted in the colours they are meant to be seen in: this renderer shows
   canvas colours as they are. */
const SKIN_PX = 24;                       // skin pixels per metre: an 0.5 m head gets a 12x12 face
const FACE_SHADE = [0.78, 0.78, 1.0, 0.52, 0.88, 0.9];   // +x, -x, +y, -y, +z (back), -z (front)
const FACE_NAMES = ['right', 'left', 'top', 'bottom', 'back', 'front'];
const _skinCache = new Map();

const rgbOf = (c) => (typeof c === 'number' ? [(c >> 16) & 255, (c >> 8) & 255, c & 255] : c);
const mixc = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const tintc = (c, f) => [c[0] * f, c[1] * f, c[2] * f];
const clampC = (c) => [Math.max(0, Math.min(255, c[0])), Math.max(0, Math.min(255, c[1])), Math.max(0, Math.min(255, c[2]))];

/** Stable pseudo-random 0..1 per pixel and seed. */
function hash01(x, y, s) {
	let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s | 0, 1274126177);
	h = Math.imul(h ^ (h >>> 13), 1103515245);
	return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function strHash(str) { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h | 0; }
/** Smooth value noise in 0..1: `cell` is the size of its blobs in pixels. */
function vnoise(x, y, cell, s) {
	const fx = x / cell, fy = y / cell;
	const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
	const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
	const a = hash01(x0, y0, s), b = hash01(x0 + 1, y0, s), c = hash01(x0, y0 + 1, s), d = hash01(x0 + 1, y0 + 1, s);
	return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

/** A pixel buffer for one face of a part. x runs left to right as seen from outside, y from the top. */
function mkFace(W, H) {
	const buf = new Array(W * H).fill(null);
	const F = {
		W, H,
		px(x, y, c) { x = Math.round(x); y = Math.round(y); if (x < 0 || y < 0 || x >= W || y >= H) return; buf[y * W + x] = rgbOf(c); },
		get(x, y) { return buf[y * W + x]; },
		fill(c) { const rgb = rgbOf(c); for (let i = 0; i < buf.length; i++) buf[i] = rgb; },
		rect(x, y, w, h, c) { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) F.px(x + i, y + j, c); },
		hline(y, x0, x1, c) { for (let x = x0; x <= x1; x++) F.px(x, y, c); },
		vline(x, y0, y1, c) { for (let y = y0; y <= y1; y++) F.px(x, y, c); },
		border(c) { F.hline(0, 0, W - 1, c); F.hline(H - 1, 0, W - 1, c); F.vline(0, 0, H - 1, c); F.vline(W - 1, 0, H - 1, c); },
		/** Two marks set symmetrically about the middle: eyes, nostrils, buttons. */
		pair(y, dx, c, w = 1, h = 1) {
			const xx = Math.round(dx), yy = Math.round(y);
			F.rect(Math.round(W / 2 - xx - w / 2), yy, w, h, c);
			F.rect(Math.round(W / 2 + xx - w / 2), yy, w, h, c);
		},
		/** Per-pixel brightness jitter. */
		jitter(amt, s) { for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const k = 1 + (hash01(x, y, s) * 2 - 1) * amt; buf[y * W + x] = tintc(buf[y * W + x] || [255, 0, 255], k); } },
		/** Soft mottling between two colours. */
		mottle(cA, cB, cell, s) {
			const a = rgbOf(cA), b = rgbOf(cB);
			for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const n = (vnoise(x, y, cell, s) - 0.5) * 1.6 + 0.5; buf[y * W + x] = mixc(a, b, Math.max(0, Math.min(1, n))); }
		},
		/** Hard-edged blotches of `c` where the noise runs above `t`: patches, rust, spots. */
		blotch(c, cell, t, s) {
			const rgb = rgbOf(c);
			for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (vnoise(x, y, cell, s) > t) buf[y * W + x] = rgb;
		},
		/** Horizontal streaks (grain, bark, ribs): rows brightened and darkened by noise along x. */
		streaks(c, s, f) {
			for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
				const k = 1 + (vnoise(x, y, 1, s) - 0.5) * f;
				buf[y * W + x] = mixc(buf[y * W + x] || [255, 0, 255], rgbOf(c), Math.max(0, Math.min(1, k)));
			}
		},
	};
	return F;
}

/** The texture of a part: its six faces side by side on one small canvas. Cached per skin and size. */
function skinTexture(skin, w, h, d) {
	const key = skin.key + '|' + [w, h, d].map((v) => v.toFixed(3)).join('x');
	let tex = _skinCache.get(key);
	if (tex) return tex;
	const q = (v) => Math.max(1, Math.round(v * SKIN_PX));
	const fw = [q(d), q(d), q(w), q(w), q(w), q(w)], fh = [q(h), q(h), q(d), q(d), q(h), q(h)];
	const fx = [];
	let TW = 0;
	for (let f = 0; f < 6; f++) { fx[f] = TW; TW += fw[f]; }
	const TH = Math.max(...fh);
	const cv = document.createElement('canvas');
	cv.width = TW; cv.height = TH;
	const ctx = cv.getContext('2d');
	const img = ctx.createImageData(TW, TH);
	const seed = strHash(skin.key);
	for (let f = 0; f < 6; f++) {
		const F = mkFace(fw[f], fh[f]);
		skin.paint(FACE_NAMES[f], F, seed + f * 31);
		for (let y = 0; y < fh[f]; y++) for (let x = 0; x < fw[f]; x++) {
			const c = clampC(F.get(x, y) || [255, 0, 255]);     // magenta: a pixel no painter set
			const i = (y * TW + fx[f] + x) * 4;
			img.data[i] = Math.round(c[0]); img.data[i + 1] = Math.round(c[1]); img.data[i + 2] = Math.round(c[2]); img.data[i + 3] = 255;
		}
	}
	ctx.putImageData(img, 0, 0);
	tex = new THREE.CanvasTexture(cv);
	tex.magFilter = THREE.NearestFilter;
	tex.minFilter = THREE.NearestMipmapLinearFilter;   // crisp near by, calm at a distance
	tex.userData.faces = { fx, fw, fh, TW, TH };
	_skinCache.set(key, tex);
	return tex;
}

/** Point each face of a box at its own rectangle in the skin. */
function remapBoxUV(geo, L) {
	const uv = geo.attributes.uv;
	for (let f = 0; f < 6; f++) for (let v = 0; v < 4; v++) {
		const i = f * 4 + v;
		const u = uv.getX(i), w = uv.getY(i);
		uv.setXY(i, (L.fx[f] + 0.01 + u * (L.fw[f] - 0.02)) / L.TW, 1 - ((1 - w) * L.fh[f] + 0.01) / L.TH);
	}
	uv.needsUpdate = true;
}

/** A tint in the colour it is meant to be seen in (THREE.Color's setHex would darken it). */
function setTint(mat, c) {
	const rgb = rgbOf(c);
	mat.color.setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255);
	mat.userData.base = mat.color.clone();
}

/** A box of a model, at (px, py, pz) in metres. `skin` is a colour, or a skin as hide() makes
    one. With pivotTop the box hangs from its position (limbs swing from the top). */
function mkPart(parent, w, h, d, skin, px, py, pz, pivotTop) {
	const geo = new THREE.BoxGeometry(w, h, d);
	if (pivotTop) geo.translate(0, -h / 2, 0);
	const shade = new Float32Array(24 * 3);
	for (let f = 0; f < 6; f++) for (let v = 0; v < 4; v++) { const i = (f * 4 + v) * 3; shade[i] = shade[i + 1] = shade[i + 2] = FACE_SHADE[f]; }
	geo.setAttribute('color', new THREE.BufferAttribute(shade, 3));
	let mat;
	if (typeof skin !== 'object' || skin === null || Array.isArray(skin)) {
		mat = new THREE.MeshBasicMaterial({ vertexColors: true });
		setTint(mat, skin);
	} else {
		const tex = skinTexture(skin, w, h, d);
		remapBoxUV(geo, tex.userData.faces);
		mat = new THREE.MeshBasicMaterial({ map: tex, vertexColors: true });
		setTint(mat, skin.base === undefined ? 0xffffff : skin.base);
	}
	const m = new THREE.Mesh(geo, mat);
	m.position.set(px, py, pz);
	parent.add(m);
	return m;
}

/** Speckled body cover: a base colour with darker and lighter mottling and fine grain.
    o.detail = { front, back, top, ... } adds to a face after the cover. o.base tints the
    whole part (a robe drawn in neutral greys takes its profession's colour from it). */
function hide(key, base, o = {}) {
	const b = rgbOf(base), dark = tintc(b, o.dark ?? 0.86), light = tintc(b, o.light ?? 1.08);
	const cell = o.cell ?? 3, jitter = o.jitter ?? 0.05;
	return { key, base: o.base, paint(name, F, s) {
		F.fill(b);
		F.mottle(dark, light, cell, s);
		F.jitter(jitter, s + 7);
		if (o.detail && o.detail[name]) o.detail[name](F, s);
	} };
}
/** Neutral cloth for anything that is tinted afterwards. */
function cloth(key, o = {}) { return hide(key, 0xf2f2f2, Object.assign({ dark: 0.84, light: 1.0, cell: 5, jitter: 0.03 }, o)); }
/** A band of a darker colour along the bottom of every side face. */
const SOCK = (c, rows) => ({ bottom: () => {}, front: (F) => F.rect(0, F.H - rows, F.W, rows, c), back: (F) => F.rect(0, F.H - rows, F.W, rows, c), left: (F) => F.rect(0, F.H - rows, F.W, rows, c), right: (F) => F.rect(0, F.H - rows, F.W, rows, c) });

/* ------------------------------------------------------------------ defs */
const SKIN = {
	pig: 0xeda4a4, cow: 0x6c4b37, sheepWool: 0xeeeadf, sheepFace: 0xd0c3b3, chicken: 0xf3f3ec, rabbit: 0xb99a7b,
	wolf: 0xb6b6b6, bat: 0x4d3c31, zombie: 0x6a9a5c, bone: 0xdcdcd2, creeper: 0x58a448, enderman: 0x17131d,
	squid: 0x2c4d6a, villager: 0xc9a17c, pillager: 0xc9b8a8, iron: 0xd9cdb4,
};
const EYE = 0x16161e;

/** Boxy spider: `coat` the body colour, `head` the head colour, `eye` the colour of its eyes, `mark` the pattern on its back. */
function spiderModel(coat, head, eye, mark) {
	return (g) => {
		const body = mkPart(g, 0.8, 0.42, 0.8, hide('spider-body-' + coat, coat, {
			cell: 2, dark: 0.8, light: 1.12,
			detail: { top: (F, s) => { F.rect(Math.round(F.W * 0.36), 1, Math.max(1, Math.round(F.W * 0.28)), F.H - 2, mark); F.mottle(mark, tintc(rgbOf(mark), 0.8), 2, s + 3); } },
		}), 0, 0.5, 0.15);
		const hd = mkPart(g, 0.44, 0.36, 0.4, hide('spider-head-' + head, head, {
			cell: 2,
			detail: { front: (F) => { F.pair(Math.round(F.H * 0.3), Math.round(F.W * 0.17), eye, 2, 2); F.pair(Math.round(F.H * 0.66), Math.round(F.W * 0.34), eye, 1, 1); F.pair(Math.round(F.H * 0.3), Math.round(F.W * 0.17), 0xffffff, 1, 1); } },
		}), 0, 0.48, -0.5);
		const legSkin = hide('spider-leg-' + coat, tintc(rgbOf(coat), 0.9), { cell: 4, detail: { top: (F) => F.rect(Math.round(F.W / 2), 0, 1, F.H, tintc(rgbOf(coat), 1.3)) } });
		const legs = [];
		for (let i = 0; i < 4; i++) {
			const z = -0.25 + i * 0.2;
			const l1 = mkPart(g, 0.55, 0.08, 0.08, legSkin, -0.5, 0.55, z);
			l1.rotation.z = 0.5;
			const l2 = mkPart(g, 0.55, 0.08, 0.08, legSkin, 0.5, 0.55, z);
			l2.rotation.z = -0.5;
			legs.push(l1, l2);
		}
		return { legs, head: hd, body };
	};
}

const MOB_DEFS = {
	pig: {
		hp: 10, speed: 1.6, w: 0.45, h: 0.9, passive: true, sound: 'pig', aggro: 0, breed: ['carrot', 'potato', 'beetroot'],
		drops: [{ id: 'porkchop', mn: 1, mx: 3 }],
		build(g) {
			const skin = hide('pig', SKIN.pig, { cell: 4, dark: 0.9, light: 1.05 });
			const headSkin = hide('pig-head', SKIN.pig, { cell: 4, dark: 0.9, light: 1.05, detail: { front: (F) => F.pair(Math.round(F.H * 0.4), Math.round(F.W * 0.27), EYE, 2, 2) } });
			const legs = [];
			for (const [x, z] of [[-0.18, -0.32], [0.18, -0.32], [-0.18, 0.32], [0.18, 0.32]])
				legs.push(mkPart(g, 0.22, 0.36, 0.22, skin, x, 0.36, z, true));
			const body = mkPart(g, 0.62, 0.5, 1.0, skin, 0, 0.6, 0);
			const head = mkPart(g, 0.5, 0.5, 0.45, headSkin, 0, 0.66, -0.62);
			mkPart(head, 0.24, 0.16, 0.06, hide('pig-snout', 0xe39393, { cell: 2, detail: { front: (F) => F.pair(Math.round(F.H * 0.5), Math.max(1, Math.round(F.W * 0.2)), 0x8e4444, 1, 2) } }), 0, -0.06, -0.24);
			return { legs, head, body };
		},
	},
	cow: {
		hp: 10, speed: 1.4, w: 0.45, h: 1.4, passive: true, sound: 'cow', milkable: true, aggro: 0, breed: ['wheat'],
		drops: [{ id: 'beef', mn: 1, mx: 3 }, { id: 'leather', mn: 0, mx: 2 }],
		build(g) {
			const patch = 0xebe4d8, hoof = 0x3b2e27;
			// brown with white patches, a pale belly
			const hideSkin = hide('cow', SKIN.cow, { cell: 5, dark: 0.86, light: 1.06, detail: {
				top: (F, s) => F.blotch(patch, 6, 0.55, s + 11), front: (F, s) => F.blotch(patch, 6, 0.56, s + 12), back: (F, s) => F.blotch(patch, 6, 0.57, s + 13),
				left: (F, s) => F.blotch(patch, 6, 0.55, s + 14), right: (F, s) => F.blotch(patch, 6, 0.55, s + 15),
				bottom: (F) => { F.fill(0xd9cdbd); F.jitter(0.04, 3); },
			} });
			const legSkin = hide('cow-leg', SKIN.cow, { cell: 3, detail: SOCK(hoof, 3) });
			const headSkin = hide('cow-head', SKIN.cow, { cell: 4, detail: {
				front: (F) => { F.rect(Math.round(F.W / 2) - 2, 0, 4, F.H, patch); F.pair(Math.round(F.H * 0.36), Math.round(F.W * 0.3), EYE, 2, 2); },
				top: (F, s) => F.blotch(patch, 5, 0.5, s + 5),
			} });
			const legs = [];
			for (const [x, z] of [[-0.2, -0.35], [0.2, -0.35], [-0.2, 0.35], [0.2, 0.35]])
				legs.push(mkPart(g, 0.24, 0.65, 0.24, legSkin, x, 0.65, z, true));
			const body = mkPart(g, 0.68, 0.55, 1.1, hideSkin, 0, 0.92, 0);
			mkPart(g, 0.4, 0.2, 0.34, hide('cow-udder', 0xe4b4a4, { cell: 3, detail: { bottom: (F) => F.pair(Math.round(F.H / 2), Math.max(1, Math.round(F.W * 0.2)), 0xc98f80, 1, 1) } }), 0, 0.72, 0.28);
			const head = mkPart(g, 0.45, 0.5, 0.45, headSkin, 0, 1.12, -0.68);
			mkPart(head, 0.34, 0.22, 0.1, hide('cow-muzzle', 0xd4b79c, { cell: 2, detail: { front: (F) => F.pair(Math.round(F.H * 0.55), Math.max(1, Math.round(F.W * 0.2)), 0x6a4a3a, 1, 1) } }), 0, -0.1, -0.24);
			mkPart(head, 0.09, 0.09, 0.09, hide('cow-horn', 0xdedad0, { cell: 2 }), -0.25, 0.23, -0.04);
			mkPart(head, 0.09, 0.09, 0.09, hide('cow-horn', 0xdedad0, { cell: 2 }), 0.25, 0.23, -0.04);
			return { legs, head, body };
		},
	},
	sheep: {
		hp: 8, speed: 1.4, w: 0.45, h: 1.25, passive: true, sound: 'sheep', shearable: true, aggro: 0, breed: ['wheat'],
		drops: [{ id: 'mutton', mn: 1, mx: 2 }, { id: 'wool', mn: 1, mx: 1 }],
		build(g) {
			// wool: lumpy, with lighter tufts; the face and the lower legs are skin
			const wool = hide('sheep-wool', SKIN.sheepWool, { cell: 2, dark: 0.86, light: 1.05, jitter: 0.03 });
			const face = (F, s) => { F.pair(Math.round(F.H * 0.45), Math.round(F.W * 0.24), EYE, 2, 2); F.pair(Math.round(F.H * 0.45), Math.round(F.W * 0.24), 0xf8f8f8, 1, 1); };
			const headSkin = hide('sheep-head', SKIN.sheepFace, { cell: 3, detail: { front: face, top: (F, s) => { F.fill(SKIN.sheepWool); F.mottle(tintc(rgbOf(SKIN.sheepWool), 0.86), 0xffffff, 2, s); } } });
			const legSkin = hide('sheep-leg', SKIN.sheepFace, { cell: 3, detail: {
				front: (F, s) => F.rect(0, 0, F.W, Math.max(1, F.H - 3), tintc(rgbOf(SKIN.sheepWool), 0.92)), back: (F) => F.rect(0, 0, F.W, Math.max(1, F.H - 3), tintc(rgbOf(SKIN.sheepWool), 0.86)), left: (F) => F.rect(0, 0, F.W, Math.max(1, F.H - 3), tintc(rgbOf(SKIN.sheepWool), 0.82)), right: (F) => F.rect(0, 0, F.W, Math.max(1, F.H - 3), tintc(rgbOf(SKIN.sheepWool), 0.96)),
			} });
			const legs = [];
			for (const [x, z] of [[-0.18, -0.32], [0.18, -0.32], [-0.18, 0.32], [0.18, 0.32]])
				legs.push(mkPart(g, 0.2, 0.55, 0.2, legSkin, x, 0.55, z, true));
			const body = mkPart(g, 0.72, 0.62, 1.05, wool, 0, 0.85, 0);
			const head = mkPart(g, 0.42, 0.42, 0.4, headSkin, 0, 1.02, -0.62);
			return { legs, head, body };
		},
	},
	chicken: {
		hp: 4, speed: 1.3, w: 0.25, h: 0.7, passive: true, sound: 'chicken', aggro: 0, laysEggs: true, slowFall: true, breed: ['seeds'],
		drops: [{ id: 'chicken_raw', mn: 1, mx: 1 }, { id: 'feather', mn: 0, mx: 2 }],
		build(g) {
			const feather = hide('chicken', SKIN.chicken, { cell: 3, dark: 0.9, light: 1.02, jitter: 0.04 });
			const headSkin = hide('chicken-head', SKIN.chicken, { cell: 3, dark: 0.9, light: 1.02, detail: { front: (F) => F.pair(Math.round(F.H * 0.42), Math.round(F.W * 0.26), EYE, 1, 2) } });
			const wingSkin = hide('chicken-wing', 0xe6e6dc, { cell: 3, detail: { front: (F) => F.rect(0, F.H - 3, F.W, 3, 0xc4c4b8), back: (F) => F.rect(0, F.H - 3, F.W, 3, 0xc4c4b8), left: (F) => F.rect(0, F.H - 3, F.W, 3, 0xc4c4b8), right: (F) => F.rect(0, F.H - 3, F.W, 3, 0xc4c4b8) } });
			const legSkin = hide('chicken-leg', 0xe6b23c, { cell: 2, dark: 0.9, light: 1.06 });
			const legs = [];
			for (const x of [-0.09, 0.09]) legs.push(mkPart(g, 0.08, 0.28, 0.08, legSkin, x, 0.28, 0.02, true));
			const body = mkPart(g, 0.4, 0.4, 0.55, feather, 0, 0.5, 0);
			const head = mkPart(g, 0.26, 0.3, 0.24, headSkin, 0, 0.78, -0.2);
			mkPart(head, 0.14, 0.08, 0.1, hide('chicken-beak', 0xf0a82a, { cell: 2, jitter: 0.03 }), 0, -0.04, -0.16);
			mkPart(head, 0.1, 0.1, 0.06, hide('chicken-wattle', 0xd63434, { cell: 2, jitter: 0.04 }), 0, -0.14, -0.1);
			mkPart(head, 0.06, 0.1, 0.1, hide('chicken-comb', 0xd63434, { cell: 2, jitter: 0.04 }), 0, 0.2, 0);
			const wings = [mkPart(g, 0.08, 0.3, 0.4, wingSkin, -0.24, 0.55, 0), mkPart(g, 0.08, 0.3, 0.4, wingSkin, 0.24, 0.55, 0)];
			return { legs, head, body, wings };
		},
	},
	rabbit: {
		hp: 3, speed: 2.2, w: 0.22, h: 0.5, passive: true, aggro: 0, breed: ['carrot', 'golden_carrot', 'sweet_berries'],
		drops: [{ id: 'rabbit_raw', mn: 0, mx: 1 }, { id: 'rabbit_hide', mn: 0, mx: 1 }],
		build(g) {
			const fur = hide('rabbit', SKIN.rabbit, { cell: 3, dark: 0.88, light: 1.06 });
			const headSkin = hide('rabbit-head', SKIN.rabbit, { cell: 3, dark: 0.88, light: 1.06, detail: { front: (F) => F.pair(Math.round(F.H * 0.5), Math.round(F.W * 0.26), EYE, 2, 2) } });
			// ears: fur outside, pink inside
			const ear = hide('rabbit-ear', SKIN.rabbit, { cell: 2, detail: { front: (F) => { F.fill(0xe4b4aa); F.jitter(0.04, 5); F.rect(0, 0, 1, F.H, SKIN.rabbit); F.rect(F.W - 1, 0, 1, F.H, SKIN.rabbit); } } });
			const legs = [];
			for (const [x, z] of [[-0.1, -0.12], [0.1, -0.12], [-0.1, 0.12], [0.1, 0.12]])
				legs.push(mkPart(g, 0.1, 0.2, 0.1, fur, x, 0.2, z, true));
			const body = mkPart(g, 0.35, 0.3, 0.5, fur, 0, 0.34, 0);
			mkPart(g, 0.14, 0.14, 0.12, hide('rabbit-tail', 0xf6f2ea, { cell: 2, jitter: 0.03 }), 0, 0.42, 0.28);
			const head = mkPart(g, 0.3, 0.26, 0.26, headSkin, 0, 0.44, -0.3);
			mkPart(head, 0.07, 0.22, 0.1, ear, -0.08, 0.22, 0);
			mkPart(head, 0.07, 0.22, 0.1, ear, 0.08, 0.22, 0);
			mkPart(head, 0.07, 0.05, 0.04, hide('rabbit-nose', 0xd08a84, { cell: 1, jitter: 0.02 }), 0, -0.06, -0.13);
			return { legs, head, body };
		},
	},
	wolf: {
		hp: 8, speed: 3.0, w: 0.3, h: 0.85, passive: true, neutral: true, tameable: true, sound: 'wolf', aggro: 0, breed: ['beef', 'porkchop', 'chicken_raw', 'mutton', 'rabbit_raw'],
		drops: [],
		build(g) {
			// grey fur, darker along the back, pale muzzle and chest; the tail ends in a pale tip
			const fur = hide('wolf', SKIN.wolf, { cell: 3, dark: 0.86, light: 1.1, detail: { top: (F, s) => F.mottle(0x9a9a9a, 0xb0b0b0, 3, s + 2), bottom: (F) => { F.fill(0xd2d2d2); F.jitter(0.04, 9); } } });
			const face = (F) => { F.pair(Math.round(F.H * 0.42), Math.round(F.W * 0.27), EYE, 2, 2); F.pair(Math.round(F.H * 0.42), Math.round(F.W * 0.27), 0x8ab0d8, 1, 1); F.rect(Math.round(F.W * 0.3), Math.round(F.H * 0.62), Math.max(1, Math.round(F.W * 0.4)), Math.max(1, Math.round(F.H * 0.3)), 0xd8d8d8); };
			const headSkin = hide('wolf-head', SKIN.wolf, { cell: 3, detail: { front: face, top: (F, s) => F.mottle(0x9a9a9a, 0xb4b4b4, 3, s + 4) } });
			const legs = [];
			for (const [x, z] of [[-0.13, -0.22], [0.13, -0.22], [-0.13, 0.22], [0.13, 0.22]])
				legs.push(mkPart(g, 0.14, 0.42, 0.14, fur, x, 0.42, z, true));
			const body = mkPart(g, 0.42, 0.42, 0.72, fur, 0, 0.6, 0);
			const head = mkPart(g, 0.36, 0.36, 0.36, headSkin, 0, 0.72, -0.42);
			mkPart(head, 0.16, 0.12, 0.14, hide('wolf-muzzle', 0xd0d0d0, { cell: 2, detail: { front: (F) => F.rect(0, 0, F.W, Math.max(1, Math.round(F.H / 2)), 0x1c1c1c) } }), 0, -0.06, -0.22);
			mkPart(head, 0.1, 0.16, 0.06, fur, -0.13, 0.22, 0.04);
			mkPart(head, 0.1, 0.16, 0.06, fur, 0.13, 0.22, 0.04);
			const tail = mkPart(g, 0.12, 0.12, 0.34, hide('wolf-tail', SKIN.wolf, { cell: 3, detail: { top: (F) => F.rect(F.W - 3, 0, 3, F.H, 0xdcdcdc), left: (F) => F.rect(F.W - 3, 0, 3, F.H, 0xdcdcdc), right: (F) => F.rect(F.W - 3, 0, 3, F.H, 0xdcdcdc), bottom: (F) => F.rect(F.W - 3, 0, 3, F.H, 0xdcdcdc), back: (F) => F.fill(0xdcdcdc) } }), 0, 0.58, 0.42);
			return { legs, head, body, tail };
		},
	},
	bat: {
		hp: 5, speed: 2.5, w: 0.25, h: 0.45, passive: true, flies: true, aggro: 0, drops: [],
		build(g) {
			const fur = hide('bat', SKIN.bat, { cell: 2, dark: 0.84, light: 1.12 });
			const headSkin = hide('bat-head', SKIN.bat, { cell: 2, detail: { front: (F) => F.pair(Math.round(F.H * 0.45), Math.round(F.W * 0.24), 0xe8a838, 1, 1) } });
			// wing membrane with lighter bones
			const wing = hide('bat-wing', 0x3e312a, { cell: 3, dark: 0.85, light: 1.1, detail: { top: (F) => F.pair(0, Math.round(F.W / 4), 0x6a5548, 1, F.H), bottom: (F) => F.pair(0, Math.round(F.W / 4), 0x6a5548, 1, F.H) } });
			const body = mkPart(g, 0.25, 0.22, 0.16, fur, 0, 0.25, 0);
			const head = mkPart(g, 0.2, 0.2, 0.18, headSkin, 0, 0.38, -0.05);
			mkPart(head, 0.06, 0.12, 0.04, fur, -0.07, 0.14, 0);
			mkPart(head, 0.06, 0.12, 0.04, fur, 0.07, 0.14, 0);
			const wings = [mkPart(g, 0.32, 0.06, 0.2, wing, -0.26, 0.3, 0.06), mkPart(g, 0.32, 0.06, 0.2, wing, 0.26, 0.3, 0.06)];
			return { legs: [], head, body, wings };
		},
	},
	zombie: {
		hp: 20, speed: 1.9, w: 0.3, h: 1.95, passive: false, aggro: 18, damage: 3, burns: true, sound: 'zombie',
		drops: [{ id: 'rotten_flesh', mn: 0, mx: 2 }],
		dropsRare: [{ id: 'carrot', chance: 0.05 }, { id: 'potato', chance: 0.05 }],
		build(g) {
			// green skin; a torn teal shirt; trousers
			const skin = hide('zombie-skin', SKIN.zombie, { cell: 3, dark: 0.82, light: 1.08 });
			const face = (F) => { F.pair(Math.round(F.H * 0.42), Math.round(F.W * 0.25), 0x0e180a, 2, 2); F.rect(Math.round(F.W * 0.33), Math.round(F.H * 0.74), Math.max(2, Math.round(F.W * 0.34)), 1, 0x24361c); F.hline(Math.round(F.H * 0.25), Math.round(F.W * 0.2), Math.round(F.W * 0.8), 0x527a48); };
			const headSkin = hide('zombie-head', SKIN.zombie, { cell: 3, dark: 0.82, light: 1.08, detail: { front: face, top: (F, s) => { F.blotch(0x2c3a22, 4, 0.6, s + 3); } } });
			const shirt = hide('zombie-shirt', 0x2c948f, { cell: 4, dark: 0.84, light: 1.06, detail: {
				front: (F, s) => { F.blotch(SKIN.zombie, 5, 0.72, s + 5); F.rect(0, F.H - 2, F.W, 2, 0x237a76); },
				back: (F, s) => F.blotch(SKIN.zombie, 5, 0.72, s + 6), left: (F, s) => F.blotch(SKIN.zombie, 5, 0.72, s + 7), right: (F, s) => F.blotch(SKIN.zombie, 5, 0.72, s + 8),
			} });
			const trousers = hide('zombie-trousers', 0x4c529e, { cell: 4, dark: 0.82, light: 1.06, detail: SOCK(0x2c2c52, 3) });
			const legs = [];
			for (const x of [-0.13, 0.13]) legs.push(mkPart(g, 0.24, 0.75, 0.24, trousers, x, 0.75, 0, true));
			const body = mkPart(g, 0.55, 0.75, 0.3, shirt, 0, 1.12, 0);
			const arms = [];
			for (const x of [-0.4, 0.4]) {
				const a = mkPart(g, 0.22, 0.75, 0.22, skin, x, 1.42, 0, true);
				a.rotation.x = -Math.PI / 2.2;
				arms.push(a);
			}
			const head = mkPart(g, 0.5, 0.5, 0.5, headSkin, 0, 1.75, 0);
			return { legs, head, body, arms };
		},
	},
	skeleton: {
		hp: 20, speed: 2.0, w: 0.3, h: 1.95, passive: false, aggro: 18, ranged: true, burns: true, sound: 'skeleton',
		drops: [{ id: 'bone', mn: 0, mx: 2 }, { id: 'arrow', mn: 0, mx: 2 }],
		build(g) {
			const bone = hide('bone', SKIN.bone, { cell: 3, dark: 0.86, light: 1.05, jitter: 0.03 });
			// a limb: joints marked by a darker band a third of the way down
			const limb = hide('bone-limb', SKIN.bone, { cell: 3, dark: 0.86, light: 1.05, jitter: 0.03, detail: {
				front: (F) => { F.rect(0, Math.round(F.H * 0.3), F.W, 1, 0xaaaa9c); F.rect(0, Math.round(F.H * 0.62), F.W, 1, 0xaaaa9c); F.rect(0, F.H - 3, F.W, 3, 0xeaeae2); },
				back: (F) => F.rect(0, Math.round(F.H * 0.3), F.W, 1, 0xaaaa9c), left: (F) => F.rect(0, Math.round(F.H * 0.62), F.W, 1, 0xaaaa9c), right: (F) => F.rect(0, Math.round(F.H * 0.62), F.W, 1, 0xaaaa9c),
			} });
			// the skull: hollow sockets, a nose, a row of teeth
			const skull = (F) => {
				const w = F.W, h = F.H;
				F.pair(Math.round(h * 0.42), Math.round(w * 0.26), 0x161616, Math.max(2, Math.round(w * 0.17)), Math.max(2, Math.round(h * 0.17)));
				F.pair(Math.round(h * 0.42), Math.round(w * 0.26), 0x3c3c3c, 1, 1);
				F.rect(Math.round(w / 2) - 1, Math.round(h * 0.62), 2, Math.max(1, Math.round(h * 0.1)), 0x2a2a2a);
				const ty = Math.round(h * 0.82);
				F.hline(ty, Math.round(w * 0.2), Math.round(w * 0.8), 0x8c8c80);
				for (let x = Math.round(w * 0.22); x < w * 0.8; x += 2) F.vline(x, ty, Math.min(h - 2, ty + 2), 0x8c8c80);
				F.hline(Math.min(h - 2, ty + 1), Math.round(w * 0.2), Math.round(w * 0.8), 0xbebeB2);
			};
			const headSkin = hide('skeleton-skull', SKIN.bone, { cell: 3, dark: 0.9, light: 1.04, jitter: 0.03, detail: { front: skull } });
			// the ribcage shows through on chest and back
			const ribs = (F) => { for (let y = Math.round(F.H * 0.14); y < F.H * 0.7; y += 3) { F.hline(y, Math.round(F.W * 0.12), Math.round(F.W * 0.88), 0xa8a89c); F.hline(y + 1, Math.round(F.W * 0.12), Math.round(F.W * 0.88), 0xecece4); } };
			const bodySkin = hide('skeleton-body', SKIN.bone, { cell: 3, dark: 0.9, light: 1.04, jitter: 0.03, detail: { front: ribs, back: ribs } });
			const legs = [];
			for (const x of [-0.11, 0.11]) legs.push(mkPart(g, 0.16, 0.75, 0.16, limb, x, 0.75, 0, true));
			const body = mkPart(g, 0.5, 0.75, 0.22, bodySkin, 0, 1.12, 0);
			const arms = [];
			for (const x of [-0.34, 0.34]) arms.push(mkPart(g, 0.16, 0.75, 0.16, limb, x, 1.42, 0, true));
			const head = mkPart(g, 0.5, 0.5, 0.5, headSkin, 0, 1.75, 0);
			mkPart(g, 0.06, 0.5, 0.06, hide('bow', 0x8a6a3a, { cell: 2, jitter: 0.04 }), -0.34, 1.1, -0.2).rotation.x = Math.PI / 2;
			return { legs, head, body, arms };
		},
	},
	spider: {
		hp: 16, speed: 2.7, w: 0.65, h: 0.85, passive: false, aggro: 14, damage: 2, neutralDay: true, sound: 'spider',
		drops: [{ id: 'string', mn: 0, mx: 2 }],
		build: spiderModel(0x2c2520, 0x37302a, 0xd83030, 0x5a4638),
	},
	// cave spiders: small, always hostile, and their bite is poisonous - but they do not burn in the sun
	cave_spider: {
		hp: 12, speed: 3.0, w: 0.42, h: 0.6, passive: false, aggro: 15, damage: 1, poison: 5, webWalker: true, scale: 0.6, sound: 'spider',
		drops: [{ id: 'string', mn: 0, mx: 2 }], dropsRare: [{ id: 'spider_eye', chance: 0.5 }],
		build: spiderModel(0x28466a, 0x30527a, 0xf06820, 0xc23a34),
	},
	creeper: {
		hp: 20, speed: 1.9, w: 0.3, h: 1.7, passive: false, aggro: 16, explodes: true,
		drops: [{ id: 'gunpowder', mn: 0, mx: 2 }],
		build(g) {
			// mottled camouflage green
			const camo = () => hide('creeper', SKIN.creeper, { cell: 2, dark: 0.72, light: 1.22, jitter: 0.06 });
			// the face: two dark eyes and a mouth that drops and flares at the corners
			const face = (F) => {
				const w = F.W, h = F.H, x4 = Math.round(w / 4);
				F.pair(Math.round(h * 0.25), x4 + Math.round(w * 0.06), 0x121212, x4, Math.round(h * 0.21));
				const mx = Math.round(w / 2) - Math.max(1, Math.round(w * 0.08)), mw = Math.max(2, Math.round(w * 0.17)), my = Math.round(h * 0.5);
				F.rect(mx, my, mw, h - 2 - my, 0x121212);
				F.rect(mx - x4, my, x4, Math.max(2, Math.round(h * 0.18)), 0x121212);
				F.rect(mx + mw, my, x4, Math.max(2, Math.round(h * 0.18)), 0x121212);
			};
			const headSkin = hide('creeper-head', SKIN.creeper, { cell: 2, dark: 0.72, light: 1.22, jitter: 0.06, detail: { front: face } });
			const legs = [];
			for (const [x, z] of [[-0.14, -0.16], [0.14, -0.16], [-0.14, 0.16], [0.14, 0.16]])
				legs.push(mkPart(g, 0.24, 0.34, 0.26, camo(), x, 0.34, z, true));
			const body = mkPart(g, 0.5, 0.85, 0.32, camo(), 0, 0.76, 0);
			const head = mkPart(g, 0.55, 0.55, 0.55, headSkin, 0, 1.42, 0);
			return { legs, head, body };
		},
	},
	slime: {
		hp: 16, speed: 1.2, w: 0.5, h: 1.0, passive: false, aggro: 12, splits: true, contact: 2, sound: 'slime',
		drops: [{ id: 'slimeball', mn: 0, mx: 2 }],
		build(g) {
			const outer = hide('slime', 0x78d878, { cell: 4, dark: 0.88, light: 1.06, jitter: 0.04, detail: {
				front: (F) => { F.pair(Math.round(F.H * 0.38), Math.round(F.W * 0.22), 0x2a862a, Math.max(2, Math.round(F.W * 0.12)), Math.max(2, Math.round(F.H * 0.12))); F.rect(Math.round(F.W / 2) - 2, Math.round(F.H * 0.62), 4, Math.max(1, Math.round(F.H * 0.09)), 0x2a862a); },
			} });
			const body = mkPart(g, 0.98, 0.98, 0.98, outer, 0, 0.5, 0);
			body.material.transparent = true;
			body.material.opacity = 0.78;
			const core = mkPart(g, 0.5, 0.5, 0.5, hide('slime-core', 0x3aa83a, { cell: 3, dark: 0.86, light: 1.08 }), 0, 0.45, 0);
			return { legs: [], head: body, body, core };
		},
	},
	enderman: {
		hp: 40, speed: 3.4, w: 0.35, h: 2.9, passive: false, aggro: 0, teleporter: true, eyes: true,
		drops: [{ id: 'ender_pearl', mn: 0, mx: 1 }],
		build(g) {
			// jet black with a faint purple sheen; the eyes glow
			const black = hide('enderman', SKIN.enderman, { cell: 3, dark: 0.7, light: 1.5, jitter: 0.04 });
			const headSkin = hide('enderman-head', SKIN.enderman, { cell: 3, dark: 0.7, light: 1.5, jitter: 0.04, detail: {
				front: (F) => { F.pair(Math.round(F.H * 0.5), Math.round(F.W * 0.25), 0xd66fff, Math.max(3, Math.round(F.W * 0.24)), Math.max(1, Math.round(F.H * 0.08))); F.pair(Math.round(F.H * 0.5), Math.round(F.W * 0.25), 0xf6d4ff, 1, 1); },
			} });
			const legs = [];
			for (const x of [-0.11, 0.11]) legs.push(mkPart(g, 0.14, 1.35, 0.14, black, x, 1.35, 0.05, true));
			const body = mkPart(g, 0.5, 0.85, 0.26, black, 0, 1.78, 0);
			const arms = [];
			for (const x of [-0.33, 0.33]) arms.push(mkPart(g, 0.12, 1.25, 0.12, black, x, 2.1, 0.1, true));
			const head = mkPart(g, 0.46, 0.46, 0.46, headSkin, 0, 2.68, 0);
			return { legs, head, body, arms };
		},
	},
	squid: {
		hp: 10, speed: 1.0, w: 0.4, h: 0.9, passive: true, aquatic: true, aggro: 0,
		drops: [{ id: 'ink_sac', mn: 0, mx: 2 }],
		build(g) {
			// a blue-grey mantle with darker spots; on its front a pair of pale eyes with long dark pupils
			const spots = (n) => (F, s) => F.blotch(0x223a52, 4, 0.66, s + n);
			const mantle = hide('squid', SKIN.squid, { cell: 4, dark: 0.84, light: 1.1, detail: {
				front: (F) => {
					F.pair(Math.round(F.H * 0.52), Math.round(F.W * 0.24), 0xe8e8f0, Math.max(3, Math.round(F.W * 0.2)), Math.max(3, Math.round(F.H * 0.16)));
					F.pair(Math.round(F.H * 0.52), Math.round(F.W * 0.24), 0x101018, Math.max(2, Math.round(F.W * 0.12)), Math.max(2, Math.round(F.H * 0.1)));
				},
				top: spots(3), back: spots(4), left: spots(5), right: spots(6),
			} });
			// tentacles: darker, with a row of pale suckers
			const tentSkin = hide('squid-tentacle', 0x223d56, { cell: 3, dark: 0.86, light: 1.1, detail: {
				front: (F) => { for (let y = 1; y < F.H - 1; y += 2) F.rect(Math.round(F.W / 2) - 1, y, 2, 1, 0x4c7396); },
				left: (F) => { for (let y = 2; y < F.H - 1; y += 2) F.rect(0, y, 1, 1, 0x4c7396); },
				right: (F) => { for (let y = 2; y < F.H - 1; y += 2) F.rect(F.W - 1, y, 1, 1, 0x4c7396); },
			} });
			const body = mkPart(g, 0.72, 0.75, 0.85, mantle, 0, 0.75, 0);
			const tentacles = [];
			for (const [x, z] of [[-0.22, -0.25], [0.22, -0.25], [-0.22, 0.25], [0.22, 0.25], [0, -0.28], [0, 0.28]])
				tentacles.push(mkPart(g, 0.1, 0.45, 0.1, tentSkin, x, 0.42, z, true));
			return { legs: tentacles, head: body, body };
		},
	},
	villager: {
		hp: 20, speed: 1.5, w: 0.3, h: 1.95, passive: true, villager: true, aggro: 0, sound: 'villager',
		drops: [],
		build(g) {
			// the robe is drawn in neutral cloth and tinted with the profession's colour afterwards
			const robe = cloth('villager-robe', { detail: {
				front: (F) => { F.vline(Math.round(F.W / 2), 0, F.H - 1, 0xd0d0d0); F.rect(Math.round(F.W / 2) - 1, Math.round(F.H * 0.74), 2, 2, 0xb4b4b4); F.rect(0, F.H - 3, F.W, 3, 0xcfcfcf); F.rect(0, 0, F.W, 2, 0xd8d8d8); },
				back: (F) => F.rect(0, F.H - 3, F.W, 3, 0xcfcfcf),
				left: (F) => F.rect(0, F.H - 3, F.W, 3, 0xc4c4c4), right: (F) => F.rect(0, F.H - 3, F.W, 3, 0xdadada), bottom: (F) => F.fill(0xbebebe),
			} });
			const sleeve = cloth('villager-sleeve', { detail: {
				front: (F) => { F.rect(0, F.H - 3, F.W, 3, 0xc9a17c); }, back: (F) => F.rect(0, F.H - 3, F.W, 3, 0xc9a17c), left: (F) => F.rect(0, F.H - 3, F.W, 3, 0xc9a17c), right: (F) => F.rect(0, F.H - 3, F.W, 3, 0xc9a17c), bottom: (F) => F.fill(0xc9a17c),
			} });
			const trousers = hide('villager-trousers', 0x5e4c3c, { cell: 3, detail: SOCK(0x3a2d24, 3) });
			// the head: brown hair, one heavy brow, green eyes under white, a mouth; the nose is its own box
			const headSkin = hide('villager-head', SKIN.villager, { cell: 3, dark: 0.9, light: 1.05, jitter: 0.03, detail: {
				top: (F, s) => { F.fill(0x4d3626); F.mottle(0x3c2a1d, 0x5c4230, 2, s + 5); },
				back: (F, s) => { F.fill(0x4d3626); F.mottle(0x3c2a1d, 0x5c4230, 2, s + 6); F.rect(0, Math.round(F.H * 0.5), F.W, F.H, SKIN.villager); F.jitter(0.03, 9); },
				front: (F) => {
					F.rect(0, 0, F.W, 2, 0x4d3626);
					F.rect(Math.round(F.W * 0.2), Math.round(F.H * 0.36), Math.round(F.W * 0.6), Math.max(1, Math.round(F.H * 0.08)), 0x3c2a1d);
					F.pair(Math.round(F.H * 0.5), Math.round(F.W * 0.24), 0xf4f4f0, 1, Math.max(1, Math.round(F.H * 0.08)));
					F.pair(Math.round(F.H * 0.5), Math.round(F.W * 0.15), 0x4c8a3c, 1, Math.max(1, Math.round(F.H * 0.08)));
					F.rect(Math.round(F.W * 0.4), Math.round(F.H * 0.8), Math.max(2, Math.round(F.W * 0.2)), 1, 0x6a4a34);
				},
			} });
			const legs = [];
			for (const x of [-0.12, 0.12]) legs.push(mkPart(g, 0.22, 0.72, 0.22, trousers, x, 0.72, 0, true));
			const body = mkPart(g, 0.54, 0.78, 0.3, robe, 0, 1.11, 0);
			// folded arms resting in front, hands showing at the ends
			const arms = [mkPart(g, 0.56, 0.2, 0.18, sleeve, 0, 1.3, -0.22)];
			const head = mkPart(g, 0.5, 0.5, 0.5, headSkin, 0, 1.78, 0);
			mkPart(head, 0.1, 0.18, 0.1, hide('villager-nose', 0xbb9070, { cell: 2, jitter: 0.03 }), 0, -0.04, -0.27);
			return { legs, head, body, arms };
		},
	},
	// pillagers guard their outpost with crossbows; they never burn in daylight and
	// shoot villagers on sight
	pillager: {
		hp: 24, speed: 2.5, w: 0.3, h: 1.95, passive: false, aggro: 22, ranged: true, hatesVillagers: true, patrol: 26,
		shootCd: 2.6, arrowSpeed: 26, arrowDmg: 4, want: 11, sound: 'pillager',
		drops: [{ id: 'arrow', mn: 0, mx: 2 }], dropsRare: [{ id: 'crossbow', chance: 0.08 }, { id: 'emerald', chance: 0.06 }],
		build(g) {
			// pale grey skin, a grey-green coat with dark trim, boots
			const coat = hide('pillager-coat', 0x70746c, { cell: 4, dark: 0.84, light: 1.08, detail: {
				front: (F) => { F.vline(Math.round(F.W / 2), 0, F.H - 1, 0x3e423c); F.pair(Math.round(F.H * 0.3), Math.round(F.W * 0.16), 0xb8b8b0, 1, 1); F.pair(Math.round(F.H * 0.55), Math.round(F.W * 0.16), 0xb8b8b0, 1, 1); F.rect(0, F.H - 3, F.W, 3, 0x52564e); },
				back: (F) => F.rect(0, F.H - 3, F.W, 3, 0x52564e), left: (F) => F.rect(0, F.H - 3, F.W, 3, 0x4a4e46), right: (F) => F.rect(0, F.H - 3, F.W, 3, 0x5a5e56),
			} });
			const sleeve = hide('pillager-sleeve', 0x70746c, { cell: 4, dark: 0.84, light: 1.08, detail: {
				front: (F) => F.rect(0, F.H - 3, F.W, 3, SKIN.pillager), back: (F) => F.rect(0, F.H - 3, F.W, 3, SKIN.pillager), left: (F) => F.rect(0, F.H - 3, F.W, 3, SKIN.pillager), right: (F) => F.rect(0, F.H - 3, F.W, 3, SKIN.pillager), bottom: (F) => F.fill(SKIN.pillager),
			} });
			const boots = hide('pillager-boots', 0x5a5048, { cell: 3, detail: SOCK(0x3a322c, 4) });
			const face = (F) => {
				// one brow sloping down toward the nose, dark eyes, a long nose (its own box) and a hard mouth
				F.rect(Math.round(F.W * 0.12), Math.round(F.H * 0.36), Math.round(F.W * 0.3), 2, 0x2a221c);
				F.rect(Math.round(F.W * 0.58), Math.round(F.H * 0.36), Math.round(F.W * 0.3), 2, 0x2a221c);
				F.rect(Math.round(F.W * 0.36), Math.round(F.H * 0.44), Math.round(F.W * 0.28), 1, 0x2a221c);
				F.pair(Math.round(F.H * 0.52), Math.round(F.W * 0.24), 0x9c2424, 2, 1);
				F.pair(Math.round(F.H * 0.52), Math.round(F.W * 0.24), 0x141418, 1, 1);
				F.rect(Math.round(F.W * 0.38), Math.round(F.H * 0.82), Math.max(2, Math.round(F.W * 0.24)), 1, 0x5a4a40);
			};
			const headSkin = hide('pillager-head', SKIN.pillager, { cell: 3, dark: 0.9, light: 1.05, jitter: 0.03, detail: { front: face, top: (F) => F.rect(0, 0, F.W, Math.max(1, Math.round(F.H * 0.3)), 0x8e8478) } });
			const legs = [];
			for (const x of [-0.13, 0.13]) legs.push(mkPart(g, 0.24, 0.75, 0.24, boots, x, 0.75, 0, true));
			const body = mkPart(g, 0.55, 0.75, 0.3, coat, 0, 1.12, 0);
			// both arms held out, leveling a crossbow
			const arms = [];
			for (const x of [-0.4, 0.4]) {
				const a = mkPart(g, 0.22, 0.7, 0.22, sleeve, x, 1.42, 0, true);
				a.rotation.x = -Math.PI / 2.1;
				arms.push(a);
			}
			mkPart(g, 0.5, 0.08, 0.1, hide('crossbow-stock', 0x7a5a34, { cell: 2, jitter: 0.04 }), 0, 1.42, -0.6);       // the crossbow's stock
			mkPart(g, 0.08, 0.4, 0.08, hide('crossbow-limb', 0x9a9aa0, { cell: 2, jitter: 0.03 }), 0, 1.42, -0.62);   // ... and its steel limb
			const head = mkPart(g, 0.5, 0.5, 0.5, headSkin, 0, 1.75, 0);
			mkPart(head, 0.12, 0.2, 0.12, hide('pillager-nose', 0xa89788, { cell: 2, jitter: 0.03 }), 0, -0.05, -0.27);   // the long nose
			return { legs, head, body, arms };
		},
	},
	// iron golems: slow, immensely strong guardians of villages. They fight any monster that
	// comes near, and turn on a player who hurts a villager in their sight - or the golem itself
	iron_golem: {
		hp: 100, speed: 1.5, w: 0.45, h: 2.6, passive: true, golem: true, aggro: 0, damage: 9, sound: 'golem',
		drops: [{ id: 'iron_ingot', mn: 3, mx: 5 }, { id: 'flower_poppy', mn: 0, mx: 2 }],
		build(g) {
			// pale iron plates streaked with rust and vine
			const iron = (key, o) => hide(key, SKIN.iron, Object.assign({ cell: 3, dark: 0.88, light: 1.05, jitter: 0.04 }, o || {}));
			const rust = (F, s, t = 0.7) => F.blotch(0xa87452, 5, t, s);
			const vine = (F, s) => { F.blotch(0x6a9a44, 7, 0.68, s); F.blotch(0x4c7a30, 4, 0.74, s + 1); };
			const plate = iron('golem-plate', { detail: { back: (F, s) => { rust(F, s + 1); vine(F, s + 2); }, left: (F, s) => { rust(F, s + 3, 0.74); vine(F, s + 4); }, right: (F, s) => { rust(F, s + 5, 0.74); vine(F, s + 6); } } });
			const legSkin = iron('golem-leg', { detail: { front: (F, s) => { F.rect(0, F.H - 4, F.W, 4, 0xbfb29a); rust(F, s + 8, 0.76); }, back: (F, s) => rust(F, s + 9, 0.76) } });
			const torso = iron('golem-torso', { detail: {
				front: (F, s) => { F.vline(Math.round(F.W / 2), 0, F.H - 1, 0xa89a82); F.pair(Math.round(F.H * 0.2), Math.round(F.W * 0.32), 0x8c7f68, 2, 2); F.pair(Math.round(F.H * 0.8), Math.round(F.W * 0.32), 0x8c7f68, 2, 2); rust(F, s + 10, 0.78); vine(F, s + 11); },
				back: (F, s) => { rust(F, s + 12, 0.74); vine(F, s + 13); }, left: (F, s) => { rust(F, s + 14, 0.76); }, right: (F, s) => { rust(F, s + 15, 0.76); vine(F, s + 16); },
			} });
			const armSkin = iron('golem-arm', { detail: { front: (F, s) => { F.hline(Math.round(F.H * 0.5), 0, F.W - 1, 0xa89a82); rust(F, s + 17, 0.78); }, left: (F, s) => rust(F, s + 18, 0.78), right: (F, s) => rust(F, s + 19, 0.78) } });
			const hand = iron('golem-hand', { detail: { front: (F) => F.vline(Math.round(F.W / 2), 0, F.H - 1, 0x8c7f68), bottom: (F) => F.vline(Math.round(F.W / 2), 0, F.H - 1, 0x8c7f68) } });
			// a long face under a heavy brow, with glowing red eyes
			const headSkin = iron('golem-head', { cell: 4, detail: {
				front: (F) => {
					F.rect(0, Math.round(F.H * 0.22), F.W, Math.max(2, Math.round(F.H * 0.1)), 0x9a8c74);
					F.pair(Math.round(F.H * 0.4), Math.round(F.W * 0.24), 0xd0503a, Math.max(2, Math.round(F.W * 0.16)), 1);
					F.pair(Math.round(F.H * 0.4), Math.round(F.W * 0.24), 0xffb4a0, 1, 1);
					F.rect(Math.round(F.W * 0.3), Math.round(F.H * 0.86), Math.round(F.W * 0.4), Math.max(1, Math.round(F.H * 0.06)), 0x8c7f68);
				},
				top: (F, s) => { F.rect(0, 0, F.W, 1, 0x9a8c74); rust(F, s + 20, 0.8); },
				back: (F, s) => vine(F, s + 21),
			} });
			const legs = [];
			for (const x of [-0.2, 0.2]) legs.push(mkPart(g, 0.36, 0.62, 0.32, legSkin, x, 0.62, 0, true));
			mkPart(g, 0.64, 0.36, 0.4, iron('golem-waist', { detail: { front: (F) => F.rect(0, Math.round(F.H / 2), F.W, 2, 0x8c7f68) } }), 0, 0.8, 0);
			const body = mkPart(g, 1.0, 0.84, 0.56, torso, 0, 1.4, 0);
			// the arms hang from the shoulders almost to the ground, ending in broad hands
			const arms = [];
			for (const x of [-0.66, 0.66]) {
				const a = mkPart(g, 0.3, 1.2, 0.3, armSkin, x, 1.78, 0, true);
				mkPart(a, 0.38, 0.3, 0.38, hand, 0, -1.2 + 0.15, 0);
				arms.push(a);
			}
			const head = mkPart(g, 0.46, 0.6, 0.46, headSkin, 0, 2.12, 0);
			mkPart(head, 0.54, 0.1, 0.54, plate, 0, 0.31, 0);                                  // the rim on top of the head
			mkPart(head, 0.14, 0.26, 0.14, iron('golem-nose', { jitter: 0.03 }), 0, -0.04, -0.28);   // the long nose
			return { legs, head, body, arms };
		},
	},
};

/** What each villager profession buys and sells: [give id, give count, get id, get count]. */
const VILLAGER_ROBES = { farmer: 0xcaa24a, librarian: 0xe4e4da, blacksmith: 0x646464, butcher: 0xb64646, none: 0x7c9c58 };
const VILLAGER_TITLES = { farmer: 'Farmer', librarian: 'Librarian', blacksmith: 'Blacksmith', butcher: 'Butcher', none: 'Villager' };
const VILLAGER_TRADES = {
	farmer: [['wheat', 12, 'emerald', 1], ['potato', 10, 'emerald', 1], ['emerald', 1, 'bread', 6], ['emerald', 1, 'carrot', 4], ['emerald', 1, 'apple', 3]],
	butcher: [['beef', 8, 'emerald', 1], ['mutton', 6, 'emerald', 1], ['chicken_raw', 6, 'emerald', 1], ['emerald', 1, 'steak', 5], ['emerald', 1, 'cooked_chicken', 4]],
	librarian: [['paper', 10, 'emerald', 1], ['emerald', 1, 'book', 1], ['emerald', 3, 'bookshelf', 1], ['emerald', 2, 'bookshelf', 1], ['emerald', 1, 'paper', 6]],
	blacksmith: [['iron_ingot', 5, 'emerald', 1], ['coal', 10, 'emerald', 1], ['emerald', 3, 'iron_pickaxe', 1], ['emerald', 4, 'iron_sword', 1], ['emerald', 1, 'torch', 12], ['emerald', 2, 'iron_helmet', 1]],
	none: [['wheat', 14, 'emerald', 1], ['emerald', 1, 'bread', 4]],
};

/* ------------------------------------------------------------------ mob */
class Mob {
	constructor(type, world, x, y, z, opts) {
		opts = opts || {};
		this.type = type;
		this.def = MOB_DEFS[type];
		this.world = world;
		this.body = new VoxelBody(world, this.def.w, this.def.h);
		this.body.pos = { x, y, z };
		this.hp = opts.hp || this.def.hp;
		this.maxHp = this.def.hp;
		this.group = new THREE.Group();
		this.parts = this.def.build(this.group);
		this.mats = [];
		this.group.traverse((o) => { if (o.material) this.mats.push(o.material); });
		this.walkPhase = Math.random() * 10;
		this.wanderTimer = Math.random() * 3;
		this.wander = null;
		this.attackCd = 0;
		this.hurtT = 0;
		this.dieT = -1;
		this.fuse = 0;
		this.angry = 0;
		this.tamed = false;
		this.sitting = false;
		this.sheared = false;
		this.woolTimer = 0;
		this.eggTimer = 120 + Math.random() * 240;
		this.burnT = 0;
		this.lightTimer = 0;
		this.name = opts.name || '';
		this.hopCd = 0;
		this.size = opts.size || 1;   // slime size
		this.flightTarget = null;
		this.targetMob = null;
		this.lastSound = Math.random() * 8;
		this.home = null;             // villagers: the centre of their village; guards: their post
		this.captiveOf = null;        // a villager held in a structure's cell or cage
		if (this.def.scale) this.group.scale.setScalar(this.def.scale);
		if (type === 'villager') {
			// the robe shows the profession: straw-gold farmer, white librarian, ...
			this.profession = opts.profession && VILLAGER_ROBES[opts.profession] ? opts.profession : 'none';
			const robe = VILLAGER_ROBES[this.profession];
			for (const part of [this.parts.body, ...this.parts.arms]) setTint(part.material, robe);
		}
	}

	get pos() { return this.body.pos; }

	takeDamage(n, knockDir, byPlayer) {
		if (this.dieT >= 0) return;
		this.hp -= n;
		this.hurtT = 0.35;
		Sfx.play('mobhurt', 1);
		// animals run when hurt: away from whoever hurt them (the player, a golem, another mob)
		// (a golem is passive in name only: it stands its ground)
		if (this.def.passive && !this.def.neutral && !this.def.golem) {
			this.fleeT = 6;
			this.fleeFrom = byPlayer && byPlayer.pos && byPlayer.pos !== this.pos ? byPlayer : null;
			// a struck villager alarms the village: the neighbours scatter too, and the golems take offence
			if (this.def.villager && this.onVillagerHurt) this.onVillagerHurt(this, byPlayer);
		}
		if (knockDir && !this.def.golem) {            // an iron golem stands its ground
			this.body.vel.x += knockDir.x * 7;
			this.body.vel.z += knockDir.z * 7;
			this.body.vel.y = Math.max(this.body.vel.y, 4.5);
		}
		if (byPlayer) {
			this.angry = 12;
			if (this.def.neutral) this.targetPlayer = true;
			if (this.def.golem) this.golemAnger = 20;
		}
		if (this.hp <= 0) this.die(byPlayer);
	}

	die(byPlayer) {
		this.dieT = 0;
		// drops
		if (byPlayer !== false) {
			for (const d of this.def.drops || []) {
				const n = d.mn + Math.floor(Math.random() * (d.mx - d.mn + 1));
				if (n > 0) this.spawnDrop(d.id, n);
			}
			for (const d of this.def.dropsRare || []) {
				if (Math.random() < d.chance) this.spawnDrop(d.id, 1);
			}
		}
	}

	spawnDrop(id, count) {
		if (this.onDrop) this.onDrop(this.body.pos.x, this.body.pos.y + 0.5, this.body.pos.z, { id, count, dur: item(id)?.maxDur || 0 });
	}

	update(dt, ctx) {
		const { player, dayNight, effects } = ctx;
		if (this.dieT >= 0) {
			this.dieT += dt;
			this.group.rotation.z = Math.min(Math.PI / 2, this.dieT * 5);
			if (this.dieT > 0.5) this.dead = true;
			return;
		}
		const b = this.body;
		b.sample();
		const p = player.body.pos;
		const dx = p.x - b.pos.x, dz = p.z - b.pos.z;
		const dist = Math.hypot(dx, dz);
		const dy = p.y - b.pos.y;

		this.attackCd -= dt;
		this.angry = Math.max(0, this.angry - dt);
		this.swingT = Math.max(0, (this.swingT || 0) - dt);
		this.breedCd = Math.max(0, (this.breedCd || 0) - dt);
		// in love: hearts now and then, and it wears off
		if (this.loveT > 0) {
			this.loveT -= dt;
			this.loveFx = (this.loveFx || 0) - dt;
			if (this.loveFx <= 0) { this.loveFx = 1.1; if (this.onHearts) this.onHearts(this.pos.x, this.pos.y + this.def.h * (this.baby ? 0.6 : 1) + 0.2, this.pos.z); }
		}
		// a baby grows up - and takes its full size back; if that leaves it inside a wall it is eased out
		if (this.baby) {
			this.growT -= dt;
			if (this.growT <= 0) {
				this.baby = false;
				this.group.scale.setScalar(this.def.scale || 1);
				this.body.hw = this.def.w; this.body.h = this.def.h;
				if (this.body.stuck()) this.body.pushOut();
			}
		}
		this.hurtT = Math.max(0, this.hurtT - dt);
		this.lastSound -= dt;
		if (this.lastSound <= 0) {
			this.lastSound = 6 + Math.random() * 10;
			if (this.def.sound && dist < 18) Sfx.play(this.def.sound, Math.max(0.05, 1 - dist / 20));
		}

		const dayF = dayNight.dayFactor;
		// burning in sunlight
		if (this.def.burns && dayF > 0.65) {
			const sky = this.world.getSky(Math.floor(b.pos.x), Math.floor(b.pos.y + this.def.h * 0.8), Math.floor(b.pos.z));
			if (sky >= 14) {
				this.burnT += dt;
				if (Math.random() < dt * 6) effects.fireParticles(b.pos.x, b.pos.y + this.def.h * 0.7, b.pos.z);
				if (this.burnT > 0.5) { this.burnT = 0; this.takeDamage(2, null, false); }
			}
		}

		// --- enderman: aggro when the player looks at its eyes, teleports ---
		if (this.type === 'enderman') {
			if (!player.dead && dist < 26 && dayF < 0.6) {
				// is the player looking at the enderman's head?
				const eye = player.eye();
				const hx = b.pos.x - eye.x, hy = (b.pos.y + 2.6) - eye.y, hz = b.pos.z - eye.z;
				const hl = Math.hypot(hx, hy, hz) || 1;
				const look = player.lookDir();
				const dot = (hx / hl) * look.x + (hy / hl) * look.y + (hz / hl) * look.z;
				if (dot > 0.982) {
					if (this.angry <= 0) {
						this.angry = 20;
						Sfx.play('teleport', 0.8);
						ctx.effects.burst(b.pos.x, b.pos.y + 1.5, b.pos.z, [180, 90, 255], 16, 2, 2, { g: -1, life: 0.8 });
					} else this.angry = 20;
				}
			}
			this.tpCd = (this.tpCd || 0) - dt;
			if (this.angry > 0) {
				if (this.tpCd <= 0 && dist > 1.6) {
					this.tpCd = 2 + Math.random() * 2.2;
					this.teleportNear(player);
				}
				if (dist < 1.8 && this.attackCd <= 0) {
					this.attackCd = 1;
					player.damage(6, 'mob');
				}
				if (dist > 30) { this.angry = 0; this.teleportAway(player); }
			}
			// water hurts & scatters them
			if (b.inWater) {
				this.waterT = (this.waterT || 0) + dt;
				if (this.waterT > 0.4) { this.waterT = 0; this.takeDamage(1, null, false); this.teleportAway(player); }
			}
			// endermen don't take the generic hostile path
			if (this.angry <= 0) {
				this.wanderTimer -= dt;
				if (this.wanderTimer <= 0) {
					this.wanderTimer = 3 + Math.random() * 5;
					const a = Math.random() * Math.PI * 2;
					this.wander = Math.random() < 0.5 ? { x: b.pos.x + Math.cos(a) * 10, z: b.pos.z + Math.sin(a) * 10 } : null;
				}
				let mX = 0, mZ = 0;
				if (this.wander) {
					const wdx = this.wander.x - b.pos.x, wdz = this.wander.z - b.pos.z;
					const wl = Math.hypot(wdx, wdz);
					if (wl > 0.8) { mX = wdx / wl; mZ = wdz / wl; } else this.wander = null;
				}
				const spd = this.def.speed * 0.4;
				b.vel.x += (mX * spd - b.vel.x) * Math.min(1, 8 * dt);
				b.vel.z += (mZ * spd - b.vel.z) * Math.min(1, 8 * dt);
				b.vel.y -= 28 * dt;
				b.onGround = false;
				const hit = b.move(dt);
				if ((hit.x || hit.z) && b.onGround && (mX !== 0 || mZ !== 0)) b.vel.y = 8;
				this.animateWalk(dt, 0.5);
				this.updateVisual(dt, ctx, mX, mZ, dist, this.angry > 0);
				return;
			}
		}

		// --- squid: swims in water, flops on land ---
		if (this.def.aquatic) {
			this.wanderTimer -= dt;
			if (this.wanderTimer <= 0 || !this.wander) {
				this.wanderTimer = 2 + Math.random() * 3;
				const a = Math.random() * Math.PI * 2;
				this.wander = { x: b.pos.x + Math.cos(a) * 6, y: b.pos.y + (Math.random() - 0.5) * 3, z: b.pos.z + Math.sin(a) * 6 };
			}
			if (b.inWater) {
				const tdx = this.wander.x - b.pos.x, tdy = this.wander.y - b.pos.y, tdz = this.wander.z - b.pos.z;
				const l = Math.hypot(tdx, tdy, tdz) || 1;
				b.vel.x += (tdx / l * 1.4 - b.vel.x) * Math.min(1, 3 * dt);
				b.vel.y += (tdy / l * 1.1 - b.vel.y) * Math.min(1, 3 * dt);
				b.vel.z += (tdz / l * 1.4 - b.vel.z) * Math.min(1, 3 * dt);
				b.vel.y += Math.sin(performance.now() / 600) * 0.4 * dt;
			} else {
				// flop helplessly on land
				b.vel.y -= 20 * dt;
				b.vel.x *= 0.98; b.vel.z *= 0.98;
				if (b.onGround && Math.random() < dt * 2) { b.vel.y = 3.5; b.vel.x += (Math.random() - 0.5) * 2; b.vel.z += (Math.random() - 0.5) * 2; }
			}
			b.onGround = false;
			b.move(dt);
			this.animateWalk(dt, 0.3);
			this.updateVisual(dt, ctx, b.vel.x, b.vel.z, dist, false);
			return;
		}

		let moveX = 0, moveZ = 0, speed = this.def.speed;
		const hostileToPlayer = !this.def.passive && (this.angry > 0 || !this.def.neutralDay || dayF < 0.5) && !player.isCreative() && !player.dead;
		const isAggro = (this.def.aggro > 0 && dist < this.def.aggro && Math.abs(dy) < 8) || this.angry > 0;
		// mobs bound to a place (guards, captives) do not chase anyone beyond its radius
		const homeDist = this.home ? Math.hypot(this.home.x - b.pos.x, this.home.z - b.pos.z) : 0;
		const farFromHome = !!this.home && homeDist > (this.def.patrol || 12);

		if (this.def.flies) {
			// bat: flappy random flight
			this.flightTimer = (this.flightTimer || 0) - dt;
			if (this.flightTimer <= 0 || !this.flightTarget) {
				this.flightTimer = 2 + Math.random() * 3;
				this.flightTarget = { x: b.pos.x + (Math.random() - 0.5) * 14, y: Math.max(8, b.pos.y + (Math.random() - 0.3) * 8), z: b.pos.z + (Math.random() - 0.5) * 14 };
			}
			const tdx = this.flightTarget.x - b.pos.x, tdy = this.flightTarget.y - b.pos.y, tdz = this.flightTarget.z - b.pos.z;
			const l = Math.hypot(tdx, tdy, tdz) || 1;
			b.vel.x += (tdx / l * 4 - b.vel.x) * dt * 3;
			b.vel.y += (tdy / l * 2.5 - b.vel.y) * dt * 3;
			b.vel.z += (tdz / l * 4 - b.vel.z) * dt * 3;
			if (this.parts.wings) for (const w of this.parts.wings) w.rotation.x = Math.sin(performance.now() / 50) * 0.8;
		} else if (this.def.splits) {
			// slime: hop toward player
			this.hopCd -= dt;
			if (b.onGround && this.hopCd <= 0) {
				this.hopCd = 1.2 + Math.random() * 0.8;
				let ax = 0, az = 0;
				if (isAggro && hostileToPlayer && dist < 14) { ax = dx / dist; az = dz / dist; }
				else { const a = Math.random() * Math.PI * 2; ax = Math.cos(a); az = Math.sin(a); }
				b.vel.x = ax * 3.4; b.vel.z = az * 3.4; b.vel.y = 6.2;
				Sfx.play('slime', 0.5);
			}
			// contact damage
			if (isAggro && hostileToPlayer && dist < 1.3 && Math.abs(dy) < 1.5 && this.attackCd <= 0) {
				this.attackCd = 1;
				player.damage(this.def.contact || 2, 'mob');
			}
		} else if (this.tamed) {
			// tamed wolf: follow / sit / fight for the player
			if (this.sitting) { b.vel.x *= 0.8; b.vel.z *= 0.8; }
			else if (dist > 32) { b.pos.x = p.x; b.pos.z = p.z; b.pos.y = p.y + 1; }
			else if (dist > 4) { moveX = dx / dist; moveZ = dz / dist; speed = 3.4; }
			else { b.vel.x *= 0.8; b.vel.z *= 0.8; }
			// attack nearby hostiles
			if (!this.targetMob || this.targetMob.dead) {
				this.targetMob = null;
				for (const m of ctx.mobs.mobs) {
					if (m === this || m.def.passive || m.tamed) continue;
					const md = Math.hypot(m.pos.x - p.x, m.pos.z - p.z);
					if (md < 7) { this.targetMob = m; break; }
				}
			}
			if (this.targetMob && !this.sitting) {
				const m = this.targetMob;
				const tdx = m.pos.x - b.pos.x, tdz = m.pos.z - b.pos.z;
				const tl = Math.hypot(tdx, tdz) || 1;
				moveX = tdx / tl; moveZ = tdz / tl; speed = 3.6;
				if (tl < 1.4 && this.attackCd <= 0) {
					this.attackCd = 0.8;
					m.takeDamage(4, { x: tdx / tl, z: tdz / tl }, player);
				}
			}
		} else if (this.def.golem) {
			// iron golem: ambling about its village, fighting whatever monster comes near,
			// and turning on a player who hurt a villager in its sight - or the golem itself
			this.golemAnger = Math.max(0, (this.golemAnger || 0) - dt);
			const canHitPlayer = !player.isCreative() && !player.dead;
			if (this.target && (this.target.dead || this.target.dieT >= 0 || (this.target === player && (this.golemAnger <= 0 || !canHitPlayer)))) this.target = null;
			if (!this.target && this.golemAnger > 0 && canHitPlayer) this.target = player;
			if (!this.target) {
				this._seekT = (this._seekT || 0) - dt;
				if (this._seekT <= 0) {
					this._seekT = 0.4;
					let best = null, bd = 14;
					for (const m of ctx.mobs.mobs) {
						if (m === this || m.def.passive || m.dieT >= 0) continue;
						const md = Math.hypot(m.pos.x - b.pos.x, m.pos.z - b.pos.z);
						if (md < bd && Math.abs(m.pos.y - b.pos.y) < 4) { bd = md; best = m; }
					}
					if (best) this.target = best;
				}
			}
			if (this.target) {
				const t = this.target.pos;
				const tdx = t.x - b.pos.x, tdz = t.z - b.pos.z, tl = Math.hypot(tdx, tdz) || 1;
				if (tl > 1.9) { moveX = tdx / tl; moveZ = tdz / tl; speed = this.def.speed * 1.3; }
				else this.forceFace = { x: tdx, z: tdz };
				if (tl < 2.3 && this.attackCd <= 0 && Math.abs(t.y - b.pos.y) < 3) {
					// the blow: heavy, and it throws the victim into the air
					this.attackCd = 1.3;
					this.swingT = 0.5;
					Sfx.play('golem', 1);
					if (this.target === player) {
						player.damage(this.def.damage, 'mob');
						player.body.vel.x += tdx / tl * 8; player.body.vel.z += tdz / tl * 8;
						player.body.vel.y = Math.max(player.body.vel.y, 7.5);
					} else {
						this.target.takeDamage(this.def.damage, { x: tdx / tl * 1.5, z: tdz / tl * 1.5 }, this);
						this.target.body.vel.y = 8.5;
					}
				}
			} else {
				// amble about the village, slowly
				this.wanderTimer -= dt;
				if (this.wanderTimer <= 0) {
					this.wanderTimer = 6 + Math.random() * 9;
					if (Math.random() < 0.7) {
						const a = Math.random() * Math.PI * 2, r = 2 + Math.random() * 9;
						const ox = this.home ? this.home.x : b.pos.x, oz = this.home ? this.home.z : b.pos.z;
						this.wander = { x: ox + Math.cos(a) * r, z: oz + Math.sin(a) * r };
					} else this.wander = null;
				}
				if (this.wander) {
					const wdx = this.wander.x - b.pos.x, wdz = this.wander.z - b.pos.z;
					const wl = Math.hypot(wdx, wdz);
					if (wl > 1.2) { moveX = wdx / wl; moveZ = wdz / wl; speed = this.def.speed * 0.45; }
					else this.wander = null;
				}
			}
		} else if (this.def.passive || (this.def.neutralDay && dayF >= 0.5 && this.angry <= 0 && !this.tamed)) {
			// peaceful wandering / fleeing
			if (this.angry > 0 && this.def.neutral) {
				// angry wolf attacks
				if (dist < 1.6 && this.attackCd <= 0) { this.attackCd = 1; player.damage(3, 'mob'); }
				if (dist < 14) { moveX = -dx / dist; moveZ = -dz / dist; speed = this.def.speed * 1.6; }
			} else if (this.loveT > 0 && this.def.breed) {
				// in love: make for the nearest other animal of the kind that is in love too.
				// When they meet, the baby is born between them.
				this.wander = null;
				let mate = null, md = 16;
				for (const m of ctx.mobs.mobs) {
					if (m === this || m.type !== this.type || !(m.loveT > 0) || m.baby || m.dieT >= 0) continue;
					const dd = Math.hypot(m.pos.x - b.pos.x, m.pos.z - b.pos.z);
					if (dd < md) { md = dd; mate = m; }
				}
				if (mate) {
					const sdx = mate.pos.x - b.pos.x, sdz = mate.pos.z - b.pos.z, sl = Math.hypot(sdx, sdz) || 1;
					if (sl > 0.95) { moveX = sdx / sl; moveZ = sdz / sl; speed = this.def.speed * 1.2; }
					else if (Math.abs(mate.pos.y - b.pos.y) < 1.5) {
						this.loveT = 0; mate.loveT = 0;
						this.breedCd = mate.breedCd = 60;
						ctx.mobs.breed(this, mate);
					}
				}
			} else if (this.fleeT > 0) {
				this.fleeT -= dt;
				// run away from whatever scared them: a monster, or the player who hit them.
				// (dx, dz points at the player, so away from them is the negative of it - this
				// was once the other way round, and hit villagers and animals charged at you)
				const from = this.fleeFrom && !this.fleeFrom.dead ? this.fleeFrom.pos : p;
				let fx = this.pos.x - from.x, fz = this.pos.z - from.z;
				if (Math.hypot(fx, fz) < 0.05) { const a = Math.random() * Math.PI * 2; fx = Math.cos(a); fz = Math.sin(a); }
				const fl = Math.hypot(fx, fz) || 1;
				moveX = fx / fl; moveZ = fz / fl;
				speed = this.def.speed * 1.8;
			} else {
				// villagers run from monsters that come close
				if (this.def.villager) {
					this._fearTimer = (this._fearTimer || 0) - dt;
					if (this._fearTimer <= 0) {
						this._fearTimer = 0.4;
						for (const m of ctx.mobs.mobs) {
							if (m.def.passive || m.dieT >= 0) continue;
							const md = Math.hypot(m.pos.x - b.pos.x, m.pos.z - b.pos.z);
							if (md < 7) { this.fleeT = 2.5; this.fleeFrom = m; break; }
						}
					}
				}
				this.wanderTimer -= dt;
				if (this.wanderTimer <= 0) {
					this.wanderTimer = 3 + Math.random() * 6;
					if (Math.random() < 0.6) {
						const a = Math.random() * Math.PI * 2;
						// villagers stay near their home village
						const ox = this.home ? this.home.x : b.pos.x, oz = this.home ? this.home.z : b.pos.z;
						const wr = this.wanderR || 10;              // penned animals keep to a small circle
						this.wander = { x: ox + Math.cos(a) * wr, z: oz + Math.sin(a) * wr };
					} else this.wander = null;
				}
				if (this.wander) {
					const wdx = this.wander.x - b.pos.x, wdz = this.wander.z - b.pos.z;
					const wl = Math.hypot(wdx, wdz);
					if (wl > 0.8) { moveX = wdx / wl; moveZ = wdz / wl; speed = this.def.speed * 0.55; }
					else this.wander = null;
				}
			}
		} else if (this.def.explodes) {
			// creeper
			if (isAggro && hostileToPlayer) {
				if (dist < 2.6) {
					this.fuse += dt;
					if (Math.random() < dt * 8) Sfx.play('creeper', 0.6);
					if (this.fuse >= 1.5) {
						this.dieT = 0;
						this.explodeNow = true;
						return;
					}
				} else {
					this.fuse = Math.max(0, this.fuse - dt * 2);
					if (dist < this.def.aggro) { moveX = dx / dist; moveZ = dz / dist; }
				}
			} else this.fuse = 0;
		} else if (this.def.ranged) {
			// archers (skeletons, pillagers) keep their range and shoot
			const want = this.def.want || 9;
			let target = null;
			if (isAggro && hostileToPlayer && !farFromHome) target = p;
			else if (this.def.hatesVillagers && !farFromHome) {
				// pillagers also take shots at villagers who wander too close
				for (const m of ctx.mobs.mobs) {
					if (m.type !== 'villager' || m.dieT >= 0) continue;
					if (Math.hypot(m.pos.x - b.pos.x, m.pos.z - b.pos.z) < 12) { target = m.pos; break; }
				}
			}
			if (target) {
				const tdx = target.x - b.pos.x, tdz = target.z - b.pos.z;
				const td = Math.hypot(tdx, tdz) || 1;
				if (td > want + 2) { moveX = tdx / td; moveZ = tdz / td; }
				else if (td < want - 3) { moveX = -tdx / td; moveZ = -tdz / td; }
				if (this.attackCd <= 0 && td < 16) {
					this.attackCd = this.def.shootCd || 2.2;
					const eye = { x: b.pos.x, y: b.pos.y + 1.6, z: b.pos.z };
					const tx = target.x - eye.x, ty = (target.y + 1.2) - eye.y, tz = target.z - eye.z;
					const l = Math.hypot(tx, ty, tz) || 1;
					const inacc = 0.08;
					ctx.projectiles.spawnArrow(eye.x, eye.y, eye.z,
						{ x: tx / l + (Math.random() - 0.5) * inacc, y: ty / l + 0.08 + (Math.random() - 0.5) * inacc, z: tz / l + (Math.random() - 0.5) * inacc },
						this.def.arrowSpeed || 22, this.def.arrowDmg || 3, 'mob', { shooter: this });
					Sfx.play('bow', 0.8);
				}
			}
		} else {
			// melee hostile (zombie, spider at night)
			if (isAggro && hostileToPlayer && !farFromHome) {
				moveX = dx / dist; moveZ = dz / dist;
				if (this.def.neutralDay) speed = this.def.speed;
				if (dist < 1.5 && Math.abs(dy) < 2 && this.attackCd <= 0) {
					this.attackCd = 1.1;
					player.damage(this.def.damage || 2, 'mob');
					if (this.def.poison) player.effects.poison = Math.max(player.effects.poison || 0, this.def.poison);
					player.body.vel.x += moveX * 5; player.body.vel.z += moveZ * 5; player.body.vel.y = 3;
				}
				// spider lunge
				if (this.def.neutralDay && dist < 3.5 && dist > 1.8 && b.onGround && Math.random() < dt * 2) {
					b.vel.y = 6; b.vel.x = moveX * 5; b.vel.z = moveZ * 5;
				}
			}
		}
		// guards with nobody to shoot drift back to their post and patrol around it
		if (this.home && !this.def.passive && !this.def.flies && !this.def.splits) {
			if (farFromHome) {
				moveX = (this.home.x - b.pos.x) / homeDist; moveZ = (this.home.z - b.pos.z) / homeDist;
				speed = this.def.speed;
				this.angry = 0;
			} else if (!moveX && !moveZ && !isAggro) {
				this.wanderTimer -= dt;
				if (this.wanderTimer <= 0 || !this.wander) {
					this.wanderTimer = 2 + Math.random() * 5;
					const a = Math.random() * Math.PI * 2, r = 3 + Math.random() * 9;
					this.wander = { x: this.home.x + Math.cos(a) * r, z: this.home.z + Math.sin(a) * r };
				}
				const wdx = this.wander.x - b.pos.x, wdz = this.wander.z - b.pos.z;
				const wl = Math.hypot(wdx, wdz);
				if (wl > 0.8) { moveX = wdx / wl; moveZ = wdz / wl; speed = this.def.speed * 0.5; }
				else this.wander = null;
			}
		}

		// physics
		const target = { x: moveX * speed, z: moveZ * speed };
		const accel = (b.onGround ? 12 : 3) * (this.def.flies ? 0 : 1);
		b.vel.x += (target.x - b.vel.x) * Math.min(1, accel * dt);
		b.vel.z += (target.z - b.vel.z) * Math.min(1, accel * dt);
		if (!this.def.flies) {
			if (b.inWater || b.inLava) {
				b.vel.y -= 5 * dt;
				if (b.vel.y < -1.5) b.vel.y = -1.5;
				b.vel.y = Math.min(b.vel.y + 10 * dt, 2.4);
			} else {
				b.vel.y -= 28 * dt;
				if (this.def.slowFall && b.vel.y < -2) b.vel.y = -2;
			}
		}
		// cobwebs hold anything that is not a cave spider
		if (b.inWeb && !this.def.webWalker) { b.vel.x *= 0.12; b.vel.z *= 0.12; if (b.vel.y < -0.4) b.vel.y = -0.4; }
		b.onGround = false;
		const hit = b.move(dt);
		// jump if blocked
		if ((hit.x || hit.z) && b.onGround && (moveX !== 0 || moveZ !== 0) && !this.def.splits) b.vel.y = 8;
		if (b.onLadder) b.vel.y = 2;

		// lava sets mobs alight; the fire burns for a few seconds, and water puts it out
		if (b.inLava) {
			this.lavaT = (this.lavaT || 0) + dt;
			this.fireT = 4;
			if (this.lavaT > 0.5) { this.lavaT = 0; this.takeDamage(4, null, false); }
		}
		if (this.fireT > 0) {
			if (b.inWater) this.fireT = 0;
			else {
				this.fireT -= dt;
				if (Math.random() < dt * 8) effects.fireParticles(b.pos.x, b.pos.y + this.def.h * 0.6, b.pos.z);
				this.burnTick = (this.burnTick || 0) + dt;
				if (this.burnTick > 1) { this.burnTick = 0; this.takeDamage(1, null, false); }
			}
		}

		// chicken lays eggs
		if (this.def.laysEggs) {
			this.eggTimer -= dt;
			if (this.eggTimer <= 0) {
				this.eggTimer = 200 + Math.random() * 160;
				this.spawnDrop('egg', 1);
			}
		}
		// sheep wool regrow
		if (this.sheared) {
			this.woolTimer -= dt;
			if (this.woolTimer <= 0) {
				this.sheared = false;
				if (this.parts.body) this.parts.body.scale.set(1, 1, 1);
			}
		}

		// creeper explode check
		if (this.explodeNow) {
			this.dead = true;
			explode(this.world, ctx.drops, player, ctx.mobs, b.pos.x, b.pos.y + 0.5, b.pos.z, 2.8, true);
			return;
		}

		// visuals
		this.animateWalk(dt, 1);
		this.updateVisual(dt, ctx, moveX, moveZ, dist, isAggro);
	}

	/** Leg swing + wing flap, scaled by movement speed. */
	animateWalk(dt, scale) {
		const b = this.body;
		this.walkPhase += dt * Math.hypot(b.vel.x, b.vel.z) * 6;
		const swing = Math.sin(this.walkPhase) * 0.6 * (scale || 1);
		if (this.parts.legs) {
			for (let i = 0; i < this.parts.legs.length; i++) {
				this.parts.legs[i].rotation.x = (i % 2 === 0 ? swing : -swing);
			}
		}
		if (this.def.golem && this.parts.arms) {
			const up = this.swingT > 0 ? Math.min(1, (0.5 - this.swingT) / 0.12) * Math.min(1, this.swingT / 0.3) : 0;
			this.parts.arms[0].rotation.x = -up * 2.3 + swing * 0.25;
			this.parts.arms[1].rotation.x = -up * 2.3 - swing * 0.25;
		}
		if (this.parts.wings && !this.def.flies) {
			const flap = b.vel.y < -0.5 ? Math.sin(performance.now() / 60) * 0.9 : 0;
			this.parts.wings[0].rotation.z = -flap;
			this.parts.wings[1].rotation.z = flap;
		}
	}

	/** Enderman-style teleport near the player (attack range). */
	teleportNear(player) {
		const b = this.body;
		const prev = { x: b.pos.x, y: b.pos.y, z: b.pos.z };   // a teleport that lands in a block is undone
		this.teleportFx(b.pos.x, b.pos.y + 1, b.pos.z);
		for (let attempt = 0; attempt < 8; attempt++) {
			const a = Math.random() * Math.PI * 2;
			const d = 2 + Math.random() * 3;
			const x = Math.floor(player.pos.x + Math.cos(a) * d);
			const z = Math.floor(player.pos.z + Math.sin(a) * d);
			const y = this.world.getBlock(x, Math.floor(player.pos.y) + 1, z) === 0
				&& this.world.getBlock(x, Math.floor(player.pos.y) + 2, z) === 0
				&& isSolid(this.world.getBlock(x, Math.floor(player.pos.y), z))
				? Math.floor(player.pos.y) + 0.01 : null;
			if (y !== null) {
				b.pos.x = x + 0.5; b.pos.y = y; b.pos.z = z + 0.5;
				b.vel = { x: 0, y: 0, z: 0 };
				if (b.stuck() && !b.pushOut()) { Object.assign(b.pos, prev); continue; }   // no room for this body here
				this.teleportFx(x + 0.5, y + 1, z + 0.5);
				Sfx.play('teleport', 0.7);
				return true;
			}
		}
		return false;
	}

	/** Teleport far away from the player (de-aggro). */
	teleportAway(player) {
		const b = this.body;
		const prev = { x: b.pos.x, y: b.pos.y, z: b.pos.z };
		this.teleportFx(b.pos.x, b.pos.y + 1, b.pos.z);
		for (let attempt = 0; attempt < 10; attempt++) {
			const a = Math.random() * Math.PI * 2;
			const d = 14 + Math.random() * 10;
			const x = Math.floor(player.pos.x + Math.cos(a) * d);
			const z = Math.floor(player.pos.z + Math.sin(a) * d);
			for (let y = Math.min(this.world.gen.heightAt(x, z) + 3, WORLD_H - 3); y > 2; y--) {
				if (isSolid(this.world.getBlock(x, y, z)) && this.world.getBlock(x, y + 1, z) === 0 && this.world.getBlock(x, y + 2, z) === 0) {
					b.pos.x = x + 0.5; b.pos.y = y + 1; b.pos.z = z + 0.5;
					b.vel = { x: 0, y: 0, z: 0 };
					if (b.stuck() && !b.pushOut()) { Object.assign(b.pos, prev); continue; }   // no room for this body here
					this.teleportFx(x + 0.5, y + 2, z + 0.5);
					Sfx.play('teleport', 0.5);
					return true;
				}
			}
		}
		return false;
	}

	teleportFx(x, y, z) {
		if (this.onFx) this.onFx(x, y, z, [170, 90, 255]);
	}

	/** Body position, facing, squish, hurt flash and light tinting. */
	updateVisual(dt, ctx, moveX, moveZ, dist, isAggro) {
		const b = this.body;
		const player = ctx.player;
		const dx = player.pos.x - b.pos.x, dz = player.pos.z - b.pos.z;
		// orientation
		let faceX = moveX, faceZ = moveZ;
		if (this.forceFace) { faceX = this.forceFace.x; faceZ = this.forceFace.z; this.forceFace = null; }
		if (this.def.passive === false || this.tamed || this.angry > 0) { if (dist < 10 && (isAggro || this.tamed || this.angry > 0)) { faceX = dx; faceZ = dz; } }
		if (Math.hypot(faceX, faceZ) > 0.1) {
			const yaw = Math.atan2(-faceX, -faceZ);
			let cur = this.group.rotation.y;
			let diff = yaw - cur;
			while (diff > Math.PI) diff -= Math.PI * 2;
			while (diff < -Math.PI) diff += Math.PI * 2;
			this.group.rotation.y = cur + diff * Math.min(1, dt * 8);
		}
		this.group.position.set(b.pos.x, b.pos.y, b.pos.z);
		// slime squish
		if (this.def.splits) {
			const s = b.onGround ? 1 + Math.sin(this.walkPhase * 3) * 0.06 : 1.1;
			this.group.scale.set(1 / s * this.size, s * this.size, 1 / s * this.size);
		}
		// hurt flash + light tint
		this.lightTimer -= dt;
		if (this.lightTimer <= 0 || this.hurtT > 0) {
			this.lightTimer = 0.25;
			const bx = Math.floor(b.pos.x), by = Math.floor(b.pos.y + this.def.h * 0.5), bz = Math.floor(b.pos.z);
			const sky = this.world.getSky(bx, by, bz) / 15 * Mesher.uniforms().uDay.value;
			const bl = this.world.getBlockLight(bx, by, bz) / 15;
			let bright = Math.max(0.2, Math.max(sky, bl));
			if (this.def.flies) bright = 1;
			for (const m of this.mats) {
				const base = m.userData.base;
				if (this.hurtT > 0) m.color.setRGB(1, base.g * 0.35 * bright, base.b * 0.35 * bright);
				else m.color.setRGB(base.r * bright, base.g * bright, base.b * bright);
			}
			// creeper fuse flash
			if (this.fuse > 0) {
				const f = Math.sin(this.fuse * 20) > 0 ? 1.8 : 1;
				for (const m of this.mats) m.color.multiplyScalar(f);
			}
		}
	}
}

/* ------------------------------------------------------------------ manager */
const GRASS_ID = blkId('grass'), SNOW_GRASS_ID = blkId('snow_grass');   // animals spawn on either
class MobManager {
	constructor(world, scene, drops, effects) {
		this.world = world;
		this.scene = scene;
		this.drops = drops;
		this.effects = effects;
		this.mobs = [];
		this.spawnTimer = 2;
		this.group = new THREE.Group();
		scene.add(this.group);
	}

	spawn(type, x, y, z, opts) {
		const m = new Mob(type, this.world, x, y, z, opts);
		m.onDrop = (px, py, pz, stack) => this.drops.spawn(px, py, pz, stack);
		m.onFx = (px, py, pz, rgb) => this.effects.burst(px, py, pz, rgb, 14, 2, 2, { g: -1, life: 0.7 });
		m.onHearts = (px, py, pz) => this.effects.heartParticles(px, py, pz);
		if (m.def.villager) m.onVillagerHurt = (v, by) => this.villagerHurt(v, by);
		// a mob that starts inside solid blocks is nudged out; with no way out it is dropped
		// rather than left invisible in the rock (bodies no longer slip through walls)
		if (m.body.stuck() && !m.body.pushOut()) m.dead = true;
		this.mobs.push(m);
		this.group.add(m.group);
		return m;
	}

	/** Find the walkable surface at x,z (top solid + 1). */
	surfaceAt(x, z, fromY) {
		for (let y = Math.min(fromY ?? WORLD_H - 2, WORLD_H - 2); y > 1; y--) {
			const id = this.world.getBlock(x, y, z);
			if (id !== 0 && SOLID[id]) {
				if (this.world.getBlock(x, y + 1, z) === 0 && this.world.getBlock(x, y + 2, z) === 0) return y + 1;
				return null;   // covered
			}
		}
		return null;
	}

	update(dt, ctx) {
		const { player, dayNight } = ctx;
		for (let i = this.mobs.length - 1; i >= 0; i--) {
			const m = this.mobs[i];
			const d = Math.hypot(m.pos.x - player.pos.x, m.pos.z - player.pos.z);
			if (m.dead || (d > 90 && !m.def.passive) || (d > 120 && m.def.passive)) {
				this.group.remove(m.group);
				this.mobs.splice(i, 1);
				continue;
			}
			m.update(dt, ctx);
		}
		this.spawnTimer -= dt;
		if (this.spawnTimer <= 0) {
			this.spawnTimer = 2;
			this.trySpawns(player, dayNight);
			this.populateVillages(player, this.world.rng);
			this.populateGolems(player);
			this.populatePens(player);
			this.populateStructures(player, this.world.rng);
		}
	}

	/** Structures keep their population, the way villages do: outposts their guard of
	    pillagers, igloos and outposts the villager held in their cell or cage. The
	    captives and guards despawn with distance like every mob, and are replaced
	    when the player comes back. */
	populateStructures(player, rnd) {
		for (const st of this.world.gen.structuresNear(player.pos.x, player.pos.z, 72)) {
			if (st.type === 'pillager_outpost' && st.guardians) {
				if (difficultyOf(this.world).hostiles === 0) continue;   // peaceful: the guards are gone
				if (!this.world.readyAround(st.cx, st.cz)) continue;
				let n = 0;
				for (const m of this.mobs) if (m.type === 'pillager' && m.home && m.dieT < 0 && Math.hypot(m.home.x - st.cx, m.home.z - st.cz) < 40) n++;
				let toSpawn = Math.min(2, st.guardians.target - n);
				while (toSpawn > 0) {
					const s = st.spawns[rnd.int(st.spawns.length)];
					if (!this.world.readyAround(s.x, s.z)) break;
					const m = this.spawn('pillager', s.x, s.y, s.z);
					m.home = { x: st.cx, z: st.cz };
					toSpawn--;
				}
			}
			for (const spec of st.mobs || []) {
				let held = false;
				for (const m of this.mobs) if (m.captiveOf === st && m.dieT < 0) held = true;
				if (held || !this.world.readyAround(spec.x, spec.z)) continue;
				const m = this.spawn(spec.type, spec.x, spec.y, spec.z, spec.opts);
				m.home = { x: st.cx, z: st.cz };
				m.captiveOf = st;
			}
		}
	}

	/** How many hostile mobs are alive right now. */
	hostileCount() {
		let n = 0;
		for (const m of this.mobs) if (!m.def.passive && m.dieT < 0 && !m.dead) n++;
		return n;
	}

	/** A villager was hurt. Its neighbours scatter, and the village's golems turn on the attacker. */
	villagerHurt(v, by) {
		if (!by || typeof by.isCreative !== 'function' || by.isCreative()) return;
		for (const m of this.mobs) {
			if (m === v || m.dieT >= 0) continue;
			const d = Math.hypot(m.pos.x - v.pos.x, m.pos.z - v.pos.z);
			if (m.def.villager && d < 10) { m.fleeT = 5; m.fleeFrom = by; }
			else if (m.def.golem && d < 18) m.golemAnger = 22;
		}
	}

	/** Two animals in love make a baby between them: half size, half as tall to bump into,
	    four minutes to grow up. */
	breed(a, b) {
		if (a.baby || b.baby || a.type !== b.type || a.dieT >= 0 || b.dieT >= 0) return null;
		const x = (a.pos.x + b.pos.x) / 2, z = (a.pos.z + b.pos.z) / 2;
		const y = this.surfaceAt(Math.floor(x), Math.floor(z), Math.floor(Math.max(a.pos.y, b.pos.y)) + 2);
		if (y === null) return null;
		const m = this.spawn(a.type, Math.floor(x) + 0.5, y, Math.floor(z) + 0.5);
		if (m.dead) return null;
		m.baby = true;
		m.growT = 240;
		m.home = a.home || b.home || null;
		m.group.scale.setScalar((m.def.scale || 1) * 0.5);
		m.body.hw = Math.max(0.12, m.def.w * 0.5);
		m.body.h = Math.max(0.3, m.def.h * 0.5);
		this.onBred && this.onBred(m);
		return m;
	}

	/** Apply a change of difficulty at once: on Peaceful every monster disappears. */
	applyDifficulty() {
		if (difficultyOf(this.world).hostiles > 0) return;
		for (const m of this.mobs) if (!m.def.passive && m.dieT < 0) m.dead = true;
	}

	trySpawns(player, dayNight) {
		const night = dayNight.isNight();
		let hostiles = 0, passives = 0;
		for (const m of this.mobs) (m.def.passive ? passives++ : hostiles++);
		const px = Math.floor(player.pos.x), pz = Math.floor(player.pos.z);
		const rnd = this.world.rng;
		// hostile spawns (dark spots, night or caves), capped by the difficulty;
		// peaceful has no monsters at all - any that exist drift away
		const D = difficultyOf(this.world);
		if (D.hostiles === 0) {
			this.applyDifficulty();
		} else if (hostiles < D.hostiles) {
			for (let attempt = 0; attempt < 6 && hostiles < D.hostiles; attempt++) {
				const ang = rnd.next() * Math.PI * 2;
				const dist = 22 + rnd.next() * 30;
				const x = px + Math.round(Math.cos(ang) * dist);
				const z = pz + Math.round(Math.sin(ang) * dist);
				const deep = rnd.chance(0.25);
				const fromY = deep ? 6 + rnd.int(24) : undefined;
				const y = this.surfaceAt(x, z, fromY);
				if (y === null) continue;
				const sky = this.world.getSky(x, y, z);
				const bl = this.world.getBlockLight(x, y, z);
				if (bl >= 6) continue;
				if (!night && sky >= 8) continue;
				const below = this.world.getBlock(x, y - 1, z);
				if (!SOLID[below]) continue;
				const roll = rnd.next();
				let type;
				if (deep && roll < 0.3) type = 'slime';
				else if (roll < 0.04) type = 'enderman';
				else if (roll < 0.44) type = 'zombie';
				else if (roll < 0.72) type = 'zombie';
				else if (roll < 0.87) type = 'skeleton';
				else if (roll < 0.96) type = 'spider';
				else type = 'creeper';
				this.spawn(type, x + 0.5, y, z + 0.5);
				hostiles++;
			}
		}
		// passive spawns (day, grass) + squids in ocean water
		if (!night && passives < 14) {
			for (let attempt = 0; attempt < 3 && passives < 14; attempt++) {
				const ang = rnd.next() * Math.PI * 2;
				const dist = 20 + rnd.next() * 28;
				const x = px + Math.round(Math.cos(ang) * dist);
				const z = pz + Math.round(Math.sin(ang) * dist);
				// squid: spawn in ocean water columns
				if (this.world.gen.biomeAt(x, z) === 'ocean' && this.world.getBlock(x, SEA - 2, z) === blkId('water')) {
					let squids = 0;
					for (const m of this.mobs) if (m.type === 'squid') squids++;
					if (squids < 8) { this.spawn('squid', x + 0.5, SEA - 2.2, z + 0.5); passives++; }
					continue;
				}
				const y = this.surfaceAt(x, z);
				if (y === null) continue;
				const below = this.world.getBlock(x, y - 1, z);
				if (below !== GRASS_ID && below !== SNOW_GRASS_ID) continue;   // snowy ground counts too: the taiga has animals
				const sky = this.world.getSky(x, y, z);
				if (sky < 9) continue;
				const roll = rnd.next();
				const type = roll < 0.3 ? 'pig' : roll < 0.55 ? 'cow' : roll < 0.8 ? 'sheep' : roll < 0.92 ? 'chicken' : 'rabbit';
				this.spawn(type, x + 0.5, y, z + 0.5);
				passives++;
			}
		}
	}

	/** Villages keep their population. The first round deals one villager per house in
	    rotation - so every profession with a house is always represented - then extras
	    pick houses at random until the village reaches its natural population. */
	populateVillages(player, rnd) {
		const px = player.pos.x, pz = player.pos.z;
		for (const v of this.world.gen.villagesNear(px, pz, 96)) {
			const len = v.houses.length;
			if (len === 0) continue;
			const centre = this.world.chunks.get(ckey(Math.floor(v.cx / CHUNK), Math.floor(v.cz / CHUNK)));
			if (!centre || !centre.generated) continue;
			let n = 0;
			for (const m of this.mobs) if (m.type === 'villager' && m.home && Math.hypot(m.home.x - v.cx, m.home.z - v.cz) < 40) n++;
			if (v._rr === undefined) v._rr = 0;
			const target = Math.min(2 * len, Math.max(len + 2, 6));
			let toSpawn = Math.min(3, target - n);
			let guard = 0;
			while (toSpawn > 0 && guard++ < len) {
				const dealing = v._rr < len;
				const h = v.houses[dealing ? v._rr % len : rnd.int(len)];
				const x = h.doorOut[0] + 0.5, z = h.doorOut[1] + 0.5;
				// the doorstep is levelled to the house's terrace; wait for its ground to exist
				if (!this.world.readyAround(x, z)) { if (dealing) v._rr++; continue; }
				const m = this.spawn('villager', x, h.level + 0.05, z, { profession: h.profession });
				m.home = { x: v.cx, z: v.cz };
				toSpawn--;
				n++;
				if (dealing) v._rr++;
			}
		}
	}

	/** Every village pen keeps two or three animals of the kinds it was fenced for. */
	populatePens(player) {
		for (const v of this.world.gen.villagesNear(player.pos.x, player.pos.z, 96)) {
			const pen = v.pen;
			if (!pen || !this.world.readyAround(pen.x, pen.z)) continue;
			const r = pen.rect;
			let n = 0;
			for (const m of this.mobs) {
				if (m.dead || m.dieT >= 0 || !pen.kinds.includes(m.type)) continue;
				if (m.pos.x >= r.x0 && m.pos.x <= r.x1 + 1 && m.pos.z >= r.z0 && m.pos.z <= r.z1 + 1 && Math.abs(m.pos.y - pen.level) < 3) n++;
			}
			if (n >= 3) continue;
			const rnd = this.world.rng;
			for (let i = 0; i < 8; i++) {
				const x = r.x0 + 1 + rnd.int(r.x1 - r.x0 - 1), z = r.z0 + 1 + rnd.int(r.z1 - r.z0 - 1);
				const m = this.spawn(pen.kinds[rnd.int(pen.kinds.length)], x + 0.5, pen.level + 1.01, z + 0.5);
				if (m.dead) continue;
				m.home = { x: pen.x, z: pen.z };
				m.wanderR = 0.9;
				break;
			}
		}
	}

	/** Villages with people in them keep iron golems: one, or two in a large village. */
	populateGolems(player) {
		for (const v of this.world.gen.villagesNear(player.pos.x, player.pos.z, 96)) {
			if (v.houses.length < 3 || !v.spawn || !this.world.readyAround(v.spawn.x, v.spawn.z)) continue;
			let villagers = 0, golems = 0;
			for (const m of this.mobs) {
				if (!m.home || m.dieT >= 0 || Math.hypot(m.home.x - v.cx, m.home.z - v.cz) >= 40) continue;
				if (m.def.villager) villagers++;
				else if (m.def.golem) golems++;
			}
			const want = villagers >= 3 ? (v.houses.length >= 5 ? 2 : 1) : 0;
			if (golems >= want) continue;
			// beside the well, on clear ground
			for (const [ax, az] of [[3, 0], [-3, 0], [0, 3], [0, -3]]) {
				const x = v.spawn.x + ax, z = v.spawn.z + az;
				const y = this.surfaceAt(Math.floor(x), Math.floor(z));
				if (y === null || !this.world.readyAround(x, z)) continue;
				const m = this.spawn('iron_golem', x, y, z);
				if (m.dead) continue;
				m.home = { x: v.cx, z: v.cz };
				break;
			}
		}
	}

	/** Populate animals around spawn. */
	initialPopulate(player) {
		const rnd = this.world.rng;
		for (let i = 0; i < 14; i++) {
			const ang = rnd.next() * Math.PI * 2;
			const dist = 8 + rnd.next() * 30;
			const x = Math.floor(player.pos.x + Math.cos(ang) * dist);
			const z = Math.floor(player.pos.z + Math.sin(ang) * dist);
			const y = this.surfaceAt(x, z);
			if (y === null) continue;
			const ground = this.world.getBlock(x, y - 1, z);
			if (ground !== GRASS_ID && ground !== SNOW_GRASS_ID) continue;
			const roll = rnd.next();
			const type = roll < 0.3 ? 'pig' : roll < 0.55 ? 'cow' : roll < 0.8 ? 'sheep' : roll < 0.92 ? 'chicken' : 'rabbit';
			this.spawn(type, x + 0.5, y, z + 0.5);
		}
	}

	/** Ray vs mob AABBs: find the first mob hit within maxDist. */
	raycast(origin, dir, maxDist) {
		let best = null, bestT = maxDist;
		for (const m of this.mobs) {
			if (m.dieT >= 0) continue;
			const b = m.body;
			// slab test
			const min = { x: b.pos.x - b.hw - 0.1, y: b.pos.y, z: b.pos.z - b.hw - 0.1 };
			const max = { x: b.pos.x + b.hw + 0.1, y: b.pos.y + m.def.h, z: b.pos.z + b.hw + 0.1 };
			let t0 = 0, t1 = bestT;
			let ok = true;
			for (const ax of ['x', 'y', 'z']) {
				const d = dir[ax], o = origin[ax];
				if (Math.abs(d) < 1e-9) { if (o < min[ax] || o > max[ax]) { ok = false; break; } continue; }
				let ta = (min[ax] - o) / d, tb = (max[ax] - o) / d;
				if (ta > tb) [ta, tb] = [tb, ta];
				t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
				if (t0 > t1) { ok = false; break; }
			}
			if (ok && t0 < bestT) { bestT = t0; best = m; }
		}
		return best ? { mob: best, dist: bestT } : null;
	}

	nearCount(x, z, r) {
		let n = 0;
		for (const m of this.mobs) if (Math.hypot(m.pos.x - x, m.pos.z - z) < r) n++;
		return n;
	}

	clear() {
		for (const m of this.mobs) this.group.remove(m.group);
		this.mobs.length = 0;
	}
}
