/* Mobs: boxy Minecraft-style models in painted skins, AI, spawning, drops. */
'use strict';

/* ------------------------------------------------------------------ skin kit */
/* Every part of a mob is a box wearing a pixel-art skin (or a few boxes sharing one skin sheet).
   One small canvas holds the six faces of each box, painted here in code and shared by every mob
   of the species; each face is shaded by its direction through vertex colours (bright top, darker
   sides, dark underside), and the paint itself darkens where a box turns a corner, so that a boxy
   model reads as a solid, rounded body. The scene lights nothing, so that shading is what makes
   a model look like a body. Only the tint - hurt flash, daylight, a villager's robe - is per mob.
   The faces are painted in the colours they are meant to be seen in: this renderer shows canvas
   colours as they are.

   A face is drawn as it is seen from outside: x runs left to right, y from the top. So on the
   front the mob's right is at the left edge; the right (+x) face has its front edge on the right
   of the picture and the left face on the left; the top face has the front at the top of the
   picture and the bottom face has the back at the top. */
const SKIN_PX = 24;                       // skin pixels per metre: an 0.5 m head gets a 12x12 face
const FACE_SHADE = [0.78, 0.78, 1.0, 0.52, 0.88, 0.9];   // +x, -x, +y, -y, +z (back), -z (front)
const FACE_NAMES = ['right', 'left', 'top', 'bottom', 'back', 'front'];
const _skinCache = new Map();
const _geoCache = new Map();              // box geometry per skin and size, shared by every mob

const rgbOf = (c) => (typeof c === 'number' ? [(c >> 16) & 255, (c >> 8) & 255, c & 255] : c);
const mixc = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const tintc = (c, f) => [c[0] * f, c[1] * f, c[2] * f];
const clampC = (c) => [Math.max(0, Math.min(255, c[0])), Math.max(0, Math.min(255, c[1])), Math.max(0, Math.min(255, c[2]))];
/** A colour brightened (k above 1) or darkened (k below 1). */
const tone = (c, k) => clampC(tintc(rgbOf(c), k));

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

/** A pixel buffer for one face of a part, three numbers to a pixel in one flat array (nothing is
    made per pixel: skins for a whole world are painted in a moment). x runs left to right as seen
    from outside, y from the top. A pixel no painter has set shows magenta, so that it is noticed. */
function mkFace(W, H) {
	const data = new Float32Array(W * H * 3), set = new Uint8Array(W * H);
	const put = (i, c) => { const rgb = rgbOf(c); data[i * 3] = rgb[0]; data[i * 3 + 1] = rgb[1]; data[i * 3 + 2] = rgb[2]; set[i] = 1; };
	const mul = (i, k) => { if (set[i]) { data[i * 3] *= k; data[i * 3 + 1] *= k; data[i * 3 + 2] *= k; } };
	const F = {
		W, H, data, set,
		px(x, y, c) { x = Math.round(x); y = Math.round(y); if (x < 0 || y < 0 || x >= W || y >= H) return; put(y * W + x, c); },
		get(x, y) { const i = y * W + x; return set[i] ? [data[i * 3], data[i * 3 + 1], data[i * 3 + 2]] : null; },
		fill(c) { const rgb = rgbOf(c); for (let i = 0; i < W * H; i++) { data[i * 3] = rgb[0]; data[i * 3 + 1] = rgb[1]; data[i * 3 + 2] = rgb[2]; set[i] = 1; } },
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
		/** Brighten or darken a pixel (k above or below 1), or a short run of them: a fur stroke, a fold. */
		shade(x, y, k, run = 1, dx = 0, dy = 1) {
			x = Math.round(x); y = Math.round(y);
			for (let i = 0; i < run; i++) {
				const xx = x + dx * i, yy = y + dy * i;
				if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
				mul(yy * W + xx, k);
			}
		},
		/** A line of pixels: strands, veins, cracks. */
		line(x0, y0, x1, y1, c) {
			const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
			for (let i = 0; i <= n; i++) F.px(x0 + (x1 - x0) * (n ? i / n : 0), y0 + (y1 - y0) * (n ? i / n : 0), c);
		},
		/** A blob with a clean edge: an ellipse, its outline roughened by `rough` (0: clean). */
		blob(cx, cy, rx, ry, c, s, rough = 0) {
			const rgb = rgbOf(c);
			for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
				const ex = (x + 0.5 - cx) / rx, ey = (y + 0.5 - cy) / ry;
				if (ex * ex + ey * ey < 1 + (rough ? (vnoise(x, y, 2, s) - 0.5) * rough : 0)) put(y * W + x, rgb);
			}
		},
		/** Per-pixel brightness jitter. */
		jitter(amt, s) { for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) mul(y * W + x, 1 + (hash01(x, y, s) * 2 - 1) * amt); },
		/** Soft mottling between two colours. */
		mottle(cA, cB, cell, s) {
			const a = rgbOf(cA), b = rgbOf(cB);
			for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
				const t = Math.max(0, Math.min(1, (vnoise(x, y, cell, s) - 0.5) * 1.6 + 0.5)), i = (y * W + x) * 3;
				data[i] = a[0] + (b[0] - a[0]) * t; data[i + 1] = a[1] + (b[1] - a[1]) * t; data[i + 2] = a[2] + (b[2] - a[2]) * t;
				set[(y * W + x)] = 1;
			}
		},
		/** Hard-edged blotches of `c` where the noise runs above `t`: patches, rust, spots. */
		blotch(c, cell, t, s) {
			const rgb = rgbOf(c);
			for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (vnoise(x, y, cell, s) > t) put(y * W + x, rgb);
		},
		/** Horizontal streaks (grain, bark, ribs): rows brightened and darkened by noise along x. */
		streaks(c, s, f) {
			const rgb = rgbOf(c);
			for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
				const t = Math.max(0, Math.min(1, 1 + (vnoise(x, y, 1, s) - 0.5) * f)), i = (y * W + x) * 3;
				data[i] = data[i] + (rgb[0] - data[i]) * t; data[i + 1] = data[i + 1] + (rgb[1] - data[i + 1]) * t; data[i + 2] = data[i + 2] + (rgb[2] - data[i + 2]) * t;
				set[y * W + x] = 1;
			}
		},
		/** Shading that models the form: a box face darkens toward the edges where the surface turns
		    away (the body reads as round), is a little brighter at the top and darker underneath.
		    A top face domes up toward its middle. `name` is the face. */
		form(name, k = 1) {
			if (!k) return;
			const ew = Math.min(2.5, W * 0.32), eh = Math.min(2.5, H * 0.32), top = name === 'top';
			for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
				let m;
				if (top) {
					const fx = (x + 0.5) / W * 2 - 1, fy = (y + 0.5) / H * 2 - 1;
					m = 1 + k * (0.05 * (1 - fx * fx) * (1 - fy * fy) - 0.08 * Math.max(fx * fx, fy * fy));
				} else if (name === 'bottom') m = 1 - k * 0.06;
				else {
					const ex = Math.max(0, 1 - Math.min(x + 0.5, W - x - 0.5) / ew), ey = Math.max(0, 1 - Math.min(y + 0.5, H - y - 0.5) / eh);
					m = (1 - k * 0.16 * ex * ex) * (1 - k * 0.1 * ey * ey) * (1 + k * (0.05 - 0.13 * (y + 0.5) / H));
				}
				mul(y * W + x, m);
			}
		},
		/** Contact shadow along the top `top` rows and the bottom `bottom` rows: where a limb
		    disappears into a body or stands on the ground. */
		contact(top = 1, bottom = 0, k = 0.82) {
			for (let j = 0; j < top; j++) for (let x = 0; x < W; x++) F.shade(x, j, 1 - (1 - k) * (1 - j / top));
			for (let j = 0; j < bottom; j++) for (let x = 0; x < W; x++) F.shade(x, H - 1 - j, 1 - (1 - k) * (1 - j / Math.max(1, bottom)));
		},
		/** Fur: short strokes running down the face - front to back along the spine on a top face. */
		fur(k = 0.9, len = 2, density = 0.22, s = 0) {
			for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
				const r = hash01(x, y, s);
				if (r < density) F.shade(x, y, k, len);
				else if (r > 1 - density * 0.6) F.shade(x, y, 1.07);
			}
		},
		/** Fleece: rows of curls, each a light arc over its own small shadow, staggered row by row. */
		fleece(s) {
			for (let y = 1; y < H; y += 3) for (let x = (((y / 3) | 0) % 2) * 2; x < W - 1; x += 4) {
				F.shade(x, y, 1.07); F.shade(x + 1, y, 1.07);
				F.shade(x + 1, y + 1, 0.9); if (x + 2 < W) F.shade(x + 2, y + 1, 0.94);
			}
		},
		/** Feathers and scales: staggered rows of short dark scallops, each with a light edge above. */
		scallop(gap = 3, k = 0.86, s = 0) {
			for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
				const row = Math.floor(y / gap), xx = (x + (row % 2) * ((gap / 2) | 0)) % gap;
				if (y % gap === gap - 1 && xx === 0) { F.shade(x, y, k); F.shade(x, y - 1, 1.07); }
			}
		},
	};
	return F;
}

/** The six faces of a box of w x h x d metres: their pixel sizes, and where each starts in a skin
    sheet. Every face is set in a border of one pixel that repeats its edge pixels, so that the
    blurred copies used at a distance never blend one face into the next. */
function faceLayout(w, h, d) {
	const q = (v) => Math.max(1, Math.round(v * SKIN_PX));
	const fw = [q(d), q(d), q(w), q(w), q(w), q(w)], fh = [q(h), q(h), q(d), q(d), q(h), q(h)];
	const fx = [];
	let TW = 0;
	for (let f = 0; f < 6; f++) { fx[f] = TW; TW += fw[f] + 2; }
	return { fw, fh, fx, TW, TH: Math.max(...fh) + 2 };
}

/** Paint the six faces of one box of a skin sheet into `img`, its faces starting at column `ox`.
    Returns where they went. */
function paintFaces(img, TW, ox, skin, w, h, d, seed) {
	const L = faceLayout(w, h, d), out = img.data;
	for (let f = 0; f < 6; f++) {
		const F = mkFace(L.fw[f], L.fh[f]), W = F.W, H = F.H, src = F.data, set = F.set, x0 = ox + L.fx[f] + 1;
		skin.paint(FACE_NAMES[f], F, seed + f * 31);
		for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
			const i = y * W + x, k = ((y + 1) * TW + x0 + x) * 4;
			if (set[i]) { out[k] = src[i * 3]; out[k + 1] = src[i * 3 + 1]; out[k + 2] = src[i * 3 + 2]; }
			else { out[k] = 255; out[k + 1] = 0; out[k + 2] = 255; }     // magenta: a pixel no painter set
			out[k + 3] = 255;
		}
		// the border round the face repeats its edge pixels
		const at = (x, y) => ((y + 1) * TW + x0 + x) * 4;
		for (let x = 0; x < W; x++) for (let c = 0; c < 4; c++) { out[at(x, -1) + c] = out[at(x, 0) + c]; out[at(x, H) + c] = out[at(x, H - 1) + c]; }
		for (let y = -1; y <= H; y++) for (let c = 0; c < 4; c++) { out[at(-1, y) + c] = out[at(0, y) + c]; out[at(W, y) + c] = out[at(W - 1, y) + c]; }
	}
	return L;
}

const dimsKey = (b) => [b.w, b.h, b.d].map((v) => v.toFixed(3)).join('x');

/** The texture of a part: the six faces of each of its boxes side by side on one small canvas.
    list = [{ skin, w, h, d }]. Cached per set of skins and sizes. */
function partTexture(list) {
	const key = list.length === 1 ? list[0].skin.key + '|' + dimsKey(list[0]) : 'M' + list.map((b) => b.skin.key + '|' + dimsKey(b)).join(';');
	let tex = _skinCache.get(key);
	if (tex) return tex;
	const lay = list.map((b) => ({ L: faceLayout(b.w, b.h, b.d), ox: 0 }));
	let TW = 0;
	for (const b of lay) { b.ox = TW; TW += b.L.TW; }
	const TH = Math.max(...lay.map((b) => b.L.TH));
	const cv = document.createElement('canvas');
	cv.width = TW; cv.height = TH;
	const ctx = cv.getContext('2d');
	const img = ctx.createImageData(TW, TH);
	list.forEach((b, i) => { paintFaces(img, TW, lay[i].ox, b.skin, b.w, b.h, b.d, strHash(b.skin.key)); });
	ctx.putImageData(img, 0, 0);
	tex = new THREE.CanvasTexture(cv);
	tex.magFilter = THREE.NearestFilter;
	tex.minFilter = THREE.NearestMipmapLinearFilter;   // crisp near by, calm at a distance
	tex.userData.boxes = lay.map((b) => ({ L: b.L, ox: b.ox, TW, TH }));
	_skinCache.set(key, tex);
	return tex;
}

/** How bright a surface that faces (x, y, z) is: the light comes from above and a little from the front. */
function faceLight(x, y, z) {
	for (let f = 0; f < 3; f++) {
		const v = [x, y, z][f];
		if (Math.abs(v) > 0.999) return FACE_SHADE[f * 2 + (v > 0 ? 0 : 1)];
	}
	return Math.max(0.4, 0.78 + 0.24 * y + 0.1 * Math.abs(z) - 0.01 * z);
}

/** One geometry for the boxes of a part, each moved and turned into place, every face pointing at
    its own rectangle in the part's texture and coloured by the way it faces. Cached per part. */
function partGeometry(list, pivotTop) {
	const key = '|' + list.map((b) => dimsKey(b) + [b.x || 0, b.y || 0, b.z || 0, b.rx || 0, b.ry || 0, b.rz || 0].map((v) => v.toFixed(3)).join(',')).join(';') + (pivotTop ? '|p' : '');
	let geo = _geoCache.get(key);
	if (geo) return geo;
	let nv = 0;
	const boxes = list.map((b) => { const g = new THREE.BoxGeometry(b.w, b.h, b.d); nv += g.attributes.position.count; return g; });
	const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), col = new Float32Array(nv * 3);
	const idx = nv > 65535 ? new Uint32Array(boxes.length * 36) : new Uint16Array(boxes.length * 36);
	const m = new THREE.Matrix4(), e = new THREE.Euler(), nm = new THREE.Matrix3(), v = new THREE.Vector3(), n = new THREE.Vector3();
	let vo = 0, io = 0;
	boxes.forEach((g, i) => {
		const b = list[i];
		e.set(b.rx || 0, b.ry || 0, b.rz || 0);
		m.makeRotationFromEuler(e);
		m.setPosition(b.x || 0, b.y || 0, b.z || 0);
		nm.getNormalMatrix(m);
		const R = b.rect;
		for (let k = 0; k < g.attributes.position.count; k++) {
			v.fromBufferAttribute(g.attributes.position, k).applyMatrix4(m);
			n.fromBufferAttribute(g.attributes.normal, k).applyMatrix3(nm);
			pos[vo * 3] = v.x; pos[vo * 3 + 1] = v.y; pos[vo * 3 + 2] = v.z;
			nor[vo * 3] = n.x; nor[vo * 3 + 1] = n.y; nor[vo * 3 + 2] = n.z;
			const l = faceLight(Math.round(n.x * 1000) / 1000, Math.round(n.y * 1000) / 1000, Math.round(n.z * 1000) / 1000);
			col[vo * 3] = col[vo * 3 + 1] = col[vo * 3 + 2] = l;
			const f = (k / 4) | 0, u = g.attributes.uv.getX(k), w = g.attributes.uv.getY(k);
			uv[vo * 2] = (R.ox + R.L.fx[f] + 1 + u * R.L.fw[f]) / R.TW;
			uv[vo * 2 + 1] = 1 - ((1 - w) * R.L.fh[f] + 1) / R.TH;
			vo++;
		}
		const gi = g.index.array;
		for (let k = 0; k < gi.length; k++) idx[io++] = gi[k] + vo - g.attributes.position.count;
		g.dispose();
	});
	geo = new THREE.BufferGeometry();
	geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
	geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
	geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
	geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
	geo.setIndex(new THREE.BufferAttribute(idx, 1));
	_geoCache.set(key, geo);
	return geo;
}

