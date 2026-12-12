/* Particles, explosions, weather visuals: rain, snow, splashes. */
'use strict';

/* ------------------------------------------------------------------ particle sprites */
const SPRITE = { blob: 0, flame: 1, spark: 2, heart: 3, chip: 4, glint: 5 };

/** Six white sprites on one canvas (a 3 by 2 grid); every particle is tinted per instance.
	blob  soft and round: smoke and dust
	flame a tongue, round below and pointed on top
	spark a hot point with a short glow round it
	heart the classic seven-by-six pixel heart
	chip  a crisp square: debris of a broken block
	glint a four-pointed star: critical hits, magic */
function paintParticleAtlas() {
	if (paintParticleAtlas.tex) return paintParticleAtlas.tex;
	const S = 64, cv = document.createElement('canvas');
	cv.width = S * 3; cv.height = S * 2;
	const ctx = cv.getContext('2d');
	const at = (i) => [(i % 3) * S, ((i / 3) | 0) * S];
	const radial = (i, stops) => {
		const [ox, oy] = at(i), g = ctx.createRadialGradient(ox + 32, oy + 32, 0, ox + 32, oy + 32, 32);
		for (const [p, a] of stops) g.addColorStop(p, `rgba(255,255,255,${a})`);
		ctx.fillStyle = g;
		ctx.fillRect(ox, oy, S, S);
	};
	radial(SPRITE.blob, [[0, 1], [0.3, 0.78], [0.62, 0.3], [1, 0]]);
	radial(SPRITE.spark, [[0, 1], [0.1, 1], [0.26, 0.42], [0.5, 0.08], [1, 0]]);
	(() => {   // the flame
		const [ox, oy] = at(SPRITE.flame);
		ctx.save();
		ctx.translate(ox + 32, oy + 32);
		ctx.beginPath();
		ctx.moveTo(0, -30);
		ctx.bezierCurveTo(14, -12, 22, -2, 22, 10);
		ctx.arc(0, 10, 22, 0, Math.PI, false);
		ctx.bezierCurveTo(-22, -2, -14, -12, 0, -30);
		ctx.closePath();
		ctx.clip();
		const g = ctx.createRadialGradient(0, 22, 0, 0, 14, 36);
		g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.5, 'rgba(255,255,255,0.72)'); g.addColorStop(1, 'rgba(255,255,255,0)');
		ctx.fillStyle = g;
		ctx.fillRect(-32, -32, 64, 64);
		ctx.restore();
	})();
	(() => {   // the heart
		const [ox, oy] = at(SPRITE.heart), u = 8;
		ctx.fillStyle = '#fff';
		['.XX.XX.', 'XXXXXXX', 'XXXXXXX', '.XXXXX.', '..XXX..', '...X...'].forEach((row, j) => {
			for (let i = 0; i < 7; i++) if (row[i] === 'X') ctx.fillRect(ox + 4 + i * u, oy + 10 + j * u, u, u);
		});
	})();
	ctx.fillStyle = '#fff';
	ctx.fillRect(at(SPRITE.chip)[0] + 2, at(SPRITE.chip)[1] + 2, S - 4, S - 4);
	(() => {   // the glint
		const [ox, oy] = at(SPRITE.glint);
		radial(SPRITE.glint, [[0, 0.5], [0.4, 0.12], [1, 0]]);
		ctx.save();
		ctx.translate(ox + 32, oy + 32);
		ctx.fillStyle = '#fff';
		ctx.beginPath();
		ctx.moveTo(0, -30); ctx.lineTo(6, -6); ctx.lineTo(30, 0); ctx.lineTo(6, 6); ctx.lineTo(0, 30); ctx.lineTo(-6, 6); ctx.lineTo(-30, 0); ctx.lineTo(-6, -6);
		ctx.closePath();
		ctx.fill();
		ctx.restore();
	})();
	const t = new THREE.CanvasTexture(cv);
	t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter; t.generateMipmaps = false;
	paintParticleAtlas.tex = t;
	return t;
}

