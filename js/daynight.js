/* Day/night cycle: sky dome, sun, moon, stars, clouds, lightning, fog + uDay uniform.
It also tells the terrain shaders (Mesher.uniforms) where the light stands and what colour it is. */
'use strict';

const DAY_LENGTH = 1200;   // seconds per full cycle (20 min, like Minecraft)

const WASH = new THREE.Color(0.92, 0.95, 1.0);   // lightning wash color

const CLOUD_LOW_Y = 104, CLOUD_HIGH_Y = 130;     // the two cloud decks
const SUN_TILT = 0.35;                           // the sun's path leans this far off straight overhead

const smooth01 = (t) => { t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); };
const clamp01 = (v) => v < 0 ? 0 : v > 1 ? 1 : v;

/* ------------------------------------------------------------------ painted textures */

/** Soft radial glow texture for the moon's halo. */
function makeGlowTexture(r, g, b) {
	const cv = document.createElement('canvas');
	cv.width = 128; cv.height = 128;
	const ctx = cv.getContext('2d');
	const R = r * 255 | 0, G = g * 255 | 0, B = b * 255 | 0;
	const grad = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
	grad.addColorStop(0, 'rgba(255,255,255,0.9)');
	grad.addColorStop(0.16, `rgba(${R},${G},${B},0.4)`);
	grad.addColorStop(0.45, `rgba(${R},${G},${B},0.11)`);
	grad.addColorStop(1, `rgba(${R},${G},${B},0)`);
	ctx.fillStyle = grad;
	ctx.fillRect(0, 0, 128, 128);
	const t = new THREE.CanvasTexture(cv);
	t.magFilter = THREE.LinearFilter;
	return t;
}

/** The moon in 32 pixels: pale highlands, darker seas, craters with a lit rim, a shaded edge. */
function paintMoonTexture() {
	if (paintMoonTexture.tex) return paintMoonTexture.tex;
	const N = 32, cv = document.createElement('canvas');
	cv.width = N; cv.height = N;
	const ctx = cv.getContext('2d');
	const img = ctx.createImageData(N, N);
	const seas = [[12, 12, 6.5, 0.80], [21, 20, 5.5, 0.84], [20, 9, 3.5, 0.86], [9, 22, 4, 0.88]];
	const craters = [[8, 9, 2.2, 0.72], [22, 13, 2.6, 0.70], [15, 22, 2.0, 0.74], [24, 23, 1.6, 0.76], [17, 6, 1.5, 0.78], [6, 18, 1.4, 0.80]];
	for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
		const dx = x + 0.5 - 16, dy = y + 0.5 - 16, r = Math.hypot(dx, dy);
		const i = (y * N + x) * 4;
		if (r > 14.6) continue;                           // transparent sky round the disc
		let v = 1.0 - (r / 14.6) * (r / 14.6) * 0.2;      // the rim is a little shaded
		for (const [sx, sy, sr, t] of seas) if (Math.hypot(x - sx, y - sy) < sr) v *= t;
		for (const [cx, cy, cr, t] of craters) {
			const dd = Math.hypot(x - cx, y - cy);
			if (dd < cr) v *= t + (dd / cr) * 0.12;       // the floor of the crater...
			else if (dd < cr + 1.1) v *= 1.06;            // ... and its lit rim
		}
		v *= 0.97 + hash2i(x, y, 5) * 0.06;
		img.data[i] = Math.min(255, 255 * v); img.data[i + 1] = Math.min(255, 252 * v); img.data[i + 2] = Math.min(255, 238 * v); img.data[i + 3] = 255;
	}
	ctx.putImageData(img, 0, 0);
	const t = new THREE.CanvasTexture(cv);
	t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter; t.generateMipmaps = false;
	paintMoonTexture.tex = t;
	return t;
}

/** A seamless tile of cloud weather: R broad billows, G fine texture along their edges, B a
	second, independent swell. Value noise on lattices that wrap round the tile. */
function paintCloudNoise() {
	if (paintCloudNoise.tex) return paintCloudNoise.tex;
	const N = 256;
	const field = (cells, octaves, seed) => {
		const out = new Float32Array(N * N);
		let amp = 1, f = cells, norm = 0;
		for (let o = 0; o < octaves; o++) {
			const lat = new Float32Array(f * f);
			for (let i = 0; i < f * f; i++) lat[i] = hash2i(i, o, seed);
			for (let y = 0; y < N; y++) {
				const fy = y / N * f, y0 = Math.floor(fy), ty = fy - y0, sy = ty * ty * (3 - 2 * ty);
				const ya = (y0 % f) * f, yb = ((y0 + 1) % f) * f;
				for (let x = 0; x < N; x++) {
					const fx = x / N * f, x0 = Math.floor(fx), tx = fx - x0, sx = tx * tx * (3 - 2 * tx);
					const xa = x0 % f, xb = (x0 + 1) % f;
					const a = lat[ya + xa], b = lat[ya + xb], c = lat[yb + xa], d = lat[yb + xb];
					out[y * N + x] += amp * (a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy);
				}
			}
			norm += amp; amp *= 0.5; f *= 2;
		}
		for (let i = 0; i < out.length; i++) out[i] /= norm;
		return out;
	};
	const R = field(4, 5, 11), G = field(16, 3, 23), B = field(7, 2, 37);
	const cv = document.createElement('canvas');
	cv.width = N; cv.height = N;
	const ctx = cv.getContext('2d');
	const img = ctx.createImageData(N, N);
	for (let i = 0; i < N * N; i++) {
		const k = i * 4;
		img.data[k] = clamp01((R[i] - 0.5) * 1.9 + 0.5) * 255;
		img.data[k + 1] = clamp01((G[i] - 0.5) * 2.2 + 0.5) * 255;
		img.data[k + 2] = clamp01((B[i] - 0.5) * 2.0 + 0.5) * 255;
		img.data[k + 3] = 255;
	}
	ctx.putImageData(img, 0, 0);
	const t = new THREE.CanvasTexture(cv);
	t.wrapS = t.wrapT = THREE.RepeatWrapping;
	t.magFilter = THREE.LinearFilter;
	t.minFilter = THREE.LinearMipmapLinearFilter;
	paintCloudNoise.tex = t;
	return t;
}