/** A tint in the colour it is meant to be seen in (THREE.Color's setHex would darken it). */
function setTint(mat, c) {
	const rgb = rgbOf(c);
	mat.color.setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255);
	mat.userData.base = mat.color.clone();
}

/** The mesh of a part: boxes = [{ w, h, d, skin, x, y, z, rx, ry, rz }] (x, y, z in metres from the
    part's origin; rx..rz turn a box about its own middle). Every mesh gets its own material, so that
    it can be tinted with its mob; the geometry and the texture are shared with every mob of the kind. */
function mkMesh(parent, list, px, py, pz, pivotTop) {
	const tex = partTexture(list);
	const rects = tex.userData.boxes;
	list.forEach((b, i) => { b.rect = rects[i]; });
	const geo = partGeometry(list, pivotTop);
	const base = list.every((b) => b.skin.base === list[0].skin.base) && list[0].skin.base !== undefined ? list[0].skin.base : 0xffffff;
	const mat = new THREE.MeshBasicMaterial({ map: tex, vertexColors: true });
	setTint(mat, base);
	const m = new THREE.Mesh(geo, mat);
	m.position.set(px, py, pz);
	m.userData.boxes = list;
	m.userData.rest = [0, 0, 0];          // the pose it rests in; the animation works from it
	m.userData.y0 = py; m.userData.z0 = pz;   // where it stands when nothing bobs it
	parent.add(m);
	return m;
}

/** A box of a model, at (px, py, pz) in metres. `skin` is a colour, or a skin as hide() makes
    one. With pivotTop the box hangs from its position (limbs swing from the top). */
function mkPart(parent, w, h, d, skin, px, py, pz, pivotTop) {
	if (typeof skin !== 'object' || skin === null || Array.isArray(skin)) {
		const geo = partGeometry([{ w, h, d, y: pivotTop ? -h / 2 : 0, rect: PLAIN }], false);
		const mat = new THREE.MeshBasicMaterial({ vertexColors: true });
		setTint(mat, skin);
		const m = new THREE.Mesh(geo, mat);
		m.position.set(px, py, pz);
		parent.add(m);
		return m;
	}
	return mkMesh(parent, [{ w, h, d, skin, y: pivotTop ? -h / 2 : 0 }], px, py, pz, false);
}
/** Rectangles for boxes without a texture (plain colour): the geometry's own UVs are never read. */
const PLAIN = { L: { fx: [0, 0, 0, 0, 0, 0], fw: [1, 1, 1, 1, 1, 1], fh: [1, 1, 1, 1, 1, 1] }, ox: 0, TW: 1, TH: 1 };

/** Give the boxes of a part that wear the skin `key` another skin of theirs (the same sizes) - a
    face with spectacles, a gloved hand. The new sheet is cached with all the others. */
function reSkin(mesh, key, skin) {
	mesh.material.map = partTexture(mesh.userData.boxes.map((b) => (b.skin.key === key ? Object.assign({}, b, { skin }) : b)));
}

/** Several boxes as one part - one draw call: horns and ears, a collar, the plates of a hood.
    boxes = [[w, h, d, skin, x, y, z, rx, ry, rz], ...] about the part's origin (px, py, pz). */
function mkBoxes(parent, boxes, px = 0, py = 0, pz = 0) {
	return mkMesh(parent, boxes.map((b) => ({ w: b[0], h: b[1], d: b[2], skin: b[3], x: b[4], y: b[5], z: b[6], rx: b[7], ry: b[8], rz: b[9] })), px, py, pz, false);
}

/** Speckled body cover: a base colour with darker and lighter mottling and fine grain, shaded into
    the round. o.all(F, s, name) and o.detail = { front, back, top, ... } add to a face: `all` to
    every face first (fur, feathers), `detail` after it. o.form (0..1) is how strongly the paint
    darkens toward the edges; 0 turns it off. o.base tints the whole part (a robe drawn in neutral
    greys takes its profession's colour from it). */
function hide(key, base, o = {}) {
	const b = rgbOf(base), dark = tintc(b, o.dark ?? 0.92), light = tintc(b, o.light ?? 1.05);
	const cell = o.cell ?? 3, jitter = o.jitter ?? 0.035, form = o.form === undefined ? 1 : o.form;
	return { key, base: o.base, paint(name, F, s) {
		F.fill(b);
		F.mottle(dark, light, cell, s);
		F.jitter(jitter, s + 7);
		if (o.all) o.all(F, s, name);
		if (o.detail && o.detail[name]) o.detail[name](F, s);
		F.form(name, form);
	} };
}
/** Neutral cloth for anything that is tinted afterwards. */
function cloth(key, o = {}) { return hide(key, 0xf2f2f2, Object.assign({ dark: 0.9, light: 1.02, cell: 4, jitter: 0.025 }, o)); }
/** A band of a darker colour along the bottom of every side face. */
const SOCK = (c, rows) => ({ bottom: () => {}, front: (F) => F.rect(0, F.H - rows, F.W, rows, c), back: (F) => F.rect(0, F.H - rows, F.W, rows, c), left: (F) => F.rect(0, F.H - rows, F.W, rows, c), right: (F) => F.rect(0, F.H - rows, F.W, rows, c) });

/** Two eyes set symmetrically about the middle of a face, each w x h pixels: an iris, the pupil low
    on the side toward the nose, a white glint high on the outer side. `y` is their top row; their
    outer edges lie `dx` pixels either side of the face's middle. o.top gives them a heavy lid. */
function eyes(F, y, dx, iris, o = {}) {
	const w = o.w || 2, h = o.h || 2, dark = o.dark ?? 0x14121c, hi = o.hi ?? 0xffffff, rim = o.rim, top = o.top;
	const cy = Math.round(y), c = Math.round(F.W / 2);
	for (const side of [-1, 1]) {
		const x0 = side < 0 ? c - dx : c + dx - w;
		const inner = side < 0 ? w - 1 : 0, outer = w - 1 - inner;
		F.rect(x0, cy, w, h, iris);
		F.px(x0 + inner, cy + h - 1, dark);
		if (w > 2) F.px(x0 + inner, cy + h - 2, dark);
		if (top) F.rect(x0, cy, w, 1, top);            // a heavy lid: a hard stare
		else if (rim && h > 2) F.rect(x0, cy, w, 1, rim);
		F.px(x0 + outer, cy, hi);
		if (h > 2 && o.glint !== false) F.px(x0 + outer, cy + 1, hi);
	}
}
/** A mouth: a dark line with a lighter lip under it. */
function mouth(F, y, x0, x1, c = tone(0x5a2a2a, 0.9)) {
	F.hline(y, x0, x1, c);
	for (let x = x0 + 1; x < x1; x++) F.shade(x, y + 1, 1.12);
}

/* ------------------------------------------------------------------ defs */
const SKIN = {
	pig: 0xeda4a4, cow: 0x6c4b37, sheepWool: 0xeeeadf, sheepFace: 0xd0c3b3, chicken: 0xf3f3ec, rabbit: 0xb99a7b,
	wolf: 0xb6b6b6, bat: 0x4d3c31, zombie: 0x6a9a5c, bone: 0xdcdcd2, creeper: 0x58a448, enderman: 0x17131d,
	squid: 0x2c4d6a, villager: 0xc9a17c, pillager: 0xc9b8a8, iron: 0xd9cdb4,
};
const EYE = 0x16161e;

/** A limb hanging from its pivot at (px, py, pz): boxes [[w, h, d, skin], ...] stacked downward
    from the pivot (an upper leg, then the lower), so that the limb swings from its top. */
function mkLimb(parent, boxes, px, py, pz) {
	let y = 0;
	return mkMesh(parent, boxes.map((b) => { y -= b[1]; const o = { w: b[0], h: b[1], d: b[2], skin: b[3], y: y + b[1] / 2 }; return o; }), px, py, pz, true);
}
/** A box of a list: [w, h, d, skin, x, y, z, rx, ry, rz] (the last six may be missing). */
const boxObj = (b) => ({ w: b[0], h: b[1], d: b[2], skin: b[3], x: b[4], y: b[5], z: b[6], rx: b[7], ry: b[8], rz: b[9] });
/** Boxes set out on the right (+x) and again, mirrored, on the left. */
function pairBoxes(...list) {
	const out = [];
	for (const b of list) { out.push(b); out.push([b[0], b[1], b[2], b[3], -(b[4] || 0), b[5] || 0, b[6] || 0, -(b[7] || 0), -(b[8] || 0), -(b[9] || 0)]); }
	return out;
}
const pairMeshes = (...list) => pairBoxes(...list).map(boxObj);
/** The pose a part rests in (its rotation when nothing moves it); the animation starts from it. */
function rest(o, x = 0, y = 0, z = 0) { o.userData.rest = [x, y, z]; o.rotation.set(x, y, z); return o; }
/** `lower` hangs from the end of `upper` and bends at the joint. Returns the upper. */
function joint(upper, lower) { upper.userData.lower = lower; return upper; }
/** A limb in two pieces: the upper hangs from its pivot at (px, py, pz), the lower from the upper's
    end and bends at the joint. Boxes as for mkLimb. Returns the upper. */
function mkJoint(parent, upper, lower, px, py, pz) {
	const up = mkLimb(parent, upper, px, py, pz);
	return joint(up, mkLimb(up, lower, 0, -upper.reduce((a, b) => a + b[1], 0), 0));
}

/* --------------------------------------------------------------- passive animals */
const lerp = (a, b, t) => a + (b - a) * t;
/** Bodies, heads and tails rise and fall a little with the stride. */
function bob(m, c) {
	const dy = Math.sin(c.ph * 2) * (m.parts.bobAmt || 0.02) * c.stride;
	for (const p of m.parts.bob) p.position.y = p.userData.y0 + dy;
}
/** Left to itself an animal lowers its head to the grass now and then. Adds to the head's pitch. */
function graze(m, c, amt) {
	if (c.stride > 0.15 || m.angry > 0 || m.loveT > 0 || m.baby) m.idleT = 0; else m.idleT = (m.idleT || 0) + c.dt;
	if (m.grazeFor === undefined) m.grazeFor = 3 + m.phase;
	const down = m.idleT > 4 && m.idleT < 4 + m.grazeFor;
	if (!down && m.idleT > 4 + m.grazeFor + 3) m.idleT = 0;
	m.graze = (m.graze || 0) + ((down ? 1 : 0) - (m.graze || 0)) * Math.min(1, c.dt * 3);
	c.headX -= m.graze * (amt + Math.sin(c.t * 11) * 0.035);
}
/** A short lunge when the mob strikes (its attack cooldown has just been reset): 0..1..0. */
function lungeK(m, c) {
	if (!(m.lungeT > 0)) return 0;
	m.lungeT = Math.max(0, m.lungeT - c.dt);
	return Math.sin((1 - m.lungeT / 0.42) * Math.PI);
}
/** The leg swing of the current stride (the legs' rotation away from their rest). */
function swingOf(m, c, i) {
	const bound = m.parts.gait === 'bound', half = m.parts.legs.length >> 1;
	return Math.sin(c.ph + (bound && i >= half ? Math.PI : 0)) * (m.parts.swing || 0.6) * c.stride * (i % 2 === 0 || bound ? 1 : -1);
}
function pigAnim(m, c) {
	const P = m.parts;
	bob(m, c);
	c.headX += Math.sin(c.ph * 2) * 0.05 * c.stride;
	graze(m, c, 0.6);
	// the curly tail wags
	P.tail.rotation.y = Math.sin(c.t * (3 + c.sp * 5) + m.phase) * (0.25 + 0.3 * c.stride);
}
function cowAnim(m, c) {
	const P = m.parts;
	bob(m, c);
	c.headX += Math.sin(c.ph * 2) * 0.04 * c.stride;
	graze(m, c, 0.66);
	// the tail swings as the cow walks and wanders on its own while she stands
	P.tail.rotation.z = Math.sin(c.ph) * 0.3 * c.stride + Math.sin(c.t * 0.9 + m.phase) * 0.14 * (1 - c.stride);
}
function sheepAnim(m, c) {
	const P = m.parts;
	bob(m, c);
	c.headX += Math.sin(c.ph * 2) * 0.04 * c.stride;
	graze(m, c, 0.62);
	P.tail.rotation.z = Math.sin(c.t * 2.2 + m.phase) * 0.2 + Math.sin(c.ph) * 0.2 * c.stride;
}
function chickenAnim(m, c) {
	const P = m.parts;
	bob(m, c);
	// wings: a flutter on the move, spread wide and beating when the chicken falls
	const fall = c.air && c.vy < -0.5;
	const flap = fall ? 0.95 + Math.sin(c.t * 36) * 0.45 : Math.abs(Math.sin(c.ph)) * 0.1 * c.stride;
	P.wings[0].rotation.z = -flap;
	P.wings[1].rotation.z = flap;
	// standing still, the chicken pecks now and then; walking, the head jerks with each step
	m.idleT = c.stride > 0.15 ? 0 : (m.idleT || 0) + c.dt;
	const peck = m.idleT % 3.2 > 2.3 ? Math.max(0, Math.sin((m.idleT % 3.2 - 2.3) / 0.9 * Math.PI)) : 0;
	c.headX -= peck * 0.7 - Math.max(0, Math.sin(c.ph * 2)) * 0.12 * c.stride;
}
function rabbitAnim(m, c) {
	const P = m.parts, hop = Math.max(0, Math.sin(c.ph));
	// a hop: the whole rabbit rises and falls together, the ears lag behind
	for (const p of P.bob) p.position.y = p.userData.y0 + hop * 0.05 * c.stride;
	m.earT = (m.earT === undefined ? 1 + m.phase : m.earT) - c.dt;
	if (m.earT < -0.35) m.earT = 2.5 + (m.phase % 1) * 4;
	const flick = m.earT < 0 ? Math.max(0, 1 + m.earT / 0.35) : 0;
	P.ears[0].rotation.x = P.ears[0].userData.rest[0] - Math.sin(c.ph - 0.7) * 0.3 * c.stride;
	P.ears[1].rotation.x = P.ears[1].userData.rest[0] - Math.sin(c.ph - 0.9) * 0.3 * c.stride;
	P.ears[1].rotation.z = P.ears[1].userData.rest[2] + flick * 0.5;
	c.headX += Math.sin(c.ph * 2) * 0.06 * c.stride;
}
function wolfAnim(m, c) {
	const P = m.parts, tamed = !!m.tamed, angry = m.angry > 0, B = P.body, L = P.legs;
	bob(m, c);
	c.headX += Math.sin(c.ph * 2) * 0.05 * c.stride + (angry ? 0.12 : 0) - (tamed ? 0.04 : 0);
	// the tail: a slow sway when wild, a broad wag when tamed (all the faster with someone near),
	// stiff and straight behind an angry wolf
	m.wag = (m.wag || 0) + ((tamed ? 1 : angry ? 0 : 0.3) - (m.wag || 0)) * Math.min(1, c.dt * 4);
	P.tail.rotation.x = -0.75 - m.wag * 0.45 + (angry ? 0.5 : 0) + Math.sin(c.ph) * 0.08 * c.stride;
	P.tail.rotation.z = Math.sin(c.t * (3 + m.wag * ((m.lastDist || 99) < 8 ? 13 : 6)) + m.phase) * (0.12 + m.wag * 0.5) * (1 - (angry ? 1 : 0));
	// ears: pricked up, flattened back when angry
	for (const e of P.ears) e.rotation.x = e.userData.rest[0] + (angry ? 0.95 : 0) + Math.sin(c.ph * 2) * 0.04 * c.stride;
	P.collar.visible = tamed;
	// a tamed wolf sits on its haunches: chest up, hind legs folded forward, tail curled round
	m.sit = (m.sit || 0) + ((m.sitting && tamed ? 1 : 0) - (m.sit || 0)) * Math.min(1, c.dt * 6);
	const s = m.sit;
	B.rotation.x = 0.5 * s; B.position.y = B.userData.y0 - 0.1 * s; B.position.z = B.userData.z0 + 0.07 * s;
	for (let i = 0; i < 2; i++) { L[i].rotation.x = swingOf(m, c, i) * (1 - s); L[i].position.y = L[i].userData.y0 + 0.02 * s; L[i].position.z = L[i].userData.z0 - 0.05 * s; }
	for (let i = 2; i < 4; i++) { L[i].rotation.x = 1.25 * s; L[i].userData.lower.rotation.x = -1.9 * s; }
	P.tail.rotation.y = 1.2 * s;
	P.head.position.y = P.head.userData.y0 + 0.07 * s; P.head.position.z = P.head.userData.z0 - 0.04 * s;
	if (m.lungeT > 0) { const k = lungeK(m, c); c.headX -= k * 0.35; B.rotation.x -= k * 0.12; }
}
function batAnim(m, c) {
	const P = m.parts;
	// wings beat fast, deeper when the bat climbs; the body pitches with its rise and fall
	m.flap = (m.flap || 0) + ((c.vy > 0.5 ? 1 : 0.7) - (m.flap || 0)) * Math.min(1, c.dt * 3);
	const a = 0.3 + Math.sin(c.t * 19 + m.phase) * 0.7 * m.flap;
	P.wings[0].rotation.z = -a;
	P.wings[1].rotation.z = a;
	const pitch = Math.max(-0.45, Math.min(0.45, -c.vy * 0.07));
	P.body.rotation.x = pitch + Math.sin(c.t * 19 + m.phase) * 0.03;
	c.headX += pitch;
}