/* What a particle of each kind is like: its sprite; whether it adds light (glow) or covers
what is behind it; gravity (blocks a second a second: negative, it rises) and drag; size at
the start and the end of its life, in blocks; how long it lives; its alpha; and the colour it
ends in. A caller's opts override any of it. */
const PART_KINDS = {
	chip: { spr: SPRITE.chip, glow: false, grav: 22, drag: 0.4, rest: true, s0: 0.075, s1: 0.075, life: 1.0, a0: 1.0, spin: 6 },
	puff: { spr: SPRITE.blob, glow: false, grav: 16, drag: 1.5, s0: 0.1, s1: 0.5, life: 0.8, a0: 0.5 },
	smoke: { spr: SPRITE.blob, glow: false, grav: -1.4, drag: 1.2, s0: 0.16, s1: 0.8, life: 1.9, a0: 0.5, end: [0.55, 0.55, 0.58] },
	flame: { spr: SPRITE.flame, glow: true, grav: -2.2, drag: 1.4, s0: 0.2, s1: 0.05, life: 0.5, a0: 0.9, end: [0.9, 0.18, 0.03] },
	spark: { spr: SPRITE.spark, glow: true, grav: 9, drag: 0.3, s0: 0.09, s1: 0.02, life: 0.6, a0: 1.0 },
	heart: { spr: SPRITE.heart, glow: false, grav: -0.8, drag: 2.5, s0: 0.17, s1: 0.2, life: 1.1, a0: 1.0, wob: 0.06 },
	glint: { spr: SPRITE.glint, glow: true, grav: -0.4, drag: 2.2, s0: 0.24, s1: 0.03, life: 0.6, a0: 1.0, spin: 5 },
	mote: { spr: SPRITE.spark, glow: true, grav: 0, drag: 0.3, s0: 0.13, s1: 0.13, life: 3.5, a0: 0.9, pulse: true },
};
const FLAME = [1.0, 0.72, 0.25], HEART = [1.0, 0.30, 0.45], SMOKE = [0.30, 0.30, 0.32];
/** A random direction, its length between sp * 0.4 and sp. */
const dir3 = (sp) => {
	const a = Math.random() * 6.283, u = Math.random() * 2 - 1, r = Math.sqrt(1 - u * u), s = sp * (0.4 + Math.random() * 0.6);
	return [Math.cos(a) * r * s, u * s, Math.sin(a) * r * s];
};
const smooth01p = (u, a, b) => { const t = Math.max(0, Math.min(1, (u - a) / (b - a))); return t * t * (3 - 2 * t); };

const PART_PLANE = new THREE.PlaneGeometry(1, 1);

/* One quad per particle, turned to face the camera and placed by the shader: the particles are
two instanced draws whatever their number, one for those that cover, one for those that glow. */
const PART_VERT = `
	attribute vec3 iPos;
	attribute vec4 iCol;      // colour, alpha
	attribute vec4 iRect;     // the sprite's corner in the atlas, and its size there
	attribute vec4 iMisc;     // size in blocks, height as a share of it, rotation, a multiplier on the alpha
	uniform float uViewH;
	varying vec2 vUv;
	varying vec4 vCol;
	void main() {
		vUv = iRect.xy + uv * iRect.zw;
		float c = cos(iMisc.z), s = sin(iMisc.z);
		vec2 r = vec2(position.x * c - position.y * s, (position.x * s + position.y * c) * iMisc.y);
		vec3 wp = iPos + vec3(viewMatrix[0].x, viewMatrix[1].x, viewMatrix[2].x) * r.x * iMisc.x
						+ vec3(viewMatrix[0].y, viewMatrix[1].y, viewMatrix[2].y) * r.y * iMisc.x;
		vec4 mv = viewMatrix * vec4(wp, 1.0);
		gl_Position = projectionMatrix * mv;
		// a particle a couple of pixels across fades out instead of flickering
		float px = iMisc.x * projectionMatrix[1].y * uViewH * 0.5 / max(-mv.z, 0.1);
		vCol = vec4(iCol.rgb, iCol.a * clamp(px * 0.35 - 0.4, 0.0, 1.0) * iMisc.w);
	}`;

const PART_FRAG = `
	uniform sampler2D uTex;
	varying vec2 vUv;
	varying vec4 vCol;
	void main() {
		vec4 t = texture2D(uTex, vUv);
		float a = t.a * vCol.a;
		if (a < 0.004) discard;
		gl_FragColor = vec4(t.rgb * vCol.rgb, a);
	}`;