/* ------------------------------------------------------------------ the sky through the day
Keyed by the sun's height (-1 .. 1). zen / hor: the dome's colours at the zenith and the
	horizon (the horizon is also the fog); glow: round the sun; lit / shade: a cloud's lit and
	its shaded side; sun: the colour of the daylight on the ground; k: strength of the glow,
	the warm rim on the clouds, the rose band opposite the sun, the Earth's shadow under it,
	and how far the horizon haze reaches up. */
const SKY_KEYS = [
	{ e: -0.40, zen: [0.008, 0.013, 0.034], hor: [0.026, 0.036, 0.066], glow: [0.90, 0.40, 0.30], lit: [0.105, 0.125, 0.185], shade: [0.030, 0.040, 0.075], sun: [0.76, 0.84, 1.10], k: [0.00, 0.0, 0.00, 0.00, 0.50] },
	{ e: -0.26, zen: [0.009, 0.015, 0.040], hor: [0.032, 0.044, 0.084], glow: [0.92, 0.38, 0.28], lit: [0.140, 0.160, 0.240], shade: [0.045, 0.055, 0.100], sun: [0.76, 0.82, 1.08], k: [0.14, 0.1, 0.00, 0.00, 0.50] },
	{ e: -0.16, zen: [0.013, 0.026, 0.072], hor: [0.070, 0.078, 0.135], glow: [0.95, 0.38, 0.25], lit: [0.46, 0.36, 0.46], shade: [0.090, 0.090, 0.170], sun: [0.80, 0.74, 0.94], k: [0.45, 0.3, 0.25, 0.35, 0.60] },
	{ e: -0.08, zen: [0.032, 0.062, 0.160], hor: [0.330, 0.225, 0.295], glow: [0.96, 0.39, 0.24], lit: [1.00, 0.55, 0.40], shade: [0.240, 0.200, 0.330], sun: [0.92, 0.70, 0.72], k: [0.80, 0.6, 0.45, 0.45, 0.70] },
	{ e: -0.03, zen: [0.070, 0.130, 0.330], hor: [0.760, 0.460, 0.335], glow: [1.00, 0.48, 0.20], lit: [1.00, 0.62, 0.36], shade: [0.380, 0.320, 0.440], sun: [1.00, 0.62, 0.42], k: [1.00, 0.9, 0.30, 0.20, 0.80] },
	{ e: 0.00, zen: [0.100, 0.190, 0.460], hor: [0.920, 0.590, 0.395], glow: [1.00, 0.56, 0.24], lit: [1.00, 0.72, 0.46], shade: [0.460, 0.440, 0.560], sun: [1.00, 0.64, 0.40], k: [1.00, 1.0, 0.20, 0.00, 0.85] },
	{ e: 0.05, zen: [0.135, 0.300, 0.660], hor: [0.880, 0.690, 0.510], glow: [1.00, 0.70, 0.40], lit: [1.00, 0.84, 0.64], shade: [0.520, 0.540, 0.660], sun: [1.00, 0.76, 0.54], k: [0.85, 0.9, 0.10, 0.00, 0.90] },
	{ e: 0.12, zen: [0.160, 0.385, 0.820], hor: [0.790, 0.800, 0.870], glow: [1.00, 0.84, 0.64], lit: [1.00, 0.95, 0.88], shade: [0.560, 0.610, 0.720], sun: [1.00, 0.90, 0.76], k: [0.55, 0.5, 0.00, 0.00, 1.00] },
	{ e: 0.25, zen: [0.160, 0.410, 0.870], hor: [0.670, 0.790, 0.940], glow: [0.96, 0.95, 0.90], lit: [1.00, 1.00, 1.00], shade: [0.520, 0.580, 0.700], sun: [1.00, 1.00, 0.99], k: [0.32, 0.2, 0.00, 0.00, 1.00] },
];
for (const key of SKY_KEYS) for (const f of ['zen', 'hor', 'glow', 'lit', 'shade', 'sun']) key[f] = new THREE.Color(key[f][0], key[f][1], key[f][2]);
const SKY_COLOURS = ['zen', 'hor', 'glow', 'lit', 'shade', 'sun'];

