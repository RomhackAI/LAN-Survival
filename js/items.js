/* Item registry: tools, armor, food, materials + auto block items. */
'use strict';

const I = { map: {}, list: [] };
function regItem(def) {
	def.stack = def.stack !== undefined ? def.stack : 64;
	def.category = def.category || 'materials';
	def.label = def.label || cap(def.name);
	I.map[def.name] = def;
	I.list.push(def);
	return def;
}
const item = (n) => I.map[n];

/* ------------------------------------------------------------------ icon art
   Everything that paints an icon, in one closed scope: the painter kit, the materials, the
   painters of the tools, armour, food and materials, and the isometric block icons. The rest of
   the game only sees ItemIcons (the item registry below hands its painters to itemIconCanvas). */
const ItemIcons = (() => {
	/* ---- the painter kit
   Item icons are 32x32 pixel art painted into an RGBA buffer in plain JavaScript; the canvas is
   touched only by the single putImageData at the end. The whole set shares one light (upper
   left), one line weight (a dark 1 px outline, widened to 2 px round the whole silhouette by
   bold()) and one pixel grid with the isometric block icons.
   A shape is built as a mask and drawn with a material: draw() traces its outline and shades it
   from the upper left - a highlight and a lit band along its top and left edges, a shadow band
   along its bottom and right, the base tone in between. */
	const ICON = 32;
	const mixC = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
	const mulC = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
	/** Deterministic 0..1 noise per pixel (stable from one start to the next). */
	const hz = (x, y, s) => hash3i(x | 0, y | 0, 0, s);
	const rad = (d) => d * Math.PI / 180;
	/** A material: base colour b with highlight h, light l, dark d and outline o tones (derived
	 *  from b unless given; shine 0..1 lifts the highlight) and an optional grain t(x, y, tone)
	 *  returning a colour multiplier. */
	function mat(b, o) {
		o = o || {};
		const l = o.l || mixC(b, [255, 255, 255], 0.3);
		return {
			b, l,
			h: o.h || mixC(l, [255, 255, 255], o.shine === undefined ? 0.4 : o.shine),
			d: o.d || mixC(b, [12, 8, 16], 0.36),
			o: o.o || mulC(b, 0.26),
			t: o.t || null,
		};
	}
	/** An icon painter with the 2 px silhouette outline added at the end (single objects). */
	function art(fn) { return (P) => { fn(P); P.bold(); }; }

	/* the neighbourhood the bands look at, sorted by distance: flat so the loop stays cheap */
	const _OFF = [];
	for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) { const q = dx * dx + dy * dy; if (q > 0 && q <= 10) _OFF.push([dx, dy, Math.sqrt(q)]); }
	_OFF.sort((p, q) => p[2] - q[2]);
	const _OFF_X = new Int8Array(_OFF.map((o) => o[0])), _OFF_Y = new Int8Array(_OFF.map((o) => o[1])), _OFF_D = new Float32Array(_OFF.map((o) => o[2]));

	let _painter = null;
	/** The painter for one icon: the same object every time, cleared, so its loops stay warm when
	 *  all the icons are painted at a start. Coordinates are in pixels of the 32x32 canvas. */
	function mkIconPainter(seed) {
		if (!_painter) _painter = buildIconPainter();
		_painter.seed = seed | 0;
		_painter.buf.fill(0);
		_painter.tn.fill(0);
		_painter.ol.fill(0);
		return _painter;
	}
	/** A mask that knows its bounding box [x0,x1) x [y0,y1): the shading passes only visit that. */
	function Mask() {
		const m = new Uint8Array(ICON * ICON);
		m.x0 = ICON; m.y0 = ICON; m.x1 = 0; m.y1 = 0;
		return m;
	}
	function buildIconPainter() {
		const N = ICON;
		const buf = new Uint8ClampedArray(N * N * 4);
		const tn = new Uint8Array(N * N);          // tone each pixel was last shaded in (0 = not shaded)
		const ol = new Uint8Array(N * N);          // 1 where an outline was painted (what bold() widens)
		const P = { N, seed: 1, buf, tn, ol };
		const at = (x, y) => y * N + x;
		const on = (x, y) => x >= 0 && y >= 0 && x < N && y < N;
		const set = (m, x, y) => {
			const i = y * N + x;
			if (m[i]) return;
			m[i] = 1;
			if (x < m.x0) m.x0 = x;
			if (y < m.y0) m.y0 = y;
			if (x + 1 > m.x1) m.x1 = x + 1;
			if (y + 1 > m.y1) m.y1 = y + 1;
		};
		P.px = (x, y, c, a) => {
			x = Math.floor(x); y = Math.floor(y);
			if (!on(x, y)) return;
			const k = at(x, y) * 4;
			if (a === undefined || a >= 1) { buf[k] = c[0]; buf[k + 1] = c[1]; buf[k + 2] = c[2]; buf[k + 3] = 255; return; }
			if (a <= 0) return;
			const da = buf[k + 3] / 255 * (1 - a), na = da + a;
			buf[k] = (buf[k] * da + c[0] * a) / na; buf[k + 1] = (buf[k + 1] * da + c[1] * a) / na; buf[k + 2] = (buf[k + 2] * da + c[2] * a) / na; buf[k + 3] = na * 255;
		};
		/** Pixel (x, y) of a mask in the material's tone (1 highlight, 2 light, 3 base, 4 shadow). */
		const tone = (x, y, mt, t) => {
			let c = t === 1 ? mt.h : t === 2 ? mt.l : t === 4 ? mt.d : mt.b;
			const k = mt.t ? mt.t(x, y, t) : null;
			if (k) c = [c[0] * k[0], c[1] * k[1], c[2] * k[2]];
			tn[at(x, y)] = t;
			ol[at(x, y)] = 0;
			P.px(x, y, c);
		};
		Object.assign(P, {
			buf, data: buf,
			mask: Mask,
			/** Add a filled polygon to a mask. */
			poly(m, pts) {
				const n = pts.length;
				for (let y = 0; y < N; y++) {
					const yc = y + 0.5, xs = [];
					for (let i = 0; i < n; i++) {
						const a = pts[i], b = pts[(i + 1) % n];
						if ((a[1] <= yc) !== (b[1] <= yc)) xs.push(a[0] + (yc - a[1]) * (b[0] - a[0]) / (b[1] - a[1]) - 0.5);
					}
					xs.sort((p, q) => p - q);
					for (let k = 0; k + 1 < xs.length; k += 2)
						for (let x = Math.max(0, Math.ceil(xs[k])); x < Math.min(N, Math.ceil(xs[k + 1])); x++) set(m, x, y);
				}
				return m;
			},
			/** Add a rectangle [x0,x1) x [y0,y1). */
			rect(m, x0, y0, x1, y1) {
				const ya = Math.max(0, y0 | 0), yb = Math.min(N, Math.ceil(y1)) | 0, xa = Math.max(0, x0 | 0), xb = Math.min(N, Math.ceil(x1)) | 0;
				for (let y = ya; y < yb; y++) for (let x = xa; x < xb; x++) set(m, x, y);
				return m;
			},
			ellipse(m, cx, cy, rx, ry) {
				const ya = Math.max(0, Math.floor(cy - ry)) | 0, yb = Math.min(N, Math.ceil(cy + ry)) | 0, xa = Math.max(0, Math.floor(cx - rx)) | 0, xb = Math.min(N, Math.ceil(cx + rx)) | 0;
				for (let y = ya; y < yb; y++)
					for (let x = xa; x < xb; x++) {
						const dx = (x + 0.5 - cx) / rx, dy = (y + 0.5 - cy) / ry;
						if (dx * dx + dy * dy <= 1) set(m, x, y);
					}
				return m;
			},
			/** Add a thick line with square ends; w is the width across it. */
			seg(m, x0, y0, x1, y1, w) {
				const len = Math.hypot(x1 - x0, y1 - y0) || 1, nx = -(y1 - y0) / len * w / 2, ny = (x1 - x0) / len * w / 2;
				return P.poly(m, [[x0 + nx, y0 + ny], [x1 + nx, y1 + ny], [x1 - nx, y1 - ny], [x0 - nx, y0 - ny]]);
			},
			/** Add a ring sector: radius r0..r1, angles a0..a1 in radians (screen space, y down). */
			arc(m, cx, cy, r1, r0, a0, a1) {
				const whole = a1 - a0 >= Math.PI * 2 - 1e-9, r1q = r1 * r1, r0q = r0 * r0;
				const ya = Math.max(0, Math.floor(cy - r1)) | 0, yb = Math.min(N, Math.ceil(cy + r1)) | 0, xa = Math.max(0, Math.floor(cx - r1)) | 0, xb = Math.min(N, Math.ceil(cx + r1)) | 0;
				for (let y = ya; y < yb; y++)
					for (let x = xa; x < xb; x++) {
						const dx = x + 0.5 - cx, dy = y + 0.5 - cy, q = dx * dx + dy * dy;
						if (q > r1q || q < r0q) continue;
						if (!whole) { let a = Math.atan2(dy, dx); if (a < a0) a += Math.PI * 2; if (a < a0 || a > a1) continue; }
						set(m, x, y);
					}
				return m;
			},
			cut(m, sub) {
				if (sub.x1 <= sub.x0) return m;
				for (let y = Math.max(m.y0, sub.y0); y < Math.min(m.y1, sub.y1); y++)
					for (let x = Math.max(m.x0, sub.x0), i = y * N + x; x < Math.min(m.x1, sub.x1); x++, i++) if (sub[i]) m[i] = 0;
				return m;
			},
			add(m, extra) {
				if (extra.x1 <= extra.x0) return m;
				for (let y = extra.y0; y < extra.y1; y++)
					for (let x = extra.x0, i = y * N + x; x < extra.x1; x++, i++) if (extra[i]) set(m, x, y);
				return m;
			},
			/** Everything that is not in a mask. */
			not(m) {
				const f = P.mask();
				f.fill(1);
				f.x0 = 0; f.y0 = 0; f.x1 = N; f.y1 = N;
				return P.cut(f, m);
			},
			/** A new mask with both of two masks in it. */
			union(a, b) { return P.add(P.add(P.mask(), a), b); },
			/** A copy of a mask mirrored left to right. */
			flip(m) {
				const f = Mask();
				f.x0 = N - m.x1; f.x1 = N - m.x0; f.y0 = m.y0; f.y1 = m.y1;
				for (let y = m.y0; y < m.y1; y++) for (let x = m.x0; x < m.x1; x++) f[at(N - 1 - x, y)] = m[at(x, y)];
				return f;
			},
			/** Dark outline of thickness t round a mask, over whatever is already there. */
			outline(m, c, t) {
				t = t || 1;
				const r2 = t * t + 1, R = Math.ceil(t);
				for (let y = Math.max(0, m.y0 - R); y < Math.min(N, m.y1 + R); y++) for (let x = Math.max(0, m.x0 - R); x < Math.min(N, m.x1 + R); x++) {
					if (m[at(x, y)]) continue;
					let hit = false;
					for (let dy = -R; dy <= R && !hit; dy++) for (let dx = -R; dx <= R; dx++) {
						if (dx * dx + dy * dy > r2) continue;
						if (on(x + dx, y + dy) && m[at(x + dx, y + dy)]) { hit = true; break; }
					}
					if (hit) { ol[at(x, y)] = 1; P.px(x, y, c); }
				}
			},
			/** Shade a mask from the upper left: hb px of highlight and bw of light along the top and
			 *  left edges, dw of shadow along the bottom and right, the base tone in between. */
			bevel(m, mt, o) {
				o = o || {};
				const bw = o.bw === undefined ? 2.5 : o.bw, hb = o.hb === undefined ? 1.5 : o.hb, dw = o.dw === undefined ? 1.5 : o.dw;
				const lim = Math.max(bw, dw), n = _OFF_D.length;
				for (let y = m.y0, i = y * N + m.x0; y < m.y1; y++, i += N - (m.x1 - m.x0)) for (let x = m.x0; x < m.x1; x++, i++) {
					if (!m[i]) continue;
					let dl = 9, dd = 9;
					for (let k = 0; k < n; k++) {
						const ds = _OFF_D[k];
						if (ds > lim) break;
						const nx = x + _OFF_X[k], ny = y + _OFF_Y[k];
						if (nx >= 0 && ny >= 0 && nx < N && ny < N && m[ny * N + nx]) continue;
						if (_OFF_Y[k] < 0 || (_OFF_Y[k] === 0 && _OFF_X[k] < 0)) { if (dl === 9) dl = ds; } else if (dd === 9) dd = ds;
						if (dl !== 9 && dd !== 9) break;
					}
					let t = 3;
					if (dl < dd) { if (dl <= hb) t = 1; else if (dl <= bw) t = 2; } else if (dd < dl && dd <= dw) t = 4;
					tone(x, y, mt, t);
				}
			},
			/** Shade a mask tone by tone: fn(x, y) returns 0 (leave the pixel) or 1..4. */
			tone(m, mt, fn) {
				for (let y = m.y0; y < m.y1; y++) for (let x = m.x0; x < m.x1; x++) {
					if (!m[at(x, y)]) continue;
					const t = fn(x + 0.5, y + 0.5);
					if (t) tone(x, y, mt, t);
				}
			},
			/** Shade a mask as a ball (cx, cy, rx, ry) lit from the upper left. */
			sphere(m, mt, o) {
				P.tone(m, mt, (x, y) => {
					const nx = (x - o.cx) / o.rx, ny = (y - o.cy) / o.ry, nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
					const diff = -nx * 0.5 - ny * 0.55 + nz * 0.67;
					return diff > 0.93 ? 1 : diff > 0.6 ? 2 : diff > 0.08 ? 3 : 4;
				});
			},
			/** Repaint the shaded pixels of a mask: fn(x, y, tone) returns a colour or null. */
			over(m, fn, a) {
				for (let y = m.y0; y < m.y1; y++) for (let x = m.x0; x < m.x1; x++) {
					if (!m[at(x, y)] || !tn[at(x, y)]) continue;
					const c = fn(x, y, tn[at(x, y)]);
					if (c) P.px(x, y, c, a);
				}
			},
			/** Outline + shade in one go. */
			draw(m, mt, o) { P.outline(m, mt.o, o ? o.ot : 1); P.bevel(m, mt, o); },
			/** Flat fill. */
			fill(m, c, a) { for (let y = m.y0; y < m.y1; y++) for (let x = m.x0; x < m.x1; x++) if (m[at(x, y)]) { ol[at(x, y)] = 0; P.px(x, y, c, a); } },
			/** Outline + flat fill. */
			paint(m, mt, c) { P.outline(m, mt.o); P.fill(m, c || mt.b); },
			/** Pixel lines and rectangles; the line is clipped to the mask m when one is given. */
			hline(y, x0, x1, c, a) { for (let x = x0; x <= x1; x++) P.px(x, y, c, a); },
			vline(x, y0, y1, c, a) { for (let y = y0; y <= y1; y++) P.px(x, y, c, a); },
			box(x0, y0, x1, y1, c, a) { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) P.px(x, y, c, a); },
			line(x0, y0, x1, y1, c, a, m) {
				const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) || 1;
				for (let i = 0; i <= n; i++) {
					const x = Math.round(x0 + (x1 - x0) * i / n), y = Math.round(y0 + (y1 - y0) * i / n);
					if (!m || (on(x, y) && m[at(x, y)])) P.px(x, y, c, a);
				}
			},
			/** Widen the outline of the whole silhouette to 2 px: every clear pixel that touches an
			 *  outlined pixel takes its colour. Inner lines stay 1 px, and so do details that are
			 *  not outlines (steam, string, sparkles). */
			bold() {
				const src = new Uint8ClampedArray(buf);
				for (let y = 0, i = 0; y < N; y++) for (let x = 0; x < N; x++, i++) {
					const k = i * 4;
					if (src[k + 3]) continue;
					let j = -1;
					if (x > 0 && ol[i - 1]) j = k - 4; else if (x < N - 1 && ol[i + 1]) j = k + 4;
					else if (y > 0 && ol[i - N]) j = k - N * 4; else if (y < N - 1 && ol[i + N]) j = k + N * 4;
					if (j >= 0) { buf[k] = src[j]; buf[k + 1] = src[j + 1]; buf[k + 2] = src[j + 2]; buf[k + 3] = 255; }
				}
			},
		});
		return P;
	}
	/** Stable per-item seed for the painters that scatter anything. */
	function iconSeed(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
	/** Buffer to canvas. */
	function iconToCanvas(P) {
		const cv = document.createElement('canvas');
		cv.width = ICON; cv.height = ICON;
		const ctx = cv.getContext('2d');
		ctx.imageSmoothingEnabled = false;
		ctx.putImageData(P ? new ImageData(new Uint8ClampedArray(P.buf), ICON, ICON) : ctx.createImageData(ICON, ICON), 0, 0);
		return cv;
	}

	/* ---- grains: t(x, y, tone) -> [r, g, b] multiplier */
	/** Wood: streaks running along direction a (radians), one every few px. */
	function grain(a, seed, amp) {
		const ca = Math.cos(a), sa = Math.sin(a);
		return (x, y) => { const k = 1 + (hz(Math.round((x * ca + y * sa) / 3), 0, seed) - 0.5) * 2 * amp; return [k, k, k]; };
	}
	/** Stone and the like: blotchy cells of cell px. */
	function speckle(seed, amp, cell) {
		return (x, y) => { const k = 1 + (hz(Math.floor(x / cell), Math.floor(y / cell), seed) - 0.5) * 2 * amp; return [k, k, k]; };
	}
	/** Coordinates along and across a 45-degree line (bottom left to top right) through (ax, ay). */
	function diag(ax, ay) {
		return (x, y) => [((x - ax) - (y - ay)) * 0.7071, ((x - ax) + (y - ay)) * 0.7071];
	}
	/** A point on the 45-degree line through (ax, ay): u along it (toward the top right), v across it. */
	const diagPt = (ax, ay, u, v) => [ax + (u + v) * 0.7071, ay + (v - u) * 0.7071];
	/** Sparkles: little four-pointed stars of colour c at the given points. */
	function sparkles(P, pts, c) {
		for (const [x, y] of pts) { P.px(x, y, c); P.px(x - 1, y, c); P.px(x + 1, y, c); P.px(x, y - 1, c); P.px(x, y + 1, c); }
	}

	/* ---- materials, by name: every painter and every item shares these */
	const M = {
		handle: mat([128, 88, 44], { l: [172, 122, 62], d: [88, 58, 26], o: [40, 24, 10], t: grain(Math.PI / 4, 5, 0.12) }),
		wood: mat([146, 100, 48], { l: [192, 140, 72], d: [100, 62, 24], o: [44, 26, 8], t: grain(Math.PI / 4, 3, 0.14) }),
		plank: mat([176, 132, 78], { l: [212, 170, 112], d: [124, 86, 44], h: [236, 200, 146], o: [62, 40, 16], t: grain(Math.PI / 2, 9, 0.1) }),
		stem: mat([112, 76, 36], { l: [150, 106, 56], d: [74, 48, 20], o: [36, 22, 8] }),
		leaf: mat([84, 170, 52], { l: [140, 214, 84], d: [48, 120, 36], h: [206, 240, 150], o: [22, 60, 18] }),
		iron: mat([196, 202, 214], { l: [234, 238, 248], d: [120, 128, 146], h: [255, 255, 255], o: [30, 34, 44], shine: 0.9 }),
		steel: mat([166, 174, 190], { l: [220, 226, 240], d: [102, 110, 128], h: [250, 252, 255], o: [26, 30, 38], shine: 0.9 }),
		gold: mat([248, 200, 44], { l: [255, 234, 112], d: [198, 134, 18], h: [255, 253, 214], o: [78, 48, 8], shine: 1 }),
		copper: mat([222, 124, 80], { l: [246, 166, 122], d: [166, 78, 44], h: [255, 216, 186], o: [70, 32, 16], shine: 0.8 }),
		diamond: mat([72, 208, 216], { l: [150, 240, 244], d: [30, 140, 158], h: [236, 255, 255], o: [6, 50, 60], shine: 1 }),
		bone: mat([236, 232, 214], { l: [248, 246, 238], d: [178, 170, 148], h: [255, 255, 252], o: [74, 68, 54] }),
		string: mat([226, 224, 216], { l: [244, 244, 240], d: [160, 156, 146], h: [255, 255, 255], o: [70, 66, 60] }),
		paper: mat([240, 238, 228], { l: [250, 250, 244], d: [198, 196, 186], h: [255, 255, 255], o: [86, 84, 76] }),
		leather: mat([150, 90, 55], { l: [186, 126, 78], d: [104, 58, 32], h: [214, 160, 108], o: [56, 30, 14] }),
		clothRed: mat([176, 48, 44], { l: [220, 84, 76], d: [122, 28, 28], h: [244, 136, 120], o: [62, 14, 14] }),
		flint: mat([60, 60, 66], { l: [108, 108, 116], d: [34, 34, 38], h: [146, 146, 154], o: [12, 12, 14], shine: 0.7 }),
		rod: mat([168, 128, 62], { l: [210, 170, 96], d: [116, 82, 36], h: [236, 204, 136], o: [50, 32, 10], t: grain(Math.PI / 4, 21, 0.08) }),
		feather: mat([236, 236, 238], { l: [250, 250, 252], d: [178, 182, 192], h: [255, 255, 255], o: [66, 70, 80] }),
		shaft: mat([196, 160, 96], { l: [228, 196, 136], d: [138, 104, 54], o: [56, 38, 14] }),
		snow: mat([236, 240, 248], { l: [252, 253, 255], d: [172, 188, 214], h: [255, 255, 255], o: [70, 84, 110] }),
		shell: mat([238, 232, 214], { l: [250, 246, 236], d: [186, 174, 148], h: [255, 255, 250], o: [84, 74, 54] }),
		water: mat([52, 104, 208], { l: [96, 160, 240], d: [30, 62, 150], h: [190, 224, 255], o: [12, 28, 80], shine: 1 }),
		lava: mat([240, 108, 16], { l: [255, 168, 40], d: [186, 52, 8], h: [255, 236, 140], o: [96, 24, 4], shine: 1 }),
		milk: mat([244, 244, 240], { l: [253, 253, 251], d: [196, 198, 198], h: [255, 255, 255], o: [92, 94, 98] }),
		coal: mat([44, 44, 48], { l: [92, 92, 100], d: [22, 22, 26], h: [132, 132, 142], o: [6, 6, 8], shine: 0.6 }),
		charcoal: mat([66, 54, 44], { l: [116, 100, 84], d: [34, 27, 22], h: [156, 136, 116], o: [14, 10, 8], shine: 0.6 }),
		clay: mat([160, 166, 180], { l: [198, 204, 216], d: [114, 120, 136], o: [48, 52, 64] }),
		brick: mat([156, 74, 60], { l: [198, 106, 88], d: [110, 46, 38], h: [228, 142, 118], o: [52, 20, 16] }),
		ink: mat([30, 30, 36], { l: [74, 74, 86], d: [14, 14, 18], h: [122, 126, 142], o: [4, 4, 6], shine: 0.5 }),
		slime: mat([120, 196, 74], { l: [170, 234, 118], d: [72, 146, 42], h: [228, 255, 192], o: [30, 78, 20], shine: 1 }),
		powder: mat([238, 238, 242], { l: [252, 252, 254], d: [182, 184, 194], o: [78, 80, 90] }),
		gunpowder: mat([86, 86, 92], { l: [134, 134, 140], d: [50, 50, 54], h: [172, 172, 178], o: [16, 16, 18] }),
		rope: mat([178, 152, 104], { l: [214, 190, 142], d: [124, 100, 60], h: [236, 216, 172], o: [56, 42, 20] }),
		pearl: mat([28, 96, 112], { l: [70, 172, 192], d: [12, 50, 66], h: [152, 240, 250], o: [4, 20, 28], shine: 1 }),
		hide: mat([190, 160, 120], { l: [222, 196, 160], d: [144, 114, 80], h: [242, 222, 192], o: [70, 52, 34] }),
		lapis: mat([38, 85, 204], { l: [92, 140, 244], d: [18, 44, 140], h: [170, 204, 255], o: [8, 18, 70], shine: 0.8 }),
		redstone: mat([214, 30, 24], { l: [250, 70, 50], d: [150, 14, 12], h: [255, 150, 110], o: [70, 6, 4] }),
		emerald: mat([23, 180, 96], { l: [96, 236, 160], d: [12, 124, 62], h: [200, 255, 220], o: [6, 70, 34], shine: 1 }),
		book: mat([134, 86, 44], { l: [176, 122, 68], d: [92, 56, 26], h: [208, 158, 98], o: [46, 26, 10] }),
		bowl: mat([172, 126, 70], { l: [210, 168, 106], d: [116, 80, 40], h: [232, 194, 136], o: [50, 32, 12], t: grain(Math.PI / 2, 13, 0.08) }),
		seed: mat([104, 172, 66], { l: [156, 220, 104], d: [62, 122, 40], h: [208, 244, 160], o: [28, 66, 18] }),
		wheat: mat([216, 178, 60], { l: [246, 218, 112], d: [160, 120, 30], h: [255, 242, 176], o: [82, 58, 10] }),
		cookie: mat([192, 142, 78], { l: [224, 182, 118], d: [136, 94, 46], h: [244, 208, 150], o: [64, 40, 16] }),
		apple: mat([214, 40, 34], { l: [242, 98, 70], d: [150, 20, 22], h: [255, 216, 172], o: [70, 14, 14], shine: 0.9 }),
		berry: mat([190, 36, 62], { l: [236, 84, 112], d: [130, 16, 40], h: [255, 170, 180], o: [66, 8, 20], shine: 0.9 }),
		crust: mat([202, 140, 68], { l: [234, 182, 106], d: [146, 90, 40], h: [250, 214, 142], o: [66, 38, 14] }),
		pie: mat([226, 142, 42], { l: [250, 184, 92], d: [176, 98, 22], h: [255, 222, 150], o: [92, 50, 8] }),
		stewBeet: mat([164, 30, 52], { l: [212, 68, 90], d: [116, 16, 36], o: [56, 8, 20] }),
		stewMush: mat([168, 120, 84], { l: [210, 164, 120], d: [116, 78, 52], o: [60, 38, 22] }),
		carrot: mat([232, 120, 28], { l: [250, 162, 58], d: [186, 80, 14], h: [255, 198, 112], o: [96, 40, 6] }),
	};

	/* ---- tools */
	/** Tool heads: the tiers differ in grain as well as colour - wood has grain, stone is pitted,
	 *  iron has a sheen, gold shines, diamond is cut into facets. */
	const TIER_MAT = {
		wood: M.wood,
		stone: mat([134, 134, 138], { l: [172, 172, 176], d: [94, 94, 100], h: [208, 208, 212], o: [28, 28, 32], t: speckle(11, 0.09, 2) }),
		iron: M.iron,
		gold: M.gold,
		diamond: M.diamond,
	};
	/** The one handle every tool has: bottom left, 45 degrees, up to (x, y). */
	function toolHandle(P, x, y) { P.draw(P.seg(P.mask(), 5, 28, x, y, 4), M.handle); }
	/** What makes a head its tier, painted over the head's base tone. */
	function tierGrain(P, head, tier, round) {
		const m = TIER_MAT[tier];
		if (tier === 'wood') {
			// knots in the grain
			P.over(head, (x, y, t) => { if (t !== 3) return null; const v = hz(x >> 1, y >> 1, 78); return v > 0.9 ? m.d : v < 0.06 ? m.l : null; });
		} else if (tier === 'stone') {
			// pits and chips
			P.over(head, (x, y, t) => { if (t !== 3) return null; const v = hz(x, y, 77); return v > 0.93 ? m.d : v < 0.07 ? m.l : null; });
		} else if (tier === 'diamond') {
			// facets: wedges round the pickaxe's arch, stripes along the other heads
			P.over(head, (x, y, t) => {
				if (t !== 3) return null;
				const k = Math.floor((round ? Math.atan2(y - 16, x - 16) / rad(36) : ((x - 16) + (y - 16)) / 5) + 40);
				return (k % 3 === 0) ? m.l : (k % 3 === 2) ? m.d : null;
			});
		} else if (tier === 'gold') {
			// a glint on the lit edge
			P.over(head, (x, y, t) => (t === 1 && x >= 14 && x <= 18) ? [255, 255, 236] : null);
		}
	}
	function swordIcon(P, m, tier) {
		const uv = diag(12, 20), p = (u, v) => diagPt(12, 20, u, v);
		const blade = P.poly(P.mask(), [p(0, -3.5), p(16, -3.5), p(20, 0), p(16, 3.5), p(0, 3.5)]);
		P.outline(blade, m.o);
		// the ridge of the blade catches the light
		P.tone(blade, m, (x, y) => { const v = uv(x, y)[1]; return v < -2.6 ? 2 : v < -1.1 ? 1 : v > 2.1 ? 4 : 3; });
		if (tier === 'diamond') P.over(blade, (x, y, t) => (t === 3 && Math.floor(uv(x, y)[0] / 5) % 2) ? m.d : null);
		if (tier === 'gold') P.over(blade, (x, y, t) => (t === 3 && Math.floor(uv(x, y)[0] / 7) % 3 === 1) ? m.l : null);
		P.draw(P.seg(P.mask(), ...p(0, -6), ...p(0, 6), 4), m);
		P.draw(P.seg(P.mask(), ...p(-1, 0), ...p(-8.5, 0), 3), M.handle);
		P.draw(P.ellipse(P.mask(), ...p(-9.5, 0), 2.8, 2.8), m);
	}
	function toolIcon(kind, tier) {
		const m = TIER_MAT[tier];
		return art((P) => {
			let head;
			if (kind === 'pickaxe') {
				toolHandle(P, 20, 13);
				// an arch, thickest at the top, that tapers to points turning down at its ends
				head = P.cut(P.arc(P.mask(), 16, 16, 13, 0, rad(172), rad(368)), P.ellipse(P.mask(), 16, 18.5, 8, 8));
				P.add(head, P.poly(P.mask(), [[4.2, 20.8], [2.6, 16.6], [8.8, 16.6]]));
				P.add(head, P.poly(P.mask(), [[27.8, 20.8], [29.4, 16.6], [23.2, 16.6]]));
			} else if (kind === 'axe') {
				toolHandle(P, 22, 11);
				// the edge straight on the left, a beard below it, the poll on the right
				head = P.poly(P.mask(), [[6, 6], [12, 3], [23, 3], [24.5, 5], [24.5, 13], [16, 15], [10, 19.5], [6, 16]]);
			} else if (kind === 'shovel') {
				toolHandle(P, 19, 13);
				const p = (u, v) => diagPt(4, 28, u, v);
				P.draw(P.seg(P.mask(), ...p(16, 0), ...p(20.5, 0), 6.5), m);
				head = P.poly(P.mask(), [p(19, -4.5), p(25, -7), p(30, -6), p(32.5, -2), p(32.5, 2), p(30, 6), p(25, 7), p(19, 4.5)]);
			} else if (kind === 'sword') {
				swordIcon(P, m, tier);
				return;
			} else {
				toolHandle(P, 20, 12);
				// a blade hanging from the top of the handle, flaring toward the lower left
				head = P.poly(P.mask(), [[9, 4], [21, 4], [22.5, 10], [13, 15.5], [9, 13.5]]);
			}
			P.draw(head, m);
			tierGrain(P, head, tier, kind === 'pickaxe');
			if (kind === 'axe') P.over(head, (x, y, t) => (x <= 7) ? m.h : null);   // the honed edge
		});
	}
	function shearsIcon(P) {
		// one blade and one bow, drawn on the left and mirrored
		const bow = P.cut(P.poly(P.mask(), [[15, 21], [12.5, 27], [9.5, 30.5], [4.5, 29], [2.5, 24], [5, 20.5], [8.5, 19.5], [8.5, 23.5], [10, 26], [12, 24]]), P.ellipse(P.mask(), 6.5, 25, 2.2, 2.2));
		const blade = P.poly(P.mask(), [[15.5, 19.5], [5.5, 4], [8, 3.5], [17.5, 17]]);
		P.draw(bow, M.clothRed);
		P.draw(P.flip(bow), M.clothRed);
		P.draw(blade, M.steel);
		P.draw(P.flip(blade), M.steel);
		P.draw(P.ellipse(P.mask(), 16, 19, 2.4, 2.4), M.iron);
	}
	function flintSteelIcon(P) {
		// the striker: a bent bar of steel, open toward the flint; sparks where they strike
		P.draw(P.arc(P.mask(), 17.5, 15.5, 12, 7.5, rad(138), rad(392)), M.steel);
		const flint = P.poly(P.mask(), [[2.5, 21], [10, 17.5], [16.5, 21.5], [14.5, 28.5], [6, 30]]);
		P.draw(flint, M.flint);
		P.line(5, 21.5, 9.5, 19.5, M.flint.l);
		// the spark, and the flecks it throws
		sparkles(P, [[13, 18]], [255, 250, 214]);
		P.px(16, 15, [255, 196, 60]); P.px(14, 13, [255, 170, 40]); P.px(18, 17, [255, 222, 110]); P.px(13, 11, [255, 222, 110]);
	}
	function fishingRodIcon(P) {
		P.draw(P.poly(P.mask(), [[2.5, 27], [23.5, 4.5], [26.5, 7.5], [6.5, 30]]), M.rod);
		// the grips wound round the rod
		for (const u of [5, 11, 17]) { const a = diagPt(4.5, 28.5, u, -2.4), b = diagPt(4.5, 28.5, u, 2.4); P.line(Math.round(a[0]), Math.round(a[1]), Math.round(b[0]), Math.round(b[1]), M.rod.d); }
		P.line(26, 7, 29, 10, [214, 226, 238]);
		P.vline(29, 10, 19, [214, 226, 238]);
		const bob = P.ellipse(P.mask(), 27.5, 22, 3.2, 3.2);
		P.outline(bob, M.clothRed.o);
		P.sphere(bob, M.clothRed, { cx: 26.5, cy: 21, rx: 3.2, ry: 3.2 });
		P.box(25, 23, 30, 25, M.shell.b);
	}
	function bowIcon(P) {
		// the stave bends away from the string; the grip is wrapped in leather
		P.draw(P.arc(P.mask(), 7, 16, 14.5, 11, rad(-56), rad(56)), M.wood);
		P.line(12, 7, 12, 25, M.string.l);
		P.draw(P.rect(P.mask(), 20, 12.5, 24, 19.5), M.leather);
	}
	function crossbowIcon(P) {
		// the bow bends away from the shooter; the string runs back to the nut
		P.draw(P.arc(P.mask(), 13, 18.5, 13, 9.5, rad(-85), rad(2)), M.handle);
		P.line(15.5, 5.6, 14.5, 16.5, M.string.l);
		P.line(15, 17.5, 25.5, 18.6, M.string.l);
		const p = (u, v) => diagPt(4, 28, u, v);
		P.draw(P.poly(P.mask(), [p(0, -2.5), p(17, -2.5), p(20, -1), p(20, 1.5), p(0, 3)]), M.plank);
		P.draw(P.ellipse(P.mask(), ...p(14, 0), 2.2, 2.2), M.iron);
	}
	function arrowIcon(P) {
		// the shaft, a steel head with barbs, two feathers at the nock end
		const p = (u, v) => diagPt(3, 29, u, v);
		P.draw(P.poly(P.mask(), [p(3, -1), p(26, -1), p(26, 1), p(3, 1)]), M.shaft);
		P.draw(P.cut(P.poly(P.mask(), [p(24, -4), p(35, 0), p(24, 4)]), P.poly(P.mask(), [p(22.5, -1.4), p(27, 0), p(22.5, 1.4)])), M.steel);
		for (const s of [-1, 1]) {
			const f = P.poly(P.mask(), [p(1, s), p(6.5, s), p(9.5, 4.8 * s), p(3.8, 4.8 * s)]);
			P.draw(f, M.feather, { bw: 1.5, hb: 0.5, dw: 1.5 });
			P.line(...p(3.5, 3.4 * s), ...p(7, 1.6 * s), M.feather.d, 1, f);
		}
	}
	function shieldIcon(P) {
		const body = P.poly(P.mask(), [[5, 4], [27, 4], [28.5, 16], [24, 24.5], [16, 29.5], [8, 24.5], [3.5, 16]]);
		P.outline(body, M.steel.o);
		P.bevel(body, M.plank, { bw: 1.5, hb: 0.5 });
		// planks
		P.over(body, (x, y, t) => (t === 3 && Math.floor((x - 3.5) / 4.2) % 2) ? M.plank.d : null);
		// steel rim and boss
		P.over(body, (x, y, t) => (t === 1 || t === 2) ? M.steel.l : (t === 4 ? M.steel.d : null));
		const boss = P.cut(P.rect(P.mask(), 4, 12, 29, 16.5), P.not(body));
		P.paint(boss, M.steel, M.steel.b);
		P.hline(13, 6, 26, M.steel.l);
		P.hline(15, 6, 26, M.steel.d);
	}
	/** A ball lit from the upper left. */
	function ballIcon(m, rx, ry, cy) {
		return art((P) => {
			const b = P.ellipse(P.mask(), 16, cy, rx, ry);
			P.outline(b, m.o);
			P.sphere(b, m, { cx: 16 - rx * 0.4, cy: cy - ry * 0.45, rx: rx * 1.2, ry: ry * 1.2 });
		});
	}
	/** An iron bucket; liquid (a material) shows in the opening when given. */
	function bucketIcon(liquid) {
		return art((P) => {
			const hd = P.cut(P.arc(P.mask(), 16, 12.5, 10, 7.8, Math.PI, Math.PI * 2), P.rect(P.mask(), 0, 11.5, 32, 32));
			P.paint(hd, M.iron, M.iron.d);
			P.draw(P.poly(P.mask(), [[7.5, 12], [24.5, 12], [23, 28.5], [9, 28.5]]), M.iron);
			// a wide opening, so that what is in the bucket can be seen
			P.draw(P.ellipse(P.mask(), 16, 11.5, 9.6, 4.4), M.iron, { bw: 1.5, hb: 0.5 });
			const top = P.ellipse(P.mask(), 16, 11.6, 7.8, 3);
			P.fill(top, liquid ? liquid.b : M.iron.d);
			if (liquid) P.fill(P.cut(P.ellipse(P.mask(), 14.5, 10.4, 5, 1.5), P.not(top)), liquid.h);
		});
	}

	/* ---- armor */
	const ARMOR_MAT = {
		leather: M.leather,
		chain: mat([150, 156, 170], { l: [206, 212, 224], d: [90, 96, 110], h: [240, 244, 250], o: [30, 33, 42], shine: 0.6 }),
		iron: M.iron,
		gold: M.gold,
		diamond: M.diamond,
	};
	/** What tells the armour materials apart, painted over the base tone. */
	function armorGrain(P, m, tier) {
		if (tier === 'chain') {
			// rows of rings
			P.over(m, (x, y, t) => { if (t !== 3 && t !== 2) return null; return ((((x >> 1) + (y >> 1)) & 1)) ? ARMOR_MAT.chain.l : ARMOR_MAT.chain.d; });
		} else if (tier === 'leather') {
			// stitches along the lit edges
			P.over(m, (x, y, t) => (t === 1 && ((x + y) & 3) === 0) ? [240, 204, 156] : null);
		} else if (tier === 'diamond') {
			// cut facets
			P.over(m, (x, y, t) => { if (t !== 3) return null; const k = Math.floor((x + y) / 5) % 3; return k === 0 ? M.diamond.l : k === 2 ? M.diamond.d : null; });
		}
	}
	function armorIcon(slot, tier) {
		const m = ARMOR_MAT[tier];
		return art((P) => {
			if (slot === 0) {
				// helmet: a dome over a brim, cheek guards either side of the face opening, and for
				// the metal tiers a bar down over the nose
				const dome = P.poly(P.mask(), [[6, 18.5], [6.5, 11.5], [9, 6.5], [13, 4], [19, 4], [23, 6.5], [25.5, 11.5], [26, 18.5]]);
				const lower = P.poly(P.mask(), [[4.5, 18.5], [27.5, 18.5], [27.5, 27], [21.5, 27], [21.5, 22.5], [10.5, 22.5], [10.5, 27], [4.5, 27]]);
				const all = P.union(dome, lower);
				P.outline(all, m.o);
				P.bevel(dome, m);
				P.bevel(lower, m, { bw: 1.5, hb: 0.5 });
				P.box(11, 23, 21, 27, m.o);
				armorGrain(P, all, tier);
				if (tier !== 'leather') {
					// the nose guard
					const nose = P.rect(P.mask(), 14.5, 18.5, 17.5, 24.5);
					P.paint(nose, m, m.b);
					P.vline(15, 20, 23, m.l);
				}
			} else if (slot === 1) {
				// chestplate: shoulders, a dip for the neck, a waist
				const body = P.poly(P.mask(), [[6, 5], [12, 4], [16, 7.5], [20, 4], [26, 5], [28.5, 12], [25, 13.5], [25, 27], [7, 27], [7, 13.5], [3.5, 12]]);
				P.draw(body, m);
				armorGrain(P, body, tier);
				// the seams of the plates
				P.over(body, (x, y, t) => (y === 19 && t === 3) ? m.d : null);
				P.over(body, (x, y, t) => (y === 20 && x < 16 && t === 3) ? m.l : null);
			} else if (slot === 2) {
				// leggings: a belt over two legs
				const legs = P.poly(P.mask(), [[6, 4], [26, 4], [26, 28], [18.5, 28], [18.5, 12], [13.5, 12], [13.5, 28], [6, 28]]);
				P.draw(legs, m);
				P.over(legs, (x, y, t) => (y === 8 && t === 3) ? m.d : null);
				armorGrain(P, legs, tier);
			} else {
				// boots: one boot, mirrored
				const boot = P.poly(P.mask(), [[7, 11], [14, 11], [14, 28], [4, 28], [4, 23], [7, 22]]);
				P.draw(boot, m);
				P.draw(P.flip(boot), m);
				const both = P.add(P.mask(), boot);
				P.add(both, P.flip(boot));
				P.over(both, (x, y, t) => (y === 23 && t === 3) ? m.d : null);
				armorGrain(P, both, tier);
			}
		});
	}

	/* ---- materials */
	/** An uneven lump with a lit face toward the upper left and a shadowed one below it. */
	function lumpIcon(m, pts, lit, shade) {
		return art((P) => {
			const lump = P.poly(P.mask(), pts);
			P.draw(lump, m, { bw: 2, hb: 1, dw: 2 });
			if (lit) P.over(P.poly(P.mask(), lit), (x, y, t) => (t === 3 ? m.l : null));
			if (shade) P.over(P.poly(P.mask(), shade), (x, y, t) => (t === 3 ? m.d : null));
			// a glint on the lit face, so that even a black lump stands out on a dark slot
			if (lit) {
				const g = lit[1];
				P.over(P.rect(P.mask(), g[0] - 6, g[1] + 1, g[0] - 3, g[1] + 3), (x, y, t) => (t === 2 || t === 3) ? m.h : null);
			}
		});
	}
	/** A bar seen from above and the front: lit top, front, shaded end. */
	function barIcon(m, flat) {
		return art((P) => {
			const y0 = flat ? 12 : 8, y1 = flat ? 16 : 13, y2 = flat ? 22 : 24, xa = flat ? 26 : 25, x0 = flat ? 4 : 5;
			const top = P.poly(P.mask(), [[x0, y1], [x0 + 4, y0], [28, y0], [xa, y1]]);
			const front = P.poly(P.mask(), [[x0, y1], [xa, y1], [xa, y2], [x0, y2]]);
			const side = P.poly(P.mask(), [[xa, y1], [28, y0], [28, y0 + 11], [xa, y2]]);
			P.outline(P.union(top, P.union(front, side)), m.o);
			P.fill(top, m.l);
			P.fill(front, m.b);
			P.fill(side, m.d);
			P.hline(y0 + 1, x0 + 6, 25, m.h);
			P.hline(y1 + 1, x0 + 2, xa - 2, mixC(m.b, [255, 255, 255], 0.22));
			P.hline(y2 - 1, x0 + 1, xa - 1, m.d);
		});
	}
	/** Two small nuggets of a metal. */
	function nuggetIcon(m) {
		return (P) => {
			P.draw(P.poly(P.mask(), [[4, 10], [11, 6.5], [17, 9], [18.5, 16], [12, 20], [5, 17.5]]), m, { bw: 1.5, hb: 0.5, dw: 1.5 });
			P.draw(P.poly(P.mask(), [[18, 19], [25, 16], [29, 20.5], [27, 27], [19.5, 28], [16, 23]]), m, { bw: 1.5, hb: 0.5, dw: 1.5 });
		};
	}
	/** A brilliant cut: a bright table on top, a crown and a pointed pavilion of facets. */
	function gemIcon(m, w, tw, top, mid, bot) {
		return art((P) => {
			const gem = P.poly(P.mask(), [[16 - w, mid], [16 - tw, top], [16 + tw, top], [16 + w, mid], [16, bot]]);
			P.outline(gem, m.o);
			const f = (pts, c) => P.fill(P.poly(P.mask(), pts), c);
			f([[16 - tw, top], [16 + tw, top], [16 + w * 0.4, mid - 1.5], [16 - w * 0.4, mid - 1.5]], m.h);
			f([[16 - w, mid], [16 - tw, top], [16 - w * 0.4, mid - 1.5]], m.l);
			f([[16 + w, mid], [16 + tw, top], [16 + w * 0.4, mid - 1.5]], m.b);
			f([[16 - w, mid], [16 - w * 0.4, mid - 1.5], [16, bot]], m.l);
			f([[16 - w * 0.4, mid - 1.5], [16 + w * 0.4, mid - 1.5], [16, bot]], m.b);
			f([[16 + w, mid], [16 + w * 0.4, mid - 1.5], [16, bot]], m.d);
		});
	}
	/** A step cut: a long stone, flat table on top, a step cut into it, a pointed pavilion below. */
	function emeraldIcon(P) {
		const m = M.emerald;
		const gem = P.poly(P.mask(), [[7.5, 10.5], [11.5, 4.5], [20.5, 4.5], [24.5, 10.5], [24.5, 19.5], [16, 28.5], [7.5, 19.5]]);
		P.outline(gem, m.o);
		P.tone(gem, m, (x, y) => {
			if (y < 10.5) return x < 16 ? 2 : 3;                 // the slopes of the crown
			if (y < 19.5) return x < 11.5 ? 2 : x > 20.5 ? 4 : 3;  // the girdle
			return x < 16 ? 3 : 4;                                // the pavilion
		});
		// the step: a smaller block of the same cut inside, lit on top and on the left
		const f = (pts, c) => P.fill(P.poly(P.mask(), pts), c);
		f([[11.5, 13], [16, 13], [16, 17], [11.5, 17]], m.h);
		f([[16, 13], [20.5, 13], [20.5, 17], [16, 17]], m.l);
		f([[16, 17], [20.5, 17], [19, 19.5], [16, 19.5]], m.d);
	}
	/** A few chunks of a mineral. */
	function chunksIcon(m, n, seed, size) {
		return (P) => {
			const spots = [[5, 6], [16, 4], [17, 16], [5, 18], [23, 23], [9, 24]];
			for (let i = 0; i < n; i++) {
				const [cx, cy] = spots[i], r = size + hz(i, 1, seed) * size * 0.3;
				const pts = [];
				for (let k = 0; k < 6; k++) { const a = k / 6 * Math.PI * 2, rr = r * (0.75 + hz(i, k + 4, seed) * 0.4); pts.push([cx + rr + Math.cos(a) * rr, cy + rr + Math.sin(a) * rr]); }
				const c = P.poly(P.mask(), pts);
				P.draw(c, m, { bw: 1.5, hb: 0.5, dw: 1.5 });
				P.px(cx + 1, cy + 1, m.h);
			}
		};
	}
	/** A mound of powder with a few specks round it. */
	function pileIcon(m, seed, specks) {
		return (P) => {
			const mound = P.poly(P.mask(), [[5, 26], [7, 20], [12, 14], [17, 12], [22, 14], [26, 20], [28, 26]]);
			P.draw(mound, m, { bw: 3, hb: 2, dw: 2 });
			P.over(mound, (x, y, t) => (t === 3 && hz(x, y, seed) > 0.82) ? m.d : null);
			P.over(mound, (x, y, t) => (t === 3 && hz(x, y, seed + 1) > 0.9) ? m.l : null);
			for (let i = 0; i < (specks || 0); i++) {
				const x = 3 + Math.floor(hz(i, 1, seed) * 25), y = 25 + Math.floor(hz(i, 2, seed) * 5);
				P.px(x, y, hz(i, 3, seed) > 0.5 ? m.b : m.d);
				if (hz(i, 4, seed) > 0.5) P.px(x + 1, y, m.b);
			}
		};
	}
	/** A stretched hide, pegged out flat. */
	function hideIcon(m, small) {
		return art((P) => {
			const k = small ? 0.8 : 1;
			const c = [[5, 6], [11, 4], [16, 7], [21, 4], [27, 6], [28, 14], [26, 22], [27, 27], [19, 28], [13, 26], [7, 28], [4, 22], [6, 14]].map(([x, y]) => [16 + (x - 16) * k, 16 + (y - 16) * k]);
			const hide = P.poly(P.mask(), c);
			// lit toward the upper left, with a few creases
			P.draw(hide, m, { bw: 4, hb: 3, dw: 2.5 });
			P.line(9, 21, 14, 24, m.d, 1, hide);
			P.line(19, 20, 23, 23, m.d, 1, hide);
		});
	}
	function featherIcon(P) {
		const vane = P.poly(P.mask(), [[9, 23], [8, 15], [12, 8], [19, 3.5], [27, 3], [27, 10], [22, 18], [15, 23]]);
		P.draw(vane, M.feather, { bw: 2.5, hb: 1.5, dw: 1.5 });
		// the barbs, and the shaft
		for (let i = 0; i < 5; i++) P.line(8 + i * 3.8, 21 - i * 3.6, 13 + i * 3.8, 19.5 - i * 3.6, M.feather.d, 1, vane);
		P.line(4, 28, 14, 18, [206, 196, 176]);
		P.line(12, 20, 25, 7, M.feather.d, 1, vane);
	}
	function stringIcon(P) {
		// a cord: a shadowed edge, a light body, a lit strand toward the light
		const pts = [[5, 6], [12, 9], [8, 15], [17, 18], [12, 25], [23, 27]];
		const cord = (w, dx, dy) => {
			const m = P.mask();
			for (let i = 0; i + 1 < pts.length; i++) P.add(m, P.seg(P.mask(), pts[i][0] + dx, pts[i][1] + dy, pts[i + 1][0] + dx, pts[i + 1][1] + dy, w));
			for (const [x, y] of pts) P.add(m, P.ellipse(P.mask(), x + dx, y + dy, w / 2, w / 2));
			return m;
		};
		P.paint(cord(2.8, 0, 0), M.string, M.string.d);
		P.fill(cord(1.8, -0.2, -0.3), M.string.b);
		P.fill(cord(0.8, -0.5, -0.6), M.string.h);
	}
	function boneIcon(P) {
		const p = (u, v) => diagPt(9, 23, u, v);
		const m = P.seg(P.mask(), ...p(0, 0), ...p(14, 0), 3.6);
		for (const [u, v] of [[0, -2.4], [0, 2.4], [14, -2.4], [14, 2.4]]) P.add(m, P.ellipse(P.mask(), ...p(u, v), 2.6, 2.6));
		P.draw(m, M.bone);
	}
	function paperIcon(P) {
		const sheet = P.poly(P.mask(), [[7, 4], [20, 4], [25, 9], [25, 28], [7, 28]]);
		P.outline(sheet, M.paper.o);
		P.bevel(sheet, M.paper, { bw: 1.5, hb: 0.5, dw: 1.5 });
		// the folded corner, and lines of writing
		P.fill(P.poly(P.mask(), [[20, 4], [20, 9], [25, 9]]), M.paper.d);
		for (const y of [14, 17, 20, 23]) P.hline(y, 10, 17, [204, 204, 196]);
	}
	function bookIcon(P) {
		const cover = P.poly(P.mask(), [[5, 4], [22, 4], [22, 28], [5, 28]]);
		P.draw(cover, M.book, { bw: 1.5, hb: 0.5, dw: 2.5 });
		// the spine, the pages, a ribbon
		P.vline(8, 5, 27, M.book.d);
		P.vline(9, 5, 27, M.book.l);
		P.draw(P.poly(P.mask(), [[22, 5.5], [27, 7], [27, 26.5], [22, 28]]), M.paper, { bw: 1.5, hb: 0.5, dw: 1.5 });
		for (let y = 9; y < 26; y += 2) P.hline(y, 23, 26, [200, 198, 188]);
		P.box(14, 4, 16, 11, [186, 40, 40]);
	}
	/** A wooden bowl; with a stew (a material) in it, garnished with dots (garnish.pts in garnish.c)
	 *  or with slices (garnish.rings), and steaming. */
	function bowlIcon(stew, garnish) {
		return art((P) => {
			const bowl = P.poly(P.mask(), [[3, 16], [29, 16], [26, 26], [21, 29], [11, 29], [6, 26]]);
			const inner = P.ellipse(P.mask(), 16, 16, 13, 4);
			const all = P.add(P.mask(), bowl);
			P.add(all, inner);
			P.outline(all, M.bowl.o);
			P.bevel(bowl, M.bowl, { bw: 1.5, hb: 0.5, dw: 3 });
			P.line(6, 19, 8.5, 25, M.bowl.l);
			P.line(25.5, 19, 23.5, 25, M.bowl.d);
			P.fill(inner, stew ? stew.b : M.bowl.d);
			if (stew) {
				P.fill(P.cut(P.ellipse(P.mask(), 15, 15.2, 9, 2.2), P.not(inner)), stew.l);
				if (garnish && garnish.pts) for (const [x, y] of garnish.pts) P.px(x, y, garnish.c);
				if (garnish && garnish.rings) for (const [x, y] of garnish.rings) P.draw(P.ellipse(P.mask(), x, y, 2.6, 1.6), stew, { bw: 1, hb: 1, dw: 1 }), P.fill(P.ellipse(P.mask(), x, y, 1.4, 0.7), [238, 222, 196]);
				steam(P, 10, 12);
			}
		});
	}
	function nameTagIcon(P) {
		const tag = P.poly(P.mask(), [[4, 9], [24, 9], [29, 16], [24, 23], [4, 23]]);
		P.draw(tag, M.paper);
		for (const y of [13, 17, 20]) P.hline(y, 12, 21, [122, 122, 128]);
		P.draw(P.ellipse(P.mask(), 7.5, 16, 1.8, 1.8), M.iron);
		P.line(7, 14, 8, 8, M.string.l);
		P.line(8, 8, 12, 4, M.string.l);
	}
	function leadIcon(P) {
		const coil = P.arc(P.mask(), 15, 17, 10.5, 6.5, 0, Math.PI * 2);
		P.draw(coil, M.rope);
		// the twist of the strands
		P.over(coil, (x, y, t) => (t === 3 && (Math.floor((x + y) / 3) & 1)) ? M.rope.d : null);
		P.draw(P.cut(P.arc(P.mask(), 26, 8, 4, 2.2, 0, Math.PI * 2), P.rect(P.mask(), 20, 8, 32, 32)), M.iron);
	}
	/** A round instrument in a metal case: a light dial under a needle or hands. */
	function dialIcon(casing, inner) {
		return art((P) => {
			const kase = P.ellipse(P.mask(), 16, 16, 12.5, 12.5);
			P.outline(kase, casing.o);
			P.fill(kase, casing.d);
			// the bezel catches the light at the upper left
			P.fill(P.cut(P.arc(P.mask(), 16, 16, 12.5, 10, rad(180), rad(270)), P.not(kase)), casing.l);
			const dial = P.ellipse(P.mask(), 16, 16, 10, 10);
			P.fill(dial, [230, 228, 216]);
			P.fill(P.cut(P.arc(P.mask(), 16, 16, 10, 7.5, rad(90), rad(180)), P.not(dial)), [200, 198, 186]);
			inner(P);
		});
	}
	const compassIcon = dialIcon(M.iron, (P) => {
		const a = P.poly(P.mask(), [[16, 16], [11, 7], [17.5, 14.5]]), b = P.poly(P.mask(), [[16, 16], [21, 25], [14.5, 17.5]]);
		P.paint(a, M.iron, [214, 40, 36]);
		P.paint(b, M.iron, [242, 242, 242]);
		P.px(16, 16, M.iron.l);
	});
	const clockIcon = dialIcon(M.gold, (P) => {
		// a little sun and moon on the dial, and the hands
		P.fill(P.ellipse(P.mask(), 12, 12, 3.2, 3.2), [252, 216, 96]);
		P.fill(P.ellipse(P.mask(), 21, 21, 3, 3), [70, 84, 150]);
		P.line(16, 16, 16, 10, [40, 40, 48]);
		P.line(16, 16, 20, 18, [40, 40, 48]);
		P.px(16, 16, [40, 40, 48]);
	});
	function stickIcon(P) {
		P.draw(P.seg(P.mask(), 4.5, 28.5, 23, 7, 3.6), M.wood);
		P.px(20, 10, M.wood.d);
	}
	function pearlIcon(P) {
		const b = P.ellipse(P.mask(), 16, 16, 9.5, 11);
		P.outline(b, M.pearl.o);
		P.sphere(b, M.pearl, { cx: 13, cy: 12, rx: 10, ry: 11 });
		// a swirl of light round the middle
		P.line(10, 18, 15, 20, M.pearl.l);
		P.line(16, 20, 20, 18, M.pearl.l);
		P.line(20, 18, 22, 15, M.pearl.l);
		P.px(12, 11, M.pearl.h);
		P.px(13, 11, M.pearl.h);
		P.px(12, 12, M.pearl.h);
	}
	function eyeIcon(P) {
		const m = mat([34, 118, 100], { l: [84, 196, 160], d: [12, 70, 60], h: [190, 250, 210], o: [4, 40, 32], shine: 1 });
		const b = P.ellipse(P.mask(), 16, 16, 10.5, 11.5);
		P.outline(b, m.o);
		P.sphere(b, m, { cx: 13, cy: 12, rx: 11, ry: 12 });
		const iris = P.ellipse(P.mask(), 16, 16.5, 5.5, 6);
		P.outline(iris, [6, 52, 44]);
		P.fill(iris, [196, 236, 150]);
		P.box(15, 13, 17, 20, [16, 40, 30]);
		P.px(13, 13, [240, 255, 220]);
	}
	function inkSacIcon(P) {
		const sac = P.add(P.ellipse(P.mask(), 16, 20, 8.5, 8), P.poly(P.mask(), [[11, 15], [16, 3.5], [21, 15]]));
		P.draw(sac, M.ink, { bw: 3, hb: 2, dw: 2.5 });
		// the shine of wet ink
		P.box(11, 16, 13, 18, M.ink.h);
		P.px(13, 15, M.ink.h);
		P.px(10, 19, M.ink.h);
		P.px(21, 23, [96, 110, 150]);
	}
	function boneMealIcon(P) {
		pileIcon(M.powder, 9, 6)(P);
		P.draw(P.seg(P.mask(), 9, 15, 20, 20, 2.4), M.bone);
	}
	function sugarIcon(P) {
		// a mound of white crystals with a sparkle to them
		const mound = P.poly(P.mask(), [[6, 26], [8, 19], [13, 12], [18, 9.5], [23, 13], [26, 19], [28, 26]]);
		P.draw(mound, M.powder, { bw: 3, hb: 2, dw: 2 });
		P.over(mound, (x, y, t) => (t === 3 && hz(x, y, 31) > 0.86) ? [208, 224, 248] : null);
		sparkles(P, [[13, 17], [20, 14]], [226, 242, 255]);
	}

	/* ---- farming and food */
	/** Steam rising from something hot: two pale curls. */
	function steam(P, x, y) {
		const c = [244, 248, 252];
		for (const [sx, sy] of [[x, y], [x + 9, y + 2]]) {
			P.px(sx, sy, c); P.px(sx + 1, sy - 1, c); P.px(sx + 1, sy - 2, c); P.px(sx, sy - 3, c); P.px(sx, sy - 4, c); P.px(sx + 1, sy - 5, c);
		}
	}
	function appleIcon(golden) {
		return art((P) => {
			const m = golden ? M.gold : M.apple;
			// a round body with a hollow for the stalk and one at the calyx
			const body = P.ellipse(P.mask(), 16, 19.5, 11, 9.5);
			P.cut(body, P.ellipse(P.mask(), 16, 9.2, 4.5, 3));
			P.cut(body, P.ellipse(P.mask(), 16, 29.4, 3, 2));
			P.outline(body, m.o);
			P.sphere(body, m, { cx: 13, cy: 16, rx: 11, ry: 9.5 });
			// the seam between the two cheeks, the stalk and the leaf
			P.line(16, 11, 15, 15, m.d, 0.6, body);
			P.draw(P.seg(P.mask(), 16, 11, 18, 3.5, 2.6), M.stem);
			P.draw(P.poly(P.mask(), [[18.5, 8], [23, 3], [29, 4.5], [25, 9.5]]), M.leaf);
			P.px(11, 14, m.h); P.px(12, 14, m.h); P.px(11, 15, m.h);
			if (golden) sparkles(P, [[12, 19], [21, 23]], [255, 252, 220]);
		});
	}
	function breadIcon(P) {
		// a loaf: domed and scored on top, flat below, the cut end showing the crumb
		const loaf = P.poly(P.mask(), [[3, 18], [4.5, 11.5], [10, 7], [20, 6], [26.5, 8.5], [29, 13], [29, 27], [3, 27]]);
		P.draw(loaf, M.crust, { bw: 3, hb: 2, dw: 2.5 });
		const end = P.cut(P.poly(P.mask(), [[23.5, 8], [29, 13], [29, 27], [23.5, 27]]), P.not(loaf));
		P.fill(end, [240, 208, 146]);
		for (const [x, y] of [[25.5, 15], [27, 19], [25, 22], [27, 24], [26.5, 17], [25.5, 25]]) P.px(x, y, [206, 166, 104]);
		// the scores, each with a lit and a shaded lip
		for (const [x, y] of [[8, 13.5], [13.5, 10.5], [19, 10.5]]) { P.line(x, y, x + 3, y + 5.5, [248, 212, 150], 1, loaf); P.line(x + 1, y, x + 4, y + 5.5, [150, 96, 44], 1, loaf); }
	}
	function cookieIcon(P) {
		const c = P.ellipse(P.mask(), 16, 17, 12, 11);
		P.draw(c, M.cookie, { bw: 3, hb: 2, dw: 2.5 });
		// chocolate chips
		for (const [x, y] of [[10, 12], [19, 10], [23, 17], [13, 20], [18, 23], [8, 18]]) { P.px(x, y, [58, 36, 22]); P.px(x + 1, y, [58, 36, 22]); P.px(x, y + 1, [58, 36, 22]); P.px(x + 1, y + 1, [78, 50, 32]); }
		for (const [x, y] of [[14, 14], [21, 21], [9, 22]]) P.px(x, y, M.cookie.l);
	}
	/* the outlines of the cuts of meat, in icon pixels */
	const CHOP_PTS = [[8, 9], [17, 5], [25, 8], [28, 14], [26, 22], [19, 26.5], [11, 27], [5.5, 22], [4, 14]];
	const STEAK_TOP = [[5, 10], [23, 6.5], [28, 11], [27, 17], [8, 21.5], [3.5, 15.5]];
	const STEAK_SIDE = [[3.5, 15.5], [8, 21.5], [27, 17], [27, 23.5], [8.5, 28], [3.5, 21.5]];
	const BIRD_BODY = [[10, 6], [19, 4], [25, 8], [27.5, 15], [24, 21], [17, 24], [10, 21.5], [6.5, 14]];
	const HAUNCH_PTS = [[9, 9], [20, 7], [26, 12], [25, 21], [18, 26], [9, 24], [6, 16]];
	/** A cut of meat, raw or cooked. shape is 'chop', 'steak' (a slab, seen from above), 'bird'
	 *  (a whole chicken) or 'haunch'. A raw cut keeps its fat (fat: a polygon, fatC: its colour)
	 *  or its marbling (lines); a cooked one takes grill marks (grill). bone: a knob of bone
	 *  sticking out of the cut. */
	function meatIcon(o) {
		return art((P) => {
			const m = mat(o.b, { l: o.l, d: o.d, h: o.h, o: o.o });
			const marks = (on) => {
				for (const [x, y] of o.grill || []) { P.line(x, y, x + 4, y + 6, m.d, 1, on); P.line(x + 1, y, x + 5, y + 6, m.l, 0.7, on); }
				for (const [x, y] of o.lines || []) P.line(x, y, x + 4, y + 2, o.lineC || m.l, 0.8, on);
			};
			if (o.shape === 'steak') {
				// the cut surface on top, the seared side below it
				const top = P.poly(P.mask(), STEAK_TOP), side = P.poly(P.mask(), STEAK_SIDE);
				P.outline(P.add(P.add(P.mask(), top), side), m.o);
				P.fill(side, mixC(m.d, m.b, 0.35));
				P.tone(top, m, (x, y) => (y < 9.5 ? 2 : 3));
				marks(top);
				return;
			}
			if (o.shape === 'bird') {
				// two drumsticks under the body, the bones showing at their ends
				for (const s of [-1, 1]) {
					P.draw(P.poly(P.mask(), [[16 + s * 6, 18], [16 + s * 13, 21], [16 + s * 13.5, 25.5], [16 + s * 9, 27], [16 + s * 6, 23]]), m, { bw: 1.5, hb: 1, dw: 1.5 });
					P.draw(P.ellipse(P.mask(), 16 + s * 11.5, 27, 1.9, 1.9), M.bone, { bw: 1, hb: 1, dw: 1 });
				}
			}
			if (o.bone) P.draw(P.ellipse(P.mask(), o.bone[0], o.bone[1], 3.4, 3.4), M.bone);
			const meat = P.poly(P.mask(), o.shape === 'bird' ? BIRD_BODY : o.shape === 'haunch' ? HAUNCH_PTS : CHOP_PTS);
			P.draw(meat, m, { bw: 3.5, hb: 2, dw: 2.5 });
			if (o.fat) P.fill(P.cut(P.poly(P.mask(), o.fat), P.not(meat)), o.fatC);
			marks(meat);
		});
	}
	/** A fish, head to the left: body, tail, a fin on the back, an eye. */
	function fishIcon(o) {
		return art((P) => {
			const m = mat(o.b, { l: o.l, d: o.d, h: o.h, o: o.o });
			const back = P.add(P.poly(P.mask(), [[11, 10], [15, 3.5], [19.5, 10]]), P.poly(P.mask(), [[19, 16], [29, 8], [27, 16], [29, 24]]));
			P.draw(back, m, { bw: 1.5, hb: 0.5, dw: 1.5 });
			const body = P.ellipse(P.mask(), 13, 16, 10.5, 7);
			P.draw(body, m, { bw: 3, hb: 2, dw: 2.5 });
			// a pale belly, a dark back, the gill and the eye
			P.fill(P.cut(P.ellipse(P.mask(), 12, 21.5, 8, 3.6), P.not(body)), o.belly);
			if (o.back) P.fill(P.cut(P.ellipse(P.mask(), 12, 10, 8, 2.4), P.not(body)), o.back);
			P.line(9, 11, 8, 16, m.d, 1, body);
			P.line(8, 16, 10, 20, m.d, 1, body);
			P.box(5, 13, 7, 15, [22, 22, 28]);
			P.px(5, 13, [255, 255, 255]);
			for (const [x, y] of o.grill || []) P.line(x, y, x + 3, y + 5, m.d, 1, body);
		});
	}
	/** A carrot: the thin tip at the lower left, the crown with its leaves at the upper right. */
	function carrotIcon(m, leaves) {
		return art((P) => {
			if (leaves) P.draw(P.poly(P.mask(), [[15, 9.5], [12, 2], [18, 6.5], [21, 1], [23, 7], [28.5, 4.5], [24.5, 11], [19, 12.5]]), M.leaf);
			const root = P.poly(P.mask(), [[3, 29], [5.5, 30.5], [21.5, 14], [15.5, 8.5]]);
			P.draw(root, m);
			// the little crosswise grooves
			for (const [x, y] of [[10, 23], [14, 19], [18, 15]]) P.line(x, y, x + 2, y - 2, m.d, 1, root);
			if (m === M.gold) sparkles(P, [[9, 24]], [255, 252, 214]);
		});
	}
	function potatoIcon(m, spots, split) {
		return art((P) => {
			const p = P.poly(P.mask(), [[5, 12], [10, 6], [18, 4.5], [25, 7], [28.5, 14], [27, 22], [20, 27.5], [11, 27], [5, 21]]);
			P.draw(p, m, { bw: 3.5, hb: 2, dw: 3 });
			if (split) {
				// baked: split along a crack
				P.line(12, 10, 14, 14, m.h, 1, p); P.line(14, 14, 12.5, 18, m.h, 1, p); P.line(12.5, 18, 15, 21.5, m.h, 1, p);
				P.line(13, 10, 15, 14, m.d, 1, p); P.line(15, 14, 13.5, 18, m.d, 1, p); P.line(13.5, 18, 16, 21.5, m.d, 1, p);
			}
			for (const [x, y] of spots) { P.px(x, y, m.d); P.px(x + 1, y, m.d); }
		});
	}
	function beetrootIcon(P) {
		const m = mat([168, 36, 56], { l: [216, 76, 98], d: [112, 20, 38], h: [242, 132, 148], o: [56, 10, 20] });
		P.draw(P.poly(P.mask(), [[14, 13], [9, 3], [15.5, 8], [17, 1.5], [20, 8], [27, 3], [22.5, 13.5]]), M.leaf);
		P.draw(P.poly(P.mask(), [[14, 26.5], [18, 26.5], [16.8, 31]]), m, { bw: 1, hb: 0, dw: 1 });
		const root = P.ellipse(P.mask(), 16, 20, 9.5, 8.5);
		P.draw(root, m, { bw: 3, hb: 2, dw: 2.5 });
		// the rings
		P.line(9, 17, 22, 17, m.d, 0.5, root);
		P.line(11, 24, 21, 24, m.d, 0.5, root);
	}
	function melonIcon(P) {
		const flesh = mat([214, 52, 48], { l: [242, 94, 84], d: [166, 30, 34], h: [255, 156, 136], o: [90, 20, 24] });
		const rind = mat([74, 152, 50], { l: [128, 198, 86], d: [42, 106, 34], o: [18, 60, 16] });
		// a half-round slice, rind along the curve
		const outer = P.arc(P.mask(), 16, 8, 15.5, 0, 0, Math.PI);
		const inner = P.arc(P.mask(), 16, 8, 12.5, 0, 0, Math.PI);
		const all = P.add(P.rect(P.mask(), 1, 8, 31, 9), outer);
		P.outline(all, rind.o);
		P.fill(P.cut(P.add(P.mask(), outer), inner), rind.b);
		P.fill(P.cut(P.arc(P.mask(), 16, 8, 12.5, 0, 0, Math.PI), P.arc(P.mask(), 16, 8, 11.5, 0, 0, Math.PI)), [214, 238, 172]);
		P.fill(P.arc(P.mask(), 16, 8, 11.5, 0, 0, Math.PI), flesh.b);
		P.fill(P.cut(P.arc(P.mask(), 16, 8, 11.5, 0, 0, Math.PI), P.arc(P.mask(), 16, 8, 7.5, 0, 0, Math.PI)), flesh.l);
		for (const [x, y] of [[9, 13], [16, 17], [22, 13], [12, 16], [20, 17]]) { P.px(x, y, [34, 24, 22]); P.px(x, y + 1, [34, 24, 22]); P.px(x + 1, y, [34, 24, 22]); }
		P.hline(8, 2, 29, [196, 232, 150]);
	}
	function pieIcon(P) {
		// a pie seen from a little above: the crust round the side, the filling on top, cream in the middle
		const side = P.poly(P.mask(), [[3, 12], [29, 12], [28, 22], [23, 27.5], [9, 27.5], [4, 22]]);
		const top = P.ellipse(P.mask(), 16, 12, 13, 5);
		P.outline(P.add(P.add(P.mask(), side), top), M.crust.o);
		P.bevel(side, M.crust, { bw: 1.5, hb: 0.5, dw: 2.5 });
		for (let x = 6; x < 27; x += 3) P.vline(x, 23, 24, M.crust.d);          // the crimped edge
		P.fill(top, M.pie.b);
		P.fill(P.cut(P.arc(P.mask(), 16, 12, 13, 0, Math.PI, Math.PI * 2), P.not(top)), M.pie.l);
		P.fill(P.cut(P.ellipse(P.mask(), 16, 12, 10.5, 3.6), P.not(top)), M.pie.b);
		P.paint(P.ellipse(P.mask(), 16, 11.5, 3.4, 2.4), M.paper, [250, 250, 248]);
		P.px(15, 10, [255, 255, 255]);
	}
	function rottenIcon(P) {
		const m = mat([140, 104, 62], { l: [172, 140, 92], d: [92, 66, 38], h: [198, 170, 118], o: [48, 32, 14] });
		const flesh = P.poly(P.mask(), [[4, 11], [9, 6], [14, 8.5], [19, 4.5], [24, 7], [28.5, 10], [26.5, 15], [29, 20], [25, 23.5], [26.5, 28], [19, 26.5], [14, 28], [9, 25], [4.5, 26], [5.5, 19], [2.5, 15]]);
		P.draw(flesh, m);
		// mould, and holes eaten through it
		P.over(flesh, (x, y, t) => (t !== 1 && hz(x >> 1, y >> 1, 5) > 0.74) ? [104, 138, 58] : null);
		for (const [x, y] of [[11, 15], [12, 15], [11, 16], [20, 19], [21, 19], [14, 21], [15, 21], [23, 12]]) P.px(x, y, m.o);
	}
	function spiderEyeIcon(P) {
		const m = mat([192, 36, 50], { l: [234, 86, 98], d: [126, 16, 30], h: [255, 164, 164], o: [64, 8, 16], shine: 1 });
		const eye = P.ellipse(P.mask(), 16, 17, 10.5, 10);
		P.outline(eye, m.o);
		P.sphere(eye, m, { cx: 13, cy: 14, rx: 11, ry: 10.5 });
		P.box(15, 12, 17, 22, [34, 8, 16]);
		P.px(14, 13, [255, 210, 200]);
		P.px(12, 13, [255, 210, 200]);
	}
	function berriesIcon(P) {
		for (const [x, y] of [[10, 13], [22, 14], [16, 24]]) {
			P.draw(P.poly(P.mask(), [[x - 1, y - 5], [x - 4, y - 9], [x + 1, y - 7], [x + 4, y - 10], [x + 3, y - 5]]), M.leaf, { bw: 1, hb: 0.5, dw: 1 });
			const b = P.ellipse(P.mask(), x, y, 5.8, 5.8);
			P.outline(b, M.berry.o);
			P.sphere(b, M.berry, { cx: x - 2.2, cy: y - 2.4, rx: 6.2, ry: 6.2 });
		}
	}
	function seedsIcon(P) {
		for (const [x, y] of [[9, 10], [18, 8], [24, 14], [12, 17], [21, 20], [8, 24], [15, 26], [25, 25]]) {
			P.draw(P.ellipse(P.mask(), x, y, 2.6, 1.7), M.seed, { bw: 1, hb: 0.5, dw: 1 });
		}
	}
	function wheatIcon(P) {
		// three ears tied into a sheaf
		for (const [x, top] of [[9, 7], [16, 3], [23, 7]]) {
			P.draw(P.rect(P.mask(), x, 13, x + 2, 29), M.wheat, { bw: 1, hb: 0.5, dw: 1 });
			P.draw(P.poly(P.mask(), [[x - 2.5, 14], [x - 1.5, top + 4], [x + 1, top], [x + 3.5, top + 4], [x + 4.5, 14], [x + 1, 17]]), M.wheat);
			for (let y = top + 4; y < 14; y += 3) { P.px(x - 1, y, M.wheat.d); P.px(x + 2, y + 1, M.wheat.d); }
		}
		P.draw(P.rect(P.mask(), 6, 21, 27, 24.5), M.leather, { bw: 1, hb: 0.5, dw: 1 });
	}

	/* ---- blocks */
	/** Blocks shown as their flat tile (twice the size): plants, torches, ladders... */
	const FLAT_SHAPES = new Set(['cross', 'torch', 'ladder', 'liquid', 'none']);

	/** The atlas as pixels, read once (through a copy, so it does not matter what kind of
	 *  canvas or bitmap the atlas is). */
	let _atlasPixels = null;
	function atlasPixels() {
		if (!_atlasPixels) {
			const cv = document.createElement('canvas');
			cv.width = atlasCanvas.width; cv.height = atlasCanvas.height;
			const ctx = cv.getContext('2d');
			ctx.imageSmoothingEnabled = false;
			ctx.drawImage(atlasCanvas, 0, 0);
			_atlasPixels = ctx.getImageData(0, 0, cv.width, cv.height);
		}
		return _atlasPixels;
	}
	/** The boxes a block icon is built from, in block units, farthest first. Every box names the
	 *  tiles of its top, left and right face. A plain cube is top / side (front) / side. */
	function blockModel(b) {
		const t = b.tiles, side = t.side || t.all || t.top, top = t.top || t.all || side, front = b.frontTile ? (t.front || side) : null;
		const box = (o) => Object.assign({ x0: 0, y0: 0, z0: 0, x1: 1, y1: 1, z1: 1, top, left: front || side, right: side }, o);
		const u = 1 / 16;
		switch (b.shape) {
			case 'slab': return [box({ y1: 0.5 })];
			case 'stairs': return [box({ y1: 0.5 }), box({ y0: 0.5, z1: 0.5, left: side })];
			case 'trapdoor': return [box({ y1: 3 * u })];
			case 'bed': return [box({ y1: 9 * u })];
			case 'chest': return [box({ x0: u, z0: u, x1: 15 * u, y1: 14 * u, z1: 15 * u, left: t.front || side })];
			case 'lantern': return [box({ x0: 5 * u, z0: 5 * u, x1: 11 * u, y1: 9 * u, z1: 11 * u })];
			case 'cactus': return [box({ x0: u, z0: u, x1: 15 * u, z1: 15 * u })];
			case 'door': return [box({ z0: 6.5 * u, z1: 9.5 * u, left: t.bottom || side })];
			case 'pane': return [box({ x0: 7 * u, x1: 9 * u })];
			case 'bars': return [box({ x0: 6 * u, z0: 6 * u, x1: 10 * u, z1: 10 * u })];
			case 'flat': return [box({ x0: u, z0: u, x1: 15 * u, y1: u, z1: 15 * u })];
			case 'campfire': return [box({ x0: u, z0: u, x1: 15 * u, y1: 7 * u, z1: 15 * u, left: 'log_oak', right: 'log_oak' })];
			case 'fence': return [
				box({ x0: 7 * u, x1: 9 * u, z1: 6 * u, y0: 6 * u, y1: 9 * u }), box({ x0: 7 * u, x1: 9 * u, z1: 6 * u, y0: 12 * u, y1: 15 * u }),
				box({ z0: 7 * u, z1: 9 * u, x1: 6 * u, y0: 6 * u, y1: 9 * u }), box({ z0: 7 * u, z1: 9 * u, x1: 6 * u, y0: 12 * u, y1: 15 * u }),
				box({ x0: 6 * u, x1: 10 * u, z0: 6 * u, z1: 10 * u, left: side }),
				box({ x0: 7 * u, x1: 9 * u, z0: 10 * u, y0: 6 * u, y1: 9 * u }), box({ x0: 7 * u, x1: 9 * u, z0: 10 * u, y0: 12 * u, y1: 15 * u }),
				box({ z0: 7 * u, z1: 9 * u, x0: 10 * u, y0: 6 * u, y1: 9 * u }), box({ z0: 7 * u, z1: 9 * u, x0: 10 * u, y0: 12 * u, y1: 15 * u }),
			];
			case 'sign': return [
				box({ x0: 7 * u, x1: 9 * u, z0: 7 * u, z1: 9 * u, y1: 8 * u }),
				box({ y0: 8 * u, z0: 7 * u, z1: 9 * u }),
			];
		}
		return [box()];
	}

	/** Isometric block icon painted from the atlas tiles: the top, and the two faces toward the
	 *  viewer (x+ at the lower right, z+ at the lower left). Every pixel takes exactly one texel,
	 *  so the faces stay crisp; the top is lit, the left face is mid, the right face is shaded. */
	function isoIconPainter(boxes) {
		const P = mkIconPainter(1);
		const px = atlasPixels(), d = px.data, W = px.width;
		const tile = (name) => { const idx = TileIndex[name] || 0; return [(idx % ATLAS_TILES) * TILE, Math.floor(idx / ATLAS_TILES) * TILE]; };
		let lo = 99, hi = -99, xl = 99, xr = -99;
		for (const b of boxes) {
			b.tx = tile(b.top); b.lx = tile(b.left); b.rx = tile(b.right);
			b.ty = (1 - b.y1) * 16;
			b.ix = 1 / (b.x1 - b.x0); b.iy = 1 / (b.y1 - b.y0); b.iz = 1 / (b.z1 - b.z0);
			lo = Math.min(lo, (b.x0 + b.z0) * 8 + b.ty);
			hi = Math.max(hi, (b.x1 + b.z1) * 8 + (1 - b.y0) * 16);
			xl = Math.min(xl, (b.x0 - b.z1) * 16);
			xr = Math.max(xr, (b.x1 - b.z0) * 16);
		}
		// the model is centred in the canvas
		const ox = Math.round(-(xr + xl) / 2), oy = Math.round(16 - (hi + lo) / 2);
		const f = { t: null, u: 0, v: 0, k: 1 };
		const face = (X, Y, b) => {
			const s = (X - 16) / 16, t = (Y - b.ty) / 8;
			const x = (s + t) / 2, z = (t - s) / 2;
			if (x >= b.x0 && x < b.x1 && z >= b.z0 && z < b.z1) { f.t = b.tx; f.u = (x - b.x0) * b.ix; f.v = (z - b.z0) * b.iz; f.k = 1; return true; }
			const zr = b.x1 - s, yr = 1 - (Y - (b.x1 + zr) * 8) / 16;
			if (zr >= b.z0 && zr < b.z1 && yr >= b.y0 && yr < b.y1) { f.t = b.rx; f.u = (b.z1 - zr) * b.iz; f.v = 1 - (yr - b.y0) * b.iy; f.k = 0.6; return true; }
			const xf = b.z1 + s, yf = 1 - (Y - (xf + b.z1) * 8) / 16;
			if (xf >= b.x0 && xf < b.x1 && yf >= b.y0 && yf < b.y1) { f.t = b.lx; f.u = (xf - b.x0) * b.ix; f.v = 1 - (yf - b.y0) * b.iy; f.k = 0.8; return true; }
			return false;
		};
		const buf = P.buf;
		for (let py = 0; py < ICON; py++) for (let qx = 0; qx < ICON; qx++) {
			const X = qx + 0.5 + ox, Y = py + 0.5 + oy;
			for (let i = boxes.length - 1; i >= 0; i--) {
				if (!face(X, Y, boxes[i])) continue;
				const k = ((f.t[1] + Math.max(0, Math.min(TILE - 1, f.v * TILE | 0))) * W + f.t[0] + Math.max(0, Math.min(TILE - 1, f.u * TILE | 0))) * 4;
				if (d[k + 3] < 128) continue;          // a hole in a cutout tile: what is behind shows
				const j = (py * ICON + qx) * 4;
				buf[j] = d[k] * f.k; buf[j + 1] = d[k + 1] * f.k; buf[j + 2] = d[k + 2] * f.k; buf[j + 3] = 255;
				break;
			}
		}
		return P;
	}
	/** A flat block (plant, torch, ladder) as its tile, stretched over the icon. */
	function flatIconPainter(b) {
		const P = mkIconPainter(1);
		const px = atlasPixels(), d = px.data;
		const name = b.tiles.side || b.tiles.all || b.tiles.top;
		const idx = TileIndex[name] || 0;
		const tx = (idx % ATLAS_TILES) * TILE, ty = Math.floor(idx / ATLAS_TILES) * TILE;
		for (let y = 0; y < ICON; y++) for (let x = 0; x < ICON; x++) {
			const k = ((ty + Math.min(TILE - 1, (y * TILE / ICON) | 0)) * px.width + tx + Math.min(TILE - 1, (x * TILE / ICON) | 0)) * 4;
			if (d[k + 3] >= 128) P.px(x, y, [d[k], d[k + 1], d[k + 2]]);
		}
		return P;
	}
	/** Isometric block icon drawn from atlas tiles. */
	function blockIconCanvas(blockName) {
		const bdef = B.map[blockName];
		if (!bdef) return iconToCanvas(null);
		return iconToCanvas(FLAT_SHAPES.has(bdef.shape) ? flatIconPainter(bdef) : isoIconPainter(blockModel(bdef)));
	}
	/** The canvas of one item's icon: its own painter function, its painter, or nothing. */
	function paint(itemId, def) {
		if (def.iconFn) return def.iconFn();
		if (!def.icon) return iconToCanvas(null);
		const seed = iconSeed(itemId);
		const P = mkIconPainter(seed);
		return iconToCanvas((def.icon(P, mulberry32(seed ^ 0x51D5)), P));
	}
	return {
		M, mat, paint, block: blockIconCanvas, tool: toolIcon, armor: armorIcon, art,
		ball: ballIcon, bucket: bucketIcon, lump: lumpIcon, bar: barIcon, nugget: nuggetIcon, gem: gemIcon, chunks: chunksIcon, pile: pileIcon,
		hide: hideIcon, bowl: bowlIcon, meat: meatIcon, fish: fishIcon, carrot: carrotIcon, potato: potatoIcon, apple: appleIcon,
		sugar: sugarIcon, inkSac: inkSacIcon, shears: shearsIcon, flintSteel: flintSteelIcon, fishingRod: fishingRodIcon, bow: bowIcon, crossbow: crossbowIcon,
		arrow: arrowIcon, shield: shieldIcon, stick: stickIcon, emerald: emeraldIcon, feather: featherIcon, string: stringIcon, bone: boneIcon, boneMeal: boneMealIcon,
		paper: paperIcon, book: bookIcon, nameTag: nameTagIcon, lead: leadIcon, compass: compassIcon, clock: clockIcon, pearl: pearlIcon, eye: eyeIcon,
		wheat: wheatIcon, bread: breadIcon, cookie: cookieIcon, beetroot: beetrootIcon, melon: melonIcon, pie: pieIcon, rotten: rottenIcon, spiderEye: spiderEyeIcon,
		berries: berriesIcon, seeds: seedsIcon,
	};
})();