/* ------------------------------------------------------------------ Effects */
class Effects {
	constructor(scene) {
		if (Effects.current && Effects.current !== this) Effects.current.dispose();   // a new world replaces the old particles
		Effects.current = this;
		this.scene = scene;
		this.capacity = 600;
		this.parts = [];
		this._pal = {};
		this._order = [];
		this._world = null;
		const tex = paintParticleAtlas();
		const mk = (cap, blending, order) => {
			const g = new THREE.InstancedBufferGeometry();
			g.index = PART_PLANE.index;
			g.setAttribute('position', PART_PLANE.attributes.position);
			g.setAttribute('uv', PART_PLANE.attributes.uv);
			const attr = (n) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * n), n); a.setUsage(THREE.DynamicDrawUsage); return a; };
			g.setAttribute('iPos', attr(3)); g.setAttribute('iCol', attr(4)); g.setAttribute('iRect', attr(4)); g.setAttribute('iMisc', attr(4));
			g.instanceCount = 0;
			const m = new THREE.ShaderMaterial({
				uniforms: { uTex: { value: tex }, uViewH: { value: 720 } },
				vertexShader: PART_VERT, fragmentShader: PART_FRAG, transparent: true, depthWrite: false, blending, fog: false,
			});
			const mesh = new THREE.Mesh(g, m);
			mesh.frustumCulled = false;
			mesh.renderOrder = order;
			scene.add(mesh);
			return mesh;
		};
		this.soft = mk(440, THREE.NormalBlending, 6);     // smoke, debris, hearts, dust: they cover what is behind them
		this.glow = mk(260, THREE.AdditiveBlending, 7);   // flames, sparks, glints: they add light
	}

	dispose() {
		this.scene.remove(this.soft, this.glow);
		for (const m of [this.soft, this.glow]) { m.geometry.dispose(); m.material.dispose(); }
		if (Effects.current === this) Effects.current = null;
	}

	/** The world the debris falls in. An Effects is made before the game keeps a reference to it,
		so the game is asked for its world (only when this is the game's own Effects). */
	world() {
		if (!this._world) {
			const g = typeof game !== 'undefined' ? game : null;
			this._world = g && g.effects === this && g.world ? g.world : null;
		}
		return this._world;
	}

	/** One particle of a kind (see PART_KINDS). rgb is its colour, 0..1. o overrides life (s),
		g (gravity), size (s0, s1, in blocks), alpha (a0) and gives the colour it ends in (end). */
	add(kind, x, y, z, vx, vy, vz, rgb, o) {
		const K = PART_KINDS[kind];
		if (!K || this.parts.length >= this.capacity) return null;
		o = o || {};
		const k = 0.8 + Math.random() * 0.4;     // each particle a little lighter or darker than the rest
		const end = o.end || K.end || rgb;
		this.parts.push({
			kind, x, y, z, vx, vy, vz, age: 0, life: (o.life || K.life) * (0.75 + Math.random() * 0.5),
			s0: (o.s0 || K.s0) * (0.8 + Math.random() * 0.4), s1: o.s1 !== undefined ? o.s1 : K.s1,
			r: rgb[0] * k, g: rgb[1] * k, b: rgb[2] * k,        // the colour it starts as
			e0: end[0] * k, e1: end[1] * k, e2: end[2] * k,      // the colour it ends in
			grav: o.g !== undefined ? o.g : K.grav, drag: o.drag !== undefined ? o.drag : K.drag,
			rot: Math.random() * 6.283, spin: K.spin ? (Math.random() < 0.5 ? -1 : 1) * K.spin : 0,
			ph: Math.random() * 6.283, a0: o.a0 !== undefined ? o.a0 : K.a0, glow: K.glow, spr: K.spr,
			rest: !!K.rest, pulse: !!K.pulse, wob: K.wob || 0,
		});
		return this.parts[this.parts.length - 1];
	}

	/** What kind of particle a burst is, read from its colour and motion when the caller does not say. */
	kindOf(rgb, n, o) {
		const [r, g, b] = rgb, life = o.life || 0.6, grav = o.g !== undefined ? o.g : 16;
		if (grav === 0 && life >= 2) return 'mote';                                    // fireflies
		if (grav > 0 && r >= 195 && g >= 195 && b >= 195) return 'puff';               // steam
		if (grav < 0 && life >= 1.4 && r < 120 && g < 120 && b < 130) return 'smoke';  // a chimney, a furnace
		if (grav < 0 && r > 200 && g < 190 && b < 100) return 'flame';                 // fire
		if (grav > 0 && r > 200 && g < 190 && b < 110 && n <= 3) return 'spark';       // an ember
		if (b > 200 && r > 140 && g < 130) return 'mote';                              // ender magic
		if (r > 235 && g > 225 && b < 150 && n <= 10) return 'glint';                  // a critical hit
		return 'chip';
	}

	/** A burst of particles (rgb: [r,g,b] 0..255). opts: {g, life, kind, and what add() takes}. */
	burst(x, y, z, rgb, n, spread, up, opts) {
		opts = opts || {};
		const kind = opts.kind || this.kindOf(rgb, n, opts);
		const c = [rgb[0] / 255, rgb[1] / 255, rgb[2] / 255];
		for (let i = 0; i < n; i++) {
			this.add(kind, x + (Math.random() - 0.5) * 0.7, y + (Math.random() - 0.5) * 0.7, z + (Math.random() - 0.5) * 0.7,
				(Math.random() - 0.5) * (spread || 3), (up || 2) * (0.5 + Math.random()), (Math.random() - 0.5) * (spread || 3), c, opts);
		}
	}

	/** The colours a tile is painted with, read from the atlas once (transparent pixels left out). */
	palette(tileName) {
		if (this._pal[tileName]) return this._pal[tileName];
		const idx = TileIndex[tileName], out = [];
		try {
			const d = atlasCanvas.getContext('2d').getImageData((idx % 16) * 16, ((idx / 16) | 0) * 16, 16, 16).data;
			for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200) out.push([d[i] / 255, d[i + 1] / 255, d[i + 2] / 255]);
		} catch (e) { /* the atlas could not be read: grey chips then */ }
		return (this._pal[tileName] = out.length ? out : [[0.55, 0.55, 0.55]]);
	}

	/** Debris of a broken block: each chip one of the colours the block is painted with. */
	blockParticles(x, y, z, blockId) {
		const def = B.list[blockId];
		if (!def) return;
		const pal = this.palette(def.tiles.top || def.tiles.all || def.tiles.side);
		for (let i = 0; i < 16; i++) {
			this.add('chip', x + Math.random(), y + Math.random(), z + Math.random(), (Math.random() - 0.5) * 3.4, 1.2 + Math.random() * 3, (Math.random() - 0.5) * 3.4,
				pal[(Math.random() * pal.length) | 0]);
		}
	}

	/** Flames licking up from something that burns. */
	fireParticles(x, y, z) {
		for (let i = 0; i < 3; i++) this.add('flame', x + (Math.random() - 0.5) * 0.5, y + Math.random() * 0.4, z + (Math.random() - 0.5) * 0.5, (Math.random() - 0.5) * 0.5, 0.9 + Math.random() * 1.2, (Math.random() - 0.5) * 0.5, FLAME);
	}

	heartParticles(x, y, z) {
		for (let i = 0; i < 4; i++) this.add('heart', x + (Math.random() - 0.5) * 0.8, y + Math.random() * 0.4, z + (Math.random() - 0.5) * 0.8, (Math.random() - 0.5) * 0.3, 0.9 + Math.random() * 0.5, (Math.random() - 0.5) * 0.3, HEART);
	}

	/** n puffs of smoke. */
	smoke(x, y, z, n) {
		for (let i = 0; i < (n || 1); i++) this.add('smoke', x + (Math.random() - 0.5) * 0.3, y, z + (Math.random() - 0.5) * 0.3, (Math.random() - 0.5) * 0.3, 0.4 + Math.random() * 0.5, (Math.random() - 0.5) * 0.3, SMOKE);
	}

	/** What an explosion looks like: a flash of fire, fireballs, sparks, a rolling cloud of smoke, and dust along the ground. */
	explosion(x, y, z, power) {
		const s = (power || 3) / 3;
		for (let i = 0; i < 9; i++) {
			const v = dir3(3.5 * s);
			this.add('flame', x, y, z, v[0], v[1], v[2], [1.0, 0.95, 0.7], { life: 0.32, s0: 0.9 * s, s1: 2.4 * s, a0: 0.85, g: -0.5, end: [1.0, 0.5, 0.15] });
		}
		for (let i = 0; i < 14; i++) {
			const v = dir3(5 * s);
			this.add('flame', x, y, z, v[0], v[1] + 0.6, v[2], FLAME, { life: 0.55, s0: 0.5 * s, s1: 1.3 * s, g: -1 });
		}
		for (let i = 0; i < 14; i++) {
			const v = dir3(11 * s);
			this.add('spark', x, y, z, v[0], v[1] + 1.5, v[2], [1.0, 0.9, 0.6], { life: 0.75 });
		}
		for (let i = 0; i < 12; i++) {
			const v = dir3(3 * s);
			this.add('smoke', x, y + 0.3, z, v[0], v[1] * 0.6 + 0.7, v[2], [0.22, 0.21, 0.22], { life: 2.3, s0: 0.5 * s, s1: 2.0 * s, a0: 0.6 });
		}
		for (let i = 0; i < 14; i++) {
			const a = Math.random() * 6.283, sp = (3 + Math.random() * 4) * s;
			this.add('puff', x, y - 0.3, z, Math.cos(a) * sp, 0.6 + Math.random() * 1.6, Math.sin(a) * sp, [0.62, 0.55, 0.44], { life: 1.1, g: 3, s0: 0.4 * s, s1: 1.6 * s, a0: 0.6 });
		}
	}

	update(dt) {
		const parts = this.parts, w = this.world();
		let n = 0;
		for (let i = 0; i < parts.length; i++) {
			const p = parts[i];
			p.age += dt;
			if (p.age >= p.life) continue;
			p.vy -= p.grav * dt;
			const dr = 1 - Math.min(0.9, p.drag * dt);
			p.vx *= dr; p.vz *= dr;
			if (p.grav < 0) p.vy *= dr;
			let nx = p.x + p.vx * dt, ny = p.y + p.vy * dt, nz = p.z + p.vz * dt;
			if (p.rest && w && SOLID[w.getBlock(Math.floor(nx), Math.floor(ny), Math.floor(nz))]) {
				// debris stops on the first solid block it meets (a hard landing bounces a little)
				p.vy = p.vy < 0 && Math.abs(p.vy) > 2.2 ? -p.vy * 0.3 : 0;
				p.vx *= 0.35; p.vz *= 0.35;
				nx = p.x; ny = p.y; nz = p.z;
			}
			p.x = nx; p.y = ny; p.z = nz;
			parts[n++] = p;
		}
		parts.length = n;
		// those that cover are drawn far to near, so that they overlap the right way round
		const cam = this.scene.userData.camera;
		const cx = cam ? cam.position.x : 0, cy = cam ? cam.position.y : 0, cz = cam ? cam.position.z : 0;
		const order = this._order;
		let m = 0;
		for (let i = 0; i < n; i++) {
			const p = parts[i];
			if (p.glow) continue;
			const dx = p.x - cx, dy = p.y - cy, dz = p.z - cz;
			p.d2 = dx * dx + dy * dy + dz * dz;
			order[m++] = p;
		}
		order.length = m;
		if (m > 1) order.sort((a, b) => b.d2 - a.d2);
		const A = this.soft.geometry, G = this.glow.geometry;
		A.instanceCount = this.fill(A, order, dt, false);
		G.instanceCount = this.fill(G, parts, dt, true);
		for (const g of [A, G]) for (const k of ['iPos', 'iCol', 'iRect', 'iMisc']) g.attributes[k].needsUpdate = true;
		const vh = window.innerHeight * Math.min(window.devicePixelRatio || 1, 2);
		this.soft.material.uniforms.uViewH.value = vh;
		this.glow.material.uniforms.uViewH.value = vh;
	}

	/** Write a list of particles into a mesh's instance buffers (only those of its kind, glowing
		or not). Returns how many were written. */
	fill(g, list, dt, glowing) {
		const aP = g.attributes.iPos.array, aC = g.attributes.iCol.array, aR = g.attributes.iRect.array, aM = g.attributes.iMisc.array;
		const cap = g.attributes.iPos.count;
		let k = 0;
		for (let i = 0; i < list.length && k < cap; i++) {
			const p = list[i];
			if (!!p.glow !== !!glowing) continue;
			const u = p.age / p.life;
			let size = p.s0 + (p.s1 - p.s0) * u;
			if (p.rest) size = p.s0 * Math.min(1, (1 - u) * 3.3);       // debris keeps its size, then goes
			let a = p.a0 * Math.min(1, p.age * 14) * (1 - smooth01p(u, 0.55, 1));
			if (p.pulse) a *= 0.5 + 0.5 * Math.sin(p.age * 4 + p.ph);
			p.rot += p.spin * dt;
			const j = k * 4, j3 = k * 3;
			aP[j3] = p.x + (p.wob ? Math.sin(p.age * 6 + p.ph) * p.wob : 0); aP[j3 + 1] = p.y; aP[j3 + 2] = p.z;
			aC[j] = p.r + (p.e0 - p.r) * u; aC[j + 1] = p.g + (p.e1 - p.g) * u; aC[j + 2] = p.b + (p.e2 - p.b) * u; aC[j + 3] = a;
			aR[j] = (p.spr % 3) / 3; aR[j + 1] = (1 - ((p.spr / 3) | 0)) * 0.5; aR[j + 2] = 1 / 3; aR[j + 3] = 0.5;
			aM[j] = size; aM[j + 1] = p.spr === SPRITE.flame ? 1.5 : 1.0; aM[j + 2] = p.rot; aM[j + 3] = 1;
			k++;
		}
		return k;
	}
}

