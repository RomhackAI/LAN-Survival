/* Deterministic RNG + value noise. No dependencies. */
'use strict';

/** Integer hash → [0,1). Deterministic across sessions. */
function hash3i(x, y, z, seed) {
	let h = seed | 0;
	h = Math.imul(h ^ (x | 0), 0x9E3779B1); h ^= h >>> 15; h = Math.imul(h, 0x85EBCA6B); h ^= h >>> 13;
	h = Math.imul(h ^ (y | 0), 0xC2B2AE35); h ^= h >>> 16; h = Math.imul(h, 0x27D4EB2F); h ^= h >>> 15;
	h = Math.imul(h ^ (z | 0), 0x165667B1); h ^= h >>> 13; h = Math.imul(h, 0x9E3779B1); h ^= h >>> 16;
	return (h >>> 0) / 4294967296;
}
function hash2i(x, z, seed) { return hash3i(x, 0, z, seed); }

/** Mulberry32 — small, fast, seedable. */
function mulberry32(seed) {
	let a = seed >>> 0;
	return function () {
		a |= 0; a = (a + 0x6D2B79F5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** Seeded RNG convenience wrapper. */
class RNG {
	constructor(seed) { this.f = mulberry32(seed); }
	next() { return this.f(); }
	range(a, b) { return a + this.f() * (b - a); }
	int(n) { return Math.floor(this.f() * n); }               // [0, n)
	intRange(a, b) { return a + Math.floor(this.f() * (b - a + 1)); } // [a, b]
	chance(p) { return this.f() < p; }
	pick(arr) { return arr[Math.floor(this.f() * arr.length)]; }
}

/** Value noise, 2D, smooth (quintic) interpolation. */
function noise2(x, z, seed) {
	const xi = Math.floor(x), zi = Math.floor(z);
	const xf = x - xi, zf = z - zi;
	const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10);
	const v = zf * zf * zf * (zf * (zf * 6 - 15) + 10);
	const a = hash2i(xi, zi, seed), b = hash2i(xi + 1, zi, seed);
	const c = hash2i(xi, zi + 1, seed), d = hash2i(xi + 1, zi + 1, seed);
	return (a + (b - a) * u) + ((c + (d - c) * u) - (a + (b - a) * u)) * v; // 0..1
}

/** Fractal Brownian motion over noise2. Returns 0..1. */
function fbm2(x, z, seed, octaves, lacunarity, gain) {
	octaves = octaves || 4; lacunarity = lacunarity || 2.0; gain = gain || 0.5;
	let amp = 1, freq = 1, sum = 0, norm = 0;
	for (let i = 0; i < octaves; i++) {
		sum += amp * noise2(x * freq, z * freq, seed + i * 1013);
		norm += amp;
		amp *= gain; freq *= lacunarity;
	}
	return sum / norm;
}

/** Ridged noise 0..1 (sharp mountain crests). */
function ridge2(x, z, seed, octaves) {
	let amp = 1, freq = 1, sum = 0, norm = 0;
	for (let i = 0; i < (octaves || 4); i++) {
		const n = 1.0 - Math.abs(noise2(x * freq, z * freq, seed + i * 7717) * 2 - 1);
		sum += amp * n * n;
		norm += amp;
		amp *= 0.5; freq *= 2;
	}
	return sum / norm;
}

/** Value noise, 3D. */
function noise3(x, y, z, seed) {
	const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
	const xf = x - xi, yf = y - yi, zf = z - zi;
	const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10);
	const v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
	const w = zf * zf * zf * (zf * (zf * 6 - 15) + 10);
	const c000 = hash3i(xi, yi, zi, seed), c100 = hash3i(xi + 1, yi, zi, seed);
	const c010 = hash3i(xi, yi + 1, zi, seed), c110 = hash3i(xi + 1, yi + 1, zi, seed);
	const c001 = hash3i(xi, yi, zi + 1, seed), c101 = hash3i(xi + 1, yi, zi + 1, seed);
	const c011 = hash3i(xi, yi + 1, zi + 1, seed), c111 = hash3i(xi + 1, yi + 1, zi + 1, seed);
	const x00 = c000 + (c100 - c000) * u, x10 = c010 + (c110 - c010) * u;
	const x01 = c001 + (c101 - c001) * u, x11 = c011 + (c111 - c011) * u;
	const y0 = x00 + (x10 - x00) * v, y1 = x01 + (x11 - x01) * v;
	return y0 + (y1 - y0) * w; // 0..1
}