/* ------------------------------------------------------------------ tools */
const TOOL_TIERS = {
	wood: { tier: 0, speed: 2, dur: 59, dmg: 0, fuel: 10 },
	stone: { tier: 1, speed: 4, dur: 131, dmg: 1, fuel: 0 },
	iron: { tier: 2, speed: 6, dur: 250, dmg: 2, fuel: 0 },
	gold: { tier: 0, speed: 12, dur: 32, dmg: 0, fuel: 0 },
	diamond: { tier: 3, speed: 8, dur: 1561, dmg: 3, fuel: 0 },
};
const TOOL_KINDS = { pickaxe: [2, 1, 4, 12, 2, 5, 6, 3, 4], axe: [3, 4, 5, 13, 3, 6, 7, 4, 5], shovel: [1, 2, 3, 4, 1, 2, 5, 4, 5], sword: [4, 5, 6, 4, 7, 2, 3, 4, 5], hoe: [1, 1, 2, 1, 3, 1, 2, 3, 4] };
// order: wood, stone, iron, gold, diamond damage per kind
const TOOL_DMG = {
	pickaxe: { wood: 2, stone: 3, iron: 4, gold: 2, diamond: 5 },
	axe: { wood: 7, stone: 9, iron: 9, gold: 7, diamond: 9 },
	shovel: { wood: 2, stone: 3, iron: 4, gold: 2, diamond: 5 },
	sword: { wood: 4, stone: 5, iron: 6, gold: 4, diamond: 7 },
	hoe: { wood: 1, stone: 1, iron: 1, gold: 1, diamond: 1 },
};
for (const kind of ['pickaxe', 'axe', 'shovel', 'sword', 'hoe']) {
	for (const tier of Object.keys(TOOL_TIERS)) {
		const t = TOOL_TIERS[tier];
		const label = cap(tier) + ' ' + cap(kind);
		regItem({
			name: tier + '_' + kind, label, stack: 1, category: 'tools',
			tool: { kind, tier: t.tier, speed: t.speed, damage: TOOL_DMG[kind][tier] },
			maxDur: t.dur, fuel: t.fuel, icon: ItemIcons.tool(kind, tier),
		});
	}
}
regItem({ name: 'shears', label: 'Shears', stack: 1, category: 'tools', tool: { kind: 'shears', tier: 0, speed: 5, damage: 1 }, maxDur: 238, icon: ItemIcons.art(ItemIcons.shears)});
regItem({ name: 'flint_and_steel', label: 'Flint and Steel', stack: 1, category: 'tools', maxDur: 64, icon: ItemIcons.art(ItemIcons.flintSteel)});
regItem({ name: 'fishing_rod', label: 'Fishing Rod', stack: 1, category: 'tools', maxDur: 64, icon: ItemIcons.art(ItemIcons.fishingRod)});
regItem({ name: 'bow', label: 'Bow', stack: 1, category: 'combat', maxDur: 384, icon: ItemIcons.art(ItemIcons.bow)});
regItem({ name: 'crossbow', label: 'Crossbow', stack: 1, category: 'combat', maxDur: 465, icon: ItemIcons.art(ItemIcons.crossbow)});
regItem({ name: 'arrow', label: 'Arrow', stack: 64, category: 'combat', icon: ItemIcons.art(ItemIcons.arrow)});
regItem({ name: 'shield', label: 'Shield', stack: 1, category: 'combat', maxDur: 336, icon: ItemIcons.art(ItemIcons.shield)});
regItem({ name: 'snowball', label: 'Snowball', stack: 16, category: 'combat', icon: ItemIcons.ball(ItemIcons.M.snow, 10, 10, 16)});
regItem({ name: 'egg', label: 'Egg', stack: 16, category: 'misc', icon: ItemIcons.ball(ItemIcons.M.shell, 8.5, 11, 17)});
regItem({ name: 'bucket', label: 'Bucket', stack: 1, category: 'tools', icon: ItemIcons.bucket(null)});
regItem({ name: 'water_bucket', label: 'Water Bucket', stack: 1, category: 'tools', icon: ItemIcons.bucket(ItemIcons.M.water)});
regItem({ name: 'lava_bucket', label: 'Lava Bucket', stack: 1, category: 'tools', fuel: 800, icon: ItemIcons.bucket(ItemIcons.M.lava)});
regItem({ name: 'milk_bucket', label: 'Milk Bucket', stack: 1, category: 'food', icon: ItemIcons.bucket(ItemIcons.M.milk), drink_milk: true });

