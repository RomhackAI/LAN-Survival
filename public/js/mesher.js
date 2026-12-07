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
			};
			this._uniforms.uAtlas.value = atlasTexture;
		}
		return this._uniforms;
	},

	_shaderCode(defines) {
		const d = defines || '';
		return {
			vertexShader: `
				attribute vec3 alight;
				varying vec3 vLight;
				varying vec3 vTint;
				varying vec2 vUv;
				varying vec3 vWorldPos;
				varying float vFogDepth;
				uniform float uTime;
				void main() {
					vUv = uv;
					vLight = alight;
					vTint = color;
					vec4 wp = modelMatrix * vec4(position, 1.0);
					${d.includes('WATER') ? 'wp.y += sin(uTime * 1.7 + wp.x * 0.8 + wp.z * 0.6) * 0.04 - 0.03;' : ''}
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
				uniform float uDay;
				uniform float uTime;
				uniform float uAlpha;
				uniform vec3 uFogColor;
				uniform float uFogNear;
				uniform float uFogFar;
				uniform vec3 uLightPos;
				uniform float uLightLevel;
				varying vec3 vLight;
				varying vec3 vTint;
				varying vec2 vUv;
				varying vec3 vWorldPos;
				varying float vFogDepth;
				void main() {
					vec4 tex = texture2D(uAtlas, vUv);
					${d.includes('CUTOUT') ? 'if (tex.a < 0.5) discard;' : ''}
					float sky = vLight.r * uDay;
					float block = vLight.g;
					// dynamic held light (torch / lantern): free "point light" in the shader
					if (uLightLevel > 0.0) {
						float d = distance(vWorldPos, uLightPos);
						float atten = uLightLevel * clamp(1.0 - d / 9.0, 0.0, 1.0);
						block = max(block, atten);
					}
					// per-channel light: moonlight is cool blue, sunlight neutral
					vec3 skyCol = vec3(sky) * mix(vec3(0.72, 0.82, 1.12), vec3(1.0), clamp(uDay, 0.0, 1.0));
					vec3 l = clamp(max(skyCol, vec3(block)), 0.05, 1.0);
					vec3 col = tex.rgb * vTint * vLight.b * l;
					col *= mix(vec3(1.0), vec3(1.13, 1.02, 0.86), clamp(block - sky * 0.7, 0.0, 1.0));
					${d.includes('WATER') ? 'col += vec3(0.09, 0.11, 0.13) * (0.5 + 0.5 * sin(uTime * 2.0 + vWorldPos.x * 2.2 + vWorldPos.z * 1.7));' : ''}
					${d.includes('LAVA') ? 'col *= 1.0 + 0.10 * sin(uTime * 1.3 + vWorldPos.x * 2.6 + vWorldPos.z * 2.1);' : ''}
					float fogF = smoothstep(uFogNear, uFogFar, vFogDepth);
					col = mix(col, uFogColor, fogF);
					float alpha = tex.a * uAlpha;
					${d.includes('WATER') ? 'alpha = 0.78;' : ''}
					gl_FragColor = vec4(col, alpha);
				}`
		};
	},

	mats() {
		if (this._mats) return this._mats;
		const u = this.uniforms();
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
			// lava glows (its vertices carry full light), so it is opaque and needs no transparency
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
	SHADE: [0.65, 0.65, 1.0, 0.55, 0.82, 0.82],   // +x -x +y -y +z -z
	AO_F: [0.5, 0.68, 0.85, 1.0],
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
						this.emitCustom(buckets, world, wx, y, wz, id, def, meta, getB, getSky, getBL, isPlant ? tintAt(lx, lz) : null, isPlant);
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
			pos: new Float32Array(4096), uv: new Float32Array(4096), lig: new Uint8Array(4096), tin: new Uint8Array(4096), idx: new Uint32Array(8192), nv: 0, ni: 0,
			/** Add one vertex; returns its index. Light and tint are 0..1 and stored as bytes. */
			vert(px, py, pz, u, v, sky, blk, shade, r, g, b) {
				const n = this.nv;
				if (n * 3 + 3 > this.pos.length) {
					this.pos = growTyped(this.pos, Float32Array); this.lig = growTyped(this.lig, Uint8Array); this.tin = growTyped(this.tin, Uint8Array);
				}
				if (n * 2 + 2 > this.uv.length) this.uv = growTyped(this.uv, Float32Array);
				const i3 = n * 3, i2 = n * 2;
				this.pos[i3] = px; this.pos[i3 + 1] = py; this.pos[i3 + 2] = pz;
				this.uv[i2] = u; this.uv[i2 + 1] = v;
				this.lig[i3] = sky > 1 ? 255 : sky * 255; this.lig[i3 + 1] = blk > 1 ? 255 : blk * 255; this.lig[i3 + 2] = shade > 1 ? 255 : shade * 255;
				this.tin[i3] = r > 1 ? 255 : r * 255; this.tin[i3 + 1] = g > 1 ? 255 : g * 255; this.tin[i3 + 2] = b > 1 ? 255 : b * 255;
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

		for (let f = 0; f < 6; f++) {
			const face = this.FACES[f];
			const ny = y + face.n[1];
			const nid = ny < 0 ? 1 : getB(x + face.n[0], ny, z + face.n[2]);
			if (OPAQUE[nid]) continue;
			if (cullSame && nid === id) continue;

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
					u = u0 + t * (u1 - u0);
					v = v0 + corner[1] * (v1 - v0);
				}
				const k3 = k * 3;
				vi = bucket.vert(lx + px, y + py, lz + pz, u, v, light[k3], light[k3 + 1], light[k3 + 2], useTint ? tint[0] : 1, useTint ? tint[1] : 1, useTint ? tint[2] : 1);
			}
			// anisotropy-corrected triangles
			if (light[2] + light[8] >= light[5] + light[11]) bucket.quad(vi - 3);
			else bucket.quadFlip(vi - 3);
		}
	},

	/** Smooth light + AO for the 4 corners of face f of block (x,y,z): twelve numbers
	    (sky, block light, shade per corner) in a shared scratch buffer. The old version
	    allocated about thirty small arrays per face; a chunk has thousands of faces. */
	faceLight(world, x, y, z, f, getB, getSky, getBL) {
		const lk = this._lk || this.lightLookup();
		const n = this.FACES[f].n, shadeF = this.SHADE[f];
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
			out[k3] = sSum / cnt / 15; out[k3 + 1] = bSum / cnt / 15; out[k3 + 2] = shadeF * this.AO_F[ao];
		}
		return out;
	},

	/* ---------------------------------------------------------- liquid */
	emitLiquid(buckets, world, x, y, z, id, def, getB, getSky, getBL) {
		const isLava = !!def.lava;
		const b = isLava ? buckets.lava : buckets.water;
		const isIce = def.name === 'ice';
		const tIdx = TileIndex[def.tiles.all];
		const uv = tileUV(tIdx);
		// lava is its own light source: full brightness on every vertex, day or night
		const sky = isLava ? 1 : getSky(x, y, z) / 15, bl = isLava ? 1 : getBL(x, y, z) / 15;
		const topY = isIce ? 1 : 0.875;
		const above = getB(x, y + 1, z);
		const lx = x & 15, lz = z & 15;
		const pushQuad = (corners, uvs, shade) => {
			const vi = b.nv;   // index of this quad's first vertex
			for (let k = 0; k < 4; k++) b.vert(lx + corners[k][0], y + corners[k][1], lz + corners[k][2], uvs[k][0], uvs[k][1], sky, bl, shade, 1, 1, 1);
			b.quad(vi);
		};
		const waterAbove = above === id;
		if (!waterAbove && !OPAQUE[above]) {
			pushQuad([[0, topY, 1], [1, topY, 1], [1, topY, 0], [0, topY, 0]], [[uv.u0, uv.v0], [uv.u1, uv.v0], [uv.u1, uv.v1], [uv.u0, uv.v1]], 1.0);
		}
		// sides
		const sideDefs = [
			{ n: [1, 0, 0], c: [[1, 0, 1], [1, 0, 0], [1, topY, 0], [1, topY, 1]] },
			{ n: [-1, 0, 0], c: [[0, 0, 0], [0, 0, 1], [0, topY, 1], [0, topY, 0]] },
			{ n: [0, 0, 1], c: [[0, 0, 1], [1, 0, 1], [1, topY, 1], [0, topY, 1]] },
			{ n: [0, 0, -1], c: [[1, 0, 0], [0, 0, 0], [0, topY, 0], [1, topY, 0]] },
		];
		for (const sd of sideDefs) {
			const nid = getB(x + sd.n[0], y, z + sd.n[2]);
			if (nid === id || OPAQUE[nid]) continue;
			const uvs = [];
			for (const k of sd.c) uvs.push([k[0] ? uv.u1 : uv.u0, k[1] >= topY ? uv.v1 : uv.v0]);
			pushQuad(sd.c, uvs, 0.82);
		}
		// bottom
		const below = getB(x, y - 1, z);
		if (y > 0 && below !== id && !OPAQUE[below]) {
			pushQuad([[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], [[uv.u0, uv.v0], [uv.u1, uv.v0], [uv.u1, uv.v1], [uv.u0, uv.v1]], 0.55);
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

		const box = (x0, y0, z0, x1, y1, z1, tileTop, tileSide, tileBottom, tileFront, facing) => {
			this.emitBox(bucket, x, y, z, [x0, y0, z0, x1, y1, z1], tileTop, tileSide, tileBottom, tileFront, facing, L, T);
		};

		if (shape === 'cross') {
			this.emitCross(bucket, x, y, z, tileOf(tiles.all), L, T);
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
			this.emitBox(bucket, x, y, z, [7 / 16 + ox, 0, 7 / 16 + oz, 9 / 16 + ox, H, 9 / 16 + oz], t, t, t, null, 0, L, null, false, false, null, (c, f) => {
				if (f[1] === 0) return [f[0] !== 0 ? c[2] : c[0], (c[1] / H) * TOP];
				if (f[1] === 1) return [c[0], 10 / 16 + (c[2] - 7 / 16) * 1.5];
				return [c[0], c[2]];
			});
		} else if (shape === 'slab') {
			const top = meta && meta.half === 'top';
			const t = tileOf(tiles.all);
			const y0 = top ? 0.5 : 0, y1 = top ? 1 : 0.5;
			this.emitBox(bucket, x, y, z, [0, y0, 0, 1, y1, 1], t, t, t, null, 0, L, T, false, top);
		} else if (shape === 'stairs') {
			// base half slab + a raised half toward the facing side
			const t = tileOf(tiles.all);
			const f = (meta ? meta.facing : 0) || 0;
			const d = [[0, 0, 1], [1, 0, 0], [0, 0, -1], [-1, 0, 0]][f];
			this.emitBox(bucket, x, y, z, [0, 0, 0, 1, 0.5, 1], t, t, t, null, 0, L, T);
			if (d[2] === 1) this.emitBox(bucket, x, y, z, [0, 0.5, 0.5, 1, 1, 1], t, t, t, null, 0, L, T);
			else if (d[2] === -1) this.emitBox(bucket, x, y, z, [0, 0.5, 0, 1, 1, 0.5], t, t, t, null, 0, L, T);
			else if (d[0] === 1) this.emitBox(bucket, x, y, z, [0.5, 0.5, 0, 1, 1, 1], t, t, t, null, 0, L, T);
			else this.emitBox(bucket, x, y, z, [0, 0.5, 0, 0.5, 1, 1], t, t, t, null, 0, L, T);
		} else if (shape === 'fence') {
			const t = tileOf(tiles.all);
			this.emitBox(bucket, x, y, z, [6 / 16, 0, 6 / 16, 10 / 16, 1, 10 / 16], t, t, t, null, 0, L);
			const isFence = (nid) => nid === id || OPAQUE[nid];
			for (const [dx, dz, fx] of [[1, 0, 1], [-1, 0, 0], [0, 1, 1], [0, -1, 0]]) {
				const nid = getB(x + dx, y, z + dz);
				if (!isFence(nid)) continue;
				if (dx === 1) this.emitBox(bucket, x, y, z, [10 / 16, 6 / 16, 7 / 16, 1, 9 / 16, 9 / 16], t, t, t, null, 0, L);
				if (dx === -1) this.emitBox(bucket, x, y, z, [0, 6 / 16, 7 / 16, 6 / 16, 9 / 16, 9 / 16], t, t, t, null, 0, L);
				if (dz === 1) this.emitBox(bucket, x, y, z, [7 / 16, 6 / 16, 10 / 16, 9 / 16, 9 / 16, 1], t, t, t, null, 0, L);
				if (dz === -1) this.emitBox(bucket, x, y, z, [7 / 16, 6 / 16, 0, 9 / 16, 9 / 16, 6 / 16], t, t, t, null, 0, L);
				// second arm band
				if (dx === 1) this.emitBox(bucket, x, y, z, [10 / 16, 12 / 16, 7 / 16, 1, 15 / 16, 9 / 16], t, t, t, null, 0, L);
				if (dx === -1) this.emitBox(bucket, x, y, z, [0, 12 / 16, 7 / 16, 6 / 16, 15 / 16, 9 / 16], t, t, t, null, 0, L);
				if (dz === 1) this.emitBox(bucket, x, y, z, [7 / 16, 12 / 16, 10 / 16, 9 / 16, 15 / 16, 1], t, t, t, null, 0, L);
				if (dz === -1) this.emitBox(bucket, x, y, z, [7 / 16, 12 / 16, 0, 9 / 16, 15 / 16, 6 / 16], t, t, t, null, 0, L);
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
			const vi = bucket.nv;
			for (let k = 0; k < 4; k++) bucket.vert(lx + q[k][0], y + q[k][1], lz + q[k][2], uvs[k][0], uvs[k][1], L[0], L[1], 0.95, T[0], T[1], T[2]);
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
			this.emitBox(bucket, x, y, z, bx, tileOf(tiles.top), t, tileOf(tiles.bottom), null, 0, L, false, false, null, def.name === 'door' ? 'bottom' : 'top');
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
				this.emitBox(bucket, x, y, z, bx, t, t, t, null, 0, L);
			} else {
				this.emitBox(bucket, x, y, z, [0, topHalf ? 13 / 16 : 0, 0, 1, topHalf ? 1 : 3 / 16, 1], t, t, t, null, 0, L);
			}
		} else if (shape === 'chest') {
			const front = tileOf(tiles.front || tiles.side);
			const f = meta ? meta.facing || 0 : 0;
			this.emitBox(bucket, x, y, z, [1 / 16, 0, 1 / 16, 15 / 16, 14 / 16, 15 / 16], tileOf(tiles.top), tileOf(tiles.side), tileOf(tiles.top), front, f, L);
		} else if (shape === 'bed') {
			const topTile = tileOf(tiles.top);
			this.emitBox(bucket, x, y, z, [0, 0, 0, 1, 9 / 16, 1], topTile, tileOf(tiles.side), tileOf(tiles.bottom || 'planks'), null, 0, L);
		} else if (shape === 'campfire') {
			const t = tileOf('campfire_log');
			this.emitBox(bucket, x, y, z, [1 / 16, 0, 1 / 16, 15 / 16, 4 / 16, 15 / 16], t, t, t, null, 0, L);
			this.emitCross(bucket, x, y + 3 / 16, z, tileOf('flame'), [Math.max(sky, 1), 1], WHITE, 0.6, 0.75);
		} else if (shape === 'sign') {
			const t = tileOf(tiles.all);
			this.emitBox(bucket, x, y, z, [7 / 16, 0, 7 / 16, 9 / 16, 10 / 16, 9 / 16], t, t, t, null, 0, L);
			const f = meta ? meta.facing || 0 : 0;
			const d = [[0, 0, 1], [1, 0, 0], [0, 0, -1], [-1, 0, 0]][f];
			if (d[2] !== 0) this.emitBox(bucket, x, y, z, [1 / 16, 9 / 16, 6 / 16, 15 / 16, 14 / 16, 10 / 16], t, t, t, null, 0, L);
			else this.emitBox(bucket, x, y, z, [6 / 16, 9 / 16, 1 / 16, 10 / 16, 14 / 16, 15 / 16], t, t, t, null, 0, L);
		} else if (shape === 'lantern') {
			this.emitBox(bucket, x, y, z, [5 / 16, 0, 5 / 16, 11 / 16, 7 / 16, 11 / 16], tileOf(tiles.top), tileOf(tiles.side), tileOf(tiles.top), null, 0, L);
		} else if (shape === 'pane') {
			const t = tileOf(tiles.all);
			this.emitBox(bucket, x, y, z, [7 / 16, 0, 0, 9 / 16, 1, 1], t, t, t, null, 0, L);
		} else if (shape === 'flat') {
			// pressure plates, carpets and the end portal: a 1/16 high sheet on the floor
			const t = tileOf(tiles.all);
			this.emitBox(bucket, x, y, z, [0, 0, 0, 1, 1 / 16, 1], t, t, t, null, 0, L);
		} else if (shape === 'bars') {
			// a post in the middle, with two rails running to every side it connects to
			const t = tileOf(tiles.all);
			this.emitBox(bucket, x, y, z, [7 / 16, 0, 7 / 16, 9 / 16, 1, 9 / 16], t, t, t, null, 0, L);
			const joins = (nid) => nid === id || OPAQUE[nid];
			for (const y0 of [2 / 16, 12 / 16]) {
				const y1 = y0 + 2 / 16;
				if (joins(getB(x + 1, y, z))) this.emitBox(bucket, x, y, z, [9 / 16, y0, 7 / 16, 1, y1, 9 / 16], t, t, t, null, 0, L);
				if (joins(getB(x - 1, y, z))) this.emitBox(bucket, x, y, z, [0, y0, 7 / 16, 7 / 16, y1, 9 / 16], t, t, t, null, 0, L);
				if (joins(getB(x, y, z + 1))) this.emitBox(bucket, x, y, z, [7 / 16, y0, 9 / 16, 9 / 16, y1, 1], t, t, t, null, 0, L);
				if (joins(getB(x, y, z - 1))) this.emitBox(bucket, x, y, z, [7 / 16, y0, 0, 9 / 16, y1, 7 / 16], t, t, t, null, 0, L);
			}
		} else {
			// fallback: cube
			this.emitCube(buckets, world, x, y, z, id, def, meta, getB, getSky, getBL);
		}
	},

	/** Emit a sub-box with proportional UVs (correct for slabs, torches, chests...). */
	emitBox(bucket, x, y, z, b, tileTopIdx, tileSideIdx, tileBottomIdx, tileFrontIdx, facing, L, tint, thinSides, slabTop, doorHalf, uvMap) {
		const T = tint || WHITE;
		const [x0, y0, z0, x1, y1, z1] = b;
		const fd = [[0, 0, 1], [1, 0, 0], [0, 0, -1], [-1, 0, 0]][facing || 0];
		const quads = [
			{ f: [1, 0, 0], c: [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], tile: tileSideIdx },
			{ f: [-1, 0, 0], c: [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], tile: tileSideIdx },
			{ f: [0, 1, 0], c: [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], tile: tileTopIdx },
			{ f: [0, -1, 0], c: [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], tile: tileBottomIdx },
			{ f: [0, 0, 1], c: [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], tile: tileSideIdx },
			{ f: [0, 0, -1], c: [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], tile: tileSideIdx },
		];
		const lx = x & 15, lz = z & 15;
		for (const q of quads) {
			let tile = q.tile;
			if (doorHalf) tile = doorHalf === 'top' ? tileTopIdx : tileBottomIdx;
			else if (tileFrontIdx && q.f[0] === fd[0] && q.f[2] === fd[2]) tile = tileFrontIdx;
			const uv = tileUV(tile);
			const shade = q.f[1] === 1 ? 1.0 : q.f[1] === -1 ? 0.55 : 0.82;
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
					u = uv.u0 + t * (uv.u1 - uv.u0);
					v = uv.v0 + c[1] * (uv.v1 - uv.v0);
				}
				bucket.vert(lx + c[0], y + c[1], lz + c[2], u, v, L[0], L[1], shade, T[0], T[1], T[2]);
			}
			bucket.quad(vi);
		}
	},

	emitCross(bucket, x, y, z, tileIdx, L, tint, yStart, yEnd) {
		const uv = tileUV(tileIdx);
		const T = tint || WHITE;
		yStart = yStart || 0; yEnd = yEnd || 1;
		const lx = x & 15, lz = z & 15;
		const quads = [
			[[0.15, 0.15], [0.85, 0.85]],
			[[0.15, 0.85], [0.85, 0.15]],
		];
		for (const [[ax, az], [bx, bz]] of quads) {
			const vi = bucket.vert(lx + ax, y + yStart, lz + az, uv.u0, uv.v0, L[0], L[1], 1, T[0], T[1], T[2]);
			bucket.vert(lx + bx, y + yStart, lz + bz, uv.u1, uv.v0, L[0], L[1], 1, T[0], T[1], T[2]);
			bucket.vert(lx + bx, y + yEnd, lz + bz, uv.u1, uv.v1, L[0], L[1], 1, T[0], T[1], T[2]);
			bucket.vert(lx + ax, y + yEnd, lz + az, uv.u0, uv.v1, L[0], L[1], 1, T[0], T[1], T[2]);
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