/* ------------------------------------------------------------------ weather visuals */
/** A soft-edged streak of rain, transparent at the tail and bright at the head. */
function paintStreak() {
	const cv = document.createElement('canvas');
	cv.width = 8; cv.height = 64;
	const ctx = cv.getContext('2d'), img = ctx.createImageData(8, 64);
	for (let y = 0; y < 64; y++) for (let x = 0; x < 8; x++) {
		const i = (y * 8 + x) * 4, a = Math.pow(y / 63, 0.7) * (1 - Math.abs(x - 3.5) / 4.5);
		img.data[i] = 220; img.data[i + 1] = 232; img.data[i + 2] = 245; img.data[i + 3] = Math.max(0, Math.min(255, a * 255));
	}
	ctx.putImageData(img, 0, 0);
	return softTexture(cv);
}

/** The ring a drop raises where it lands. */
function paintRing() {
	const cv = document.createElement('canvas');
	cv.width = cv.height = 32;
	const ctx = cv.getContext('2d');
	for (let k = 0; k < 4; k++) {
		ctx.strokeStyle = `rgba(255,255,255,${0.2 + k * 0.1})`;
		ctx.lineWidth = 7 - k * 1.5;
		ctx.beginPath();
		ctx.arc(16, 16, 11, 0, Math.PI * 2);
		ctx.stroke();
	}
	return softTexture(cv);
}