/* ------------------------------------------------------------------ armor */
const ARMOR_TIERS = {
	leather: { col: [150, 90, 55], points: [1, 3, 2, 1], dur: 56, label: 'Leather' },
	chain: { col: [180, 180, 190], points: [2, 5, 4, 1], dur: 166, label: 'Chainmail' },
	iron: { col: [216, 216, 220], points: [2, 6, 5, 2], dur: 241, label: 'Iron' },
	gold: { col: [250, 226, 90], points: [2, 5, 3, 1], dur: 113, label: 'Golden' },
	diamond: { col: [98, 231, 234], points: [3, 8, 6, 3], dur: 529, label: 'Diamond' },
};
const ARMOR_SLOTS = ['helmet', 'chestplate', 'leggings', 'boots'];
for (const tier of Object.keys(ARMOR_TIERS)) {
	const a = ARMOR_TIERS[tier];
	for (let s = 0; s < 4; s++) {
		regItem({
			name: tier + '_' + ARMOR_SLOTS[s], label: a.label + ' ' + cap(ARMOR_SLOTS[s]), stack: 1, category: 'combat',
			armor: { slot: s, points: a.points[s] }, maxDur: a.dur - s * 10, icon: ItemIcons.armor(s, tier),
		});
	}
}

/* ------------------------------------------------------------------ materials */
regItem({ name: 'stick', label: 'Stick', fuel: 5, icon: ItemIcons.art(ItemIcons.stick)});
regItem({ name: 'coal', label: 'Coal', fuel: 80, icon: ItemIcons.lump(ItemIcons.M.coal, [[5, 15], [9, 7], [17, 4], [25, 8], [28, 17], [24, 25], [14, 28], [6, 23]], [[9, 7], [17, 4], [16, 13], [11, 16]], [[16, 13], [25, 8], [28, 17], [23, 24], [15, 22]])});
regItem({ name: 'charcoal', label: 'Charcoal', fuel: 80, icon: ItemIcons.lump(ItemIcons.M.charcoal, [[4, 19], [7, 9], [14, 5], [23, 6], [28, 13], [27, 23], [19, 28], [9, 27]], [[7, 9], [14, 5], [15, 14], [9, 17]], [[15, 14], [23, 6], [28, 13], [23, 21]])});
regItem({ name: 'iron_ingot', label: 'Iron Ingot', icon: ItemIcons.bar(ItemIcons.M.iron)});
regItem({ name: 'gold_ingot', label: 'Gold Ingot', icon: ItemIcons.bar(ItemIcons.M.gold)});
regItem({ name: 'copper_ingot', label: 'Copper Ingot', icon: ItemIcons.bar(ItemIcons.M.copper)});
regItem({ name: 'iron_nugget', label: 'Iron Nugget', icon: ItemIcons.nugget(ItemIcons.M.iron)});
regItem({ name: 'gold_nugget', label: 'Gold Nugget', icon: ItemIcons.nugget(ItemIcons.M.gold)});
regItem({ name: 'diamond', label: 'Diamond', icon: ItemIcons.gem(ItemIcons.M.diamond, 12, 7, 5, 13, 28)});
regItem({ name: 'emerald', label: 'Emerald', icon: ItemIcons.art(ItemIcons.emerald)});
regItem({ name: 'lapis', label: 'Lapis Lazuli', icon: ItemIcons.chunks(ItemIcons.M.lapis, 3, 5, 5)});
regItem({ name: 'redstone', label: 'Redstone Dust', icon: ItemIcons.pile(ItemIcons.M.redstone, 3, 7)});
regItem({ name: 'flint', label: 'Flint', icon: ItemIcons.lump(ItemIcons.M.flint, [[7, 5], [22, 7], [28, 17], [20, 28], [6, 24], [3, 14]], [[7, 5], [22, 7], [15, 16]], [[15, 16], [28, 17], [20, 28]])});
regItem({ name: 'clay_ball', label: 'Clay Ball', icon: ItemIcons.ball(ItemIcons.M.clay, 10, 10, 16)});
regItem({ name: 'brick', label: 'Brick', icon: ItemIcons.bar(ItemIcons.M.brick, true)});
regItem({ name: 'leather', label: 'Leather', icon: ItemIcons.hide(ItemIcons.M.leather, false)});
regItem({ name: 'rabbit_hide', label: 'Rabbit Hide', icon: ItemIcons.hide(ItemIcons.M.hide, true)});
regItem({ name: 'feather', label: 'Feather', icon: ItemIcons.art(ItemIcons.feather)});
regItem({ name: 'string', label: 'String', icon: ItemIcons.string});
regItem({ name: 'bone', label: 'Bone', icon: ItemIcons.art(ItemIcons.bone)});
regItem({ name: 'bone_meal', label: 'Bone Meal', icon: ItemIcons.boneMeal});
regItem({ name: 'gunpowder', label: 'Gunpowder', icon: ItemIcons.chunks(ItemIcons.M.gunpowder, 6, 4, 2.6)});
regItem({ name: 'slimeball', label: 'Slimeball', icon: ItemIcons.ball(ItemIcons.M.slime, 10.5, 9.5, 17)});
regItem({ name: 'ink_sac', label: 'Ink Sac', icon: ItemIcons.art(ItemIcons.inkSac)});
regItem({ name: 'sugar', label: 'Sugar', icon: ItemIcons.sugar});
regItem({ name: 'paper', label: 'Paper', icon: ItemIcons.art(ItemIcons.paper)});
regItem({ name: 'book', label: 'Book', icon: ItemIcons.art(ItemIcons.book)});
regItem({ name: 'bowl', label: 'Bowl', icon: ItemIcons.bowl(null)});
regItem({ name: 'name_tag', label: 'Name Tag', icon: ItemIcons.art(ItemIcons.nameTag)});
regItem({ name: 'lead', label: 'Lead', icon: ItemIcons.art(ItemIcons.lead)});
// these two always had recipes, but were never registered as items (so they crafted into blank icons)
regItem({ name: 'compass', label: 'Compass', category: 'tools', stack: 1, icon: ItemIcons.compass});
regItem({ name: 'clock', label: 'Clock', category: 'tools', stack: 1, icon: ItemIcons.clock});
regItem({ name: 'ender_pearl', label: 'Ender Pearl', category: 'misc', icon: ItemIcons.art(ItemIcons.pearl), throw: 'pearl' });
// thrown like a pearl, but it flies toward the nearest stronghold instead of where you look
regItem({ name: 'eye_of_ender', label: 'Eye of Ender', category: 'misc', stack: 16, icon: ItemIcons.art(ItemIcons.eye)});

