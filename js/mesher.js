/* Chunk meshing: face culling, per-vertex AO + smooth light, custom shapes.
   Three geometry buckets per chunk: opaque, cutout, water. */
'use strict';

/** Double a typed buffer's capacity (the old contents are kept). */
function growTyped(a, T) {
	const b = new T(a.length * 2);
	b.set(a);
	return b;
}
const WHITE = [1, 1, 1];
const FRONT3 = [[0, 0, 1], [1, 0, 0], [0, 0, -1], [-1, 0, 0]];   // facing index -> front direction

/* ------------------------------------------------------------------ materials */
const Mesher = {
	_uniforms: null,
	_mats: null,

	uniforms() {
		if (!this._uniforms) {
			this._uniforms = {
				uAtlas: { value: null },
				uDay: { value: 1.0 },
				uTime: { value: 0 },
				uAlpha: { value: 1.0 },
				uFogColor: { value: new THREE.Color(0.53, 0.71, 0.92) },
				uFogNear: { value: 40 },
				uFogFar: { value: 90 },
				uLightPos: { value: new THREE.Vector3(0, -999, 0) },
				uLightLevel: { value: 0 },
				// light and weather, written every frame by DayNight (the names are the interface)
				uSunDir: { value: new THREE.Vector3(0, 1, 0) },     // where the light comes from: the sun by day, the moon by night
				uSunK: { value: 1 },                               // 1 / height of the light: a low sun reaches further round corners
				uDirMix: { value: 0.75 },                          // how far the faces turn with the sun (an overcast sky flattens it)
				uSkyCol: { value: new THREE.Color(1, 1, 1) },       // the colour of the daylight on the ground
				uSkyLo: { value: new THREE.Color(0.6, 0.75, 0.9) }, // the sky at the horizon, and at the zenith: what water mirrors
				uSkyHi: { value: new THREE.Color(0.2, 0.45, 0.9) },
				uWet: { value: 0 },                                // rain: 0 dry .. 1 pouring
				uNight: { value: 0 },                              // 0 by day .. 1 at night
				uCellTex: { value: null },                         // slow cells for lava, light nets in shallow water (see cellTexture)
			};
			this._uniforms.uAtlas.value = atlasTexture;
		}
		return this._uniforms;
	},

	/** A seamless tile of cells: its red channel is the distance from the border of coarse cells,
	    its green channel the same for fine ones (0 on the crust between cells, 1 at their hearts).
	    Painted once: the lava shader drifts two copies of it over the surface, water lays two
	    over the ground beneath it. */
	cellTexture() {
		if (this._cellTex) return this._cellTex;
		const N = 128, data = new Uint8ClampedArray(N * N * 4);
		const lattice = (cells, seed) => {
			const jx = new Float32Array(cells * cells), jy = new Float32Array(cells * cells);
			for (let i = 0; i < cells * cells; i++) { jx[i] = 0.05 + hash2i(i, 1, seed) * 0.9; jy[i] = 0.05 + hash2i(i, 7, seed) * 0.9; }
			return { cells, jx, jy };
		};
		// F2 - F1 around (u, v): small near a cell's border, large in its middle
		const edge = (L, u, v) => {
			const c = L.cells, cx = Math.floor(u * c), cy = Math.floor(v * c);
			let f1 = 9, f2 = 9;
			for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
				const gx = cx + i, gy = cy + j;
				const k = ((gy % c + c) % c) * c + ((gx % c + c) % c);
				const dx = (gx + L.jx[k]) / c - u, dy = (gy + L.jy[k]) / c - v, d = dx * dx + dy * dy;
				if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) f2 = d;
			}
			return Math.min(1, (Math.sqrt(f2) - Math.sqrt(f1)) * c * 1.7);
		};
		const A = lattice(6, 51), B = lattice(12, 97);
		for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
			const i = (y * N + x) * 4;
			data[i] = edge(A, x / N, y / N) * 255;
			data[i + 1] = edge(B, x / N, y / N) * 255;
			data[i + 3] = 255;
		}
		const cv = document.createElement('canvas');
		cv.width = N; cv.height = N;
		cv.getContext('2d').putImageData(new ImageData(data, N, N), 0, 0);
		const t = new THREE.CanvasTexture(cv);
		t.wrapS = t.wrapT = THREE.RepeatWrapping;
		t.magFilter = THREE.LinearFilter;
		t.minFilter = THREE.LinearMipmapLinearFilter;
		this._cellTex = t;
		return t;
	},

	/* Every bucket shares one code path; the defines pick the differences. Alongside the
	   light each vertex carries `aext`: bits 0-2 say which way its face looks (+x +y +z -x -y -z
	   = 0..5), so the faces can turn toward the sun; bit 3 "touches water" (a waterline on
	   banks, light patterns on the ground under water), bit 4 "lights itself", bit 5 "glossy"
	   (glass in the cutout bucket, ice in the water bucket). */
	_shaderCode(defines) {
		const d = defines || '';
		const isWater = d.includes('WATER'), isLava = d.includes('LAVA'), isCut = d.includes('CUTOUT');
		const VARYINGS = `
				varying vec3 vLight;
				varying vec3 vTint;
				varying vec2 vUv;
				varying vec3 vWorldPos;
				varying float vFogDepth;
				varying vec3 vN;
				varying vec3 vFlag;`;
		// the held torch or lantern: a pool of warm light that fades out by ten blocks
		const HELD = `
					if (uLightLevel > 0.0) {
						vec3 dl = vWorldPos - uLightPos;
						float s = max(1.0 - dot(dl, dl) * 0.01, 0.0);
						block = max(block, uLightLevel * s * s);
					}`;
		// light common to everything lit by the world (not lava)
		const LIGHT = `
					float sky = vLight.x * uDay;
					float block = vLight.y;
					${HELD}
					// daylight takes the sky's colour; torches, lava and lanterns burn warm, redder where they fade
					vec3 l = max(uSkyCol * sky, block * mix(vec3(1.0, 0.46, 0.16), vec3(1.0, 0.88, 0.70), block));`;
		let body;
		if (isLava) {
			body = `
					// two drifting copies of the cell tile: dark crust between slowly heaving cells, hot hearts
					vec2 lp = mix(vec2(vWorldPos.x + vWorldPos.z, vWorldPos.y), vWorldPos.xz, step(0.5, vN.y));
					float c1 = texture2D(uCellTex, lp * 0.17 + vec2(uTime * 0.0045, uTime * 0.0028)).r;
					float c2 = texture2D(uCellTex, lp * 0.33 + vec2(0.37 - uTime * 0.006, uTime * 0.004)).g;
					float heat = clamp((c1 * 0.62 + c2 * 0.38) * 0.9 + (0.5 + 0.5 * sin(uTime * 0.7 + lp.x * 0.35 + lp.y * 0.27)) * 0.2, 0.0, 1.0);
					col = tex.rgb * (0.6 + 0.8 * heat) + vec3(0.6, 0.17, 0.0) * heat * heat * 0.6;
					col *= 1.0 + 0.25 * uNight;
					alpha = 1.0;`;
		} else if (isWater) {
			body = `
					${LIGHT}
					float ice = vFlag.z;
					float up = step(0.5, abs(vN.y));
					vec3 N = gl_FrontFacing ? vN : -vN;
					float c1 = 0.0, c2 = 0.0, c3 = 0.0;
					if (up > 0.5) {
						// ripples: three waves rolling different ways, frozen ones on ice. Their slopes bend the light.
						vec2 p = vWorldPos.xz;
						c1 = cos(p.x * 1.9 + p.y * 0.9 + uTime * 2.1);
						c2 = cos(p.x * -1.3 + p.y * 2.3 + uTime * 2.7);
						c3 = cos(p.x * 4.1 - p.y * 3.4 + uTime * 3.6);
						N = normalize(N + vec3(c1 * 0.065 - c2 * 0.03 + c3 * 0.05, 0.0, c1 * 0.03 + c2 * 0.06 - c3 * 0.04) * (1.0 - ice));
					}
					vec3 V = normalize(cameraPosition - vWorldPos);
					float ndv = max(dot(N, V), 0.0);
					float g = 1.0 - ndv;
					g *= g; g *= g;
					float depth = vTint.g;      // 0 one block deep .. 1 six or more
					vec3 body = tex.rgb * l * mix(vec3(1.12, 1.16, 1.04), vec3(0.62, 0.84, 1.18), depth);
					// the further the look through it, the deeper and colder it gets
					body = mix(body, body * vec3(0.5, 0.7, 1.0), g * (1.0 - ice));
					if (!gl_FrontFacing) {
						// seen from under the surface: a window onto the sky overhead, a dark mirror all round it, ripples over both
						float win = smoothstep(0.60, 0.72, ndv);
						float shim = 0.82 + 0.36 * (c1 * 0.6 + c2 * 0.4) * (1.0 - ice);
						col = mix(body * vec3(0.45, 0.62, 0.9), uSkyLo * (0.6 + 0.4 * uDay) * 1.15, win * (1.0 - ice * 0.6)) * shim;
						alpha = 0.86 - 0.4 * win * (1.0 - ice);
					} else {
						float F = 0.05 + 0.95 * g;      // at a grazing angle water mirrors the sky
						vec3 R = reflect(-V, N);
						vec3 refl = mix(uSkyLo, uSkyHi, clamp(R.y * 3.0 + 0.15, 0.0, 1.0)) * (0.55 + 0.45 * uDay);
						vec3 Hh = normalize(V + uSunDir);
						float s = max(dot(N, Hh), 0.0);
						s *= s; s *= s; s *= s; s *= s;
						float sheen = s;                // ^16: broad, for ice
						s *= s; s *= s; s *= s; s *= s;
						// a fine chop breaks the sun's path across the water into sparkles
						float chop = cos(vWorldPos.x * 9.1 + vWorldPos.z * 7.3 + uTime * 4.0) * cos(vWorldPos.x * -6.7 + vWorldPos.z * 8.9 - uTime * 3.3);
						float glint = mix(sheen * 0.35, s * (0.7 + 0.6 * c3) * smoothstep(0.1, 0.9, chop), 1.0 - ice) * step(0.0, uSunDir.y);
						col = mix(body, refl, F) + mix(uSkyCol, vec3(1.0, 0.97, 0.9), 0.6) * (0.3 + 0.7 * uDay) * glint * 1.4;
						// a line of foam where the surface meets a bank
						float foam = (1.0 - smoothstep(0.02, 0.16, vTint.r)) * up * (1.0 - ice);
						col = mix(col, vec3(0.93, 0.97, 1.0) * (0.3 + 0.7 * max(uDay, block)), foam * (0.55 + 0.3 * sin(uTime * 2.0 + vWorldPos.x * 3.1 + vWorldPos.z * 2.3)));
						alpha = max(mix(mix(0.40, 0.86, depth), 0.97, F), foam * 0.9);
						if (ice > 0.5) alpha = 0.9;
					}
					// a cross-section through water (a fall, water behind glass): darker toward the bottom of each block
					col *= mix(0.62 + 0.38 * fract(vWorldPos.y), 1.0, up);`;
		} else {
			const gloss = isCut ? `
					if (vFlag.z > 0.5) {
						// glass catches a cool sheen at the edges
						vec3 V = normalize(cameraPosition - vWorldPos);
						float fr = 1.0 - abs(dot(vN, V));
						fr *= fr; fr *= fr;
						col += vec3(0.75, 0.88, 1.0) * fr * 0.55 * (0.3 + 0.7 * uDay);
					}` : '';
			body = `
					${LIGHT}
					l = max(l, vFlag.y);                        // what lights itself shows its own colour
					l = max(l, vec3(0.015));                    // unlit corners keep a silhouette
					l = mix(l, l * l * (3.0 - 2.0 * l), 0.22);  // a gentle S-curve: nothing flat
					vec3 alb = tex.rgb * vTint;
					// rain wets whatever the sky reaches
					float wet = uWet * step(0.996, vLight.z) * (0.4 + 0.6 * max(vN.y, 0.0));
					// banks wear a dark, wet band up from the waterline
					float band = vFlag.x * (1.0 - abs(vN.y)) * (1.0 - smoothstep(0.80, 1.0, fract(vWorldPos.y)));
					float wl = wet + band * 0.7;
					float k = 1.0 - 0.26 * wl;
					alb = mix(vec3(dot(alb, vec3(0.3, 0.5, 0.2)) * k), alb * k, 1.0 + 0.4 * wl);   // darker, more saturated
					col = alb * l;
					if (vFlag.x > 0.5 && vN.y > 0.5) {
						// light patterns wandering over the ground under water: two drifting nets of cell borders, brightest where they cross
						vec2 cp = vWorldPos.xz * 0.30;
						float c1 = texture2D(uCellTex, cp + vec2(uTime * 0.021, uTime * 0.013)).r;
						float c2 = texture2D(uCellTex, cp * 1.27 + vec2(0.41 - uTime * 0.017, 0.23 + uTime * 0.011)).r;
						float ca = 1.0 - min(c1, c2);
						ca *= ca; ca *= ca; ca *= ca; ca *= ca;
						col += tex.rgb * vTint * ca * 0.28 * uDay * vLight.z;
					}
					if (wl > 0.002) {
						// wet stone shines
						vec3 V = normalize(cameraPosition - vWorldPos);
						vec3 Hh = normalize(V + uSunDir);
						float ndh = max(dot(vN, Hh), 0.0);
						ndh *= ndh; ndh *= ndh; ndh *= ndh; ndh *= ndh;
						float fr = 1.0 - max(dot(vN, V), 0.0);
						fr *= fr; fr *= fr;
						col += uSkyCol * (ndh * 0.35 + fr * 0.10) * wl * step(0.0, uSunDir.y);
					}
					${gloss}`;
		}
		return {
			vertexShader: `
				attribute vec3 alight;
				attribute float aext;
				${VARYINGS}
				uniform float uTime;
				uniform vec3 uSunDir;
				uniform float uSunK;
				uniform float uDirMix;
				void main() {
					vUv = uv;
					float e = aext;
					float ni = mod(floor(e + 0.5), 8.0);
					float fl = floor(e / 8.0);
					vFlag = vec3(mod(fl, 2.0), mod(floor(fl / 2.0), 2.0), floor(fl / 4.0));
					float nx = (ni < 0.5) ? 1.0 : (ni > 2.5 && ni < 3.5) ? -1.0 : 0.0;
					float ny = (ni > 0.5 && ni < 1.5) ? 1.0 : (ni > 3.5 && ni < 4.5) ? -1.0 : 0.0;
					float nz = (ni > 1.5 && ni < 2.5) ? 1.0 : (ni > 4.5) ? -1.0 : 0.0;
					vec3 n = vec3(nx, ny, nz);
					vN = n;
					// the classic shade of a face by its direction ...
					float faceS = 0.65 + 0.17 * abs(nz) + 0.35 * max(ny, 0.0) - 0.10 * max(-ny, 0.0);
					// ... turned toward the light: a face that faces the sun catches more of it, the rest falls back to the sky
					float ndl = max(dot(n, uSunDir), 0.0) * uSunK;
					float dirF = 0.58 + 0.42 * min(ndl, 1.0);
					float ao = alight.z;
					vLight = vec3(alight.x * ao * mix(faceS, dirF, uDirMix), alight.y * ao * faceS, alight.x);
					vTint = color;
					vec4 wp = modelMatrix * vec4(position, 1.0);
					${isWater ? `
					// only the top vertices ride the waves (0.875 above the block's floor; ice stands still)
					float top = step(0.5, fract(position.y));
					float wav = sin(wp.x * 1.9 + wp.z * 0.9 + uTime * 2.1) * 0.028 + sin(wp.x * -1.3 + wp.z * 2.3 + uTime * 2.7) * 0.02 + sin(wp.x * 4.1 - wp.z * 3.4 + uTime * 3.6) * 0.008;
					wp.y += (1.0 - vFlag.z) * top * (wav - 0.028);` : ''}
					${isLava ? `
					// lava heaves slowly
					wp.y += step(0.5, fract(position.y)) * (sin(uTime * 0.6 + wp.x * 0.8 + wp.z * 0.6) - 1.0) * 0.015;` : ''}
					${d.includes('SWAY') ? `
					// gentle wind sway: strongest at the top of each plant block
					float swayW = fract(wp.y);
					wp.x += sin(uTime * 1.7 + wp.x * 1.1 + wp.z * 0.8) * 0.045 * swayW;
					wp.z += cos(uTime * 1.4 + wp.x * 0.9 + wp.z * 1.2) * 0.038 * swayW;` : ''}
					vWorldPos = wp.xyz;
					vec4 mv = viewMatrix * wp;
					vFogDepth = -mv.z;
					gl_Position = projectionMatrix * mv;
				}`,
			fragmentShader: `
				uniform sampler2D uAtlas;
				uniform sampler2D uCellTex;
				uniform float uDay;
				uniform float uTime;
				uniform float uAlpha;
				uniform vec3 uFogColor;
				uniform float uFogNear;
				uniform float uFogFar;
				uniform vec3 uLightPos;
				uniform float uLightLevel;
				uniform vec3 uSunDir;
				uniform vec3 uSkyCol;
				uniform vec3 uSkyLo;
				uniform vec3 uSkyHi;
				uniform float uWet;
				uniform float uNight;
				${VARYINGS}
				void main() {
					vec4 tex = texture2D(uAtlas, vUv);
					${isCut ? 'if (tex.a < 0.5) discard;' : ''}
					vec3 col;
					float alpha = tex.a * uAlpha;
					${body}
					float fogF = smoothstep(uFogNear, uFogFar, vFogDepth);
					col = mix(col, uFogColor, fogF);
					gl_FragColor = vec4(col, alpha);
				}`
		};
	},

	mats() {
		if (this._mats) return this._mats;
		const u = this.uniforms();
		u.uCellTex.value = this.cellTexture();
		const mk = (defines, extra) => {
			const code = this._shaderCode(defines);
			const m = new THREE.ShaderMaterial({
				uniforms: u,
				vertexShader: code.vertexShader,
				fragmentShader: code.fragmentShader,
				vertexColors: true,   // declares the per-vertex 'color' (tint) attribute
				...extra,
			});
			return m;
		};
		this._mats = {
			opaque: mk('', {}),
			cutout: mk('CUTOUT', { side: THREE.DoubleSide }),
			foliage: mk('CUTOUT SWAY', { side: THREE.DoubleSide }),
			water: mk('WATER CUTOUT', { transparent: true, depthWrite: false, side: THREE.DoubleSide }),
			// lava glows (it carries its own light), so it is opaque and needs no transparency
			lava: mk('LAVA', { side: THREE.DoubleSide }),
		};
		return this._mats;
	},

	/* ---------------------------------------------------------- face tables */
	FACES: [
		{ n: [1, 0, 0], c: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]], ax: 'z', flipU: true },
		{ n: [-1, 0, 0], c: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]], ax: 'z', flipU: false },
		{ n: [0, 1, 0], c: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]], ax: 'x', top: true },
		{ n: [0, -1, 0], c: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], ax: 'x', bottom: true },
		{ n: [0, 0, 1], c: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], ax: 'x', flipU: false },
		{ n: [0, 0, -1], c: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]], ax: 'x', flipU: true },
	],
	SHADE: [0.65, 0.65, 1.0, 0.55, 0.82, 0.82],   // +x -x +y -y +z -z: the classic shade by direction (the shader turns it toward the sun)
	AO_F: [0.5, 0.68, 0.85, 1.0],
	NCODE: [0, 3, 1, 4, 2, 5],   // FACES index -> face code of _shaderCode (+x +y +z -x -y -z = 0..5)
	CULL_SAME: null,

	/* UV rect of a whole tile. */
	tileUVOf(idx) { return tileUV(idx); },

	/* UV rect of a pixel sub-region of a tile. */
	tileUVRegion(idx, px0, py0, px1, py1) {
		const cx = idx % ATLAS_TILES, cy = Math.floor(idx / ATLAS_TILES);
		const u0 = (cx * TILE + px0 + 0.02) / ATLAS_PX;
		const u1 = (cx * TILE + px1 - 0.02) / ATLAS_PX;
		const v1 = 1 - (cy * TILE + py0 + 0.02) / ATLAS_PX;
		const v0 = 1 - (cy * TILE + py1 - 0.02) / ATLAS_PX;
		return { u0, v0, u1, v1 };
	},

	/* ---------------------------------------------------------- build */
	/** Copy this chunk and a one-block border from its neighbours into flat arrays.
	    A mesh makes tens of thousands of block and light lookups around faces; array
	    reads are several times cheaper than the world's keyed lookups. Returns null
	    * (and the world lookups stay in use) when the neighbours are not generated. */
	snapshot(c, world) {
		const P = CHUNK + 2, H = WORLD_H;
		const pad = this._pad || (this._pad = { b: new Uint8Array(P * H * P), s: new Uint8Array(P * H * P), l: new Uint8Array(P * H * P) });
		const nb = [];
		for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
			if (!dx && !dz) continue;
			const n = world.chunks.get(ckey(c.cx + dx, c.cz + dz));
			if (!n || !n.generated) return null;
			nb[(dx + 1) * 3 + (dz + 1)] = n;
		}
		for (let x = -1; x <= CHUNK; x++) for (let z = -1; z <= CHUNK; z++) {
			const inX = x >= 0 && x < CHUNK, inZ = z >= 0 && z < CHUNK;
			const src = inX && inZ ? c : nb[((x < 0 ? 0 : x >= CHUNK ? 2 : 1)) * 3 + (z < 0 ? 0 : z >= CHUNK ? 2 : 1)];
			const off = ((x + 1) * P + (z + 1)) * H;
			const so = (x & 15) + (z & 15) * CHUNK;
			for (let y = 0; y < H; y++) {
				const i = y * CHUNK * CHUNK + so;
				pad.b[off + y] = src.blocks[i]; pad.s[off + y] = src.sky[i]; pad.l[off + y] = src.light[i];
			}
		}
		const ox = c.cx * CHUNK, oz = c.cz * CHUNK;
		return {
			b: (x, y, z) => y < 0 || y >= H ? 0 : pad.b[((x - ox + 1) * P + (z - oz + 1)) * H + y],
			s: (x, y, z) => y >= H ? 15 : y < 0 ? 0 : pad.s[((x - ox + 1) * P + (z - oz + 1)) * H + y],
			l: (x, y, z) => y < 0 || y >= H ? 0 : pad.l[((x - ox + 1) * P + (z - oz + 1)) * H + y],
		};
	},

	buildChunk(world, c) {
		if (!this.CULL_SAME) {
			this.CULL_SAME = new Set([blkId('glass'), blkId('glass_pane'), blkId('leaves_oak'), blkId('leaves_pine'), blkId('ice')]);
		}
		const buckets = {
			opaque: this.newBucket(), cutout: this.newBucket(), foliage: this.newBucket(), water: this.newBucket(), lava: this.newBucket(),
		};
		const blocks = c.blocks;
		const ox = c.cx * CHUNK, oz = c.cz * CHUNK;
		let getB = (x, y, z) => world.getBlock(x, y, z);
		let getSky = (x, y, z) => world.getSky(x, y, z);
		let getBL = (x, y, z) => world.getBlockLight(x, y, z);
		const fastGet = this.snapshot(c, world);
		if (fastGet) { getB = fastGet.b; getSky = fastGet.s; getBL = fastGet.l; }

		// biome tint per column (grass tops, leaves, plants)
		const BIOME_TINT = {			plains: [1.03, 1.0, 0.72], forest: [0.9, 1.06, 0.84], snowy: [0.74, 0.88, 0.95],
			mountains: [0.87, 0.98, 0.84], desert: [1.05, 1.0, 0.75], beach: [1.03, 1.0, 0.78],
			ocean: [1.0, 1.0, 1.0],
		};
		const tints = new Float32Array(CHUNK * CHUNK * 3);
		for (let lz = 0; lz < CHUNK; lz++) {
			for (let lx = 0; lx < CHUNK; lx++) {
				const b = world.gen.biomeAt(ox + lx, oz + lz);
				const t = BIOME_TINT[b] || [1, 1, 1];
				const i = (lz * CHUNK + lx) * 3;
				tints[i] = t[0]; tints[i + 1] = t[1]; tints[i + 2] = t[2];
			}
		}
		const tintAt = (lx, lz) => {
			const i = (lz * CHUNK + lx) * 3;
			return [tints[i], tints[i + 1], tints[i + 2]];
		};

		// light/heat emitters for ambient particles (flames & smoke)
		const torchId = blkId('torch'), campfireId = blkId('campfire'), lavaId = blkId('lava');
		const furnLit = blkId('furnace_lit'), smLit = blkId('smoker_lit'), blastLit = blkId('blast_furnace_lit');
		c.emitters = [];

		for (let y = 0; y < WORLD_H; y++) {
			for (let lz = 0; lz < CHUNK; lz++) {
				for (let lx = 0; lx < CHUNK; lx++) {
					const id = blocks[cIdx(lx, y, lz)];
					if (id === 0) continue;
					const def = B.list[id];
					if (!def) continue;
					const wx = ox + lx, wz = oz + lz;
					const shape = def.shape;
					// plain cubes, plants and fluids carry no meta: skip the lookup for them
					const meta = def.noMeta ? null : world.meta.get(bkey(wx, y, wz));
					if (id === torchId || id === campfireId) {
						c.emitters.push([wx, y, wz, 'flame']);
					} else if (id === furnLit || id === smLit || id === blastLit) {
						c.emitters.push([wx, y, wz, 'smoke']);
					} else if (id === lavaId) {
						c.emitters.push([wx, y, wz, 'lava']);
					}
					if (shape === 'cube' || shape === 'cactus') {
						// tint grass tops & all leaf faces by biome
						let tint = null;
						if ((def.name === 'grass' || def.name === 'leaves_oak' || def.name === 'leaves_pine')) tint = tintAt(lx, lz);
						this.emitCube(buckets, world, wx, y, wz, id, def, meta, getB, getSky, getBL, tint);
					} else if (shape === 'liquid' || def.name === 'ice') {
						this.emitLiquid(buckets, world, wx, y, wz, id, def, getB, getSky, getBL);
					} else {
						// plants (cross shapes) sway in the wind and carry the biome tint;
						// cobwebs hang still and stay white
						const isPlant = shape === 'cross' && !def.noSway;
						this.emitCustom(buckets, world, wx, y, wz, id, def, meta, getB, getSky, getBL, isPlant && !/^(flower_|mushroom_|wheat_)/.test(def.name) ? tintAt(lx, lz) : null, isPlant);
					}
				}
			}
		}

		// replace meshes
		this.disposeChunkMeshes(c, true);
		const mats = this.mats();
		c.meshO = this.makeMesh(buckets.opaque, mats.opaque, ox, oz);
		c.meshC = this.makeMesh(buckets.cutout, mats.cutout, ox, oz);
		c.meshF = this.makeMesh(buckets.foliage, mats.foliage, ox, oz);
		c.meshW = this.makeMesh(buckets.water, mats.water, ox, oz);
		c.meshL = this.makeMesh(buckets.lava, mats.lava, ox, oz);
		if (c.meshO) world.group.add(c.meshO);
		if (c.meshC) world.group.add(c.meshC);
		if (c.meshF) world.group.add(c.meshF);
		if (c.meshW) world.group.add(c.meshW);
		if (c.meshL) world.group.add(c.meshL);
		c.meshed = true;
	},

	makeMesh(b, mat, ox, oz) {
		if (b.ni === 0) return null;
		const g = new THREE.BufferGeometry();
		g.setAttribute('position', new THREE.BufferAttribute(b.pos.subarray(0, b.nv * 3), 3));
		g.setAttribute('uv', new THREE.BufferAttribute(b.uv.subarray(0, b.nv * 2), 2));
		// light and tint were written as bytes already (normalized attributes)
		g.setAttribute('alight', new THREE.BufferAttribute(b.lig.subarray(0, b.nv * 3), 3, true));
		g.setAttribute('color', new THREE.BufferAttribute(b.tin.subarray(0, b.nv * 3), 3, true));
		// which way each vertex's face looks, and its flags (one byte, read whole: see _shaderCode)
		g.setAttribute('aext', new THREE.BufferAttribute(b.ext.subarray(0, b.nv), 1));
		g.setIndex(new THREE.BufferAttribute(b.idx.subarray(0, b.ni), 1));
		g.computeBoundingSphere();
		const mesh = new THREE.Mesh(g, mat);
		mesh.position.set(ox, 0, oz);
		mesh.matrixAutoUpdate = false;
		mesh.updateMatrix();
		return mesh;
	},

	disposeChunkMeshes(c, keepFlag) {
		for (const k of ['meshO', 'meshC', 'meshF', 'meshW', 'meshL']) {
			if (c[k]) {
				c[k].parent && c[k].parent.remove(c[k]);
				c[k].geometry.dispose();
				c[k] = null;
			}
		}
	},
	disposeChunk(c) { this.disposeChunkMeshes(c); c.meshed = false; },

	/* ---------------------------------------------------------- geometry buffers */
	/** One chunk's worth of geometry, written vertex by vertex into typed arrays. The
	    old version pushed every number onto plain lists (about 130,000 pushes per
	    chunk) and copied them afterwards; writing in place roughly halves the work. */
	newBucket() {
		const B = {
			pos: new Float32Array(4096), uv: new Float32Array(4096), lig: new Uint8Array(4096), tin: new Uint8Array(4096), ext: new Uint8Array(4096), idx: new Uint32Array(8192), nv: 0, ni: 0,
			/** Add one vertex; returns its index. Light, tint and shade are 0..1 and stored as bytes;
			    ext is the face code and flags of _shaderCode (0..63), stored whole. */
			vert(px, py, pz, u, v, sky, blk, shade, r, g, b, ext) {
				const n = this.nv;
				if (n * 3 + 3 > this.pos.length) {
					this.pos = growTyped(this.pos, Float32Array); this.lig = growTyped(this.lig, Uint8Array); this.tin = growTyped(this.tin, Uint8Array);
				}
				if (n * 2 + 2 > this.uv.length) this.uv = growTyped(this.uv, Float32Array);
				if (n >= this.ext.length) this.ext = growTyped(this.ext, Uint8Array);
				const i3 = n * 3, i2 = n * 2;
				this.pos[i3] = px; this.pos[i3 + 1] = py; this.pos[i3 + 2] = pz;
				this.uv[i2] = u; this.uv[i2 + 1] = v;
				this.lig[i3] = sky > 1 ? 255 : sky * 255; this.lig[i3 + 1] = blk > 1 ? 255 : blk * 255; this.lig[i3 + 2] = shade > 1 ? 255 : shade * 255;
				this.tin[i3] = r > 1 ? 255 : r * 255; this.tin[i3 + 1] = g > 1 ? 255 : g * 255; this.tin[i3 + 2] = b > 1 ? 255 : b * 255;
				this.ext[n] = ext;
				this.nv = n + 1;
				return n;
			},
			/** Two triangles over the last four vertices (anisotropy-corrected order). */
			quad(vi) {
				if (this.ni + 6 > this.idx.length) this.idx = growTyped(this.idx, Uint32Array);
				const a = this.idx, n = this.ni;
				a[n] = vi; a[n + 1] = vi + 1; a[n + 2] = vi + 2; a[n + 3] = vi; a[n + 4] = vi + 2; a[n + 5] = vi + 3;
				this.ni = n + 6;
			},
			quadFlip(vi) {
				if (this.ni + 6 > this.idx.length) this.idx = growTyped(this.idx, Uint32Array);
				const a = this.idx, n = this.ni;
				a[n] = vi + 1; a[n + 1] = vi + 2; a[n + 2] = vi + 3; a[n + 3] = vi + 1; a[n + 4] = vi + 3; a[n + 5] = vi;
				this.ni = n + 6;
			},
		};
		return B;
	},

	/* ---------------------------------------------------------- cube */
	/** Everything the mesher needs about a block def, resolved once. */
	meshInfo(def) {
		if (def._m) return def._m;
		const tiles = def.tiles;
		const cut = def.name === 'glass' || def.name === 'glass_pane' || def.name === 'spawner' || def.name === 'leaves_oak' || def.name === 'leaves_pine' || def.name === 'ice';
		def._m = {
			cutout: cut,
			tileTop: TileIndex[tiles.top || tiles.all], tileSide: TileIndex[tiles.side || tiles.all], tileBottom: TileIndex[tiles.bottom || tiles.all],
			tileFront: def.frontTile && tiles.front ? TileIndex[tiles.front] : -1,
			tinted: def.name === 'grass' || def.name.startsWith('leaves'),
		};
		return def._m;
	},

	/** UV rect of a tile, cached per tile index. */
	uvOf(idx) {
		const c = this._uvc || (this._uvc = []);
		return c[idx] || (c[idx] = tileUV(idx));
	},

	/** For every face and corner: the block-relative offsets of the cell in front of
	    the face and of its two side and one diagonal neighbours (9 numbers each). */
	lightLookup() {
		if (this._lk) return this._lk;
		const lk = [];
		for (let f = 0; f < 6; f++) {
			const n = this.FACES[f].n, axes = [];
			for (let a = 0; a < 3; a++) if (n[a] === 0) axes.push(a);
			lk[f] = this.FACES[f].c.map((corner) => {
				const t1 = [0, 0, 0], t2 = [0, 0, 0];
				t1[axes[0]] = corner[axes[0]] ? 1 : -1;
				t2[axes[1]] = corner[axes[1]] ? 1 : -1;
				return [n[0] + t1[0], n[1] + t1[1], n[2] + t1[2], n[0] + t2[0], n[1] + t2[1], n[2] + t2[2], n[0] + t1[0] + t2[0], n[1] + t1[1] + t2[1], n[2] + t1[2] + t2[2]];
			});
		}
		this._lk = lk;
		return lk;
	},

	emitCube(buckets, world, x, y, z, id, def, meta, getB, getSky, getBL, tint) {
		const m = this.meshInfo(def);
		const bucket = m.cutout ? buckets.cutout : buckets.opaque;
		const isCactus = def.shape === 'cactus';
		const facing = meta ? meta.facing || 0 : 0;
		const front = FRONT3[facing];
		const inset = isCactus ? 1 / 16 : 0;
		const cullSame = this.CULL_SAME.has(id);
		const T = tint && m.tinted ? tint : WHITE;
		// what the shader is told about this block (see _shaderCode): it lights itself, or (glass) is glossy
		const flags = (EMIT[id] >= 10 ? 16 : 0) | (def.name === 'glass' ? 32 : 0);
		const waterId = this._waterId || (this._waterId = blkId('water'));
		const NC = this.NCODE;

		for (let f = 0; f < 6; f++) {
			const face = this.FACES[f];
			const ny = y + face.n[1];
			const nid = ny < 0 ? 1 : getB(x + face.n[0], ny, z + face.n[2]);
			if (OPAQUE[nid]) continue;
			if (cullSame && nid === id) continue;

			let ext = NC[f] | flags;
			// touching water: the floor under it catches the light patterns, a bank at the surface the wet band
			if (nid === waterId && !flags && (face.n[1] === 1 || getB(x + face.n[0], ny + 1, z + face.n[2]) !== waterId)) ext |= 8;

			// pick tile
			let tIdx;
			if (face.n[1] === 1) tIdx = m.tileTop;
			else if (face.n[1] === -1) tIdx = m.tileBottom;
			else if (m.tileFront >= 0 && face.n[0] === front[0] && face.n[2] === front[2]) tIdx = m.tileFront;
			else tIdx = m.tileSide;
			const uv = this.uvOf(tIdx);

			// per-vertex data (smooth light + ambient occlusion), written straight into the buffers
			const light = this.faceLight(world, x, y, z, f, getB, getSky, getBL);
			const lx = x & 15, lz = z & 15;
			// grass tints its top AND side faces (sides carry the green overlay), never its underside;
			// leaves tint every face
			const useTint = T !== WHITE && f !== 3;
			const u0 = uv.u0, u1 = uv.u1, v0 = uv.v0, v1 = uv.v1;
			const top = face.n[1] !== 0;
			let vi = 0;
			for (let k = 0; k < 4; k++) {
				const corner = face.c[k];
				let px = corner[0], py = corner[1], pz = corner[2];
				if (inset) { if (px === 1) px = 1 - inset; if (pz === 1) pz = 1 - inset; if (px === 0) px = inset; if (pz === 0) pz = inset; }
				// proportional uv mapping
				let u, v;
				if (top) {
					u = u0 + corner[0] * (u1 - u0);
					v = v0 + corner[2] * (v1 - v0);
				} else {
					const t = face.n[0] !== 0 ? corner[2] : corner[0];
					u = u0 + (face.flipU ? 1 - t : t) * (u1 - u0);
					v = v0 + corner[1] * (v1 - v0);
				}
				const k3 = k * 3;
				vi = bucket.vert(lx + px, y + py, lz + pz, u, v, light[k3], light[k3 + 1], light[k3 + 2], useTint ? tint[0] : 1, useTint ? tint[1] : 1, useTint ? tint[2] : 1, ext);
			}
			// anisotropy-corrected triangles
			if (light[2] + light[8] >= light[5] + light[11]) bucket.quad(vi - 3);
			else bucket.quadFlip(vi - 3);
		}
	},

	/** Smooth light + AO for the 4 corners of face f of block (x,y,z): twelve numbers
	    (sky, block light, corner darkening per corner) in a shared scratch buffer. The shade
	    a face gets from its direction is the shader's job now (it turns with the sun); this
	    is only how much a corner is shut in by its neighbours. The old version allocated
	    about thirty small arrays per face; a chunk has thousands of faces. */
	faceLight(world, x, y, z, f, getB, getSky, getBL) {
		const lk = this._lk || this.lightLookup();
		const n = this.FACES[f].n;
		const ax = x + n[0], ay = y + n[1], az = z + n[2];
		const out = this._fl || (this._fl = new Float32Array(12));
		for (let k = 0; k < 4; k++) {
			const o = lk[f][k];
			const o1 = OPAQUE[getB(x + o[0], y + o[1], z + o[2])];
			const o2 = OPAQUE[getB(x + o[3], y + o[4], z + o[5])];
			const oc = OPAQUE[getB(x + o[6], y + o[7], z + o[8])];
			const ao = (o1 && o2) ? 0 : 3 - (o1 + o2 + oc);
			// average light of the non-opaque cells around the corner
			let sSum = 0, bSum = 0, cnt = 0;
			if (!OPAQUE[getB(ax, ay, az)]) { sSum += getSky(ax, ay, az); bSum += getBL(ax, ay, az); cnt++; }
			if (!o1) { sSum += getSky(x + o[0], y + o[1], z + o[2]); bSum += getBL(x + o[0], y + o[1], z + o[2]); cnt++; }
			if (!o2) { sSum += getSky(x + o[3], y + o[4], z + o[5]); bSum += getBL(x + o[3], y + o[4], z + o[5]); cnt++; }
			if (!(o1 && o2) && !oc) { sSum += getSky(x + o[6], y + o[7], z + o[8]); bSum += getBL(x + o[6], y + o[7], z + o[8]); cnt++; }
			if (cnt === 0) { sSum = getSky(ax, ay, az); bSum = getBL(ax, ay, az); cnt = 1; }
			const k3 = k * 3;
			out[k3] = sSum / cnt / 15; out[k3 + 1] = bSum / cnt / 15; out[k3 + 2] = this.AO_F[ao];
		}
		return out;
	},

	/* ---------------------------------------------------------- liquid */
	emitLiquid(buckets, world, x, y, z, id, def, getB, getSky, getBL) {
		const isLava = !!def.lava;
		const b = isLava ? buckets.lava : buckets.water;
		const isIce = def.name === 'ice';
		const iceBit = isIce ? 32 : 0;       // in the water bucket flag 5 says: ice, it does not move
		const tIdx = TileIndex[def.tiles.all];
		const uv = tileUV(tIdx);
		// lava is its own light source: full brightness on every vertex, day or night
		const sky = isLava ? 1 : getSky(x, y, z) / 15, bl = isLava ? 1 : getBL(x, y, z) / 15;
		const topY = isIce ? 1 : 0.875;
		const above = getB(x, y + 1, z);
		const lx = x & 15, lz = z & 15;
		// the four neighbours: which side faces show, and (for water) where the banks are
		const west = getB(x - 1, y, z), east = getB(x + 1, y, z), north = getB(x, y, z - 1), south = getB(x, y, z + 1);
		// how deep the water is below here (counted to six): shallow water is clear, deep water is not
		let depth = 1;
		if (!isLava && !isIce) while (depth < 6 && getB(x, y - depth, z) === id) depth++;
		const depthT = isLava ? 1 : (isIce ? 0.4 : (depth - 1) / 5);
		// In this bucket the "tint" is data for the shader, not a colour: red is the distance to the
		// nearest bank (0 at the water's edge, 1 a block in: a line of foam) and green the depth.
		const bankW = OPAQUE[west], bankE = OPAQUE[east], bankN = OPAQUE[north], bankS = OPAQUE[south];
		const dist = (px, pz) => Math.min(bankW ? px : 1, bankE ? 1 - px : 1, bankN ? pz : 1, bankS ? 1 - pz : 1);
		const pushQuad = (corners, uvs, foam, code) => {
			const vi = b.nv;   // index of this quad's first vertex
			for (let k = 0; k < 4; k++) b.vert(lx + corners[k][0], y + corners[k][1], lz + corners[k][2], uvs[k][0], uvs[k][1], sky, bl, 1, foam ? foam[k] : 1, depthT, 1, code | iceBit);
			b.quad(vi);
		};
		const waterAbove = above === id;
		if (!waterAbove && !OPAQUE[above]) {
			// the surface
			pushQuad([[0, topY, 1], [1, topY, 1], [1, topY, 0], [0, topY, 0]], [[uv.u0, uv.v0], [uv.u1, uv.v0], [uv.u1, uv.v1], [uv.u0, uv.v1]], [dist(0, 1), dist(1, 1), dist(1, 0), dist(0, 0)], 1);
		}
		// sides
		const sideDefs = [
			{ code: 0, nid: east, c: [[1, 0, 1], [1, 0, 0], [1, topY, 0], [1, topY, 1]] },
			{ code: 3, nid: west, c: [[0, 0, 0], [0, 0, 1], [0, topY, 1], [0, topY, 0]] },
			{ code: 2, nid: south, c: [[0, 0, 1], [1, 0, 1], [1, topY, 1], [0, topY, 1]] },
			{ code: 5, nid: north, c: [[1, 0, 0], [0, 0, 0], [0, topY, 0], [1, topY, 0]] },
		];
		for (const sd of sideDefs) {
			if (sd.nid === id || OPAQUE[sd.nid]) continue;
			const uvs = [];
			for (const k of sd.c) uvs.push([k[0] ? uv.u1 : uv.u0, k[1] >= topY ? uv.v1 : uv.v0]);
			pushQuad(sd.c, uvs, null, sd.code);
		}
		// bottom
		const below = getB(x, y - 1, z);
		if (y > 0 && below !== id && !OPAQUE[below]) {
			pushQuad([[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], [[uv.u0, uv.v0], [uv.u1, uv.v0], [uv.u1, uv.v1], [uv.u0, uv.v1]], null, 4);
		}
	},

	/* ---------------------------------------------------------- custom shapes */
	emitCustom(buckets, world, x, y, z, id, def, meta, getB, getSky, getBL, tint, isPlant) {
		const bucket = isPlant ? buckets.foliage : (def.name === 'ice' ? buckets.water : buckets.cutout);
		const sky = getSky(x, y, z) / 15, bl = getBL(x, y, z) / 15;
		const L = [sky, bl];
		const T = tint || WHITE;
		const shape = def.shape;
		const tiles = def.tiles;
		const tileOf = (t) => TileIndex[t] || 0;
		// what the shader is told about this block (see emitCube)
		const flags = (EMIT[id] >= 10 ? 16 : 0) | (def.name === 'glass' || def.name === 'glass_pane' ? 32 : 0);

		const box = (x0, y0, z0, x1, y1, z1, tileTop, tileSide, tileBottom, tileFront, facing) => {
			this.emitBox(bucket, x, y, z, [x0, y0, z0, x1, y1, z1], tileTop, tileSide, tileBottom, tileFront, facing, L, T, flags);
		};

		if (shape === 'cross') {
			this.emitCross(bucket, x, y, z, tileOf(tiles.all), L, T, 0, 0, flags);
		} else if (shape === 'torch') {
			let ox = 0, oz = 0;
			if (meta && meta.wall) { ox = meta.wall[0] * 0.22; oz = meta.wall[1] * 0.22; }
			// The sides run from the foot of the stick to the top of the flame, so the tip glows;
			// the top face is cut from the flame itself. (This call once passed `true` where a
			// tint goes, and every torch in the world was painted black.)
			// In the tile the stick occupies the bottom ten rows (columns 7-8) and the flame the three
			// rows above it; v is measured from the tile's lower edge.
			const t = tileOf('torch');
			const H = 10 / 16, TOP = 13 / 16;
			this.emitBox(bucket, x, y, z, [7 / 16 + ox, 0, 7 / 16 + oz, 9 / 16 + ox, H, 9 / 16 + oz], t, t, t, null, 0, L, null, null, (c, f) => {
				if (f[1] === 0) return [f[0] !== 0 ? c[2] : c[0], (c[1] / H) * TOP];
				if (f[1] === 1) return [c[0], 10 / 16 + (c[2] - 7 / 16) * 1.5];
				return [c[0], c[2]];
			}, flags);
		} else if (shape === 'slab') {
			const top = meta && meta.half === 'top';
			const t = tileOf(tiles.all);
			const y0 = top ? 0.5 : 0, y1 = top ? 1 : 0.5;
			this.emitBox(bucket, x, y, z, [0, y0, 0, 1, y1, 1], t, t, t, null, 0, L, T, flags);
		} else if (shape === 'stairs') {
			// base half slab + a raised half toward the facing side
			const t = tileOf(tiles.all);
			const f = (meta ? meta.facing : 0) || 0;
			const d = [[0, 0, 1], [1, 0, 0], [0, 0, -1], [-1, 0, 0]][f];
			this.emitBox(bucket, x, y, z, [0, 0, 0, 1, 0.5, 1], t, t, t, null, 0, L, T, flags);
			if (d[2] === 1) this.emitBox(bucket, x, y, z, [0, 0.5, 0.5, 1, 1, 1], t, t, t, null, 0, L, T, flags);
			else if (d[2] === -1) this.emitBox(bucket, x, y, z, [0, 0.5, 0, 1, 1, 0.5], t, t, t, null, 0, L, T, flags);
			else if (d[0] === 1) this.emitBox(bucket, x, y, z, [0.5, 0.5, 0, 1, 1, 1], t, t, t, null, 0, L, T, flags);
			else this.emitBox(bucket, x, y, z, [0, 0.5, 0, 0.5, 1, 1], t, t, t, null, 0, L, T, flags);
		} else if (shape === 'fence') {
			const t = tileOf(tiles.all);
			this.emitBox(bucket, x, y, z, [6 / 16, 0, 6 / 16, 10 / 16, 1, 10 / 16], t, t, t, null, 0, L, null, flags);
			const isFence = (nid) => nid === id || OPAQUE[nid];
			for (const [dx, dz, fx] of [[1, 0, 1], [-1, 0, 0], [0, 1, 1], [0, -1, 0]]) {
				const nid = getB(x + dx, y, z + dz);
				if (!isFence(nid)) continue;
				if (dx === 1) this.emitBox(bucket, x, y, z, [10 / 16, 6 / 16, 7 / 16, 1, 9 / 16, 9 / 16], t, t, t, null, 0, L, null, flags);
				if (dx === -1) this.emitBox(bucket, x, y, z, [0, 6 / 16, 7 / 16, 6 / 16, 9 / 16, 9 / 16], t, t, t, null, 0, L, null, flags);
				if (dz === 1) this.emitBox(bucket, x, y, z, [7 / 16, 6 / 16, 10 / 16, 9 / 16, 9 / 16, 1], t, t, t, null, 0, L, null, flags);
				if (dz === -1) this.emitBox(bucket, x, y, z, [7 / 16, 6 / 16, 0, 9 / 16, 9 / 16, 6 / 16], t, t, t, null, 0, L, null, flags);
				// second arm band
				if (dx === 1) this.emitBox(bucket, x, y, z, [10 / 16, 12 / 16, 7 / 16, 1, 15 / 16, 9 / 16], t, t, t, null, 0, L, null, flags);
				if (dx === -1) this.emitBox(bucket, x, y, z, [0, 12 / 16, 7 / 16, 6 / 16, 15 / 16, 9 / 16], t, t, t, null, 0, L, null, flags);
				if (dz === 1) this.emitBox(bucket, x, y, z, [7 / 16, 12 / 16, 10 / 16, 9 / 16, 15 / 16, 1], t, t, t, null, 0, L, null, flags);
				if (dz === -1) this.emitBox(bucket, x, y, z, [7 / 16, 12 / 16, 0, 9 / 16, 15 / 16, 6 / 16], t, t, t, null, 0, L, null, flags);
			}
		} else if (shape === 'ladder') {
			const f = meta ? meta.facing || 0 : 0;
			const t = tileOf(tiles.all);
			const d = [[0, 0, 1], [1, 0, 0], [0, 0, -1], [-1, 0, 0]][f];
			const uv = tileUV(t);
			// quad offset 2/16 into the cell from the wall
			let q;
			if (d[2] === 1) q = [[0, 0, 2 / 16], [1, 0, 2 / 16], [1, 1, 2 / 16], [0, 1, 2 / 16]];
			else if (d[2] === -1) q = [[1, 0, 14 / 16], [0, 0, 14 / 16], [0, 1, 14 / 16], [1, 1, 14 / 16]];
			else if (d[0] === 1) q = [[2 / 16, 0, 1], [2 / 16, 0, 0], [2 / 16, 1, 0], [2 / 16, 1, 1]];
			else q = [[14 / 16, 0, 0], [14 / 16, 0, 1], [14 / 16, 1, 1], [14 / 16, 1, 0]];
			const lx = x & 15, lz = z & 15;
			const uvs = [[uv.u0, uv.v0], [uv.u1, uv.v0], [uv.u1, uv.v1], [uv.u0, uv.v1]];
			const code = d[2] === 1 ? 5 : d[2] === -1 ? 2 : d[0] === 1 ? 3 : 0;
			const vi = bucket.nv;
			for (let k = 0; k < 4; k++) bucket.vert(lx + q[k][0], y + q[k][1], lz + q[k][2], uvs[k][0], uvs[k][1], L[0], L[1], 1, T[0], T[1], T[2], code | flags);
			bucket.quad(vi);
		} else if (shape === 'door') {
			const t = tileOf(tiles.side);
			const f = meta ? meta.facing || 0 : 0;
			const open = meta ? !!meta.open : false;
			const faceSide = open ? ((f + 1) % 4) : f;
			const d = [[0, 0, 1], [1, 0, 0], [0, 0, -1], [-1, 0, 0]][faceSide];
			let bx;
			if (d[2] === 1) bx = [0, 0, 13 / 16, 1, 1, 1];
			else if (d[2] === -1) bx = [0, 0, 0, 1, 1, 3 / 16];
			else if (d[0] === 1) bx = [13 / 16, 0, 0, 1, 1, 1];
			else bx = [0, 0, 0, 3 / 16, 1, 1];
			// (tint, thinSides, slabTop, doorHalf): each half shows its own tile - the window panes up top, the panels below
			this.emitBox(bucket, x, y, z, bx, tileOf(tiles.top), t, tileOf(tiles.bottom), null, 0, L, null, def.name === 'door' ? 'bottom' : 'top', null, flags);
		} else if (shape === 'trapdoor') {
			const t = tileOf(tiles.all);
			const open = meta ? !!meta.open : false;
			const f = meta ? meta.facing || 0 : 0;
			const topHalf = meta ? !!meta.top : false;
			if (open) {
				const d = [[0, 0, 1], [1, 0, 0], [0, 0, -1], [-1, 0, 0]][f];
				let bx;
				if (d[2] === 1) bx = [0, 0, 13 / 16, 1, 1, 1];
				else if (d[2] === -1) bx = [0, 0, 0, 1, 1, 3 / 16];
				else if (d[0] === 1) bx = [13 / 16, 0, 0, 1, 1, 1];
				else bx = [0, 0, 0, 3 / 16, 1, 1];
				this.emitBox(bucket, x, y, z, bx, t, t, t, null, 0, L, null, flags);
			} else {
				this.emitBox(bucket, x, y, z, [0, topHalf ? 13 / 16 : 0, 0, 1, topHalf ? 1 : 3 / 16, 1], t, t, t, null, 0, L, null, flags);
			}
		} else if (shape === 'chest') {
			const front = tileOf(tiles.front || tiles.side);
			const f = meta ? meta.facing || 0 : 0;
			this.emitBox(bucket, x, y, z, [1 / 16, 0, 1 / 16, 15 / 16, 14 / 16, 15 / 16], tileOf(tiles.top), tileOf(tiles.side), tileOf(tiles.top), front, f, L, null, flags);
		} else if (shape === 'bed') {
			const topTile = tileOf(tiles.top), f = meta ? meta.facing || 0 : 0;
			// the pillow sits at the far edge from the foot: turn the top tile with the bed
			const turnTop = [(c) => [c[0], 1 - c[2]], (c) => [c[2], 1 - c[0]], (c) => [1 - c[0], c[2]], (c) => [1 - c[2], c[0]]][f & 3];
			const map = (c, n) => n[1] !== 0 ? turnTop(c) : (n[0] !== 0 ? [c[2], c[1]] : [c[0], c[1]]);
			this.emitBox(bucket, x, y, z, [0, 0, 0, 1, 9 / 16, 1], topTile, tileOf(tiles.side), tileOf(tiles.bottom || 'planks'), null, 0, L, null, flags, map);
		} else if (shape === 'campfire') {
			const t = tileOf('campfire_log');
			this.emitBox(bucket, x, y, z, [1 / 16, 0, 1 / 16, 15 / 16, 4 / 16, 15 / 16], t, t, t, null, 0, L, null, flags);
			this.emitCross(bucket, x, y + 3 / 16, z, tileOf('flame'), [Math.max(sky, 1), 1], WHITE, 0, 0.85, flags);
		} else if (shape === 'sign') {
			const t = tileOf(tiles.all);
			this.emitBox(bucket, x, y, z, [7 / 16, 0, 7 / 16, 9 / 16, 10 / 16, 9 / 16], t, t, t, null, 0, L, null, flags);
			const f = meta ? meta.facing || 0 : 0;
			const d = [[0, 0, 1], [1, 0, 0], [0, 0, -1], [-1, 0, 0]][f];
			if (d[2] !== 0) this.emitBox(bucket, x, y, z, [1 / 16, 9 / 16, 6 / 16, 15 / 16, 14 / 16, 10 / 16], t, t, t, null, 0, L, null, flags);
			else this.emitBox(bucket, x, y, z, [6 / 16, 9 / 16, 1 / 16, 10 / 16, 14 / 16, 15 / 16], t, t, t, null, 0, L, null, flags);
		} else if (shape === 'lantern') {
			this.emitBox(bucket, x, y, z, [5 / 16, 0, 5 / 16, 11 / 16, 7 / 16, 11 / 16], tileOf(tiles.top), tileOf(tiles.side), tileOf(tiles.top), null, 0, L, null, flags);
		} else if (shape === 'pane') {
			const t = tileOf(tiles.all);
			this.emitBox(bucket, x, y, z, [7 / 16, 0, 0, 9 / 16, 1, 1], t, t, t, null, 0, L, null, flags);
		} else if (shape === 'flat') {
			// pressure plates, carpets and the end portal: a 1/16 high sheet on the floor
			const t = tileOf(tiles.all);
			this.emitBox(bucket, x, y, z, [0, 0, 0, 1, 1 / 16, 1], t, t, t, null, 0, L, null, flags);
		} else if (shape === 'bars') {
			// a post in the middle, with two rails running to every side it connects to
			const t = tileOf(tiles.all);
			this.emitBox(bucket, x, y, z, [7 / 16, 0, 7 / 16, 9 / 16, 1, 9 / 16], t, t, t, null, 0, L, null, flags);
			const joins = (nid) => nid === id || OPAQUE[nid];
			for (const y0 of [2 / 16, 12 / 16]) {
				const y1 = y0 + 2 / 16;
				if (joins(getB(x + 1, y, z))) this.emitBox(bucket, x, y, z, [9 / 16, y0, 7 / 16, 1, y1, 9 / 16], t, t, t, null, 0, L, null, flags);
				if (joins(getB(x - 1, y, z))) this.emitBox(bucket, x, y, z, [0, y0, 7 / 16, 7 / 16, y1, 9 / 16], t, t, t, null, 0, L, null, flags);
				if (joins(getB(x, y, z + 1))) this.emitBox(bucket, x, y, z, [7 / 16, y0, 9 / 16, 9 / 16, y1, 1], t, t, t, null, 0, L, null, flags);
				if (joins(getB(x, y, z - 1))) this.emitBox(bucket, x, y, z, [7 / 16, y0, 0, 9 / 16, y1, 7 / 16], t, t, t, null, 0, L, null, flags);
			}
		} else {
			// fallback: cube
			this.emitCube(buckets, world, x, y, z, id, def, meta, getB, getSky, getBL);
		}
	},

	/** Emit a sub-box with proportional UVs (correct for slabs, torches, chests...). `flags`
	    are the block's bits of _shaderCode (see emitCube); each face's own code is added here.
	    The shade a face gets from its direction is the shader's, so every vertex goes out with
	    full corner light. */
	emitBox(bucket, x, y, z, b, tileTopIdx, tileSideIdx, tileBottomIdx, tileFrontIdx, facing, L, tint, doorHalf, uvMap, flags) {
		const T = tint || WHITE;
		const F = flags || 0;
		const [x0, y0, z0, x1, y1, z1] = b;
		const fd = [[0, 0, 1], [1, 0, 0], [0, 0, -1], [-1, 0, 0]][facing || 0];
		const quads = [
			{ f: [1, 0, 0], code: 0, c: [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], tile: tileSideIdx },
			{ f: [-1, 0, 0], code: 3, c: [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], tile: tileSideIdx },
			{ f: [0, 1, 0], code: 1, c: [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], tile: tileTopIdx },
			{ f: [0, -1, 0], code: 4, c: [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], tile: tileBottomIdx },
			{ f: [0, 0, 1], code: 2, c: [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], tile: tileSideIdx },
			{ f: [0, 0, -1], code: 5, c: [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], tile: tileSideIdx },
		];
		const lx = x & 15, lz = z & 15;
		for (const q of quads) {
			let tile = q.tile;
			if (doorHalf) tile = doorHalf === 'top' ? tileTopIdx : tileBottomIdx;
			else if (tileFrontIdx && q.f[0] === fd[0] && q.f[2] === fd[2]) tile = tileFrontIdx;
			const uv = tileUV(tile);
			const vi = bucket.nv;
			for (let k = 0; k < 4; k++) {
				const c = q.c[k];
				let u, v;
				if (uvMap) {
					// a shape may say which part of its tile each corner shows (measured from the tile's lower left)
					const m = uvMap(c, q.f);
					u = uv.u0 + m[0] * (uv.u1 - uv.u0); v = uv.v0 + m[1] * (uv.v1 - uv.v0);
				} else if (q.f[1] !== 0) {
					u = uv.u0 + c[0] * (uv.u1 - uv.u0);
					v = uv.v0 + c[2] * (uv.v1 - uv.v0);
				} else {
					const t = q.f[0] !== 0 ? c[2] : c[0];
					const flip = q.f[0] > 0 || q.f[2] < 0;      // the faces whose u runs with the world the other way
					u = uv.u0 + (flip ? 1 - t : t) * (uv.u1 - uv.u0);
					v = uv.v0 + c[1] * (uv.v1 - uv.v0);
				}
				bucket.vert(lx + c[0], y + c[1], lz + c[2], u, v, L[0], L[1], 1, T[0], T[1], T[2], q.code | F);
			}
			bucket.quad(vi);
		}
	},

	emitCross(bucket, x, y, z, tileIdx, L, tint, yStart, yEnd, flags) {
		const uv = tileUV(tileIdx);
		const T = tint || WHITE;
		const ext = 1 | (flags || 0);   // a plant is lit like the ground it stands on
		yStart = yStart || 0; yEnd = yEnd || 1;
		const lx = x & 15, lz = z & 15;
		const quads = [
			[[0.15, 0.15], [0.85, 0.85]],
			[[0.15, 0.85], [0.85, 0.15]],
		];
		for (const [[ax, az], [bx, bz]] of quads) {
			const vi = bucket.vert(lx + ax, y + yStart, lz + az, uv.u0, uv.v0, L[0], L[1], 1, T[0], T[1], T[2], ext);
			bucket.vert(lx + bx, y + yStart, lz + bz, uv.u1, uv.v0, L[0], L[1], 1, T[0], T[1], T[2], ext);
			bucket.vert(lx + bx, y + yEnd, lz + bz, uv.u1, uv.v1, L[0], L[1], 1, T[0], T[1], T[2], ext);
			bucket.vert(lx + ax, y + yEnd, lz + az, uv.u0, uv.v1, L[0], L[1], 1, T[0], T[1], T[2], ext);
			bucket.quad(vi);
		}
	},

	/* ---------------------------------------------------------- utility meshes */
	/** Single block cube mesh for held items / falling blocks (MeshBasicMaterial). */
	makeBlockMesh(id) {
		const def = B.list[id];
		if (!def) return null;
		if (def.shape !== 'cube' && def.shape !== 'liquid') {
			// flat sprite-ish: use a plane with the tile
			const tileName = def.tiles.side || def.tiles.all || def.tiles.top;
			const t = new THREE.Mesh(
				new THREE.PlaneGeometry(1, 1),
				new THREE.MeshBasicMaterial({ map: atlasTexture, transparent: true, alphaTest: 0.4, side: THREE.DoubleSide })
			);
			// remap uv to the tile
			const uv = tileUVByName(tileName);
			const uvs = t.geometry.attributes.uv;
			uvs.setXY(0, uv.u0, uv.v1); uvs.setXY(1, uv.u1, uv.v1);
			uvs.setXY(2, uv.u0, uv.v0); uvs.setXY(3, uv.u1, uv.v0);
			return t;
		}
		const pos = [], uvArr = [], col = [], idx = [];
		const tiles = def.tiles;
		const tileTop = TileIndex[tiles.top || tiles.all], tileSide = TileIndex[tiles.side || tiles.all], tileBottom = TileIndex[tiles.bottom || tiles.all];
		const faceData = [
			{ c: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]], tile: tileSide, s: 0.75 },
			{ c: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]], tile: tileSide, s: 0.75 },
			{ c: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]], tile: tileTop, s: 1.0 },
			{ c: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], tile: tileBottom, s: 0.6 },
			{ c: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], tile: tileSide, s: 0.85 },
			{ c: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]], tile: tileSide, s: 0.85 },
		];
		for (const f of faceData) {
			const uv = tileUV(f.tile);
			const vi = pos.length / 3;
			for (let k = 0; k < 4; k++) {
				const c = f.c[k];
				pos.push(c[0] - 0.5, c[1] - 0.5, c[2] - 0.5);
				let u, v;
				if (f.s === 1.0 || f.s === 0.6) { u = c[0] ? uv.u1 : uv.u0; v = c[2] ? uv.v0 : uv.v1; }
				else { u = c[0] ? uv.u1 : uv.u0; v = c[1] ? uv.v1 : uv.v0; }
				uvArr.push(u, v);
				col.push(f.s, f.s, f.s);
			}
			idx.push(vi, vi + 1, vi + 2, vi, vi + 2, vi + 3);
		}
		const g = new THREE.BufferGeometry();
		g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
		g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uvArr), 2));
		g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(col), 3));
		g.setIndex(idx);
		const mat = new THREE.MeshBasicMaterial({ map: atlasTexture, vertexColors: true, transparent: def.name === 'water' || def.name === 'ice', alphaTest: 0.1 });
		return new THREE.Mesh(g, mat);
	},
};