/** A six-pointed snowflake with side branches on a soft core. */
function paintFlake() {
	const cv = document.createElement('canvas');
	cv.width = cv.height = 32;
	const ctx = cv.getContext('2d');
	const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 6);
	g.addColorStop(0, 'rgba(255,255,255,0.9)'); g.addColorStop(1, 'rgba(255,255,255,0)');
	ctx.fillStyle = g;
	ctx.fillRect(0, 0, 32, 32);
	ctx.translate(16, 16);
	ctx.strokeStyle = 'rgba(255,255,255,0.95)';
	ctx.lineCap = 'round';
	for (let i = 0; i < 6; i++) {
		ctx.rotate(Math.PI / 3);
		ctx.lineWidth = 2.2;
		ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -14); ctx.stroke();
		ctx.lineWidth = 1.5;
		ctx.beginPath(); ctx.moveTo(0, -8); ctx.lineTo(-3.5, -11.5); ctx.moveTo(0, -8); ctx.lineTo(3.5, -11.5); ctx.stroke();
	}
	return softTexture(cv);
}

/** A canvas as a smoothly filtered texture (no mipmaps: nothing far away is drawn with these). */
function softTexture(cv) {
	const t = new THREE.CanvasTexture(cv);
	t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter; t.generateMipmaps = false;
	return t;
}