/* --------------------------------------------------------------- monsters' poses */
function zombieAnim(m, c) {
	const P = m.parts, A = P.arms, k = lungeK(m, c);
	// both arms reach out ahead, each swaying on its own; the forearms hang from them
	A[0].rotation.x = 1.3 + Math.sin(c.ph + 0.4) * 0.12 + Math.sin(c.t * 1.3 + m.phase) * 0.05 - k * 0.55;
	A[1].rotation.x = 1.18 + Math.sin(c.ph + 2.1) * 0.1 + Math.cos(c.t * 1.1 + m.phase) * 0.05 - k * 0.55;
	for (let i = 0; i < 2; i++) A[i].userData.lower.rotation.x = -0.38 + Math.sin(c.t * 2 + i * 2 + m.phase) * 0.08 - k * 0.3;
	// a shamble: the body lists from side to side and lurches forward as it strikes
	P.body.rotation.z = Math.sin(c.ph) * 0.05 * c.stride;
	P.body.rotation.x = -0.06 * c.stride - k * 0.2;
	c.headX += Math.sin(c.ph) * 0.04 * c.stride + k * 0.25;
}
function skeletonAnim(m, c) {
	const P = m.parts, A = P.arms, aim = m.combat || 0, k = lungeK(m, c);
	const swing = Math.sin(c.ph) * 0.5 * c.stride;
	// walking, the arms swing against the legs; with someone to shoot at the bow comes up and the
	// string hand draws back to the cheek - and jumps as the arrow goes
	A[0].rotation.x = -swing * 0.8 * (1 - aim) + aim * (1.52 - k * 0.35);
	A[1].rotation.x = swing * 0.8 * (1 - aim) + aim * (1.75 - k * 0.2);
	A[1].userData.lower.rotation.x = -1.55 * aim;
	P.body.rotation.z = Math.sin(c.ph) * 0.02 * c.stride;
}
function spiderAnim(m, c) {
	const L = m.parts.legs, k = lungeK(m, c);
	// a scuttle: the legs move in two alternating sets of four; rearing to strike lifts the front pairs
	for (let i = 0; i < 8; i++) {
		const right = i >= 4, j = i % 4;
		const ph = c.ph + ((j + (right ? 1 : 0)) % 2) * Math.PI;
		L[i].rotation.y = L[i].userData.rest[1] + Math.sin(ph) * 0.36 * (1 - j * 0.16) * c.stride;
		L[i].rotation.z = (right ? 1 : -1) * (Math.max(0, Math.cos(ph)) * 0.1 * c.stride + k * 0.6 * (j < 2 ? 1 : 0.25));
	}
	c.headX += k * 0.25;
	m.parts.body.position.y = m.parts.body.userData.y0 + Math.sin(c.ph * 2) * 0.012 * c.stride;
}
function creeperAnim(m, c) {
	const P = m.parts, L = P.legs, s = Math.min(1, m.fuse / 1.5);
	P.body.rotation.z = Math.sin(c.ph) * 0.03 * c.stride;
	// the swell: the body puffs up, the legs brace outward, the head is thrown back
	if (m._puff === undefined) m._puff = 0;
	if (s !== m._puff) {
		m._puff = s;
		const puff = 1 + s * s * 0.3;
		P.body.scale.set(puff, 1 + s * s * 0.04, puff);
		P.head.scale.setScalar(1 + s * s * 0.14);
		for (let i = 0; i < 4; i++) { L[i].scale.set(1 + s * 0.3, 1, 1 + s * 0.3); L[i].rotation.z = (i % 2 === 0 ? -1 : 1) * s * 0.4; }
	}
	for (let i = 0; i < 4; i++) L[i].rotation.x += (i < 2 ? 1 : -1) * s * 0.5;
	c.headX += Math.sin(c.ph * 2) * 0.05 * c.stride - s * 0.3;
}
function slimeAnim(m, c) {
	// the core inside lags behind the shell: flat and wide as the slime lands, drawn out as it leaps
	const q = 1 - (m.sq || 1);
	m.parts.core.scale.set(1 + q * 0.35, 1 - q * 0.35, 1 + q * 0.35);
}
function endermanAnim(m, c) {
	const P = m.parts, A = P.arms, k = lungeK(m, c);
	m.rage = (m.rage || 0) + ((m.angry > 0 ? 1 : 0) - (m.rage || 0)) * Math.min(1, c.dt * 7);
	const r = m.rage, shake = Math.sin(c.t * 31 + m.phase) * 0.06 * r;
	// long arms hang and sway; made angry, both fly up over its head and shake
	A[0].rotation.x = Math.sin(c.ph) * 0.3 * c.stride * (1 - r) + r * (2.8 + shake) - k * 0.6;
	A[1].rotation.x = -Math.sin(c.ph) * 0.3 * c.stride * (1 - r) + r * (2.8 - shake) - k * 0.6;
	A[0].rotation.z = -0.05 - r * 0.3;
	A[1].rotation.z = 0.05 + r * 0.3;
	for (let i = 0; i < 2; i++) A[i].userData.lower.rotation.x = -0.1 + Math.sin(c.t * 1.7 + i * 2 + m.phase) * 0.06 + r * 0.3 - k * 0.5;
	P.body.rotation.x = -0.08 * c.stride - r * 0.12;
	P.body.rotation.z = Math.sin(c.ph) * 0.03 * c.stride;
	c.headX += Math.sin(c.ph) * 0.03 * c.stride + r * 0.2;
	// it quivers all over when angered
	P.head.position.x = r > 0.01 ? Math.sin(c.t * 47 + m.phase) * 0.006 * r : 0;
}
function squidAnim(m, c) {
	const P = m.parts, T = P.legs, swim = Math.min(1, c.sp * 1.5);
	// the mantle pulses; the tentacles trail behind in a wave, faster when there is somewhere to go
	const pulse = Math.sin(c.t * 3.2 + m.phase);
	P.body.scale.set(1 - pulse * 0.03, 1 - pulse * 0.03, 1 + pulse * 0.06);
	for (let i = 0; i < T.length; i++) T[i].rotation.x = -0.3 * swim + Math.sin(c.t * (2.4 + swim * 2) + i * 0.9 + m.phase) * (0.14 + 0.25 * swim);
}
/** A spider: `coat` its colour, `eye` the colour of its eyes (they keep their light in the dark),
    `kind` its markings. Each leg is one piece - a thigh rising out from the body and a shin down to
    the ground - swung from the hip. */
function spiderModel(coat, eye, kind) {
	return (g) => {
		const cave = kind === 'cave', pale = tone(coat, 1.45), mark = cave ? 0xd83a30 : 0x8a6a4c;
		const bristle = (F) => { for (let x = 1; x < F.W; x += 2) { F.shade(x, 0, 1.25); F.shade(x, F.H - 1, 0.8); } };
		const band = (F) => { F.hline(Math.round(F.H * 0.1), 0, F.W - 1, pale); F.hline(Math.round(F.H * 0.6), 0, F.W - 1, pale); };
		// a hairy leg with pale joints
		const legSkin = hide('spider-leg-' + kind, tone(coat, 1.08), { cell: 3, dark: 0.86, light: 1.1, all: (F, s) => { F.fur(0.88, 1, 0.3, s); bristle(F); }, detail: {
			front: (F) => { band(F); F.hline(F.H - 2, 0, F.W - 1, tone(coat, 0.6)); }, back: band, left: band, right: band,
			top: (F) => { F.vline(Math.round(F.W * 0.1), 0, F.H - 1, pale); F.vline(Math.round(F.W * 0.6), 0, F.H - 1, pale); },
		} });
		// the marking on its back: a pale lance for the spider, a red hourglass for the cave spider
		const back = (F, s) => {
			const cx = Math.round(F.W / 2);
			if (cave) { const h = F.H / 2; for (let i = 0; i < h; i++) { const w = Math.round(Math.abs(i - h / 2 + 0.5) / (h / 2) * F.W * 0.3) + 1; F.hline(Math.round(F.H * 0.5 - h + i), cx - w, cx + w - 1, mark); } }
			else { F.rect(Math.round(F.W * 0.4), Math.round(F.H * 0.2), Math.round(F.W * 0.2), Math.round(F.H * 0.6), mark); F.rect(Math.round(F.W * 0.3), Math.round(F.H * 0.35), Math.round(F.W * 0.4), Math.round(F.H * 0.3), mark); F.blotch(tone(mark, 0.8), 3, 0.5, s + 3); }
		};
		const coatSkin = hide('spider-body-' + kind, coat, { cell: 3, dark: 0.86, light: 1.1, all: (F, s) => F.fur(0.9, 2, 0.25, s), detail: { top: back } });
		const headSkin = hide('spider-head-' + kind, tone(coat, 0.9), { cell: 3, dark: 0.86, light: 1.1, all: (F, s) => F.fur(0.9, 1, 0.25, s), detail: {
			front: (F) => { F.rect(Math.round(F.W * 0.3), F.H - 3, Math.round(F.W * 0.4), 3, tone(coat, 0.6)); },
		} });
		const eyeSkin = hide('spider-eye-' + kind, eye, { form: 0.3, detail: { front: (F) => { F.px(1, 1, 0xffffff); F.hline(F.H - 1, 0, F.W - 1, tone(eye, 0.6)); } } });
		const legs = [];
		const sweep = [0.5, 0.2, -0.2, -0.5], zs = [-0.34, -0.15, 0.05, 0.25];
		for (const side of [-1, 1]) for (let j = 0; j < 4; j++) {
			const l = mkMesh(g, [
				{ w: 0.4, h: 0.06, d: 0.06, skin: legSkin, x: side * 0.17, y: 0.1, rz: side * 0.55 },
				{ w: 0.055, h: 0.72, d: 0.055, skin: legSkin, x: side * 0.42, y: -0.16, rz: side * 0.28 },
			], side * 0.3, 0.52, zs[j]);
			legs.push(rest(l, 0, side < 0 ? -sweep[j] : sweep[j], 0));
		}
		const body = mkPart(g, 0.8, 0.46, 0.84, coatSkin, 0, 0.52, 0.2);
		const head = mkPart(g, 0.44, 0.38, 0.4, headSkin, 0, 0.5, -0.4);
		// eight eyes stand out from the face like beads, the big pair outermost; fangs hang under them
		const eyes = mkBoxes(head, pairBoxes(
			[0.085, 0.085, 0.07, eyeSkin, 0.13, 0.05, -0.2], [0.05, 0.05, 0.05, eyeSkin, 0.055, 0.1, -0.2], [0.035, 0.035, 0.04, eyeSkin, 0.03, 0.015, -0.2], [0.045, 0.045, 0.05, eyeSkin, 0.15, -0.06, -0.2],
			[0.05, 0.13, 0.05, hide('spider-fang', 0x1c1612, { form: 0 }), 0.07, -0.22, -0.14], [0.06, 0.09, 0.09, coatSkin, 0.14, -0.19, -0.17],
		));
		eyes.material.userData.glow = true;
		return { legs, head, body, eyes, gait: false, anim: spiderAnim, rate: 9 };
	};
}


/* --------------------------------------------------------------- people */
const HAIR = 0x4d3626;
/** A villager's face. All share a heavy brow, green eyes and a bald crown in a ring of hair; what
    they do leaves a mark: a farmer's freckles, a librarian's spectacles, a blacksmith's beard and
    soot, a butcher's moustache. */