/* dyes (16 colors, wool palette colors) */
for (let i = 0; i < 16; i++) {
	regItem({ name: 'dye_' + WOOL_COLORS[i], label: cap(WOOL_COLORS[i]) + ' Dye', icon: ItemIcons.pile(ItemIcons.mat(WOOL_PALETTE[i]), 40 + i, 3)});
}

/* ------------------------------------------------------------------ farming & food */
regItem({ name: 'seeds', label: 'Wheat Seeds', category: 'food', plant: 'wheat_0', icon: ItemIcons.seeds});
regItem({ name: 'wheat', label: 'Wheat', category: 'food', icon: ItemIcons.art(ItemIcons.wheat)});
regItem({ name: 'apple', label: 'Apple', category: 'food', food: { hunger: 4, sat: 2.4 }, icon: ItemIcons.apple(false)});
regItem({ name: 'golden_apple', label: 'Golden Apple', category: 'food', food: { hunger: 4, sat: 9.6, effect: 'regen' }, icon: ItemIcons.apple(true)});
regItem({ name: 'bread', label: 'Bread', category: 'food', food: { hunger: 5, sat: 6 }, icon: ItemIcons.art(ItemIcons.bread)});
regItem({ name: 'cookie', label: 'Cookie', category: 'food', food: { hunger: 2, sat: 0.4 }, icon: ItemIcons.art(ItemIcons.cookie)});
regItem({ name: 'porkchop', label: 'Raw Porkchop', category: 'food', food: { hunger: 3, sat: 1.8 }, icon: ItemIcons.meat({ shape: 'chop', b: [238, 136, 136], l: [250, 176, 172], d: [202, 94, 100], h: [255, 214, 208], o: [110, 40, 48], lines: [[9, 11], [14, 16], [19, 20]], lineC: [252, 206, 200] })});
regItem({ name: 'cooked_porkchop', label: 'Cooked Porkchop', category: 'food', food: { hunger: 8, sat: 12.8 }, icon: ItemIcons.meat({ shape: 'chop', b: [184, 116, 66], l: [218, 158, 98], d: [128, 76, 38], h: [240, 192, 134], o: [66, 36, 14], grill: [[10, 9], [15, 13], [19, 18]] })});
regItem({ name: 'beef', label: 'Raw Beef', category: 'food', food: { hunger: 3, sat: 1.8 }, icon: ItemIcons.meat({ shape: 'steak', b: [206, 62, 56], l: [236, 104, 92], d: [154, 30, 30], h: [250, 150, 130], o: [84, 16, 16], lines: [[8, 12], [14, 14], [19, 11], [21, 15]], lineC: [246, 214, 196] })});
regItem({ name: 'steak', label: 'Steak', category: 'food', food: { hunger: 8, sat: 12.8 }, icon: ItemIcons.meat({ shape: 'steak', b: [142, 88, 56], l: [184, 126, 82], d: [98, 56, 32], h: [214, 164, 112], o: [52, 28, 12], grill: [[9, 10], [15, 12], [21, 14]] })});
regItem({ name: 'mutton', label: 'Raw Mutton', category: 'food', food: { hunger: 2, sat: 1.2 }, icon: ItemIcons.meat({ shape: 'chop', b: [198, 72, 74], l: [234, 120, 116], d: [148, 34, 40], h: [252, 168, 156], o: [86, 22, 26], bone: [26, 7], fat: [[0, 0], [13, 0], [27, 6], [21, 11], [11, 9], [0, 13]], fatC: [246, 226, 214] })});
regItem({ name: 'cooked_mutton', label: 'Cooked Mutton', category: 'food', food: { hunger: 6, sat: 9.6 }, icon: ItemIcons.meat({ shape: 'chop', b: [152, 96, 58], l: [192, 136, 86], d: [102, 58, 30], h: [220, 170, 116], o: [54, 28, 10], bone: [26, 7], grill: [[10, 12], [15, 16], [19, 20]] })});
regItem({ name: 'chicken_raw', label: 'Raw Chicken', category: 'food', food: { hunger: 2, sat: 1.2, effect: 'poison030' }, icon: ItemIcons.meat({ shape: 'bird', b: [240, 196, 184], l: [250, 224, 214], d: [204, 146, 138], h: [255, 240, 232], o: [112, 64, 58], lines: [[11, 12], [16, 16]] })});
regItem({ name: 'cooked_chicken', label: 'Cooked Chicken', category: 'food', food: { hunger: 6, sat: 7.2 }, icon: ItemIcons.meat({ shape: 'bird', b: [210, 146, 62], l: [240, 184, 104], d: [152, 94, 30], h: [252, 216, 150], o: [86, 48, 10], lines: [[11, 12], [16, 16]], lineC: [252, 216, 150] })});
regItem({ name: 'rabbit_raw', label: 'Raw Rabbit', category: 'food', food: { hunger: 2, sat: 1.2 }, icon: ItemIcons.meat({ shape: 'haunch', b: [186, 60, 66], l: [222, 104, 104], d: [134, 28, 38], h: [244, 150, 142], o: [78, 18, 24], lines: [[12, 12], [16, 17]], lineC: [240, 176, 164] })});
regItem({ name: 'cooked_rabbit', label: 'Cooked Rabbit', category: 'food', food: { hunger: 6, sat: 9.6 }, icon: ItemIcons.meat({ shape: 'haunch', b: [160, 104, 62], l: [200, 144, 92], d: [108, 62, 30], h: [228, 178, 122], o: [56, 30, 10], bone: [24, 8], grill: [[12, 13], [16, 17]] })});
regItem({ name: 'fish', label: 'Raw Fish', category: 'food', food: { hunger: 2, sat: 1.2 }, icon: ItemIcons.fish({ b: [166, 176, 188], l: [208, 216, 226], d: [110, 120, 136], h: [240, 246, 252], o: [44, 50, 62], belly: [216, 222, 230], back: [112, 124, 146] })});
regItem({ name: 'cooked_fish', label: 'Cooked Fish', category: 'food', food: { hunger: 5, sat: 6 }, icon: ItemIcons.fish({ b: [196, 142, 76], l: [230, 184, 118], d: [138, 90, 42], h: [246, 212, 156], o: [70, 42, 12], belly: [234, 198, 142], grill: [[12, 12], [16, 17]] })});
regItem({ name: 'salmon', label: 'Raw Salmon', category: 'food', food: { hunger: 2, sat: 1.2 }, icon: ItemIcons.fish({ b: [232, 124, 96], l: [250, 164, 132], d: [186, 80, 62], h: [255, 204, 176], o: [104, 36, 22], belly: [250, 198, 172], back: [196, 84, 70] })});
regItem({ name: 'cooked_salmon', label: 'Cooked Salmon', category: 'food', food: { hunger: 6, sat: 9.6 }, icon: ItemIcons.fish({ b: [214, 150, 110], l: [240, 190, 150], d: [158, 100, 70], h: [250, 220, 186], o: [84, 48, 26], belly: [246, 206, 170], grill: [[12, 12], [16, 17]] })});
regItem({ name: 'carrot', label: 'Carrot', category: 'food', food: { hunger: 3, sat: 3.6 }, icon: ItemIcons.carrot(ItemIcons.M.carrot, true)});
regItem({ name: 'golden_carrot', label: 'Golden Carrot', category: 'food', food: { hunger: 6, sat: 14.4 }, icon: ItemIcons.carrot(ItemIcons.M.gold, false)});
regItem({ name: 'potato', label: 'Potato', category: 'food', food: { hunger: 1, sat: 0.6 }, icon: ItemIcons.potato(ItemIcons.mat([204, 172, 112], { l: [230, 202, 148], d: [150, 118, 70], h: [244, 222, 172], o: [74, 52, 26] }), [[10, 12], [20, 10], [23, 19], [12, 21]], false)});
regItem({ name: 'baked_potato', label: 'Baked Potato', category: 'food', food: { hunger: 5, sat: 6 }, icon: ItemIcons.potato(ItemIcons.mat([168, 120, 66], { l: [206, 160, 100], d: [114, 76, 38], h: [232, 192, 134], o: [60, 38, 14] }), [], true)});
regItem({ name: 'poisonous_potato', label: 'Poisonous Potato', category: 'food', food: { hunger: 2, sat: 1.2, effect: 'poison' }, icon: ItemIcons.potato(ItemIcons.mat([176, 170, 88], { l: [210, 206, 128], d: [126, 122, 54], h: [232, 228, 160], o: [64, 62, 24] }), [[10, 12], [20, 10], [23, 19], [12, 21]], false)});
regItem({ name: 'beetroot', label: 'Beetroot', category: 'food', food: { hunger: 1, sat: 1.2 }, icon: ItemIcons.art(ItemIcons.beetroot)});
regItem({ name: 'beetroot_soup', label: 'Beetroot Soup', category: 'food', stack: 1, food: { hunger: 6, sat: 7.2, consume_to: 'bowl' }, icon: ItemIcons.bowl(ItemIcons.M.stewBeet, { c: [236, 150, 160], pts: [[11, 15], [17, 16], [21, 14], [14, 17], [8, 16]] })});
regItem({ name: 'mushroom_stew', label: 'Mushroom Stew', category: 'food', stack: 1, food: { hunger: 6, sat: 7.2, consume_to: 'bowl' }, icon: ItemIcons.bowl(ItemIcons.M.stewMush, { rings: [[11, 16], [19, 15], [15, 17]] })});
regItem({ name: 'melon_slice', label: 'Melon Slice', category: 'food', food: { hunger: 2, sat: 1.2 }, icon: ItemIcons.art(ItemIcons.melon)});
regItem({ name: 'pumpkin_pie', label: 'Pumpkin Pie', category: 'food', food: { hunger: 8, sat: 4.8 }, icon: ItemIcons.art(ItemIcons.pie)});
regItem({ name: 'rotten_flesh', label: 'Rotten Flesh', category: 'food', food: { hunger: 4, sat: 0.8, effect: 'hunger' }, icon: ItemIcons.art(ItemIcons.rotten)});
regItem({ name: 'spider_eye', label: 'Spider Eye', category: 'food', food: { hunger: 2, sat: 3.2, effect: 'poison' }, icon: ItemIcons.art(ItemIcons.spiderEye)});
regItem({ name: 'sweet_berries', label: 'Sweet Berries', category: 'food', food: { hunger: 2, sat: 0.4 }, icon: ItemIcons.berries});