/* ------------------------------------------------------------------ shaders */
const SKY_VERT = `
	varying vec3 vDir;
	void main() {
		vDir = position;
		gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
	}`;

const SKY_FRAG = `
	uniform vec3 uZenith; uniform vec3 uHorizon; uniform vec3 uGlowCol; uniform vec3 uRose; uniform vec3 uShadow;
	uniform vec3 uSunDir; uniform vec3 uSunTint; uniform vec4 uFog;
	uniform float uGlow; uniform float uRoseAmt; uniform float uShadowAmt; uniform float uHaze; uniform float uSunDisc;
	varying vec3 vDir;
	void main() {
		vec3 d = normalize(vDir);
		float h = d.y;
		float w = 1.0 - clamp(h, 0.0, 1.0);
		float w2 = w * w;
		float w5 = w2 * w2 * w;
		float t = mix(w2, w5, uHaze);                 // 0 at the zenith .. 1 at the horizon
		vec3 col = mix(uZenith, uHorizon, t);
		// under the horizon (seen from high ground past the world's edge) it settles to a muted horizon
		col = mix(col, uHorizon * 0.86, clamp(-h * 5.0, 0.0, 1.0));
		float mu = dot(d, uSunDir);
		float toward = max(mu, 0.0);
		float away = max(-mu, 0.0);
		// the glow round the sun: a wide flush, a strong band within twenty or thirty degrees of it,
		// strongest low in the sky, and a bright heart
		float g1 = toward * toward;
		float g2 = g1 * g1 * g1;
		float core = g2 * g2; core *= core; core *= core;
		col = mix(col, uGlowCol, uGlow * (g2 * 0.75 + g1 * 0.12) * (0.35 + 0.65 * t));
		col += uGlowCol * core * uGlow * 0.45;
		// opposite the sun: the Earth's shadow on the horizon, a rose band above it
		float a2 = away * away;
		col = mix(col, uShadow, uShadowAmt * a2 * t);
		col = mix(col, uRose, uRoseAmt * a2 * t * (1.0 - t) * 4.0);
		// the sun itself: a disc, warmer at its rim
		float disc = smoothstep(0.99830, 0.99875, mu) * uSunDisc;
		vec3 sun = mix(uSunTint * 0.80, uSunTint + vec3(0.12), smoothstep(0.9986, 1.0, mu));
		col = mix(col, sun, disc);
		// under water or in lava the sky is lost in it
		col = mix(col, uFog.xyz, uFog.w);
		// dithering: no bands in the gradients
		float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
		col += (n - 0.5) * 0.004;
		gl_FragColor = vec4(col, 1.0);
	}`;

const STAR_VERT = `
	attribute vec4 aStar;      // size in pixels, phase, how much it twinkles, alpha
	attribute vec3 aCol;
	uniform float uTime; uniform float uOpacity; uniform float uScale;
	varying vec3 vCol;
	varying float vA;
	void main() {
		float ph = aStar.y;
		float tw = sin(uTime * (2.5 + fract(ph * 13.1) * 5.0) + ph * 61.0) * 0.6 + sin(uTime * (6.0 + fract(ph * 7.7) * 5.0) + ph * 23.0) * 0.4;
		float k = 1.0 - aStar.z * (0.5 - 0.5 * tw);
		vec4 mv = modelViewMatrix * vec4(position, 1.0);
		gl_Position = projectionMatrix * mv;
		gl_PointSize = aStar.x * uScale * (0.8 + 0.2 * k);
		vCol = aCol;
		vA = uOpacity * aStar.w * k;
	}`;

const STAR_FRAG = `
	varying vec3 vCol;
	varying float vA;
	void main() {
		vec2 c = gl_PointCoord - 0.5;
		float a = vA * smoothstep(0.25, 0.0, dot(c, c));
		if (a < 0.004) discard;
		gl_FragColor = vec4(vCol, a);
	}`;

const CLOUD_VERT = `
	varying vec3 vWorldPos;
	void main() {
		vec4 wp = modelMatrix * vec4(position, 1.0);
		vWorldPos = wp.xyz;
		gl_Position = projectionMatrix * viewMatrix * wp;
	}`;