function villagerHead(kind) {
	const smith = kind === 'blacksmith';
	// the side of a head seen from outside: the front edge is at the left of the picture on the left
	// face and at the right on the right one
	const side = (F, frontLeft) => {
		const back = frontLeft ? F.W - 3 : 0;
		F.rect(0, 0, F.W, 3, HAIR);
		F.rect(back, 3, 3, Math.round(F.H * 0.5) - 3, HAIR);
		F.rect(frontLeft ? 1 : F.W - 2, 3, 1, 3, HAIR);       // a sideburn
	};
	return hide('villager-head-' + kind, SKIN.villager, { cell: 3, dark: 0.92, light: 1.04, jitter: 0.025, detail: {
		top: (F, s) => { F.fill(HAIR); F.mottle(0x3c2a1d, 0x5c4230, 2, s + 5); F.rect(1, 1, F.W - 2, F.H - 2, SKIN.villager); F.jitter(0.03, 9); },
		back: (F, s) => { F.mottle(0x3c2a1d, 0x5c4230, 2, s + 6); F.rect(0, Math.round(F.H * 0.55), F.W, F.H - Math.round(F.H * 0.55), SKIN.villager); F.rect(0, Math.round(F.H * 0.55), F.W, 1, 0x3c2a1d); },
		left: (F) => side(F, true), right: (F) => side(F, false),
		front: (F) => {
			F.rect(0, 0, F.W, 1, HAIR);
			F.rect(0, 1, 2, 3, HAIR); F.rect(F.W - 2, 1, 2, 3, HAIR);
			F.rect(1, 5, F.W - 2, smith ? 2 : 1, 0x3c2a1d);
			eyes(F, 7, 4, 0x4c8a3c);
			mouth(F, 12, 4, 7, 0x6a4a34);
			if (kind === 'librarian') {
				for (const x0 of [1, 7]) { F.hline(6, x0, x0 + 3, 0x242424); F.hline(9, x0, x0 + 3, 0x242424); F.vline(x0, 6, 9, 0x242424); F.vline(x0 + 3, 6, 9, 0x242424); }
				F.hline(6, 5, 6, 0x242424); F.px(0, 6, 0x242424); F.px(F.W - 1, 6, 0x242424);
			}
			if (kind === 'butcher') { F.rect(3, 11, 6, 1, 0x3c2a1d); F.px(1, 10, 0xc98a78); F.px(F.W - 2, 10, 0xc98a78); }
			if (kind === 'farmer') for (const [x, y] of [[2, 10], [4, 11], [F.W - 3, 10], [F.W - 5, 11], [3, 9], [F.W - 4, 9]]) F.px(x, y, 0xa87858);
			if (smith) {
				F.rect(1, 10, F.W - 2, F.H - 10, 0x3c2a1d);                    // a beard
				F.rect(3, 10, F.W - 6, 1, 0x2c1e14);                          // a moustache over the mouth
				F.px(2, 4, 0x8a8478); F.px(F.W - 3, 8, 0x8a8478);              // soot
			}
		},
	} });
}
const VILLAGER_HEADS = { none: villagerHead('none'), farmer: villagerHead('farmer'), librarian: villagerHead('librarian'), blacksmith: villagerHead('blacksmith'), butcher: villagerHead('butcher') };
const VILLAGER_HAND = hide('villager-hand', SKIN.villager, { cell: 2, dark: 0.9, light: 1.04, detail: { front: (F) => { F.hline(Math.round(F.H * 0.5), 0, F.W - 1, tone(SKIN.villager, 0.8)); } } });
const VILLAGER_GLOVE = hide('villager-glove', 0x4a3526, { cell: 2, dark: 0.88, light: 1.06, detail: { front: (F) => { F.hline(Math.round(F.H * 0.5), 0, F.W - 1, 0x2c1e14); } } });
/** A villager wears its trade: the robe (and sleeves, and skirt) take the profession's colour; the
    hat, the apron, the spectacles and the gloves are its own. */
function dressVillager(m, profession) {
	const P = m.parts;
	for (const p of P.robe) setTint(p.material, VILLAGER_ROBES[profession]);
	for (const k in P.outfit) P.outfit[k].visible = k === profession;
	reSkin(P.head, VILLAGER_HEADS.none.key, VILLAGER_HEADS[profession]);
	reSkin(P.hands, 'villager-hand', profession === 'blacksmith' ? VILLAGER_GLOVE : VILLAGER_HAND);
}
function villagerAnim(m, c) {
	const P = m.parts;
	// a sedate walk: the robe sways a little; the folded arms ride on the breath
	P.body.rotation.z = Math.sin(c.ph) * 0.025 * c.stride;
	c.headX += Math.sin(c.ph * 2) * 0.03 * c.stride;
	P.arms[0].position.y = P.arms[0].userData.y0 + Math.sin(c.t * 1.6 + m.phase) * 0.004;
	if (P.hands) P.hands.position.y = P.arms[0].position.y;
}
function pillagerAnim(m, c) {
	const P = m.parts, A = P.arms, aim = m.combat || 0, k = lungeK(m, c);
	const swing = Math.sin(c.ph) * 0.5 * c.stride;
	// on the march the crossbow hangs from one hand; with a target the arms come up and level it,
	// and it kicks as it looses
	A[0].rotation.x = -swing * 0.7 * (1 - aim) + aim * (1.5 + k * 0.1);
	A[1].rotation.x = swing * 0.7 * (1 - aim) + aim * (1.56 + k * 0.22);
	A[0].userData.lower.rotation.x = -0.25 * (1 - aim);
	A[1].userData.lower.rotation.x = -0.25 * (1 - aim) - 0.04 * aim;
	P.crossbow.rotation.y = aim * Math.PI / 2;
	P.body.rotation.z = Math.sin(c.ph) * 0.03 * c.stride;
	c.headX += Math.sin(c.ph * 2) * 0.03 * c.stride - aim * 0.05;
}
function golemAnim(m, c) {
	const P = m.parts, A = P.arms;
	// a heavy roll from foot to foot, the great head steadying itself against it
	P.body.rotation.z = Math.sin(c.ph) * 0.035 * c.stride;
	P.head.rotation.z = -Math.sin(c.ph) * 0.022 * c.stride;
	const swing = Math.sin(c.ph) * 0.35 * c.stride;
	// the blow: both arms swing up behind its head, then come down like hammers
	const t = m.swingT || 0;
	let armX = 0;
	if (t > 0.36) armX = -2.4 * (0.5 - t) / 0.14;
	else if (t > 0.2) armX = -2.4 + 3.3 * (0.36 - t) / 0.16;
	else if (t > 0) armX = 0.9 * t / 0.2;
	A[0].rotation.x = armX + swing * 0.3;
	A[1].rotation.x = armX - swing * 0.3;
	const wide = Math.max(0, -armX) * 0.12;
	A[0].rotation.z = -0.04 - wide;
	A[1].rotation.z = 0.04 + wide;
	P.body.rotation.x = armX < -0.5 ? 0.12 * Math.min(1, -armX / 2.4) : -Math.max(0, armX) * 0.14;   // leans back to lift, forward to strike
	c.headX += Math.sin(c.ph * 2) * 0.02 * c.stride - (armX < -0.5 ? 0.25 * Math.min(1, -armX / 2.4) : 0) + Math.max(0, armX) * 0.1;
}