const SNOW_VERT = `
	attribute float aSize;
	attribute float aPhase;
	uniform float uTime; uniform float uOpacity; uniform float uViewH;
	varying float vA;
	varying float vRot;
	void main() {
		vec4 mv = modelViewMatrix * vec4(position, 1.0);
		gl_Position = projectionMatrix * mv;
		gl_PointSize = min(aSize * projectionMatrix[1].y * uViewH * 0.5 / max(-mv.z, 0.2), 64.0);
		vA = uOpacity * clamp(gl_PointSize * 0.5 - 0.5, 0.0, 1.0);     // a speck a pixel wide fades out instead of flickering
		vRot = aPhase + uTime * (fract(aPhase * 3.7) < 0.5 ? -1.0 : 1.0) * (0.6 + fract(aPhase * 1.3) * 1.4);
	}`;

const SNOW_FRAG = `
	uniform sampler2D uTex;
	uniform vec3 uCol;
	varying float vA;
	varying float vRot;
	void main() {
		vec2 c = gl_PointCoord - 0.5;
		float s = sin(vRot), k = cos(vRot);
		float a = texture2D(uTex, vec2(c.x * k - c.y * s, c.x * s + c.y * k) + 0.5).a * vA;
		if (a < 0.004) discard;
		gl_FragColor = vec4(uCol, a);
	}`;