/* ------------------------------------------------------------------ wool item (places white wool) */
regItem({ name: 'wool', label: 'Wool', place: 'wool_white', category: 'blocks', iconFn: () => ItemIcons.block('wool_white')});

/* ------------------------------------------------------------------ block items (auto) */
const NO_ITEM = new Set(['air', 'water', 'lava', 'end_portal', 'door_top', 'bed_foot', 'furnace_lit', 'smoker_lit', 'blast_furnace_lit', 'wheat_0', 'wheat_1', 'wheat_2', 'wheat_3', 'tall_grass', 'farmland', 'spawner']);

/** Isometric block icon drawn from atlas tiles. */
function blockIconCanvas(blockName) {
	const bdef = B.map[blockName];
	const flatShapes = new Set(['cross', 'torch', 'ladder', 'liquid', 'sign', 'none']);
	if (!bdef || flatShapes.has(bdef.shape)) {
		// flat icon = the side tile
		const tileName = bdef ? (bdef.tiles.side || bdef.tiles.all || bdef.tiles.top) : null;
		const idx = tileName ? (TileIndex[tileName] || 0) : 0;
		const cv = document.createElement('canvas');
		cv.width = TILE; cv.height = TILE;
		const ctx = cv.getContext('2d');
		ctx.imageSmoothingEnabled = false;
		ctx.drawImage(atlasCanvas, (idx % ATLAS_TILES) * TILE, Math.floor(idx / ATLAS_TILES) * TILE, TILE, TILE, 0, 0, TILE, TILE);
		return cv;
	}
	const tileUVs = (which) => {
		const t = bdef.tiles[which] || bdef.tiles.all || bdef.tiles.side || bdef.tiles.top;
		const idx = TileIndex[t] || 0;
		return [(idx % ATLAS_TILES) * TILE, Math.floor(idx / ATLAS_TILES) * TILE];
	};
	const cv = document.createElement('canvas');
	cv.width = TILE; cv.height = TILE;
	const ctx = cv.getContext('2d');
	ctx.imageSmoothingEnabled = false;
	const drawFace = (tileXY, m, dark) => {
		ctx.save();
		ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
		ctx.drawImage(atlasCanvas, tileXY[0], tileXY[1], TILE, TILE, 0, 0, 1, 1);
		if (dark > 0) { ctx.fillStyle = 'rgba(0,0,0,' + dark + ')'; ctx.fillRect(0, 0, 1, 1); }
		ctx.restore();
	};
	// isometric cube in 16x16 pixels: top rhombus, left face, right face.
	// the unit square (drawImage dest 0,0,1,1) maps through these matrices
	// into the face parallelograms in canvas-pixel units.
	drawFace(tileUVs('top'), [7.5, 3.75, -7.5, 3.75, 8, 0.5], 0);
	drawFace(tileUVs('side'), [7.5, 3.75, 0, 8, 0.5, 4.25], 0.22);
	drawFace(tileUVs('side'), [7.5, -3.75, 0, 8, 8, 8], 0.38);
	return cv;
}