const MOB_DEFS = {


	// ---------------------------------------------------------------- passive animals
	pig: {
		hp: 10, speed: 1.6, w: 0.45, h: 0.9, passive: true, sound: 'pig', aggro: 0, breed: ['carrot', 'potato', 'beetroot'],
		drops: [{ id: 'porkchop', mn: 1, mx: 3 }],
		build(g) {
			const P = SKIN.pig, HOOF = 0xa25c62, SNOUT = 0xe59292;
			// smooth pink skin, paler underneath
			const pale = (F) => F.rect(0, F.H - 2, F.W, 2, tone(P, 1.08));
			const skin = hide('pig', P, { cell: 4, light: 1.04, all: (F, s) => F.fur(0.95, 1, 0.22, s), detail: { front: pale, back: pale, left: pale, right: pale, bottom: (F) => F.fill(tone(P, 1.12)) } });
			// a broad face: eyes wide apart with freckles under them, a smile below the snout
			const headSkin = hide('pig-head', P, { cell: 4, light: 1.04, all: (F, s) => F.fur(0.95, 1, 0.2, s), detail: {
				front: (F) => {
					eyes(F, 3, 4, 0x241c2c);
					for (const x of [1, 3, F.W - 2, F.W - 4]) { F.px(x, 6, tone(P, 0.88)); F.px(x + (x < F.W / 2 ? 1 : -1), 7, tone(P, 0.88)); }
					mouth(F, 9, 5, 6, 0x8a4a52);
				},
			} });
			const snoutSkin = hide('pig-snout', SNOUT, { form: 0.5, detail: { front: (F) => { F.hline(0, 0, F.W - 1, tone(SNOUT, 1.08)); F.rect(1, 1, 1, 2, 0x86394a); F.rect(F.W - 2, 1, 1, 2, 0x86394a); } } });
			const earSkin = hide('pig-ear', P, { form: 0.5, detail: { front: (F) => F.fill(0xd27e7e) } });
			const hoof = (F) => F.rect(0, F.H - 2, F.W, 2, HOOF);
			const legSkin = hide('pig-leg', P, { cell: 3, detail: { bottom: (F) => F.fill(0x74404a), front: hoof, back: hoof, left: hoof, right: hoof, top: () => {} } });
			const curl = hide('pig-tail', P, { form: 0 });
			const legs = [];
			for (const [x, z] of [[-0.19, -0.33], [0.19, -0.33], [-0.19, 0.33], [0.19, 0.33]]) legs.push(mkLimb(g, [[0.2, 0.34, 0.2, legSkin]], x, 0.34, z));
			const body = mkPart(g, 0.6, 0.46, 0.94, skin, 0, 0.55, 0.03);
			// the head hangs from its neck at the front of the body, so that it can lower to graze
			const head = mkMesh(g, [{ w: 0.5, h: 0.46, d: 0.42, skin: headSkin, y: 0.02, z: -0.1 }], 0, 0.62, -0.42);
			// the snout in the lower half of the face, an ear on each upper corner tipping outward
			mkBoxes(head, [[0.25, 0.17, 0.08, snoutSkin, 0, -0.05, -0.32], ...pairBoxes([0.1, 0.12, 0.06, earSkin, 0.18, 0.27, 0, 0, 0, -0.3])]);
			// a curly tail: out, up and back in
			const tail = mkBoxes(g, [[0.05, 0.05, 0.1, curl, 0, 0, 0.05], [0.05, 0.1, 0.05, curl, 0, 0.07, 0.1], [0.05, 0.05, 0.08, curl, 0, 0.12, 0.06]], 0, 0.64, 0.49);
			return { legs, head, body, tail, bob: [body, head, tail], bobAmt: 0.016, anim: pigAnim, rate: 7 };
		},
	},
	cow: {
		hp: 10, speed: 1.4, w: 0.45, h: 1.4, passive: true, sound: 'cow', milkable: true, aggro: 0, breed: ['wheat'],
		drops: [{ id: 'beef', mn: 1, mx: 3 }, { id: 'leather', mn: 0, mx: 2 }],
		build(g) {
			const C = SKIN.cow, W = 0xe9e1d2, HOOF = 0x2c221d;
			// brown with cream patches of clean wavy outline: one low on the left shoulder, one on the right
			// hip and over the rump. The cream underside runs on down the back legs.
			const fur = (F, s) => F.fur(0.93, 2, 0.2, s);
			const patch = (cx, cy, rx, ry, s) => (F) => F.blob(cx * F.W, cy * F.H, rx * F.W, ry * F.H, W, s, 0.4);
			const belly = (F) => F.rect(0, F.H - 3, F.W, 3, W);
			const hideSkin = hide('cow', C, { cell: 4, all: fur, detail: {
				front: belly, back: (F) => { belly(F); F.blob(F.W * 0.5, F.H * 0.3, F.W * 0.3, F.H * 0.3, W, 23, 0.4); }, left: patch(0.24, 0.5, 0.17, 0.28, 21), right: patch(0.74, 0.38, 0.18, 0.26, 22),
				bottom: (F) => F.fill(W),
				top: (F) => F.blob(F.W * 0.68, F.H * 0.7, F.W * 0.26, F.H * 0.22, W, 24, 0.4),
			} });
			// legs: the front pair brown with cream socks; the back pair start in the cream of the belly
			// and darken toward the hoof. Each leg is an upper and a lower box, narrower toward the ground.
			const hoofBand = (F) => F.rect(0, F.H - 3, F.W, 3, HOOF);
			const sides = (fn) => ({ bottom: (F) => F.fill(HOOF), top: () => {}, front: fn, back: fn, left: fn, right: fn });
			const sock = (F) => { F.rect(0, F.H - 5, F.W, 2, W); hoofBand(F); };
			const fade = (F) => { for (let y = 0; y < F.H - 3; y++) F.hline(y, 0, F.W - 1, mixc(rgbOf(W), rgbOf(C), Math.min(1, y / (F.H - 3) * 1.3))); hoofBand(F); };
			const upperBrown = hide('cow-leg', C, { cell: 3, all: fur });
			const upperCream = hide('cow-leg-top', W, { cell: 3, all: fur });
			const sockSkin = hide('cow-leg-sock', C, { cell: 3, all: fur, detail: sides(sock) });
			const paleLeg = hide('cow-leg-pale', W, { cell: 3, all: fur, detail: sides(fade) });
			const legs = [];
			for (const [x, z] of [[-0.2, -0.4], [0.2, -0.4], [-0.2, 0.4], [0.2, 0.4]])
				legs.push(z < 0 ? mkLimb(g, [[0.24, 0.3, 0.24, upperBrown], [0.2, 0.36, 0.2, sockSkin]], x, 0.66, z) : mkLimb(g, [[0.24, 0.3, 0.24, upperCream], [0.2, 0.36, 0.2, paleLeg]], x, 0.66, z));
			const body = mkPart(g, 0.74, 0.56, 1.16, hideSkin, 0, 0.94, 0.06);
			mkPart(g, 0.36, 0.14, 0.32, hide('cow-udder', 0xe0b0a2, { form: 0.6, detail: { bottom: (F) => { F.fill(0xeabcae); F.pair(2, 2, 0xc4867a, 1, 1); F.pair(5, 2, 0xc4867a, 1, 1); } } }), 0, 0.62, 0.3);
			// a cream blaze runs down a brown face; the eyes sit either side of it
			const headSkin = hide('cow-head', C, { cell: 4, all: fur, detail: {
				front: (F) => { F.rect(4, 0, 4, F.H, W); eyes(F, 5, 4, 0x1c1822); },
				top: (F) => F.rect(4, 0, 4, F.H, W),
			} });
			const head = mkMesh(g, [{ w: 0.5, h: 0.5, d: 0.42, skin: headSkin, y: 0.06, z: -0.14 }], 0, 1.02, -0.54);
			// a broad muzzle with a dark mouth, horns that tip outward, ears that hang
			mkBoxes(head, [
				[0.32, 0.2, 0.1, hide('cow-muzzle', 0xd6bda2, { cell: 2, form: 0.5, detail: { front: (F) => { F.rect(1, 1, 1, 2, 0x5a3a2e); F.rect(F.W - 2, 1, 1, 2, 0x5a3a2e); mouth(F, 3, 2, F.W - 3, 0x4a2a24); } } }), 0, -0.09, -0.38],
				...pairBoxes([0.07, 0.08, 0.07, hide('cow-horn-base', 0xb9a88e, { form: 0 }), -0.27, 0.27, -0.19], [0.06, 0.14, 0.06, hide('cow-horn', 0xe8dfcb, { form: 0.4 }), -0.3, 0.37, -0.19, 0, 0, 0.4],
					[0.16, 0.08, 0.07, hide('cow-ear', C, { form: 0.3, detail: { front: (F) => F.fill(0xc99a8c) } }), -0.31, 0.13, -0.1, 0, 0, 0.3]),
			]);
			// a tail with a dark tuft, swinging as the cow walks
			const tail = rest(mkLimb(g, [[0.055, 0.4, 0.055, hide('cow-tail', C, { form: 0 })], [0.085, 0.13, 0.085, hide('cow-tuft', 0x3a2a22, { form: 0 })]], 0, 1.18, 0.62), 0.3, 0, 0);
			return { legs, head, body, tail, bob: [body, head, tail], bobAmt: 0.02, anim: cowAnim, rate: 5.5, swing: 0.5, knee: 0.35 };
		},
	},
	sheep: {
		hp: 8, speed: 1.4, w: 0.45, h: 1.25, passive: true, sound: 'sheep', shearable: true, aggro: 0, breed: ['wheat'],
		drops: [{ id: 'mutton', mn: 1, mx: 2 }, { id: 'wool', mn: 1, mx: 1 }],
		build(g) {
			// a fleece over a bare body: the face and the lower legs are skin. Shorn, the fleece
			// (the body part, which the game shrinks) gives way to the bare body underneath.
			const wool = hide('sheep-wool', SKIN.sheepWool, { cell: 4, dark: 0.94, light: 1.02, jitter: 0.012, all: (F, s) => F.fleece(s) });
			const bare = hide('sheep-skin', SKIN.sheepFace, { cell: 3, all: (F, s) => F.fur(0.94, 2, 0.2, s), detail: { bottom: (F) => F.fill(tone(SKIN.sheepFace, 1.08)) } });
			const legSkin = hide('sheep-leg', SKIN.sheepFace, { cell: 3, all: (F, s) => F.fur(0.93, 2, 0.2, s), detail: { bottom: (F) => F.fill(0x6a5a50) } });
			const legs = [];
			for (const [x, z] of [[-0.18, -0.32], [0.18, -0.32], [-0.18, 0.32], [0.18, 0.32]])
				legs.push(mkLimb(g, [[0.2, 0.16, 0.2, wool], [0.15, 0.4, 0.15, legSkin]], x, 0.56, z));
			const skin = mkPart(g, 0.54, 0.46, 0.92, bare, 0, 0.76, 0.02);
			const body = mkPart(g, 0.78, 0.66, 1.12, wool, 0, 0.86, 0.02);
			// a long bare face under a wool cap, ears out to the sides
			const head = mkMesh(g, [
				{ w: 0.4, h: 0.36, d: 0.4, skin: hide('sheep-head', SKIN.sheepFace, { cell: 3, all: (F, s) => F.fur(0.94, 2, 0.2, s), detail: {
					front: (F) => { eyes(F, 3, 4, 0x14121c); mouth(F, 7, 3, 6, 0x6a4a42); }, back: (F) => F.fill(tone(SKIN.sheepWool, 0.96)),
				} }), y: 0.06, z: -0.12 },
				{ w: 0.46, h: 0.16, d: 0.44, skin: wool, y: 0.18, z: -0.09 },
				...pairMeshes([0.16, 0.07, 0.07, hide('sheep-ear', SKIN.sheepFace, { form: 0.3, detail: { front: (F) => F.fill(0xb89c90) } }), 0.27, 0.08, -0.08, 0, 0, 0.25]),
			], 0, 0.94, -0.5);
			const ruff = mkPart(g, 0.52, 0.36, 0.22, wool, 0, 0.98, -0.48);
			const tail = mkLimb(g, [[0.18, 0.22, 0.14, wool]], 0, 1.12, 0.57);
			return { legs, head, body, skin, ruff, tail, fleece: [ruff, tail], bob: [body, skin, head, ruff, tail], bobAmt: 0.018, anim: sheepAnim, rate: 6.5, swing: 0.5, knee: 0.3 };
		},
	},
	chicken: {
		hp: 4, speed: 1.3, w: 0.25, h: 0.7, passive: true, sound: 'chicken', aggro: 0, laysEggs: true, slowFall: true, breed: ['seeds'],
		drops: [{ id: 'chicken_raw', mn: 1, mx: 1 }, { id: 'feather', mn: 0, mx: 2 }],
		build(g) {
			const CH = SKIN.chicken;
			const plumage = (F, s) => F.scallop(3, 0.9, s);
			const feather = hide('chicken', CH, { cell: 3, light: 1.02, all: plumage, detail: { bottom: (F) => F.fill(tone(CH, 0.92)) } });
			// a tall head: an eye on each side of the face, white over dark
			const headSkin = hide('chicken-head', CH, { form: 0.7, all: plumage, detail: {
				front: (F) => { F.rect(1, 3, 1, 1, 0xffffff); F.rect(1, 4, 1, 1, 0x101018); F.rect(F.W - 2, 3, 1, 1, 0xffffff); F.rect(F.W - 2, 4, 1, 1, 0x101018); },
			} });
			const tips = (F) => { for (let x = 0; x < F.W; x += 2) F.px(x, F.H - 1, 0xa8a89c); };
			const wingSkin = hide('chicken-wing', 0xe8e8e0, { cell: 3, all: plumage, detail: { bottom: (F) => F.fill(0xb8b8ac), top: () => {}, front: tips, back: tips, left: tips, right: tips } });
			const legSkin = hide('chicken-leg', 0xe6b23c, { cell: 2, light: 1.06, all: (F, s) => F.scallop(2, 0.9, s) });
			const legs = [];
			// a scaly yellow shank with a three-toed foot
			for (const x of [-0.08, 0.08]) legs.push(mkMesh(g, [{ w: 0.05, h: 0.22, d: 0.05, skin: legSkin, y: -0.11 }, { w: 0.1, h: 0.03, d: 0.16, skin: legSkin, y: -0.235, z: -0.03 }], x, 0.25, 0.02, true));
			const body = mkPart(g, 0.38, 0.38, 0.52, feather, 0, 0.44, 0.03);
			const head = mkMesh(g, [{ w: 0.25, h: 0.29, d: 0.21, skin: headSkin, y: 0.1, z: -0.04 }], 0, 0.6, -0.16);
			// a yellow beak over a red wattle, and a red comb along the crown
			mkBoxes(head, [
				[0.12, 0.07, 0.1, hide('chicken-beak', 0xf0a82a, { form: 0.4, detail: { front: (F) => { F.hline(Math.round(F.H / 2), 0, F.W - 1, 0xb86e14); } } }), 0, -0.03, -0.15],
				[0.08, 0.1, 0.07, hide('chicken-wattle', 0xd63434, { form: 0.5 }), 0, -0.125, -0.11],
				[0.05, 0.09, 0.15, hide('chicken-comb', 0xd63434, { form: 0.3 }), 0, 0.19, -0.02],
			]);
			// wings hang from the shoulders and flap out when the chicken falls
			const wings = [mkLimb(g, [[0.05, 0.3, 0.4, wingSkin]], -0.215, 0.6, 0.03), mkLimb(g, [[0.05, 0.3, 0.4, wingSkin]], 0.215, 0.6, 0.03)];
			return { legs, head, body, wings, bob: [body, head], bobAmt: 0.02, anim: chickenAnim, rate: 13, swing: 0.55 };
		},
	},
	rabbit: {
		hp: 3, speed: 2.2, w: 0.22, h: 0.5, passive: true, aggro: 0, breed: ['carrot', 'golden_carrot', 'sweet_berries'],
		drops: [{ id: 'rabbit_raw', mn: 0, mx: 1 }, { id: 'rabbit_hide', mn: 0, mx: 1 }],
		build(g) {
			// brown fur, a pale belly; big dark eyes in a small face and very long ears
			const cream = (F) => F.rect(0, F.H - 2, F.W, 2, tone(SKIN.rabbit, 1.14));
			const fur = hide('rabbit', SKIN.rabbit, { cell: 3, light: 1.06, all: (F, s) => F.fur(0.92, 2, 0.22, s), detail: { bottom: (F) => F.fill(tone(SKIN.rabbit, 1.16)), front: cream, back: cream, left: cream, right: cream } });
			const ear = hide('rabbit-ear', SKIN.rabbit, { form: 0.6, detail: { front: (F) => { F.fill(0xe8b8ae); F.rect(0, 0, 1, F.H, SKIN.rabbit); F.rect(F.W - 1, 0, 1, F.H, SKIN.rabbit); } } });
			const legs = [];
			// front paws, then the big haunches
			for (const [x, z, w, h, d] of [[-0.07, -0.1, 0.07, 0.17, 0.07], [0.07, -0.1, 0.07, 0.17, 0.07], [-0.13, 0.13, 0.1, 0.2, 0.22], [0.13, 0.13, 0.1, 0.2, 0.22]])
				legs.push(mkLimb(g, [[w, h, d, fur]], x, h, z));
			const body = mkPart(g, 0.3, 0.26, 0.44, fur, 0, 0.27, 0.04);
			const tail = mkPart(g, 0.12, 0.12, 0.1, hide('rabbit-tail', 0xf6f2ea, { form: 0.6 }), 0, 0.33, 0.27);
			const head = mkMesh(g, [
				{ w: 0.25, h: 0.25, d: 0.25, skin: hide('rabbit-head', SKIN.rabbit, { cell: 3, light: 1.06, all: (F, s) => F.fur(0.93, 1, 0.2, s), detail: { front: (F) => { eyes(F, 1, 3, 0x1c1622); F.rect(2, 3, 2, 1, 0xd0857e); mouth(F, 4, 2, 3, 0x5a3a34); } } }), y: 0.05, z: -0.12 },
				{ w: 0.07, h: 0.06, d: 0.05, skin: hide('rabbit-nose', 0xd08a84, { form: 0 }), y: 0.01, z: -0.26 },
			], 0, 0.33, -0.14);
			const ears = [];
			for (const x of [-0.06, 0.06]) ears.push(rest(mkMesh(head, [{ w: 0.09, h: 0.3, d: 0.06, skin: ear, y: 0.15 }], x, 0.1, 0.03), -0.3, 0, x < 0 ? 0.12 : -0.12));
			return { legs, head, body, ears, bob: [body, head, tail], anim: rabbitAnim, rate: 9, gait: 'bound', swing: 0.7 };
		},
	},
	wolf: {
		hp: 8, speed: 3.0, w: 0.3, h: 0.85, passive: true, neutral: true, tameable: true, sound: 'wolf', aggro: 0, breed: ['beef', 'porkchop', 'chicken_raw', 'mutton', 'rabbit_raw'],
		drops: [],
		build(g) {
			// grey fur, darker along the back, a pale muzzle, chest and belly; the tail ends in a pale tip
			const fur = (F, s) => F.fur(0.9, 2, 0.26, s);
			const bodySkin = hide('wolf', SKIN.wolf, { cell: 3, dark: 0.9, light: 1.08, all: fur, detail: {
				top: (F, s) => F.mottle(0x8c8c8c, 0xa4a4a4, 3, s + 2), bottom: (F) => F.fill(0xd2d2d2), front: (F) => F.rect(0, F.H - 3, F.W, 3, 0xd2d2d2),
			} });
			const legSkin = hide('wolf-leg', SKIN.wolf, { cell: 3, light: 1.08, all: fur, detail: { bottom: (F) => F.fill(0x3a3436) } });
			const face = (F) => { eyes(F, 2, 3, 0x1c1824, { hi: 0xc8d0dc }); F.rect(2, 5, 4, 3, 0xdadada); };
			const headSkin = hide('wolf-head', SKIN.wolf, { cell: 3, light: 1.08, all: fur, detail: { front: face, top: (F, s) => F.mottle(0x8c8c8c, 0xa4a4a4, 3, s + 4) } });
			const legs = [];
			// each leg bends at the knee
			for (const [x, z] of [[-0.12, -0.26], [0.12, -0.26], [-0.12, 0.26], [0.12, 0.26]]) {
				const up = mkLimb(g, [[0.12, 0.24, 0.13, legSkin]], x, 0.44, z);
				legs.push(joint(up, mkLimb(up, [[0.1, 0.2, 0.1, legSkin]], 0, -0.24, 0)));
			}
			// a deep chest at the front of the body carries the collar
			const body = mkMesh(g, [{ w: 0.34, h: 0.34, d: 0.66, skin: bodySkin, y: 0 }, { w: 0.26, h: 0.28, d: 0.2, skin: bodySkin, y: 0.1, z: -0.36 }], 0, 0.6, 0.03);
			const head = mkMesh(g, [
				{ w: 0.34, h: 0.34, d: 0.34, skin: headSkin, y: 0.06, z: -0.1 },
				{ w: 0.16, h: 0.12, d: 0.14, skin: hide('wolf-muzzle', 0xd4d4d4, { form: 0.4, detail: { front: (F) => { F.rect(1, 0, 2, 1, 0x141216); mouth(F, 2, 1, 2, 0x2a2426); } } }), y: -0.01, z: -0.32 },
			], 0, 0.72, -0.4);
			const ears = [];
			for (const x of [-0.09, 0.09]) {
				// a pointed ear: a broad root and a narrower tip
				const inner = { front: (F) => F.fill(0x8c8c8c) };
				const e = rest(mkMesh(head, [
					{ w: 0.085, h: 0.08, d: 0.055, skin: hide('wolf-ear', SKIN.wolf, { form: 0.4, detail: inner }), y: 0.04 },
					{ w: 0.045, h: 0.08, d: 0.045, skin: hide('wolf-ear-tip', SKIN.wolf, { form: 0.3, detail: inner }), y: 0.12, x: x < 0 ? 0.02 : -0.02 },
				], x, 0.21, -0.03), 0, 0, x < 0 ? 0.14 : -0.14);
				ears.push(e);
			}
			// the tail: carried up and wagging; its last third is pale
			const tip = (F) => F.rect(0, F.H - 4, F.W, 4, 0xe4e4e4);
			const tail = rest(mkLimb(g, [[0.09, 0.36, 0.09, hide('wolf-tail', SKIN.wolf, { cell: 3, all: fur, detail: { front: tip, back: tip, left: tip, right: tip, bottom: (F) => F.fill(0xe4e4e4) } })]], 0, 0.72, 0.36), -1.0, 0, 0);
			// a red collar with a brass tag, shown once the wolf is tamed
			const collar = mkBoxes(g, [
				[0.3, 0.07, 0.04, hide('wolf-collar', 0xb8282c, { form: 0.5 }), 0, 0, -0.12], [0.3, 0.07, 0.04, hide('wolf-collar', 0xb8282c, { form: 0.5 }), 0, 0, 0.12],
				...pairBoxes([0.04, 0.07, 0.2, hide('wolf-collar', 0xb8282c, { form: 0.5 }), 0.13, 0, 0]), [0.05, 0.06, 0.03, hide('wolf-tag', 0xd8b040, { form: 0.3 }), 0, -0.06, -0.13],
			], 0, 0.74, -0.34);
			collar.visible = false;
			return { legs, head, body, tail, ears, collar, bob: [body, head, tail], bobAmt: 0.022, anim: wolfAnim, rate: 8, swing: 0.7, knee: 0.6 };
		},
	},
	bat: {
		hp: 5, speed: 2.5, w: 0.25, h: 0.45, passive: true, flies: true, aggro: 0, drops: [],
		build(g) {
			// dark brown fur; wide leathery wings, each an arm and a longer outer segment between
			// which the membrane sags; big ears and amber eyes
			const B = SKIN.bat;
			const fur = hide('bat', B, { cell: 2, dark: 0.86, light: 1.1, all: (F, s) => F.fur(0.88, 1, 0.3, s) });
			const membrane = (F) => { for (let x = 2; x < F.W - 1; x += 2) F.vline(x, 0, F.H - 1, 0x7a5e4c); F.border(0x241a14); };
			const inner = hide('bat-wing-in', 0x4e3c32, { cell: 3, dark: 0.86, light: 1.1, all: membrane });
			const outer = hide('bat-wing-out', 0x4a392f, { cell: 3, dark: 0.86, light: 1.1, all: membrane });
			const body = mkPart(g, 0.2, 0.22, 0.3, fur, 0, 0.3, 0.04);
			const head = mkMesh(g, [
				{ w: 0.25, h: 0.21, d: 0.21, skin: hide('bat-head', B, { cell: 2, dark: 0.86, light: 1.1, form: 0.7, all: (F, s) => F.fur(0.9, 1, 0.2, s), detail: { front: (F) => { eyes(F, 1, 3, 0xe0a030); F.rect(2, 3, 2, 1, 0x140c0c); F.px(2, 4, 0xf0ece0); F.px(3, 4, 0xf0ece0); } } }), y: 0 },
				...pairMeshes([0.05, 0.13, 0.04, fur, 0.08, 0.15, 0.02, 0, 0, 0.25]),
			], 0, 0.37, -0.16);
			const wings = [];
			for (const sgn of [-1, 1]) {
				const w = mkMesh(g, [
					{ w: 0.2, h: 0.025, d: 0.24, skin: inner, x: 0.1 },
					{ w: 0.26, h: 0.02, d: 0.15, skin: outer, x: 0.33, z: 0.055 },
					{ w: 0.06, h: 0.02, d: 0.3, skin: outer, x: 0.2, z: -0.02 },
				], 0.1 * sgn, 0.38, 0.03);
				w.scale.x = sgn;
				wings.push(w);
			}
			mkBoxes(g, pairBoxes([0.04, 0.1, 0.04, fur, 0.05, -0.05, 0.16]), 0, 0.24, 0);
			return { legs: [], head, body, wings, anim: batAnim };
		},
	},


	// ---------------------------------------------------------------- monsters
	zombie: {
		hp: 20, speed: 1.9, w: 0.3, h: 1.95, passive: false, aggro: 18, damage: 3, burns: true, sound: 'zombie',
		drops: [{ id: 'rotten_flesh', mn: 0, mx: 2 }],
		dropsRare: [{ id: 'carrot', chance: 0.05 }, { id: 'potato', chance: 0.05 }],
		build(g) {
			const Z = SKIN.zombie, ROTTEN = 0x4e7a44, TEAL = 0x2c948f, HEM = 0x1e5e5a;
			// decayed green skin, mottled and bruised; bare arms and legs end in dirty hands and feet
			const rot = hide('zombie-skin', Z, { cell: 3, dark: 0.84, light: 1.06, all: (F, s) => F.blotch(ROTTEN, 5, 0.74, s), detail: SOCK(0x3a5e34, 2) });
			// sunken red eyes under dark rings, a stitched grimace, a gash over the brow and a bruise
			const face = (F) => {
				eyes(F, 5, 4, 0x3a1012, { hi: 0x3a1012 });
				for (const x of [2, 3, 8, 9]) F.shade(x, 7, 0.78);
				F.rect(8, 1, 2, 2, 0x5e1618); F.px(8, 1, 0x8a2a2a); F.px(9, 3, 0x8a2a2a);
				F.shade(2, 8, 0.8); F.shade(3, 8, 0.8);
				F.hline(10, 3, 8, 0x2a1a12);
				for (const x of [4, 6, 8]) F.px(x, 9, 0x8c9a70);
				F.px(5, 11, 0x2a1a12); F.px(7, 11, 0x2a1a12);
			};
			const headSkin = hide('zombie-head', Z, { cell: 3, dark: 0.86, light: 1.05, all: (F, s) => F.blotch(ROTTEN, 5, 0.78, s), detail: {
				front: face, top: (F, s) => F.blotch(0x2c3a22, 4, 0.5, s + 3), back: (F, s) => F.blotch(0x2c3a22, 4, 0.45, s + 4),
			} });
			// a shirt in rags, torn open at the chest and hanging in strips from its hem
			const tear = (F, s, t) => { F.blotch(SKIN.zombie, 4, t, s); F.hline(F.H - 2, 0, Math.round(F.W * 0.5), HEM); F.hline(F.H - 1, Math.round(F.W * 0.4), F.W - 1, HEM); };
			const shirt = hide('zombie-shirt', TEAL, { cell: 4, dark: 0.86, light: 1.05, detail: {
				front: (F, s) => { F.blotch(ROTTEN, 3, 0.7, s + 5); F.blotch(0x8a2a22, 6, 0.8, s + 15); F.hline(F.H - 3, 0, 4, HEM); F.hline(F.H - 2, 7, F.W - 1, HEM); },
				back: (F, s) => tear(F, s, 0.74), left: (F, s) => tear(F, s, 0.76), right: (F, s) => tear(F, s, 0.7),
			} });
			// the right sleeve is still on, ripped across; the left is gone but for a ring at the shoulder
			const sleeve = hide('zombie-sleeve', TEAL, { cell: 4, dark: 0.86, light: 1.05, detail: {
				front: (F) => F.rect(0, Math.round(F.H * 0.5), F.W, F.H, SKIN.zombie), back: (F) => F.rect(0, Math.round(F.H * 0.55), F.W, F.H, SKIN.zombie), left: (F) => F.rect(0, Math.round(F.H * 0.5), F.W, F.H, SKIN.zombie), right: (F) => F.rect(0, Math.round(F.H * 0.55), F.W, F.H, SKIN.zombie), bottom: (F) => F.fill(SKIN.zombie),
			} });
			const stump = hide('zombie-stump', Z, { cell: 3, dark: 0.84, light: 1.06, detail: { front: (F) => F.rect(0, 0, F.W, 2, TEAL), back: (F) => F.rect(0, 0, F.W, 2, TEAL), left: (F) => F.rect(0, 0, F.W, 2, TEAL), right: (F) => F.rect(0, 0, F.W, 2, TEAL) } });
			const trousers = hide('zombie-trousers', 0x4c529e, { cell: 4, dark: 0.84, light: 1.05, detail: Object.assign({ front: (F) => F.rect(Math.round(F.W * 0.3), Math.round(F.H * 0.4), 2, 2, 0x2a2a48), back: (F) => F.rect(Math.round(F.W * 0.6), Math.round(F.H * 0.5), 2, 2, 0x2a2a48) }, SOCK(0x2c2c52, 3)) });
			// the trousers are torn at the knee: skin shows through at the top of each shin
			const shin = hide('zombie-shin', 0x4c529e, { cell: 4, dark: 0.84, light: 1.05, detail: {
				front: (F) => F.rect(2, 0, F.W - 4, 2, SKIN.zombie), back: (F) => F.rect(1, 0, F.W - 3, 2, SKIN.zombie), left: (F) => F.rect(0, 0, F.W, 1, SKIN.zombie), right: (F) => F.rect(0, 0, F.W, 1, SKIN.zombie), bottom: (F) => F.fill(0x26263f), top: () => {},
			} });
			const legs = [];
			for (const x of [-0.13, 0.13]) legs.push(mkJoint(g, [[0.25, 0.38, 0.25, trousers]], [[0.23, 0.37, 0.23, shin]], x, 0.75, 0));
			const body = mkPart(g, 0.52, 0.74, 0.28, shirt, 0, 1.12, 0);
			// both arms reach out ahead; the forearms hang from them
			const arms = [mkJoint(g, [[0.23, 0.38, 0.23, stump]], [[0.21, 0.37, 0.21, rot]], -0.375, 1.44, 0), mkJoint(g, [[0.23, 0.38, 0.23, sleeve]], [[0.21, 0.37, 0.21, rot]], 0.375, 1.44, 0)];
			for (const a of arms) rest(a.userData.lower, -0.38, 0, 0);
			// the head sits on its neck, tipped a little to one side
			const head = rest(mkMesh(g, [{ w: 0.5, h: 0.5, d: 0.5, skin: headSkin, y: 0.25 }], 0, 1.5, 0), 0, 0, 0.12);
			return { legs, head, body, arms, bob: [body, head], bobAmt: 0.015, anim: zombieAnim, rate: 5.5, swing: 0.5, knee: 0.5 };
		},
	},
	skeleton: {
		hp: 20, speed: 2.0, w: 0.3, h: 1.95, passive: false, aggro: 18, ranged: true, burns: true, sound: 'skeleton',
		drops: [{ id: 'bone', mn: 0, mx: 2 }, { id: 'arrow', mn: 0, mx: 2 }],
		build(g) {
			const bone = hide('bone', SKIN.bone, { cell: 3, dark: 0.9, light: 1.03, jitter: 0.02 });
			// a length of bone, knuckles at each end and a grey line where the joints are
			const jointLine = (F) => { for (let x = 0; x < F.W; x += 2) F.px(x, Math.round(F.H * 0.12), 0x9a9a8e); };
			const shaft = hide('bone-shaft', SKIN.bone, { cell: 3, dark: 0.9, light: 1.03, jitter: 0.02, detail: { front: jointLine, back: jointLine, left: jointLine, right: jointLine } });
			// the skull: hollow sockets, a nose cavity, a jaw with a row of teeth
			const skull = (F) => {
				for (const x0 of [2, 7]) { F.rect(x0, 3, 3, 3, 0x161616); F.hline(3, x0, x0 + 2, 0x343434); F.px(x0 + 1, 4, 0x6a5a5a); }
				F.rect(5, 6, 2, 2, 0x242424); F.px(5, 6, SKIN.bone);
				F.shade(3, 6, 0.86); F.shade(8, 6, 0.86);
				F.hline(8, 1, 10, 0x9c9c90);
				for (let x = 2; x < 10; x++) F.px(x, 9, x % 2 ? 0x7c7c70 : 0xf0f0e8);
			};
			const headSkin = hide('skeleton-skull', SKIN.bone, { cell: 3, dark: 0.92, light: 1.03, jitter: 0.02, detail: { front: skull } });
			const legs = [];
			// a thigh with a knuckle at the knee, then the shin
			for (const x of [-0.11, 0.11]) {
				const up = mkMesh(g, [{ w: 0.12, h: 0.33, d: 0.12, skin: shaft, y: -0.165 }, { w: 0.16, h: 0.07, d: 0.16, skin: bone, y: -0.345 }], x, 0.75, 0, true);
				legs.push(joint(up, mkLimb(up, [[0.1, 0.37, 0.1, shaft]], 0, -0.38, 0)));
			}
			// a cage of ribs round a spine, on a collar bone and a pelvis: one casting
			const cage = [{ w: 0.09, h: 0.72, d: 0.09, skin: shaft, y: 0 }, { w: 0.6, h: 0.07, d: 0.1, skin: bone, y: 0.33 }, { w: 0.36, h: 0.08, d: 0.13, skin: bone, y: -0.36 }];
			for (let k = 0; k < 3; k++) {
				const y = 0.25 - k * 0.16, w = 0.44 + k * 0.02, d = 0.15 + k * 0.02;
				cage.push({ w, h: 0.05, d: 0.05, skin: bone, y, z: -d / 2 }, { w, h: 0.05, d: 0.05, skin: bone, y, z: d / 2 }, { w: 0.05, h: 0.05, d, skin: bone, y, x: -w / 2 }, { w: 0.05, h: 0.05, d, skin: bone, y, x: w / 2 });
			}
			const body = mkMesh(g, cage, 0, 1.12, 0);
			const arms = [];
			for (const x of [-0.33, 0.33]) {
				const up = mkMesh(g, [{ w: 0.11, h: 0.32, d: 0.11, skin: shaft, y: -0.16 }, { w: 0.14, h: 0.06, d: 0.14, skin: bone, y: -0.35 }], x, 1.44, 0, true);
				const lo = mkLimb(up, [[0.09, 0.37, 0.09, shaft]], 0, -0.38, 0);
				arms.push(joint(up, lo));
			}
			// the bow lies in the left hand, across it
			const bow = mkMesh(arms[0].userData.lower, [{ w: 0.035, h: 0.035, d: 0.56, skin: hide('bow', 0x8a6a3a, { cell: 2, jitter: 0.03 }) }], 0, -0.34, -0.06);
			const head = mkMesh(g, [
				{ w: 0.5, h: 0.47, d: 0.5, skin: headSkin, y: 0.315 },
				{ w: 0.4, h: 0.1, d: 0.4, skin: hide('bone-jaw', SKIN.bone, { cell: 3, dark: 0.9, light: 1.03, jitter: 0.02, detail: { front: (F) => { for (let x = 1; x < F.W - 1; x++) F.px(x, 1, x % 2 ? 0x7c7c70 : 0xf0f0e8); } } }), y: 0.05, z: -0.03 },
			], 0, 1.5, 0);
			return { legs, head, body, arms, bow, bob: [body, head], bobAmt: 0.015, anim: skeletonAnim, rate: 6.5, swing: 0.55, knee: 0.7 };
		},
	},
	spider: {
		hp: 16, speed: 2.7, w: 0.65, h: 0.85, passive: false, aggro: 14, damage: 2, neutralDay: true, sound: 'spider',
		drops: [{ id: 'string', mn: 0, mx: 2 }],
		build: spiderModel(0x362c26, 0xd83030, 'spider'),
	},
	// cave spiders: small, always hostile, and their bite is poisonous - but they do not burn in the sun
	cave_spider: {
		hp: 12, speed: 3.0, w: 0.42, h: 0.6, passive: false, aggro: 15, damage: 1, poison: 5, webWalker: true, scale: 0.6, sound: 'spider',
		drops: [{ id: 'string', mn: 0, mx: 2 }], dropsRare: [{ id: 'spider_eye', chance: 0.5 }],
		build: spiderModel(0x2a4a70, 0xf07020, 'cave'),
	},
	creeper: {
		hp: 20, speed: 1.9, w: 0.3, h: 1.7, passive: false, aggro: 16, explodes: true,
		drops: [{ id: 'gunpowder', mn: 0, mx: 2 }],
		build(g) {
			// leafy camouflage: three greens in blobs with clean outlines, each leaf lit along one edge
			const leafy = (key, detail) => hide(key, SKIN.creeper, { cell: 5, dark: 0.92, light: 1.04, jitter: 0.03, detail, all: (F, s) => {
				F.blotch(0x3a7a34, 4, 0.56, s + 1); F.blotch(0x8cc44c, 5, 0.68, s + 2);
				for (let y = 1; y < F.H - 1; y += 2) for (let x = (y >> 1) % 2 * 2; x < F.W - 1; x += 4) { F.shade(x, y, 1.1); F.shade(x + 1, y + 1, 0.88); }
			} });
			// the face: two hollow eyes, and a mouth that drops from between them and flares at the corners
			const face = (F) => {
				const w = F.W, h = F.H, dark = 0x121812, x4 = Math.round(w / 4);
				const x0 = Math.round(w * 0.17), x1 = w - x0 - x4, ey = Math.round(h * 0.25), eh = Math.max(3, Math.round(h * 0.33));
				F.rect(x0, ey, x4, eh, dark);
				F.rect(x1, ey, x4, eh, dark);
				const mx = Math.round(w / 2) - 1, my = ey + eh - 1;
				F.rect(mx, my, 2, h - 1 - my, dark);
				F.rect(mx - x4 + 1, my + 1, x4 - 1, Math.max(2, eh - 2), dark);
				F.rect(mx + 2, my + 1, x4 - 1, Math.max(2, eh - 2), dark);
			};
			const legs = [];
			for (const [x, z] of [[-0.13, -0.2], [0.13, -0.2], [-0.13, 0.2], [0.13, 0.2]]) legs.push(mkLimb(g, [[0.22, 0.34, 0.24, leafy('creeper-leg')]], x, 0.34, z));
			const body = mkPart(g, 0.44, 1.1, 0.3, leafy('creeper'), 0, 0.89, 0);
			const head = mkMesh(g, [{ w: 0.5, h: 0.5, d: 0.5, skin: leafy('creeper-head', { front: face }), y: 0.25 }], 0, 1.44, 0);
			return { legs, head, body, bob: [body, head], bobAmt: 0.015, anim: creeperAnim, rate: 7, swing: 0.55 };
		},
	},
	slime: {
		hp: 16, speed: 1.2, w: 0.5, h: 1.0, passive: false, aggro: 12, splits: true, contact: 2, sound: 'slime',
		drops: [{ id: 'slimeball', mn: 0, mx: 2 }],
		build(g) {
			// a glassy shell you see the darker core through; the face is on the core
			const shell = hide('slime', 0x8ae08a, { cell: 6, dark: 0.96, light: 1.03, jitter: 0.01, detail: {
				top: (F) => { F.blob(F.W * 0.3, F.H * 0.3, F.W * 0.16, F.H * 0.14, 0xd8ffd8); F.blob(F.W * 0.62, F.H * 0.6, F.W * 0.1, F.H * 0.09, 0xb8f4b8); },
				front: (F) => { F.rect(2, 2, 3, 2, 0xc8f8c8); F.rect(3, 4, 1, 2, 0xc8f8c8); F.rect(F.W - 4, F.H - 4, 2, 2, 0x74c874); },
				left: (F) => { F.rect(F.W - 4, 2, 2, 3, 0xc8f8c8); }, right: (F) => { F.rect(2, 2, 2, 3, 0xc8f8c8); }, back: (F) => { F.rect(F.W - 5, 2, 3, 2, 0xc8f8c8); },
			} });
			const body = mkPart(g, 0.98, 0.98, 0.98, shell, 0, 0.5, 0);
			body.material.transparent = true;
			body.material.opacity = 0.72;
			const core = mkPart(g, 0.56, 0.52, 0.52, hide('slime-core', 0x3ca84c, { cell: 3, dark: 0.88, light: 1.06, detail: {
				front: (F) => { eyes(F, 3, 4, 0x0e3a16, { dark: 0x0e3a16, hi: 0x0e3a16 }); F.rect(3, 7, F.W - 6, 2, 0x0e3a16); F.hline(8, 4, F.W - 5, 0x2a8a36); },
			} }), 0, 0.46, 0);
			return { legs: [], head: body, body, core, anim: slimeAnim };
		},
	},
	enderman: {
		hp: 40, speed: 3.4, w: 0.35, h: 2.9, passive: false, aggro: 0, teleporter: true, eyes: true,
		drops: [{ id: 'ender_pearl', mn: 0, mx: 1 }],
		build(g) {
			// jet black with a purple sheen and the odd fleck of it, as if dust came off in places
			const black = (key) => hide(key, SKIN.enderman, { cell: 3, dark: 0.7, light: 1.5, jitter: 0.03, all: (F, s) => { for (let y = 0; y < F.H; y++) for (let x = 0; x < F.W; x++) if (hash01(x, y, s + 5) > 0.965) F.px(x, y, 0x5a2a6e); } });
			const head = mkMesh(g, [{ w: 0.5, h: 0.5, d: 0.5, skin: black('enderman-head'), y: 0.25 }], 0, 2.2, 0);
			// the eyes: a band either side of the face that glows in the dark, white toward the middle
			const eye = (key, whiteAt) => hide(key, 0xd66fff, { form: 0, detail: { front: (F) => { F.rect(whiteAt, Math.round(F.H / 2) - 1, 2, 2, 0xfbe8ff); F.hline(0, 0, F.W - 1, 0xb040e8); } } });
			const eyes = mkBoxes(head, [[0.2, 0.07, 0.03, eye('enderman-eye-l', 1), -0.13, 0.03, -0.26], [0.2, 0.07, 0.03, eye('enderman-eye', 2), 0.13, 0.03, -0.26]]);
			eyes.material.userData.glow = true;
			const legs = [];
			for (const x of [-0.09, 0.09]) legs.push(mkJoint(g, [[0.12, 0.7, 0.12, black('enderman-leg')]], [[0.11, 0.68, 0.11, black('enderman-shin')]], x, 1.4, 0));
			const body = mkPart(g, 0.44, 0.8, 0.24, black('enderman'), 0, 1.8, 0);
			const arms = [];
			for (const x of [-0.29, 0.29]) arms.push(mkJoint(g, [[0.1, 0.62, 0.1, black('enderman-arm')]], [[0.09, 0.6, 0.09, black('enderman-forearm')]], x, 2.14, 0));
			return { legs, head, body, arms, eyes, bob: [body, head], bobAmt: 0.015, anim: endermanAnim, rate: 4.5, swing: 0.55, knee: 0.5, look: false };
		},
	},
	squid: {
		hp: 10, speed: 1.0, w: 0.4, h: 0.9, passive: true, aquatic: true, aggro: 0,
		drops: [{ id: 'ink_sac', mn: 0, mx: 2 }],
		build(g) {
			// a blue-grey mantle with darker spots and a narrow tail fin; a head with a pale eye on each side
			const squidEye = (F) => { const cx = F.W / 2, cy = Math.round(F.H * 0.42); F.blob(cx, cy, 2.7, 3.6, 0xe8e8f0); F.blob(cx, cy + 0.4, 1.4, 2.2, 0x101018); F.px(Math.floor(cx), cy - 2, 0xffffff); };
			const spots = (n) => (F, s) => F.blotch(0x223a52, 4, 0.68, s + n);
			const mantle = hide('squid', SKIN.squid, { cell: 4, dark: 0.9, light: 1.06, detail: { top: spots(3), back: spots(4), left: spots(5), right: spots(6), bottom: (F) => F.fill(0xb8bccc) } });
			const fin = hide('squid-fin', 0x25405a, { cell: 4, dark: 0.88, light: 1.06 });
			const headSkin = hide('squid-head', 0x35587a, { cell: 4, dark: 0.9, light: 1.06, detail: { left: squidEye, right: squidEye } });
			const body = mkMesh(g, [{ w: 0.58, h: 0.5, d: 0.6, skin: mantle, y: 0 }, { w: 0.3, h: 0.26, d: 0.26, skin: fin, z: 0.42 }], 0, 0.56, 0.1);
			const head = mkPart(g, 0.5, 0.4, 0.3, headSkin, 0, 0.5, -0.34);
			// tentacles: pale lilac, with a row of suckers down the front
			const tentSkin = hide('squid-tentacle', 0x7a88a8, { cell: 3, dark: 0.9, light: 1.05, detail: {
				front: (F) => { for (let y = 1; y < F.H - 1; y += 2) F.rect(1, y, F.W - 2, 1, 0xe8e4ee); },
			} });
			const tentacles = [];
			for (const [x, z] of [[-0.17, -0.42], [0.17, -0.42], [-0.19, -0.32], [0.19, -0.32], [-0.17, -0.22], [0.17, -0.22], [0, -0.44], [0, -0.2]])
				tentacles.push(mkLimb(g, [[0.085, 0.5, 0.085, tentSkin]], x, 0.4, z));
			return { legs: tentacles, head, body, gait: false, anim: squidAnim };
		},
	},


	// ---------------------------------------------------------------- people
	villager: {
		hp: 20, speed: 1.5, w: 0.3, h: 1.95, passive: true, villager: true, aggro: 0, sound: 'villager',
		drops: [],
		build(g) {
			// the robe, its sleeves and the skirt over the legs are drawn in neutral cloth and take
			// the profession's colour afterwards (dress); belt, buckle and folds are painted in
			const hem = (F) => F.rect(0, F.H - 2, F.W, 2, 0xb0b0b0);
			const robe = cloth('villager-robe', { detail: {
				front: (F) => {
					F.hline(2, 1, F.W - 2, 0xd8d8d8);
					F.vline(Math.round(F.W / 2), 3, Math.round(F.H * 0.6), 0xcfcfcf);
					F.vline(2, 3, Math.round(F.H * 0.6), 0xe6e6e6); F.vline(F.W - 3, 3, Math.round(F.H * 0.6), 0xdadada);   // folds
					F.rect(0, Math.round(F.H * 0.62), F.W, 2, 0x4a4038);                                           // the belt
					F.rect(Math.round(F.W / 2) - 1, Math.round(F.H * 0.62), 2, 2, 0xf0f0f0);                       // its buckle
					hem(F);
				},
				back: (F) => { F.vline(3, 3, Math.round(F.H * 0.6), 0xe2e2e2); F.vline(F.W - 4, 3, Math.round(F.H * 0.6), 0xd6d6d6); F.rect(0, Math.round(F.H * 0.62), F.W, 2, 0x4a4038); hem(F); },
				left: (F) => { F.rect(0, Math.round(F.H * 0.62), F.W, 2, 0x403830); hem(F); }, right: (F) => { F.rect(0, Math.round(F.H * 0.62), F.W, 2, 0x544a42); hem(F); },
				bottom: (F) => F.fill(0xa8a8a8),
			} });
			const sleeve = cloth('villager-sleeve', { detail: {
				front: (F) => { F.hline(0, 0, F.W - 1, 0xdadada); F.rect(0, 0, 2, F.H, 0xb6b6b6); F.rect(F.W - 2, 0, 2, F.H, 0xc6c6c6); },
				back: (F) => F.rect(0, 0, F.W, 1, 0xb8b8b8), left: (F) => F.fill(0xc0c0c0), right: (F) => F.fill(0xcccccc), bottom: (F) => F.fill(0xaeaeae),
			} });
			const skirt = cloth('villager-skirt', { detail: Object.assign({ bottom: (F) => F.fill(0x2a2420) }, SOCK(0x38302a, 4)) });   // shoes under the hem
			const legs = [];
			for (const x of [-0.13, 0.13]) legs.push(mkLimb(g, [[0.25, 0.72, 0.25, skirt]], x, 0.72, 0));
			const body = mkPart(g, 0.54, 0.76, 0.3, robe, 0, 1.1, 0);
			// arms folded across the chest, the hands showing at both ends
			const arms = [mkPart(g, 0.5, 0.17, 0.16, sleeve, 0, 1.22, -0.21)];
			const hands = mkBoxes(g, pairBoxes([0.1, 0.12, 0.12, VILLAGER_HAND, 0.24, 0, -0.03]), 0, 1.21, -0.21);
			// a long head with its own nose: it turns to watch a customer
			const head = mkMesh(g, [
				{ w: 0.5, h: 0.58, d: 0.5, skin: VILLAGER_HEADS.none, y: 0.29 },
				{ w: 0.1, h: 0.2, d: 0.1, skin: hide('villager-nose', 0xc09468, { cell: 2, jitter: 0.03, detail: { front: (F) => F.rect(0, F.H - 2, F.W, 2, 0xa87a54) } }), y: 0.27, z: -0.27 },
			], 0, 1.48, 0);
			// what each trade adds: a straw hat, a leather apron, a butcher's white one
			const straw = hide('straw', 0xdcb44e, { cell: 2, dark: 0.9, light: 1.05, jitter: 0.02, detail: { top: (F) => { for (let y = 0; y < F.H; y += 2) F.hline(y, 0, F.W - 1, 0xc49c3c); } } });
			const hat = mkMesh(head, [{ w: 0.74, h: 0.04, d: 0.74, skin: straw, y: 0.57 }, { w: 0.34, h: 0.13, d: 0.34, skin: hide('straw-crown', 0xd4ac46, { cell: 2, dark: 0.9, light: 1.05, detail: { front: (F) => F.rect(0, F.H - 3, F.W, 2, 0x7a3a2c) } }), y: 0.63 }], 0, 0, 0);
			const apron = (key, base, o) => mkMesh(g, [{ w: 0.42, h: 0.56, d: 0.04, skin: hide(key, base, o), y: 0 }], 0, 1.0, -0.17);
			const outfit = {
				farmer: hat,
				blacksmith: apron('apron-leather', 0x4e3828, { cell: 3, dark: 0.9, light: 1.06, detail: {
					front: (F, s) => { F.rect(0, 0, F.W, 2, 0x2e2018); F.rect(Math.round(F.W * 0.3), Math.round(F.H * 0.45), Math.round(F.W * 0.4), Math.round(F.H * 0.22), 0x3c2a1e); F.blotch(0x6a5038, 4, 0.74, s + 2); },
				} }),
				butcher: apron('apron-white', 0xf0ece4, { cell: 4, dark: 0.95, light: 1.02, jitter: 0.012, detail: {
					front: (F) => { F.rect(0, 0, F.W, 2, 0xd8d2c8); F.rect(Math.round(F.W * 0.3), Math.round(F.H * 0.45), Math.round(F.W * 0.4), Math.round(F.H * 0.22), 0xe2dcd2); F.rect(3, 8, 2, 1, 0x9a2424); F.rect(F.W - 5, 12, 1, 2, 0x9a2424); F.px(6, 15, 0x9a2424); },
				} }),
			};
			for (const k in outfit) outfit[k].visible = false;
			return { legs, head, body, arms, hands, outfit, robe: [body, arms[0], ...legs], bob: [body, head, arms[0], hands], bobAmt: 0.012, anim: villagerAnim, dress: dressVillager, rate: 6, swing: 0.5 };
		},
	},
	// pillagers guard their outpost with crossbows; they never burn in daylight and
	// shoot villagers on sight
	pillager: {
		hp: 24, speed: 2.5, w: 0.3, h: 1.95, passive: false, aggro: 22, ranged: true, hatesVillagers: true, patrol: 26,
		shootCd: 2.6, arrowSpeed: 26, arrowDmg: 4, want: 11, sound: 'pillager',
		drops: [{ id: 'arrow', mn: 0, mx: 2 }], dropsRare: [{ id: 'crossbow', chance: 0.08 }, { id: 'emerald', chance: 0.06 }],
		build(g) {
			// a slate-blue coat with a red collar and a belt, over boots
			const COAT = 0x565c66, TRIM = 0x8a2c2c, BELT = 0x2c2622;
			const coat = hide('pillager-coat', COAT, { cell: 4, dark: 0.9, light: 1.06, detail: {
				front: (F) => { F.rect(0, 0, F.W, 2, TRIM); F.vline(Math.round(F.W / 2), 2, F.H - 5, 0x3c414a); F.pair(Math.round(F.H * 0.32), 2, 0xd0d0c8, 1, 1); F.pair(Math.round(F.H * 0.58), 2, 0xd0d0c8, 1, 1); F.rect(0, F.H - 4, F.W, 4, BELT); F.rect(Math.round(F.W / 2) - 1, F.H - 3, 2, 2, 0xb89a3c); },
				back: (F) => F.rect(0, F.H - 4, F.W, 4, BELT), left: (F) => { F.rect(0, 0, 2, F.H, TRIM); F.rect(0, F.H - 4, F.W, 4, BELT); }, right: (F) => { F.rect(F.W - 2, 0, 2, F.H, TRIM); F.rect(0, F.H - 4, F.W, 4, BELT); },
				bottom: (F) => F.fill(BELT),
			} });
			const sleeve = hide('pillager-sleeve', COAT, { cell: 4, dark: 0.9, light: 1.06, detail: {
				front: (F) => F.rect(0, F.H - 3, F.W, 3, 0xc9b8a8), back: (F) => F.rect(0, F.H - 3, F.W, 3, 0xc9b8a8), left: (F) => F.rect(0, F.H - 3, F.W, 3, 0xc9b8a8), right: (F) => F.rect(0, F.H - 3, F.W, 3, 0xc9b8a8), bottom: (F) => F.fill(0xb8a898),
			} });
			const boots = hide('pillager-boots', 0x4a443c, { cell: 3, dark: 0.9, light: 1.05, detail: { front: (F) => boot(F), back: (F) => boot(F), left: (F) => boot(F), right: (F) => boot(F), bottom: (F) => F.fill(0x1c1816) } });
			const boot = (F) => { F.hline(F.H - 10, 0, F.W - 1, 0x6a6258); F.rect(0, F.H - 9, F.W, 9, 0x2e2824); F.hline(F.H - 3, 0, F.W - 1, 0x1c1816); };
			const legs = [];
			for (const x of [-0.13, 0.13]) legs.push(mkLimb(g, [[0.24, 0.75, 0.24, boots]], x, 0.75, 0));
			const body = mkPart(g, 0.54, 0.75, 0.3, coat, 0, 1.12, 0);
			// arms in two pieces, the crossbow in the right hand
			const arms = [mkJoint(g, [[0.2, 0.37, 0.2, sleeve]], [[0.18, 0.37, 0.18, sleeve]], -0.37, 1.44, 0), mkJoint(g, [[0.2, 0.37, 0.2, sleeve]], [[0.18, 0.37, 0.18, sleeve]], 0.37, 1.44, 0)];
			mkMesh(arms[1].userData.lower, [
				{ w: 0.05, h: 0.46, d: 0.05, skin: hide('crossbow-stock', 0x7a5a34, { cell: 2, jitter: 0.04 }), y: -0.5 },
				{ w: 0.04, h: 0.04, d: 0.52, skin: hide('crossbow-limb', 0x8c8c94, { cell: 2, jitter: 0.03 }), y: -0.7 },
				{ w: 0.014, h: 0.014, d: 0.52, skin: hide('crossbow-string', 0x1c1c1c, { form: 0 }), y: -0.46 },
			], 0, 0, 0);
			// carried, the crossbow lies flat along its owner's side; levelled, it is turned a quarter turn
			// a hard face under a hood: a brow that slopes in toward the nose, red-brown eyes, a long nose
			const face = (F) => {
				F.rect(1, 6, 4, 1, 0x2a221c); F.rect(F.W - 5, 6, 4, 1, 0x2a221c);
				F.px(4, 7, 0x2a221c); F.px(F.W - 5, 7, 0x2a221c);
				eyes(F, 8, 4, 0x7a2c1c, { top: 0x3c2e28 });
				mouth(F, 11, 3, F.W - 4, 0x5a4a40);
			};
			const hood = hide('pillager-hood', 0x3a3f48, { cell: 4, dark: 0.88, light: 1.06, detail: { front: (F) => F.rect(0, F.H - 2, F.W, 2, 0x565c66) } });
			const head = mkMesh(g, [
				{ w: 0.5, h: 0.5, d: 0.5, skin: hide('pillager-head', SKIN.pillager, { cell: 3, dark: 0.92, light: 1.04, jitter: 0.025, detail: { front: face } }), y: 0.25 },
				{ w: 0.56, h: 0.06, d: 0.56, skin: hood, y: 0.53, z: 0.02 },
				{ w: 0.56, h: 0.52, d: 0.06, skin: hood, y: 0.27, z: 0.27 },
				...pairMeshes([0.06, 0.52, 0.52, hood, 0.27, 0.27, 0.04]),
				{ w: 0.1, h: 0.2, d: 0.1, skin: hide('pillager-nose', 0xb8a698, { cell: 2, jitter: 0.03, detail: { front: (F) => F.rect(0, F.H - 2, F.W, 2, 0x8a7a6c) } }), y: 0.24, z: -0.27 },
			], 0, 1.5, 0);
			const crossbow = arms[1].userData.lower.children[0];
			return { legs, head, body, arms, crossbow, bob: [body, head], bobAmt: 0.015, anim: pillagerAnim, rate: 6.5, swing: 0.55, knee: 0.4 };
		},
	},
	// iron golems: slow, immensely strong guardians of villages. They fight any monster that
	// comes near, and turn on a player who hurts a villager in their sight - or the golem itself
	iron_golem: {
		hp: 100, speed: 1.5, w: 0.45, h: 2.6, passive: true, golem: true, aggro: 0, damage: 9, sound: 'golem',
		drops: [{ id: 'iron_ingot', mn: 3, mx: 5 }, { id: 'flower_poppy', mn: 0, mx: 2 }],
		build(g) {
			// pale iron plates with their seams and rivets, streaked with rust and with vines grown over them
			const iron = (key, o) => hide(key, SKIN.iron, Object.assign({ cell: 3, dark: 0.92, light: 1.03, jitter: 0.025 }, o));
			const rust = (F, s, t = 0.74) => F.blotch(0xa87452, 5, t, s);
			const vine = (F, s) => { F.blotch(0x5a8a3c, 7, 0.7, s); F.blotch(0x3e6a28, 4, 0.76, s + 1); };
			const rivets = (F, xs, ys) => { for (const x of xs) for (const y of ys) { F.px(x, y, 0x7a6e5a); F.px(x, y + 1, 0xf8f0dc); } };
			const seam = (F) => F.vline(Math.round(F.W / 2), 1, F.H - 2, 0xa89a82);
			const plate = (F) => { F.rect(1, 1, F.W - 2, F.H - 2, tone(SKIN.iron, 1.03)); F.border(0xb0a48c); };
			const legSkin = iron('golem-leg', { detail: { front: (F) => { plate(F); rivets(F, [2], [2, F.H - 3]); rust(F, 1, 0.8); }, back: (F, s) => { plate(F); rust(F, s + 9, 0.78); },
				left: (F) => { plate(F); F.rect(0, F.H - 4, F.W, 4, 0xa89a82); }, right: (F) => { plate(F); F.rect(0, F.H - 4, F.W, 4, 0xa89a82); }, bottom: (F) => F.fill(0x8c7f68) } });
			const legs = [];
			for (const x of [-0.2, 0.2]) legs.push(mkLimb(g, [[0.36, 0.62, 0.32, legSkin]], x, 0.62, 0));
			const torso = iron('golem-torso', { detail: {
				front: (F, s) => { rivets(F, [2, F.W - 3], [2, F.H - 3]); F.rect(3, 3, F.W - 6, F.H - 6, tone(SKIN.iron, 1.03)); F.border(0xb0a48c); seam(F); rust(F, s + 10, 0.8); vine(F, s + 11); },
				back: (F, s) => { rust(F, s + 12, 0.74); vine(F, s + 13); rivets(F, [2, F.W - 3], [2, F.H - 3]); }, left: (F, s) => { rust(F, s + 14, 0.78); rivets(F, [2, F.W - 3], [2, F.H - 3]); }, right: (F, s) => { rust(F, s + 15, 0.76); vine(F, s + 16); rivets(F, [2, F.W - 3], [2, F.H - 3]); },
				bottom: (F) => F.fill(0x8c7f68),
			} });
			// the waist and the barrel chest are one casting
			const body = mkMesh(g, [{ w: 0.64, h: 0.36, d: 0.4, skin: legSkin, y: -0.6 }, { w: 1.0, h: 0.84, d: 0.56, skin: torso, y: 0 }], 0, 1.4, 0);
			const armSkin = iron('golem-arm', { detail: {
				front: (F, s) => { F.hline(Math.round(F.H * 0.78), 0, F.W - 1, 0xa89a82); rivets(F, [2], [3, Math.round(F.H * 0.5)]); rust(F, s + 17, 0.8); }, left: (F, s) => rust(F, s + 18, 0.8), right: (F, s) => rust(F, s + 19, 0.8),
				bottom: (F) => F.rect(Math.round(F.W / 2) - 1, 0, 2, F.H, 0x8c7f68),
			} });
			// the arms hang from the shoulders almost to the ground, ending in broad fists
			const arms = [];
			for (const x of [-0.66, 0.66]) arms.push(mkLimb(g, [[0.3, 1.2, 0.3, armSkin], [0.38, 0.3, 0.38, armSkin]], x, 1.82, 0));
			// a long face under a heavy brow; the eyes are beads of their own and glow red when it is angry
			const head = mkMesh(g, [
				{ w: 0.5, h: 0.54, d: 0.42, skin: iron('golem-head', { detail: {
					front: (F) => { F.rect(0, Math.round(F.H * 0.25), F.W, Math.max(2, Math.round(F.H * 0.14)), 0x9a8c74); F.hline(Math.round(F.H * 0.25) + Math.max(2, Math.round(F.H * 0.14)), 0, F.W - 1, 0x6a5e4c); F.rect(2, F.H - 3, F.W - 4, 1, 0x8c7f68); F.vline(2, 4, F.H - 5, 0xb0a48c); F.vline(F.W - 3, 4, F.H - 5, 0xb0a48c); },
					top: (F, s) => rust(F, s + 20, 0.8), back: (F, s) => vine(F, s + 21),
				} }), y: 0.27 },
				{ w: 0.6, h: 0.08, d: 0.5, skin: iron('golem-rim', { detail: { front: (F) => rivets(F, [2, F.W - 3], [3]) } }), y: 0.58 },
				{ w: 0.14, h: 0.28, d: 0.14, skin: iron('golem-nose', { detail: { front: (F) => { F.vline(1, 0, F.H - 1, 0xf0e6d0); F.vline(F.W - 2, 0, F.H - 1, 0x9a8c74); } } }), y: 0.12, z: -0.26 },
			], 0, 1.82, 0);
			const eyeSkin = iron('golem-eye', 0x8a3428, { form: 0, detail: { front: (F) => { F.hline(0, 0, F.W - 1, 0x3c1c18); F.px(1, 1, 0xffb4a0); } } });
			const eyes = mkBoxes(head, pairBoxes([0.11, 0.07, 0.04, eyeSkin, 0.12, 0.2, -0.22]));
			setTint(eyes.material, 0x8a3428);          // dull red until it has someone to deal with
			return { legs, head, body, arms, eyes, bob: [body, head], bobAmt: 0.02, anim: golemAnim, rate: 4.5, swing: 0.4 };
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
		this.phase = Math.random() * 6.283;   // where its idle motions start: no two animals twitch alike
		this.home = null;             // villagers: the centre of their village; guards: their post
		this.captiveOf = null;        // a villager held in a structure's cell or cage
		if (this.def.scale) this.group.scale.setScalar(this.def.scale);
		if (type === 'villager') {
			// the robe shows the profession: straw-gold farmer, white librarian, ...
			this.profession = opts.profession && VILLAGER_ROBES[opts.profession] ? opts.profession : 'none';
			const robe = VILLAGER_ROBES[this.profession];
			for (const part of [this.parts.body, ...this.parts.arms]) setTint(part.material, robe);
			if (this.parts.dress) this.parts.dress(this, this.profession);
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

	/** Every part back in its resting pose: after a photograph, or when the game changes a state. */
	resetPose() {
		this.group.traverse((o) => {
			if (!o.isMesh) return;
			const r = o.userData.rest || [0, 0, 0];
			o.rotation.set(r[0], r[1], r[2]);
			o.position.y = o.userData.y0; o.position.z = o.userData.z0;
		});
	}

	/** The pose of the mob: its legs swing against each other as far and as fast as it is moving,
	    then its model adds what is its own - a wagging tail, flapping wings, a raised arm (anim).
	    Only transforms are touched, nothing is rebuilt. c, the pose, is reused every frame. */
	animateWalk(dt, scale) {
		const b = this.body, P = this.parts;
		const sp = Math.hypot(b.vel.x, b.vel.z);
		// how much of its stride the mob is using just now; it eases in and out with the speed
		this.stride = (this.stride || 0) + (Math.min(1, sp / (this.def.speed || 1)) - (this.stride || 0)) * Math.min(1, dt * 10);
		this.walkPhase += dt * sp * (P.rate || 6);
		this.poseT = (this.poseT || 0) + dt;
		const c = this.pose || (this.pose = {});
		c.ph = this.walkPhase; c.stride = this.stride * (scale || 1); c.sp = sp; c.air = !b.onGround; c.vy = b.vel.y; c.t = this.poseT; c.dt = dt; c.headX = 0;
		const legs = P.legs;
		if (legs && P.gait !== false) {
			const bound = P.gait === 'bound', half = legs.length >> 1;
			for (let i = 0; i < legs.length; i++) {
				const a = c.ph + (bound && i >= half ? Math.PI : 0), sgn = i % 2 === 0 || bound ? 1 : -1;
				const sw = Math.sin(a) * sgn * (P.swing || 0.6) * c.stride;
				if (P.legAxis === 'y') legs[i].rotation.y = legs[i].userData.rest[1] + sw;
				else legs[i].rotation.x = legs[i].userData.rest[0] + sw;
				const lo = legs[i].userData.lower;
				if (lo) lo.rotation.x = lo.userData.rest[0] - Math.max(0, Math.cos(a) * sgn) * (P.knee || 0.5) * c.stride;
			}
		}
		if (P.anim) P.anim(this, c);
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

	/** Body position, facing, the states a model shows (a sheared fleece, a tamed wolf's collar, an
	    angry golem's eyes), the head turning toward a player near by, hurt flash and light tinting. */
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
		this.lastDist = dist;
		const P = this.parts, c = this.pose;
		// whether it has a player to fight just now: the models keep their weapons up for one
		const hostile = isAggro && !player.isCreative() && !player.dead;
		this.combat = (this.combat || 0) + ((hostile ? 1 : 0) - (this.combat || 0)) * Math.min(1, dt * 5);
		// slime: squash and stretch. A spring, so that it wobbles as it lands from a hop
		if (this.def.splits) {
			const wasAir = this.sqAir;
			this.sqAir = !b.onGround;
			if (this.sq === undefined) { this.sq = 1; this.sqV = 0; }
			if (wasAir && !this.sqAir) this.sqV -= 5;
			this.sqV += ((this.sqAir ? 1.16 : 1) - this.sq) * 110 * dt - this.sqV * 6.5 * dt;
			this.sq = Math.max(0.6, Math.min(1.5, this.sq + this.sqV * dt));
			this.group.scale.set(this.size / this.sq, this.size * this.sq, this.size / this.sq);
		}
		// a baby has a big head for its body
		if (this._baby !== !!this.baby) {
			this._baby = !!this.baby;
			if (P.head && this.def.breed) P.head.scale.setScalar(this.baby ? 1.3 : 1);
		}
		// a shorn sheep loses the fleece round its neck and on its tail (the game shrinks the body's)
		if (P.fleece && this._shorn !== !!this.sheared) {
			this._shorn = !!this.sheared;
			for (const p of P.fleece) p.visible = !this.sheared;
		}
		// a blow just landed: the mob lunges
		if (this.attackCd > (this._cd || 0) + 0.25) this.lungeT = 0.42;
		this._cd = this.attackCd;
		// an iron golem's eyes glow red while it has someone to deal with
		if (P.eyes && this.def.golem) {
			const cross = (!!this.target && !this.target.dead) || (this.golemAnger || 0) > 0;
			if (cross !== this._cross) {
				this._cross = cross;
				const m = P.eyes.material;
				m.userData.glow = cross;
				setTint(m, cross ? 0xff3820 : 0x8a3428);
			}
		}
		// the head turns toward a player standing near by - less so while walking somewhere - and
		// follows the pose's nod
		const head = P.head;
		if (head && c && P.look !== false) {
			let want = 0, tilt = 0;
			if (dist < 6 && !player.dead && this.angry <= 0 && !(this.loveT > 0)) {
				const fx = -Math.sin(this.group.rotation.y), fz = -Math.cos(this.group.rotation.y);
				want = Math.max(-1, Math.min(1, Math.atan2(fz * dx - fx * dz, fx * dx + fz * dz))) * (1 - 0.6 * this.stride);
				tilt = Math.max(-0.4, Math.min(0.35, Math.atan2(player.pos.y + 1.4 - (b.pos.y + head.userData.y0), Math.max(0.5, dist))));
			}
			const k = Math.min(1, dt * 5);
			this.headYaw = (this.headYaw || 0) + (want - (this.headYaw || 0)) * k;
			this.headTilt = (this.headTilt || 0) + (tilt - (this.headTilt || 0)) * k;
			head.rotation.y = head.userData.rest[1] + this.headYaw;
			head.rotation.x = head.userData.rest[0] + c.headX + this.headTilt * (1 - (this.graze || 0));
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
				const base = m.userData.base, k = m.userData.glow ? 1 : bright;   // glowing eyes keep their light in the dark
				if (this.hurtT > 0) m.color.setRGB(1, base.g * 0.35 * k, base.b * 0.35 * k);
				else m.color.setRGB(base.r * k, base.g * k, base.b * k);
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