/** Rain streaks with splashes where they land, snowflakes that drift, round the player. */
class RainSystem {
	constructor(scene, world) {
		if (RainSystem.current && RainSystem.current !== this) RainSystem.current.dispose();   // a new world replaces the old weather
		RainSystem.current = this;
		this.scene = scene;
		this.world = world;
		this.count = 420;
		// rain: streaks that turn to face the camera
		this.rainMat = new THREE.MeshBasicMaterial({ map: paintStreak(), color: 0xaec6e0, transparent: true, opacity: 0.0, depthWrite: false, side: THREE.DoubleSide });
		this.rain = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.09, 0.8), this.rainMat, this.count);
		this.rain.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
		this.rain.frustumCulled = false;
		scene.add(this.rain);
		// the rings the drops raise where they land
		this.splashMat = new THREE.MeshBasicMaterial({ map: paintRing(), color: 0xdde8f5, transparent: true, opacity: 0.0, depthWrite: false, side: THREE.DoubleSide });
		this.splash = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), this.splashMat, 70);
		this.splash.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
		this.splash.frustumCulled = false;
		this.splash.count = 0;
		scene.add(this.splash);
		this.splashes = [];
		this._c = new THREE.Color();
		// snow: six-pointed flakes of many sizes that drift and turn
		const sg = new THREE.BufferGeometry();
		sg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.count * 3), 3));
		const size = new Float32Array(this.count), phase = new Float32Array(this.count);
		this.drops = [];
		for (let i = 0; i < this.count; i++) {
			// most drops fall close round the player, where they can be seen; the rest fill the distance
			this.drops.push({ x: 0, y: -999, z: 0, vy: 20, ph: Math.random() * 6.283, amp: 0.2 + Math.random() * 0.7, near: i < this.count * 0.7 });
			size[i] = 0.06 + Math.random() * 0.08;
			phase[i] = Math.random() * 6.283;
		}
		sg.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
		sg.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
		this.snowMat = new THREE.ShaderMaterial({
			uniforms: { uTex: { value: paintFlake() }, uCol: { value: new THREE.Color(1, 1, 1) }, uTime: { value: 0 }, uOpacity: { value: 0 }, uViewH: { value: 720 } },
			vertexShader: SNOW_VERT, fragmentShader: SNOW_FRAG, transparent: true, depthWrite: false, fog: false,
		});
		this.snow = new THREE.Points(sg, this.snowMat);
		this.snow.frustumCulled = false;
		scene.add(this.snow);
		this._m = new THREE.Matrix4();
		this._p = new THREE.Vector3();
		this._q = new THREE.Quaternion();
		this._s = new THREE.Vector3(1, 1, 1);
		this._e = new THREE.Euler();
	}

	dispose() {
		this.scene.remove(this.rain, this.snow, this.splash);
		for (const o of [this.rain, this.snow, this.splash]) { o.geometry.dispose(); o.material.dispose(); }
		if (RainSystem.current === this) RainSystem.current = null;
	}

	spawn(d, px, py, pz, slow) {
		const r = d.near ? 10 : 44;          // twice the half-width of the box they fall in
		d.x = px + (Math.random() - 0.5) * r;
		d.z = pz + (Math.random() - 0.5) * r;
		d.y = py + (d.near ? 3 + Math.random() * 8 : 8 + Math.random() * 12);
		d.vy = slow ? 1.4 + Math.random() * 1.3 : 19 + Math.random() * 7;
	}

	/** A drop has landed on the top of a block at (x, y, z). */
	addSplash(x, y, z, px, pz) {
		if (this.splashes.length >= 70 || Math.random() > 0.5) return;
		if (Math.abs(x - px) > 9 || Math.abs(z - pz) > 9) return;    // only those near enough to see
		this.splashes.push({ x, y, z, age: 0, life: 0.28 + Math.random() * 0.12 });
	}

	update(dt, playerPos, intensity, snow) {
		const cam = this.scene.userData.camera;
		const px = playerPos.x, py = playerPos.y, pz = playerPos.z;
		// under a roof little of it reaches the eye
		const sky = this.world.getSky(Math.floor(px), Math.floor(py) + 3, Math.floor(pz)) / 15;
		const vis = Math.max(0, Math.min(1, sky * 2.5));
		const active = Math.floor(this.count * intensity * (0.1 + 0.9 * vis));
		const t = performance.now() / 1000;
		// and what does show takes the light of the day
		const light = 0.45 + 0.55 * Math.min(1, Mesher.uniforms().uDay.value);
		this.rainMat.opacity = snow ? 0 : 0.62 * intensity * vis;
		this.rainMat.color.setRGB(0.68 * light + 0.1, 0.76 * light + 0.1, 0.88 * light + 0.12);
		this.snowMat.uniforms.uOpacity.value = snow ? 0.9 * intensity * vis : 0;
		this.snowMat.uniforms.uTime.value = t;
		this.snowMat.uniforms.uViewH.value = window.innerHeight * Math.min(window.devicePixelRatio || 1, 2);
		this.snowMat.uniforms.uCol.value.setScalar(light);
		this.splashMat.opacity = snow ? 0 : 0.7 * intensity * vis;
		const posArr = this.snow.geometry.attributes.position.array;
		const wind = 1.6;    // blocks a second the rain is blown sideways
		for (let i = 0; i < this.count; i++) {
			const d = this.drops[i];
			if (i >= active) {
				if (d.y > -900) { d.y = -999; this._m.makeScale(0, 0, 0); this.rain.setMatrixAt(i, this._m); posArr[i * 3 + 1] = -999; }
				continue;
			}
			if (d.y < -900 || d.y < py - 6) this.spawn(d, px, py, pz, snow);
			d.y -= d.vy * dt;
			if (snow) {
				// each flake swings its own way as it comes down
				d.x += (Math.sin(t * 0.9 + d.ph) * d.amp + 0.25) * dt;
				d.z += Math.cos(t * 0.7 + d.ph * 1.3) * d.amp * dt;
			} else {
				d.x += wind * dt;
			}
			// stop at the first solid block (roofs shelter the rain)
			const bx = Math.floor(d.x), by = Math.floor(d.y), bz = Math.floor(d.z);
			const id = this.world.getBlock(bx, by, bz);
			if ((id !== 0 && SOLID[id]) || d.y < 0) {
				if (!snow) this.addSplash(d.x, by + 1.01, d.z, px, pz);
				this.spawn(d, px, py, pz, snow);
				continue;
			}
			if (snow) {
				posArr[i * 3] = d.x; posArr[i * 3 + 1] = d.y; posArr[i * 3 + 2] = d.z;
				this._m.makeScale(0, 0, 0);
				this.rain.setMatrixAt(i, this._m);
			} else {
				// a streak: upright, turned to face the camera, leaning into the wind
				this._e.set(0, cam ? Math.atan2(cam.position.x - d.x, cam.position.z - d.z) : 0, -0.08);
				this._q.setFromEuler(this._e);
				this._p.set(d.x, d.y, d.z);
				this._m.compose(this._p, this._q, this._s);
				this.rain.setMatrixAt(i, this._m);
				posArr[i * 3 + 1] = -999;
			}
		}
		this.rain.count = this.count;
		this.rain.instanceMatrix.needsUpdate = true;
		this.snow.geometry.attributes.position.needsUpdate = true;
		// the splashes spread and fade
		let n = 0;
		for (let i = this.splashes.length - 1; i >= 0; i--) {
			const s = this.splashes[i];
			s.age += dt;
			if (s.age >= s.life) { this.splashes.splice(i, 1); continue; }
		}
		for (const s of this.splashes) {
			const u = s.age / s.life, sz = 0.2 + u * 0.6;
			this._m.makeScale(sz, 1, sz);
			this._m.setPosition(s.x, s.y, s.z);
			this.splash.setMatrixAt(n, this._m);
			this.splash.setColorAt(n, this._c.setScalar(1 - u));
			n++;
		}
		this.splash.count = n;
		if (n) { this.splash.instanceMatrix.needsUpdate = true; if (this.splash.instanceColor) this.splash.instanceColor.needsUpdate = true; }
	}
}
/* ------------------------------------------------------------------ explosions */
/** Explode: destroy blocks, damage + knockback entities. Returns hit info. */
function explode(world, drops, player, mobs, x, y, z, power, breakBlocks) {
	Sfx.play('explosion', 1);
	const radius = power;
	if (Effects.current) Effects.current.explosion(x, y, z, power);   // the fire, smoke and dust of it
	if (breakBlocks) {
		const destroyed = [];
		const r = Math.ceil(radius);
		for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) for (let dz = -r; dz <= r; dz++) {
			const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
			if (dist > radius) continue;
			const bx = Math.floor(x) + dx, by = Math.floor(y) + dy, bz = Math.floor(z) + dz;
			const id = world.getBlock(bx, by, bz);
			if (id === 0) continue;
			const def = B.list[id];
			if (!def || def.hardness < 0 || def.name === 'obsidian' || def.name === 'bedrock' || def.blastProof) continue;
			// TNT caught in a blast goes off a moment later (chain reaction)
			if (def.name === 'tnt' && world.onTntChain) { world.onTntChain(bx, by, bz); continue; }
			// edge falloff: more likely to survive at the rim
			if (Math.random() < dist / radius * 0.55) continue;
			destroyed.push([bx, by, bz, id]);
		}
		for (const [bx, by, bz, id] of destroyed) {
			world.setBlock(bx, by, bz, 0);
			if (Math.random() < 0.28) {
				const dropsArr = blockDrops(id, world.rng, { tool: 'pickaxe', tier: 3 });
				for (const dp of dropsArr) drops.spawn(bx + 0.5, by + 0.5, bz + 0.5, { id: dp.item, count: dp.count, dur: item(dp.item)?.maxDur || 0 });
			}
		}
	}
	// entity damage & knockback
	const entities = [];
	if (player && !player.isCreative()) entities.push({ e: player, isPlayer: true });
	if (mobs) for (const m of mobs.mobs) entities.push({ e: m, isPlayer: false });
	for (const { e, isPlayer } of entities) {
		const p = isPlayer ? e.body.pos : e.body.pos;
		const dx = p.x - x, dy = (p.y + 0.9) - y, dz = p.z - z;
		const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
		if (dist > radius * 2) continue;
		const dmg = Math.max(0, Math.round((1 - dist / (radius * 2)) * power * 7));
		if (dmg > 0) {
			if (isPlayer) e.damage(dmg, 'explosion');
			else e.takeDamage(dmg, { x: dx / dist, z: dz / dist }, null);
		}
		const kb = 14 * (1 - dist / (radius * 2));
		e.body.vel.x += (dx / (dist || 1)) * kb;
		e.body.vel.y += (dy / (dist || 1)) * kb * 0.6 + 2;
		e.body.vel.z += (dz / (dist || 1)) * kb;
	}
}