/* A flat deck seen from below. Shape from the noise tile; light from whether there is more
cloud toward the sun (we are in its shade) or less (we face it); thin edges let the light
through, thick hearts do not. */
const CLOUD_FRAG = `
	uniform sampler2D uNoise;
	uniform vec3 uSunDir; uniform vec3 uLit; uniform vec3 uShade; uniform vec3 uRim; uniform vec3 uCam;
	uniform vec2 uWind;
	uniform float uTime; uniform float uCover; uniform float uOpacity; uniform float uScale; uniform float uFlash; uniform float uRimAmt;
	varying vec3 vWorldPos;
	void main() {
		vec2 rel = vWorldPos.xz - uCam.xz;
		float r = length(rel);
		vec2 p = (vWorldPos.xz + uWind * uTime) / uScale;
		// a finer layer, drifting against the wind: it bends the big billows (so they evolve) and gives them texture
		vec4 nf = texture2D(uNoise, p * 3.7 - uWind * uTime * 0.8 + vec2(0.31, 0.57));
		vec4 n = texture2D(uNoise, p + (nf.rg - 0.5) * 0.02);
		float d = n.r * 0.72 + n.g * 0.28;
		float thick = smoothstep(uCover + 0.06, uCover + 0.40, d);
		// the fine texture roughens the rim, so an edge reads as cauliflower rather than blur
		float cov = smoothstep(uCover, uCover + 0.09, d + (n.g - 0.5) * 0.10 + (nf.g - 0.5) * 0.05);
		// more cloud toward the sun than here: we sit in its shadow
		vec2 so = uSunDir.xz / max(abs(uSunDir.y), 0.25) * 0.04;
		vec4 ns = texture2D(uNoise, p + so);
		float ds = ns.r * 0.72 + ns.g * 0.28;
		float lit = clamp(0.5 + (d - ds) * 6.0, 0.0, 1.0);
		// seen from below: the thin edge of a cloud lets the light through, its thick heart is in shade
		float light = clamp(0.20 + (1.0 - thick) * 0.60 + (lit - 0.5) * 0.8, 0.0, 1.0);
		vec3 col = mix(uShade, uLit, light);
		// silver lining toward the sun, a warm rim at dawn and dusk
		vec3 vd = normalize(vWorldPos - uCam);
		float toSun = max(dot(vd, uSunDir), 0.0);
		float sc = toSun * toSun; sc *= sc; sc *= sc; sc *= sc;
		float l3 = lit * lit * lit;
		col += uRim * (sc * 0.6 + l3 * 0.35) * uRimAmt * (1.0 - thick * 0.5);
		col += vec3(0.9, 0.9, 1.0) * uFlash * 0.3;
		float fade = 1.0 - smoothstep(300.0, 470.0, r);
		gl_FragColor = vec4(col, cov * uOpacity * fade);
	}`;

const BOLT_VERT = `
	attribute vec3 aTan;
	attribute vec2 aT;         // x: 0 at the top .. 1 at the tip, y: which side of the channel
	attribute float aW;
	uniform float uWidth;
	varying float vS;
	varying float vT;
	void main() {
		vec4 mv = modelViewMatrix * vec4(position, 1.0);
		vec3 tn = normalize((modelViewMatrix * vec4(aTan, 0.0)).xyz);
		vec3 side = normalize(cross(tn, normalize(mv.xyz)));
		mv.xyz += side * aT.y * uWidth * aW * (1.0 - 0.55 * aT.x);
		vS = aT.y; vT = aT.x;
		gl_Position = projectionMatrix * mv;
	}`;

const BOLT_FRAG = `
	uniform vec3 uCol;
	uniform float uAlpha;
	varying float vS;
	varying float vT;
	void main() {
		float a = 1.0 - abs(vS);
		float core = a * a;
		gl_FragColor = vec4(mix(uCol, vec3(1.0), core), uAlpha * a * (1.0 - 0.7 * vT));
	}`;