/** Register an item for every placeable block. */
function registerBlockItems() {
	for (const bdef of B.list) {
		if (!bdef || bdef.id === 0) continue;
		if (NO_ITEM.has(bdef.name)) continue;
		if (I.map[bdef.name]) { I.map[bdef.name].place = bdef.name; continue; }
		regItem({
			name: bdef.name, label: bdef.label, place: bdef.name, category: 'blocks',
			stack: bdef.stack, fuel: bdef.mat === 'wood' ? 15 : 0,
			iconFn: () => ItemIcons.block(bdef.name),
		});
	}
	// fuel refinements
	if (I.map.planks) I.map.planks.fuel = 15;
	if (I.map.log_oak) I.map.log_oak.fuel = 15;
	if (I.map.log_pine) I.map.log_pine.fuel = 15;
	if (I.map.bookshelf) I.map.bookshelf.fuel = 15;
	if (I.map.coal_block) I.map.coal_block.fuel = 800;
	if (I.map.sapling_oak) I.map.sapling_oak.fuel = 5;
	if (I.map.sapling_pine) I.map.sapling_pine.fuel = 5;
	if (I.map.slabs) {}
	if (I.map.slab_wood) I.map.slab_wood.fuel = 7.5;
}

/** Get the icon canvas for an item (cached). */
const _iconCanvasCache = {};
function itemIconCanvas(itemId) {
	if (!_iconCanvasCache[itemId]) {
		const def = I.map[itemId];
		if (!def) return null;
		_iconCanvasCache[itemId] = ItemIcons.paint(itemId, def);
	}
	return _iconCanvasCache[itemId];
}
const _iconURLCache = {};
function itemIconURL(itemId) {
	if (!_iconURLCache[itemId]) {
		const cv = itemIconCanvas(itemId);
		_iconURLCache[itemId] = cv ? cv.toDataURL() : null;
	}
	return _iconURLCache[itemId];
}
const _iconTexCache = {};
function itemIconTexture(itemId) {
	if (!_iconTexCache[itemId]) {
		const cv = itemIconCanvas(itemId);
		if (!cv) return null;
		const t = new THREE.CanvasTexture(cv);
		t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter; t.generateMipmaps = false;
		_iconTexCache[itemId] = t;
	}
	return _iconTexCache[itemId];
}

/* item queries */
function itemStackMax(id) { const d = I.map[id]; return d ? d.stack : 64; }
function itemLabel(id) { const d = I.map[id]; return d ? d.label : id; }
function isBlockItem(id) { const d = I.map[id]; return !!(d && d.place); }
function toolOf(id) { const d = I.map[id]; return d ? d.tool || null : null; }
function fuelOf(id) { const d = I.map[id]; return d ? (d.fuel || 0) : 0; }