/* ------------------------------------------------------------------ DayNight */
class DayNight {
	constructor(scene, camera) {
		if (DayNight.current && DayNight.current !== this) DayNight.current.dispose();   // a new world replaces the old sky
		DayNight.current = this;
		this.scene = scene;
		this.camera = camera;
		this.group = new THREE.Group();
		scene.add(this.group);

		// the sky dome: gradients, the sun and its glow, all in one shader
		this.skyMat = new THREE.ShaderMaterial({
			uniforms: {
				uZenith: { value: new THREE.Color(0.16, 0.41, 0.87) },
				uHorizon: { value: new THREE.Color(0.67, 0.79, 0.94) },
				uGlowCol: { value: new THREE.Color(1.0, 0.5, 0.25) },
				uRose: { value: new THREE.Color(0.92, 0.52, 0.46) },
				uShadow: { value: new THREE.Color(0.30, 0.30, 0.50) },
				uSunDir: { value: new THREE.Vector3(1, 0, 0) },
				uSunTint: { value: new THREE.Color(1.0, 0.96, 0.86) },
				uFog: { value: new THREE.Vector4(0.5, 0.6, 0.7, 0) },
				uGlow: { value: 0.0 },
				uRoseAmt: { value: 0.0 },
				uShadowAmt: { value: 0.0 },
				uHaze: { value: 1.0 },
				uSunDisc: { value: 1.0 },
			},
			vertexShader: SKY_VERT,
			fragmentShader: SKY_FRAG,
			side: THREE.BackSide,
			depthWrite: false,
			fog: false,
		});
		this.sky = new THREE.Mesh(new THREE.SphereGeometry(480, 48, 32), this.skyMat);
		this.sky.frustumCulled = false;
		this.sky.renderOrder = 1000;   // after the terrain: the ground's depth then culls every pixel it covers
		this.group.add(this.sky);

		// the moon (the sun is drawn by the dome's shader) and its halo
		this.moon = new THREE.Sprite(new THREE.SpriteMaterial({ map: paintMoonTexture(), transparent: true, depthWrite: false, fog: false }));
		this.moon.scale.set(38, 38, 1);
		this.moon.renderOrder = -1;
		this.moonGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: makeGlowTexture(0.7, 0.8, 1.0), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
		this.moonGlow.scale.set(120, 120, 1);
		this.moonGlow.renderOrder = -2;
		this.group.add(this.moon, this.moonGlow);

		// stars that twinkle, and the milky way: grains and a soft haze along a tilted band
		const rnd = mulberry32(0x57A2);
		const bandN = new THREE.Vector3(0.42, 0.65, 0.62).normalize();
		const sp = [], sd = [], sc = [];
		const star = (v, size, tw, a, r, g, b) => { sp.push(v.x * 440, v.y * 440, v.z * 440); sd.push(size, rnd() * 6.28, tw, a); sc.push(r, g, b); };
		const above = (v) => { v.y = Math.abs(v.y) * 0.96 + 0.04; return v.normalize(); };
		const v = new THREE.Vector3();
		for (let i = 0; i < 640; i++) {
			v.set(rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1);
			if (v.lengthSq() > 1 || v.lengthSq() < 0.01) { i--; continue; }
			above(v);
			const m = rnd(), size = m < 0.06 ? 3.2 + rnd() * 1.4 : m < 0.3 ? 1.9 + rnd() * 0.8 : 1.1 + rnd() * 0.7;
			const c = rnd();
			const col = c < 0.68 ? [1.0, 1.0, 1.0] : c < 0.86 ? [0.74, 0.84, 1.0] : [1.0, 0.88, 0.70];
			star(v, size, 0.25 + rnd() * 0.55, 0.55 + rnd() * 0.45, col[0], col[1], col[2]);
		}
		for (let made = 0; made < 1700;) {
			v.set(rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1);
			if (v.lengthSq() > 1 || v.lengthSq() < 0.01) continue;
			if (Math.abs(v.dot(bandN)) > 0.30 * (0.35 + rnd())) continue;   // only near the band
			above(v);
			const c = rnd();
			star(v, 0.9 + rnd() * 0.9, 0.15 + rnd() * 0.3, 0.25 + rnd() * 0.4, c < 0.6 ? 1.0 : 0.78, c < 0.6 ? 0.96 : 0.86, c < 0.6 ? 0.92 : 1.0);
			made++;
		}
		for (let made = 0; made < 900;) {
			// a direction near the band plane, the closer the more likely: a random vector minus most of its part along the normal
			v.set(rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1);
			if (v.lengthSq() > 1 || v.lengthSq() < 0.01) continue;
			const off = v.dot(bandN);
			if (rnd() > 0.12 + 0.88 * Math.exp(-off * off / 0.008)) continue;
			v.addScaledVector(bandN, -off * 0.85);
			if (v.lengthSq() < 0.02) continue;
			above(v);
			const c = rnd();
			star(v, 12 + rnd() * 20, 0.0, 0.010 + rnd() * 0.012, c < 0.7 ? 0.74 : 0.95, c < 0.7 ? 0.79 : 0.86, c < 0.7 ? 1.0 : 0.90);
			made++;
		}
		const starGeo = new THREE.BufferGeometry();
		starGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(sp), 3));
		starGeo.setAttribute('aStar', new THREE.BufferAttribute(new Float32Array(sd), 4));
		starGeo.setAttribute('aCol', new THREE.BufferAttribute(new Float32Array(sc), 3));
		this.starMat = new THREE.ShaderMaterial({
			uniforms: { uTime: { value: 0 }, uOpacity: { value: 0 }, uScale: { value: Math.min(window.devicePixelRatio || 1, 2) } },
			vertexShader: STAR_VERT,
			fragmentShader: STAR_FRAG,
			transparent: true,
			depthWrite: false,
			fog: false,
		});
		this.stars = new THREE.Points(starGeo, this.starMat);
		this.stars.frustumCulled = false;
		this.stars.renderOrder = -3;
		this.group.add(this.stars);

		// two cloud decks for depth: a low one with body, a high thin one
		this.clouds = this.makeClouds(1000, CLOUD_LOW_Y, 1);
		this.cloudsHigh = this.makeClouds(1600, CLOUD_HIGH_Y, 2);
		this.group.add(this.clouds, this.cloudsHigh);

		// a bolt of lightning: a ribbon that always faces the camera, with a wide glow round it
		this.bolt = new THREE.Group();
		// (widths are in blocks, at the bolt's distance of 170)
		this.boltCore = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.ShaderMaterial({
			uniforms: { uWidth: { value: 2.6 }, uAlpha: { value: 1 }, uCol: { value: new THREE.Color(1.0, 1.0, 1.0) } },
			vertexShader: BOLT_VERT, fragmentShader: BOLT_FRAG, transparent: true, depthWrite: false, fog: false,
		}));
		this.boltGlow = new THREE.Mesh(this.boltCore.geometry, new THREE.ShaderMaterial({
			uniforms: { uWidth: { value: 22 }, uAlpha: { value: 0.3 }, uCol: { value: new THREE.Color(0.58, 0.66, 1.0) } },
			vertexShader: BOLT_VERT, fragmentShader: BOLT_FRAG, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
		}));
		this.boltCore.renderOrder = 3;
		this.boltGlow.renderOrder = 4;
		this.boltCore.frustumCulled = false;
		this.boltGlow.frustumCulled = false;
		this.bolt.add(this.boltGlow, this.boltCore);
		this.bolt.visible = false;
		this.group.add(this.bolt);
		this._boltAge = 99;
		this._boltV = new THREE.Vector3();
		this._boltAz = 0;

		this.u = Mesher.uniforms();
		this.sunDir = new THREE.Vector3(1, 0, 0);     // where the sun stands
		this.lightDir = new THREE.Vector3(0, 1, 0);   // the sun by day, the moon by night
		this.sunHeight = 0;
		this.wet = 0;
		this._k = { k: [0, 0, 0, 0, 0] };
		for (const f of SKY_COLOURS) this._k[f] = new THREE.Color();
		this._rose = new THREE.Color(0.92, 0.52, 0.46);
		this._shadow = new THREE.Color(0.30, 0.30, 0.50);
		this._sunTint = new THREE.Color(1.0, 0.55, 0.25);
		this._c1 = new THREE.Color();
		this._c2 = new THREE.Color();
		this.time = 0.30;   // fraction of day [0..1): 0 = sunrise
		this.dayFactor = 1;
		this.flash = 0;     // lightning brightness 0..1 (the storm sets it to 1 to strike)
	}

	makeClouds(size, y, order) {
		const mat = new THREE.ShaderMaterial({
			uniforms: {
				uNoise: { value: paintCloudNoise() },
				uSunDir: { value: new THREE.Vector3(0, 1, 0) },
				uLit: { value: new THREE.Color(1, 1, 1) },
				uShade: { value: new THREE.Color(0.52, 0.58, 0.70) },
				uRim: { value: new THREE.Color(1.0, 0.6, 0.3) },
				uCam: { value: new THREE.Vector3() },
				uWind: { value: new THREE.Vector2(0.0045, 0.0018) },
				uTime: { value: 0 }, uCover: { value: 0.53 }, uOpacity: { value: 0.9 }, uScale: { value: 300 },
				uFlash: { value: 0 }, uRimAmt: { value: 0.3 },
			},
			vertexShader: CLOUD_VERT,
			fragmentShader: CLOUD_FRAG,
			transparent: true,
			depthWrite: false,
			side: THREE.DoubleSide,
			fog: false,
		});
		const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2), mat);
		mesh.position.y = y;
		mesh.renderOrder = order;
		mesh.frustumCulled = false;
		return mesh;
	}

	dispose() {
		this.scene.remove(this.group);
		this.group.traverse((o) => {
			if (o.geometry) o.geometry.dispose();
			if (o.material) o.material.dispose();
		});
		if (DayNight.current === this) DayNight.current = null;
	}

	/** sky light factor 0..1 (how bright the sun is). */
	dayLight() {
		const t = this.time;
		// sunrise 0..0.04, day 0.04..0.46, sunset 0.46..0.54, night 0.54..0.96
		if (t < 0.04) return t / 0.04;
		if (t < 0.46) return 1;
		if (t < 0.54) return 1 - (t - 0.46) / 0.08;
		if (t < 0.96) return 0;
		return (t - 0.96) / 0.04;
	}
	isNight() { return this.dayLight() < 0.3; }

	/** A lightning strike: a new bolt in front of the camera, and the flicker of its light. */
	strike() {
		// one crooked channel from under the clouds down to the horizon, with branches leaving it
		const TOP = 70, BOT = -10, n = 22;
		const main = [];
		let x = 0, z = 0;
		for (let i = 0; i <= n; i++) {
			main.push([x, TOP + (BOT - TOP) * (i / n), z]);
			x += (Math.random() - 0.5) * 15; z += (Math.random() - 0.5) * 5;
		}
		const lines = [[main, 1]];
		for (let b = 0; b < 4; b++) {
			const at = main[3 + Math.floor(Math.random() * (n - 7))];
			const pts = [at];
			const dir = Math.random() < 0.5 ? -1 : 1, m = 3 + Math.floor(Math.random() * 4);
			let px = at[0], pz = at[2];
			for (let i = 0; i < m; i++) { px += dir * (5 + Math.random() * 10); pz += (Math.random() - 0.5) * 6; pts.push([px, at[1] - (i + 1) * (7 + Math.random() * 5), pz]); }
			lines.push([pts, 0.45]);
		}
		const pos = [], tan = [], at = [], w = [], idx = [];
		for (const [pts, bw] of lines) {
			const base = pos.length / 3;
			for (let i = 0; i < pts.length; i++) {
				const a = pts[Math.max(0, i - 1)], c = pts[Math.min(pts.length - 1, i + 1)];
				const t = i / (pts.length - 1);
				for (const s of [-1, 1]) { pos.push(pts[i][0], pts[i][1], pts[i][2]); tan.push(c[0] - a[0], c[1] - a[1], c[2] - a[2]); at.push(t, s); w.push(bw); }
			}
			for (let i = 0; i < pts.length - 1; i++) { const q = base + i * 2; idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2); }
		}
		const g = this.boltCore.geometry;
		g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
		g.setAttribute('aTan', new THREE.BufferAttribute(new Float32Array(tan), 3));
		g.setAttribute('aT', new THREE.BufferAttribute(new Float32Array(at), 2));
		g.setAttribute('aW', new THREE.BufferAttribute(new Float32Array(w), 1));
		g.setIndex(idx);
		// in the sky in front of the camera (its x runs across the view, its z away from it)
		const fwd = this.camera.getWorldDirection(this._boltV);
		this._boltAz = Math.atan2(fwd.x, fwd.z) + (Math.random() - 0.5) * 2.6;
		this.bolt.visible = true;
		this._boltAge = 0;
	}

	update(dt, world, playerPos) {
		this.time = world.time;
		const weather = world.weather || { intensity: 0 };
		const wi = Math.min(1, weather.intensity || 0);
		const storm = wi > 0.05 && weather.type === 'storm' ? wi : 0;
		const wf = 1 - wi * 0.38;   // rain darkens the world

		// lightning: the storm raises `flash` to 1; a strike then flickers through a return stroke and dies away
		if (this.flash > 0.9 && this._boltAge > 0.7) this.strike();
		if (this._boltAge < 0.7) {
			const t = this._boltAge;
			this._boltAge += dt;
			this.flash = Math.min(1, Math.exp(-t * 16) + (t > 0.1 ? 0.8 * Math.exp(-(t - 0.1) * 9) : 0));
			if (this._boltAge >= 0.7) { this.bolt.visible = false; this.flash = 0; }
		} else {
			this.flash = Math.max(0, this.flash - dt * 2.2);
		}
		const fl = this.flash;
		let f = this.dayLight() * wf;
		this.dayFactor = f;
		// uDay: how much skylight contributes (night has moonlight ~0.13)
		this.u.uDay.value = Math.min(1.4, (0.13 + 0.87 * f) + fl * 0.9);

		// where the sun stands: it rises at time 0, is highest at 0.25 and sets at 0.5
		const sd = this.sunDir.set(Math.cos(this.time * Math.PI * 2), Math.sin(this.time * Math.PI * 2), SUN_TILT).normalize();
		const e = sd.y;
		this.sunHeight = e;
		const ld = this.lightDir;
		if (e >= 0) ld.copy(sd); else ld.copy(sd).multiplyScalar(-1);   // by night the moon, opposite the sun, is the light

		// the sky's colours for this height of the sun
		const K = SKY_KEYS, n = K.length;
		let i = 0;
		while (i < n - 2 && e > K[i + 1].e) i++;
		const ka = K[i], kb = K[i + 1];
		const kt = smooth01((e - ka.e) / (kb.e - ka.e));
		const k = this._k;
		for (const name of SKY_COLOURS) k[name].copy(ka[name]).lerp(kb[name], kt);
		for (let j = 0; j < 5; j++) k.k[j] = ka.k[j] + (kb.k[j] - ka.k[j]) * kt;
		const zen = k.zen, hor = k.hor, glow = k.glow, lit = k.lit, shade = k.shade, sun = k.sun;

		// rain closes the sky in: grey, and darker in a storm
		const c1 = this._c1, c2 = this._c2;
		if (wi > 0.001) {
			const g = 0.08 + 0.92 * f, g2 = 0.10 + 0.90 * f;
			zen.lerp(c1.setRGB(0.40, 0.44, 0.50).lerp(c2.setRGB(0.25, 0.27, 0.32), storm).multiplyScalar(g), wi * 0.85);
			hor.lerp(c1.setRGB(0.64, 0.67, 0.71).lerp(c2.setRGB(0.44, 0.46, 0.50), storm).multiplyScalar(g), wi * 0.85);
			lit.lerp(c1.setRGB(0.66, 0.68, 0.72).lerp(c2.setRGB(0.46, 0.47, 0.51), storm).multiplyScalar(g2), wi);
			shade.lerp(c1.setRGB(0.46, 0.48, 0.52).lerp(c2.setRGB(0.30, 0.31, 0.34), storm).multiplyScalar(g2), wi);
			sun.lerp(c1.setRGB(0.86, 0.89, 0.94), wi * 0.7);
			k.k[0] *= 1 - wi * 0.9; k.k[1] *= 1 - wi; k.k[2] *= 1 - wi; k.k[3] *= 1 - wi; k.k[4] = Math.max(k.k[4], wi);
		}
		// lightning washes everything toward white
		if (fl > 0.001) {
			zen.lerp(WASH, fl * 0.45); hor.lerp(WASH, fl * 0.5); lit.lerp(WASH, fl * 0.5); shade.lerp(WASH, fl * 0.4); sun.lerp(WASH, fl * 0.8);
		}

		// is the camera under water or in lava? Then the sky is lost in it.
		const cam = this.camera.position;
		const inBlock = world.getBlock(Math.floor(cam.x), Math.floor(cam.y), Math.floor(cam.z));
		const under = inBlock === blkId('water'), inLava = inBlock === blkId('lava');
		const lost = under || inLava ? 1 : 0;
		const su = this.skyMat.uniforms;
		su.uZenith.value.copy(zen);
		su.uHorizon.value.copy(hor);
		su.uGlowCol.value.copy(glow);
		su.uRose.value.copy(this._rose).multiplyScalar(0.35 + 0.65 * Math.max(f, 0.3));
		su.uShadow.value.copy(this._shadow).multiplyScalar(0.35 + 0.65 * Math.max(f, 0.3));
		su.uSunDir.value.copy(sd);
		su.uSunTint.value.copy(this._sunTint.setRGB(1.0, 0.55, 0.25).lerp(c1.setRGB(1.0, 0.96, 0.86), smooth01(e / 0.35)));
		su.uGlow.value = k.k[0];
		su.uRoseAmt.value = k.k[2];
		su.uShadowAmt.value = k.k[3];
		su.uHaze.value = k.k[4];
		su.uSunDisc.value = smooth01((e + 0.03) / 0.03) * (1 - lost);
		su.uFog.value.set(under ? 0.10 : 0.75, under ? 0.25 : 0.22, under ? 0.50 : 0.02, lost);
		this.sky.position.set(cam.x, cam.y, cam.z);

		// the moon, opposite the sun, and its halo
		const moonUp = clamp01(-e * 6) * (1 - lost);
		this.moon.position.set(cam.x - sd.x * 380, cam.y - sd.y * 380, cam.z - sd.z * 380);
		this.moonGlow.position.copy(this.moon.position);
		this.moon.material.opacity = moonUp;
		this.moonGlow.material.opacity = moonUp * 0.34;
		this.moon.visible = this.moonGlow.visible = moonUp > 0.01;

		// stars turn slowly across the sky and twinkle; they leave before the sun reaches the horizon; clouds and rain hide them
		this.stars.rotation.y = -this.time * Math.PI * 2;
		const t = performance.now() / 1000;
		this.starMat.uniforms.uTime.value = t;
		const starA = clamp01((-e - 0.02) / 0.10) * (1 - 0.85 * wi) * (1 - lost);
		this.starMat.uniforms.uOpacity.value = starA;
		this.stars.visible = starA > 0.01;

		// the clouds drift with the wind, follow the camera, and take the light
		const setDeck = (mesh, scale, wind, cover, opacity, rim) => {
			const cu = mesh.material.uniforms;
			mesh.position.x = cam.x; mesh.position.z = cam.z;
			cu.uSunDir.value.copy(ld);
			cu.uLit.value.copy(lit);
			cu.uShade.value.copy(shade);
			cu.uRim.value.copy(glow);
			cu.uCam.value.set(cam.x, cam.y, cam.z);
			cu.uWind.value.set(wind[0] * (1 + 2 * wi), wind[1] * (1 + 2 * wi));
			cu.uTime.value = t;
			cu.uScale.value = scale;
			cu.uCover.value = cover;
			cu.uOpacity.value = opacity * (1 - lost);
			cu.uFlash.value = fl;
			cu.uRimAmt.value = rim;
			mesh.visible = opacity > 0.01;
		};
		setDeck(this.clouds, 300, [0.0045, 0.0018], 0.53 + (0.12 + storm * 0.06 - 0.53) * wi, 0.92, k.k[1]);
		setDeck(this.cloudsHigh, 620, [-0.0022, 0.0035], 0.54, 0.38 * (1 - wi), k.k[1] * 0.5);

		// the bolt hangs in the sky it was struck in
		if (this.bolt.visible) {
			const az = this._boltAz, R = 170;
			this.bolt.position.set(cam.x + Math.sin(az) * R, cam.y, cam.z + Math.cos(az) * R);
			this.bolt.rotation.y = az;
			const a = Math.min(1, fl * 1.6) * (1 - lost);
			this.boltCore.material.uniforms.uAlpha.value = a;
			this.boltGlow.material.uniforms.uAlpha.value = 0.3 * a;
		}

		// what the terrain, water and lava are lit by
		const u = this.u;
		u.uSunDir.value.copy(ld);
		u.uSunK.value = Math.min(3.4, 1 / Math.max(Math.abs(ld.y), 0.3));
		u.uDirMix.value = 0.75 * (1 - 0.7 * wi) * (1 - 0.3 * fl);
		u.uSkyCol.value.copy(sun);
		u.uSkyLo.value.copy(hor);
		u.uSkyHi.value.copy(zen);
		// snow does not wet the ground
		const cold = ['snowy', 'mountains'].includes(world.gen.biomeAt(Math.floor(playerPos.x), Math.floor(playerPos.z)));
		this.wet += ((cold ? 0 : wi) - this.wet) * Math.min(1, dt * 1.5);
		u.uWet.value = this.wet;
		u.uNight.value = clamp01(1 - f * 3);
		u.uTime.value = t;
		// fog color matches the horizon
		u.uFogColor.value.copy(hor);
	}

	/** Human clock text. */
	clockText() {
		const mins = Math.floor(((this.time + 0.25) % 1) * 1440);
		const h = Math.floor(mins / 60), m = mins % 60;
		return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
	}

	setTime(t) { /* world.time is authoritative */ }
}
