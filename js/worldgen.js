/* Seeded world generation: biomes, terrain, caves, ores, trees, dungeons. */
'use strict';

const BIOMES = {
	ocean: { name: 'Ocean' }, beach: { name: 'Beach' }, plains: { name: 'Plains' },
	forest: { name: 'Forest' }, desert: { name: 'Desert' }, snowy: { name: 'Snowy Taiga' }, mountains: { name: 'Mountains' },
};

/** Villages: at most one candidate per region of this many blocks (a multiple of CHUNK). */
const VILLAGE_REGION = 160;
const VILLAGE_RADIUS = 30;

/** The deepslate layer. Stone gives way to deepslate below these heights (see placeDeepslate). */
const DEEPSLATE_TOP = 15;     // nothing but stone above this
const DEEPSLATE_FULL = 7;     // the wavy boundary's mid-height; everything well below is deepslate
const LAVA_LEVEL = 9;         // caves this deep are flooded with lava

class WorldGen {
	constructor(seed) {
		this.seed = seed >>> 0;
		const s = this.seed;
		this.sH = s + 11; this.sDetail = s + 29; this.sRidge = s + 47;
		this.sTemp = s + 73; this.sMoist = s + 101;
		this.sCave1 = s + 131; this.sCave2 = s + 167; this.sCave3 = s + 193;
		this.sDeep = s + 211; this.sTuff = s + 233;
		this._heightCache = new Map();
		this._biomeCache = new Map();   // remeshing asks for every column's biome again
		this._villages = new Map();
	}

	/** Terrain height (top solid block y). */
	heightAt(x, z) {
		const key = x + ',' + z;
		let h = this._heightCache.get(key);
		if (h !== undefined) return h;
		const c = fbm2(x / 240, z / 240, this.sH, 4);          // continents 0..1
		const hills = fbm2(x / 58, z / 58, this.sDetail, 4);   // local relief
		const m = ridge2(x / 190, z / 190, this.sRidge, 3);    // mountain ridges
		let y = 16 + c * 24 + (hills - 0.5) * 11;
		const mBoost = Math.max(0, m - 0.6) * (c > 0.45 ? 1 : 0.25);
		y += mBoost * 110;
		h = Math.round(Math.max(4, Math.min(WORLD_H - 10, y)));
		if (this._heightCache.size > 60000) this._heightCache.clear();
		this._heightCache.set(key, h);
		return h;
	}

	climate(x, z) {
		return {
			t: fbm2(x / 340, z / 340, this.sTemp, 3),
			m: fbm2(x / 290, z / 290, this.sMoist, 3),
		};
	}

	biomeAt(x, z) {
		const key = x + ',' + z;
		let b = this._biomeCache.get(key);
		if (b !== undefined) return b;
		b = this.computeBiome(x, z);
		if (this._biomeCache.size > 80000) this._biomeCache.clear();
		this._biomeCache.set(key, b);
		return b;
	}

	computeBiome(x, z) {
		const h = this.heightAt(x, z);
		if (h < SEA - 1) return 'ocean';
		if (h <= SEA + 1) return 'beach';
		const { t, m } = this.climate(x, z);
		if (h > 46) return 'mountains';
		// deserts and snowy taiga need to be common enough that their structures
		// (pyramids, wells, igloos) are something a player actually finds
		if (t < 0.36) return 'snowy';
		if (t > 0.63 && m < 0.44) return 'desert';
		if (m > 0.58) return 'forest';
		return 'plains';
	}

	/** Cave test at a position (cheese pockets + winding tunnels). */
	isCave(x, y, z) {
		const cheese = noise3(x * 0.072, y * 0.1, z * 0.072, this.sCave1);
		if (cheese > 0.74) return true;
		const n1 = noise3(x * 0.045, y * 0.06, z * 0.045, this.sCave2) * 2 - 1;
		const n2 = noise3(x * 0.045 + 55.5, y * 0.06, z * 0.045 - 77.5, this.sCave3) * 2 - 1;
		return Math.abs(n1) < 0.058 && Math.abs(n2) < 0.058;
	}

	/** Find a good spawn: next to a village when there is one near the origin, otherwise solid grass-ish land above sea level. */
	findSpawn() {
		let best = null, bestD = Infinity;
		for (let rx = -2; rx <= 2; rx++) for (let rz = -2; rz <= 2; rz++) {
			const v = this.getVillage(rx, rz);
			if (!v || !v.spawn) continue;
			const d = Math.hypot(v.cx, v.cz);
			if (d < bestD) { bestD = d; best = v; }
		}
		if (best) return { x: best.spawn.x, y: best.level + 1, z: best.spawn.z, village: best };
		for (let r = 0; r < 200; r += 6) {
			for (let a = 0; a < 16; a++) {
				const ang = a / 16 * Math.PI * 2;
				const x = Math.round(Math.cos(ang) * r), z = Math.round(Math.sin(ang) * r);
				const b = this.biomeAt(x, z);
				const h = this.heightAt(x, z);
				if ((b === 'plains' || b === 'forest' || b === 'snowy') && h > SEA + 1 && h < 42) {
					return { x: x + 0.5, y: h + 1, z: z + 0.5 };
				}
			}
		}
		return { x: 0.5, y: this.heightAt(0, 0) + 1, z: 0.5 };
	}

	/* ---------------------------------------------------------- chunk fill */
	generateChunk(world, cx, cz) {
		const chunk = new Chunk(cx, cz);
		const blocks = chunk.blocks;
		const rng = new RNG(Math.floor(hash3i(cx, 7, cz, this.seed) * 0x7fffffff));
		const stone = blkId('stone'), dirt = blkId('dirt'), grass = blkId('grass'), sand = blkId('sand');
		const water = blkId('water'), bedrock = blkId('bedrock'), snowGrass = blkId('snow_grass');
		const gravel = blkId('gravel'), clay = blkId('clay'), ice = blkId('ice'), lava = blkId('lava');
		const deep = blkId('deepslate'), tuff = blkId('tuff');

		const set = (lx, y, lz, id) => { blocks[(y * CHUNK + lz) * CHUNK + lx] = id; };
		const get = (lx, y, lz) => blocks[(y * CHUNK + lz) * CHUNK + lx];

		for (let lx = 0; lx < CHUNK; lx++) {
			for (let lz = 0; lz < CHUNK; lz++) {
				const x = cx * CHUNK + lx, z = cz * CHUNK + lz;
				const h = this.heightAt(x, z);
				const biome = this.biomeAt(x, z);
				const underwater = h < SEA;
				for (let y = 0; y <= h; y++) {
					let id = stone;
					if (y === 0 || (y < 3 && rng.chance(0.5))) id = bedrock;
					else if (y === h) {
						if (underwater || biome === 'ocean') id = h < SEA - 6 ? gravel : sand;
						else if (biome === 'beach' || biome === 'desert') id = sand;
						else if (biome === 'snowy') id = snowGrass;
						else if (biome === 'mountains') id = h > 54 ? snowGrass : (h > 48 ? stone : grass);
						else id = grass;
					}
					else if (y > h - 4) {
						if (biome === 'desert' || biome === 'beach') id = sand;
						else if (biome === 'ocean') id = h < SEA - 6 ? gravel : sand;
						else if (biome === 'mountains' && h > 48) id = stone;
						else id = dirt;
					}
					set(lx, y, lz, id);
				}
				// water & ice
				if (underwater) {
					for (let y = h + 1; y <= SEA; y++) set(lx, y, lz, water);
					if (biome === 'snowy' || this.climate(x, z).t < 0.3) set(lx, SEA, lz, ice);
				}
				// caves
				const caveTop = underwater ? h - 8 : h + 1;
				for (let y = 5; y < caveTop; y++) {
					if (get(lx, y, lz) !== stone && get(lx, y, lz) !== dirt && get(lx, y, lz) !== sand && get(lx, y, lz) !== grass) continue;
					// the deepest caves are flooded with lava
					if (this.isCave(x, y, z)) set(lx, y, lz, y <= LAVA_LEVEL ? lava : 0);
				}
				// heal the surface if a cave carved through it: exposed dirt becomes
				// grass again so the world doesn't show raw dirt pits
				if (!underwater && get(lx, h, lz) === 0) {
					for (let y = h - 1; y > 2; y--) {
						const b = get(lx, y, lz);
						if (b === 0) continue;
						if (b === dirt && (biome === 'plains' || biome === 'forest' || biome === 'snowy' || biome === 'beach' || biome === 'mountains')) {
							set(lx, y, lz, biome === 'snowy' ? snowGrass : grass);
						}
						break;
					}
				}
			}
		}

		this.placeDeepslate(blocks, cx * CHUNK, cz * CHUNK);
		this.placeOres(blocks, rng);
		world.applyPending(cx, cz, blocks);
		this.decorate(world, cx, cz, blocks, rng);

		// cave mushrooms (on any cave floor, stone or deepslate)
		for (let i = 0; i < 14; i++) {
			const lx = rng.int(16), lz = rng.int(16);
			const x = cx * CHUNK + lx, z = cz * CHUNK + lz;
			const h = this.heightAt(x, z);
			const y = 6 + rng.int(Math.max(1, h - 12));
			const below = get(lx, y - 1, lz), at = get(lx, y, lz);
			if (at === 0 && (below === stone || below === dirt || below === deep || below === tuff)) {
				set(lx, y, lz, rng.chance(0.7) ? blkId('mushroom_brown') : blkId('mushroom_red'));
			}
		}
		chunk.generated = true;
		// caves and lava pockets exist before the structures that dig through them
		Structures.applyUnderground(this, world, cx, cz, blocks);
		// villages last, so their foundations and cleared rooms win over terrain and plants
		this.applyVillage(world, cx, cz, blocks);
		// ... and surface structures after the villages, on ground the villages left alone
		Structures.applySurface(this, world, cx, cz, blocks);
		return chunk;
	}

	/** The deepslate layer: below y≈15 stone gives way to deepslate along a wavy, dithered
	    boundary, with lenses of tuff scattered through the transition. */
	placeDeepslate(blocks, ox, oz) {
		const stone = blkId('stone'), deep = blkId('deepslate'), tuff = blkId('tuff');
		const span = DEEPSLATE_TOP - DEEPSLATE_FULL + 2;
		for (let lx = 0; lx < CHUNK; lx++) {
			for (let lz = 0; lz < CHUNK; lz++) {
				const x = ox + lx, z = oz + lz;
				for (let y = 1; y <= DEEPSLATE_TOP + 1; y++) {
					const i = (y * CHUNK + lz) * CHUNK + lx;
					if (blocks[i] !== stone) continue;
					if (y <= DEEPSLATE_FULL - 3) { blocks[i] = deep; continue; }
					const n = noise3(x * 0.07, y * 0.11, z * 0.07, this.sDeep);
					const edge = DEEPSLATE_FULL + (n - 0.5) * span + (hash3i(x, y, z, this.seed + 991) - 0.5) * 1.6;
					if (y <= edge) blocks[i] = deep;
				}
				for (let y = 3; y <= DEEPSLATE_TOP + 3; y++) {
					const i = (y * CHUNK + lz) * CHUNK + lx;
					const b = blocks[i];
					if (b !== stone && b !== deep) continue;
					if (noise3(x * 0.075 + 31.7, y * 0.09, z * 0.075 - 12.3, this.sTuff) > 0.74) blocks[i] = tuff;
				}
			}
		}
	}

	placeOres(blocks, rng) {
		const stone = blkId('stone'), deep = blkId('deepslate');
		const veins = [
			['coal_ore', 14, 6, WORLD_H - 22, 12],
			['copper_ore', 9, 4, 46, 7],
			['iron_ore', 11, 2, 40, 6],
			['gold_ore', 3, 2, 24, 5],
			['lapis_ore', 2, 2, 28, 5],
			['redstone_ore', 4, 2, 14, 6],
			['diamond_ore', 2, 2, 14, 5],
			['emerald_ore', 1, 4, 30, 1],
		];
		const get = (lx, y, lz) => blocks[(y * CHUNK + lz) * CHUNK + lx];
		const set = (lx, y, lz, id) => { blocks[(y * CHUNK + lz) * CHUNK + lx] = id; };
		for (const [name, tries, yMin, yMax, size] of veins) {
			const id = blkId(name), dsId = blkId('deepslate_' + name);
			for (let t = 0; t < tries; t++) {
				let x = rng.int(16), z = rng.int(16), y = yMin + rng.int(Math.max(1, yMax - yMin));
				const n = size + rng.int(Math.max(1, size - 1));
				for (let s = 0; s < n; s++) {
					if (x >= 0 && x < 16 && z >= 0 && z < 16 && y > 2 && y < WORLD_H - 2) {
						const cur = get(x, y, z);   // veins in the deepslate layer become deepslate ores
						if (cur === stone) set(x, y, z, id);
						else if (cur === deep) set(x, y, z, dsId);
					}
					x += rng.int(3) - 1; y += rng.int(3) - 1; z += rng.int(3) - 1;
				}
			}
		}
	}

	/* ---------------------------------------------------------- decorations */
	decorate(world, cx, cz, blocks, rng) {
		const setW = (x, y, z, id) => world.genSetBlock(x, y, z, id, blocks, cx, cz);
		const biomeAt = (x, z) => this.biomeAt(x, z);
		const heightAt = (x, z) => this.heightAt(x, z);
		const grass = blkId('grass'), dirt = blkId('dirt'), snowGrass = blkId('snow_grass'), sand = blkId('sand');
		const cane = blkId('sugar_cane'), cactusB = blkId('cactus');
		const get = (lx, y, lz) => blocks[(y * CHUNK + lz) * CHUNK + lx];

		// villages: keep trees off the whole clearing and plants off paths / buildings.
		// Surface structures level their own ground, so nothing may grow there either.
		const village = this.villageForBlock(cx * CHUNK + 8, cz * CHUNK + 8);
		const blocked = (x, z, tree) => (village ? this.villageBlocked(x, z, tree) : false) || Structures.blocked(this, x, z, tree);

		/** The real surface after caves: top solid block y, scanning the actual blocks. */
		const topSolid = (lx, lz, fromY) => {
			for (let y = Math.min(fromY, WORLD_H - 1); y > 0; y--) {
				const b = blocks[(y * CHUNK + lz) * CHUNK + lx];
				if (b !== 0 && SOLID[b]) return y;
			}
			return 0;
		};

		// trees
		const treeCount = { forest: 7, plains: 1, snowy: 4, mountains: 1, desert: 0, beach: 0, ocean: 0 };
		const biome0 = biomeAt(cx * CHUNK + 8, cz * CHUNK + 8);
		let trees = treeCount[biome0] || 0;
		if (biome0 === 'plains' && rng.chance(0.4)) trees = 2;
		for (let i = 0; i < trees; i++) {
			const lx = rng.int(16), lz = rng.int(16);
			const x = cx * CHUNK + lx, z = cz * CHUNK + lz;
			const h = heightAt(x, z);
			const b = biomeAt(x, z);
			if (h <= SEA + 1 || h > 46) continue;
			if (blocked(x, z, true)) continue;
			const isPine = b === 'snowy' || (b === 'mountains');
			const ok = b === 'forest' || b === 'plains' || b === 'snowy' || b === 'mountains';
			if (!ok) continue;
			// anchor to the actual (post-cave) surface; only grow on soil
			const ground = topSolid(lx, lz, h + 1);
			if (ground <= SEA + 1) continue;
			const groundBlock = get(lx, ground, lz);
			if (groundBlock !== grass && groundBlock !== dirt && groundBlock !== snowGrass) continue;
			if (isPine) this.buildPine(setW, x, ground + 1, z, 6 + rng.int(4), rng);
			else this.buildOak(setW, x, ground + 1, z, 4 + rng.int(3), rng);
		}

		// plants & flowers
		const flowerTries = { plains: 7, forest: 3, snowy: 1, mountains: 1, desert: 0, beach: 0, ocean: 0 };
		for (let i = 0; i < (flowerTries[biome0] || 0); i++) {
			const lx = rng.int(16), lz = rng.int(16);
			const x = cx * CHUNK + lx, z = cz * CHUNK + lz;
			const h = heightAt(x, z);
			if (h <= SEA || h > 46) continue;
			if (biomeAt(x, z) !== 'plains' && biomeAt(x, z) !== 'forest' && rng.chance(0.5)) continue;
			if (blocked(x, z, false)) continue;
			const ground = topSolid(lx, lz, h + 1);
			if (ground <= SEA) continue;
			const gb = get(lx, ground, lz);
			if (gb !== grass && gb !== dirt && gb !== snowGrass) continue;
			setW(x, ground + 1, z, blkId(rng.pick(['flower_poppy', 'flower_dandelion', 'flower_blue'])));
		}
		const grassTries = { plains: 16, forest: 7, snowy: 2, mountains: 1, desert: 0, beach: 0, ocean: 0 };
		for (let i = 0; i < (grassTries[biome0] || 0); i++) {
			const lx = rng.int(16), lz = rng.int(16);
			const x = cx * CHUNK + lx, z = cz * CHUNK + lz;
			const h = heightAt(x, z);
			if (h <= SEA || h > 46) continue;
			const ground = topSolid(lx, lz, h + 1);
			if (ground <= SEA) continue;
			const gb = get(lx, ground, lz);
			if (gb !== grass && gb !== dirt && gb !== snowGrass) continue;
			if (!blocked(x, z, false)) setW(x, ground + 1, z, blkId('tall_grass'));
		}

		// pumpkins / melons
		if ((biome0 === 'plains' || biome0 === 'forest') && rng.chance(0.06)) {
			const lx = rng.int(16), lz = rng.int(16);
			const x = cx * CHUNK + lx, z = cz * CHUNK + lz;
			const h = heightAt(x, z);
			if (h > SEA && h < 44) {
				const ground = topSolid(lx, lz, h + 1);
				const gb = ground > SEA ? get(lx, ground, lz) : 0;
				if ((gb === grass || gb === dirt) && !blocked(x, z, false)) setW(x, ground + 1, z, blkId(rng.chance(0.7) ? 'pumpkin' : 'melon'));
			}
		}

		// cactus & dead-ish shrubs in desert
		if (biome0 === 'desert') {
			for (let i = 0; i < 4; i++) {
				const lx = rng.int(16), lz = rng.int(16);
				const x = cx * CHUNK + lx, z = cz * CHUNK + lz;
				const h = heightAt(x, z);
				if (h <= SEA || h > 46) continue;
				const ground = topSolid(lx, lz, h + 1);
				if (get(lx, ground, lz) !== sand && get(lx, ground, lz) !== cactusB) continue;
				if (blocked(x, z, true)) continue;
				const n = 1 + rng.int(3);
				for (let k = 0; k < n; k++) setW(x, ground + 1 + k, z, blkId('cactus'));
			}
		}

		// sugar cane near water
		for (let i = 0; i < 6; i++) {
			const lx = rng.int(16), lz = rng.int(16);
			const x = cx * CHUNK + lx, z = cz * CHUNK + lz;
			const h = heightAt(x, z);
			if (h !== SEA && h !== SEA + 1) continue;
			const nearWater = heightAt(x + 1, z) < SEA || heightAt(x - 1, z) < SEA || heightAt(x, z + 1) < SEA || heightAt(x, z - 1) < SEA;
			if (!nearWater) continue;
			const ground = topSolid(lx, lz, h + 1);
			const gb = get(lx, ground, lz);
			if (gb !== sand && gb !== grass && gb !== dirt && gb !== cane) continue;
			if (blocked(x, z, true)) continue;
			const n = 1 + rng.int(3);
			for (let k = 0; k < n; k++) setW(x, ground + 1 + k, z, blkId('sugar_cane'));
		}

		// clay patches under shallow water
		if (rng.chance(0.3)) {
			const x = cx * CHUNK + rng.int(16), z = cz * CHUNK + rng.int(16);
			const h = heightAt(x, z);
			if (h >= SEA - 4 && h < SEA) {
				for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
					const hh = heightAt(x + dx, z + dz);
					if (hh < SEA && rng.chance(0.8)) setW(x + dx, hh, z + dz, blkId('clay'));
				}
			}
		}

		// dungeon
		if (rng.chance(1 / 34) && !village) this.buildDungeon(world, setW, cx, cz, rng, blocks);
	}

	buildOak(setW, x, y, z, trunkH, rng) {
		const log = blkId('log_oak'), leaf = blkId('leaves_oak');
		for (let k = 0; k < trunkH; k++) setW(x, y + k, z, log);
		const top = y + trunkH - 1;
		for (let dy = -2; dy <= 1; dy++) {
			const r = dy <= -1 ? 2 : 1;
			for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
				if (dy === 1 && Math.abs(dx) + Math.abs(dz) > 1) continue;
				if (Math.abs(dx) === r && Math.abs(dz) === r && (dy <= -1) && rng.chance(0.6)) continue;
				if (dx === 0 && dz === 0 && dy <= 0) continue;
				setW(x + dx, top + dy + 1, z + dz, leaf);
			}
		}
		setW(x, top + 2, z, leaf);
	}

	buildPine(setW, x, y, z, trunkH, rng) {
		const log = blkId('log_pine'), leaf = blkId('leaves_pine');
		for (let k = 0; k < trunkH; k++) setW(x, y + k, z, log);
		let r = 0;
		for (let dy = 0; dy >= -5; dy--) {
			const yy = y + trunkH + dy - 1;
			for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
				if (Math.abs(dx) === r && Math.abs(dz) === r && r > 1) continue;
				if (dx === 0 && dz === 0 && dy > -3) continue;
				setW(x + dx, yy, z + dz, leaf);
			}
			r = (r + 1) % 3;
			if (dy === -1) r = 1;
		}
		setW(x, y + trunkH, z, leaf);
	}

	buildDungeon(world, setW, cx, cz, rng, blocks) {
		const w = 5 + rng.int(3), d = 5 + rng.int(3), hh = 4;
		const ox = cx * CHUNK + 2 + rng.int(Math.max(1, 12 - w));
		const oz = cz * CHUNK + 2 + rng.int(Math.max(1, 12 - d));
		const oy = 6 + rng.int(26);
		if (oy + hh >= WORLD_H - 4) return;
		// only in solid rock (stone, or deepslate and tuff further down)
		const local = (x, y, z) => {
			const lx = x - cx * CHUNK, lz = z - cz * CHUNK;
			if (lx < 0 || lx > 15 || lz < 0 || lz > 15 || y < 0 || y >= WORLD_H) return null;
			return blocks[(y * CHUNK + lz) * CHUNK + lx];
		};
		const stone = blkId('stone'), deep = blkId('deepslate'), tuff = blkId('tuff');
		const isRock = (b) => b === stone || b === deep || b === tuff;
		let solidCount = 0;
		for (let dx = -1; dx <= w; dx++) for (let dz = -1; dz <= d; dz++) for (let dy = -1; dy <= hh; dy++) {
			const b = local(ox + dx, oy + dy, oz + dz);
			if (b === null || !isRock(b)) { solidCount -= 5; } else solidCount++;
		}
		if (solidCount < (w * d * hh) / 2) return;
		const cobble = blkId('cobble'), mossy = blkId('mossy_cobble');
		for (let dx = -1; dx <= w; dx++) for (let dz = -1; dz <= d; dz++) for (let dy = -1; dy <= hh; dy++) {
			const edge = dx === -1 || dz === -1 || dx === w || dz === d || dy === -1 || dy === hh;
			const id = edge ? (rng.chance(0.4) ? mossy : cobble) : 0;
			setW(ox + dx, oy + dy, oz + dz, id);
		}
		// spawner in the middle: zombies, skeletons or spiders
		const kind = rng.pick(['zombie', 'zombie', 'skeleton', 'spider']);
		setW(ox + (w >> 1), oy, oz + (d >> 1), blkId('spawner'));
		world.setSpawner(ox + (w >> 1), oy, oz + (d >> 1), kind);
		// 1-2 loot chests against the wall
		const nChests = 1 + (rng.chance(0.4) ? 1 : 0);
		for (let i = 0; i < nChests; i++) {
			const side = rng.int(4);
			let px = ox + 1 + rng.int(Math.max(1, w - 2)), pz = oz + 1 + rng.int(Math.max(1, d - 2));
			if (side === 0) pz = oz; else if (side === 1) pz = oz + d - 1; else if (side === 2) px = ox; else px = ox + w - 1;
			setW(px, oy, pz, blkId('chest'));
			world.setChestLoot(px, oy, pz, this.rollDungeonLoot(rng));
		}
	}

	rollDungeonLoot(rng) {
		const table = [
			['iron_ingot', 1, 4, 0.6], ['gold_ingot', 1, 3, 0.4], ['bread', 1, 2, 0.5],
			['bone', 2, 6, 0.7], ['string', 2, 5, 0.5], ['gunpowder', 1, 4, 0.5],
			['apple', 1, 3, 0.5], ['emerald', 1, 2, 0.3], ['diamond', 1, 2, 0.15],
			['golden_apple', 1, 1, 0.08], ['name_tag', 1, 1, 0.25], ['redstone', 2, 6, 0.4], ['coal', 3, 8, 0.6],
			['lapis', 2, 4, 0.3], ['book', 1, 2, 0.2],
		];
		const out = [];
		const rolls = 4 + rng.int(4);
		for (let i = 0; i < rolls; i++) {
			for (const [id, mn, mx, p] of table) {
				if (rng.chance(p / 3)) { out.push({ id, count: mn + rng.int(mx - mn + 1) }); break; }
			}
		}
		if (out.length === 0) out.push({ id: 'bone', count: 3 });
		return out;
	}

	/* ---------------------------------------------------------- villages */
	// One candidate village per VILLAGE_REGION x VILLAGE_REGION block region
	// (a multiple of CHUNK, so a chunk never straddles two regions). The plan is
	// deterministic from the region coordinates, and every chunk rebuilds the
	// (cached) plan and applies only the blocks inside itself - so villages
	// need no cross-chunk state and regenerate identically.
	getVillage(rx, rz) {
		const key = rx + ',' + rz;
		if (!this._villages.has(key)) this._villages.set(key, this.planVillage(rx, rz));
		return this._villages.get(key);
	}

	villageForBlock(x, z) {
		return this.getVillage(Math.floor(x / VILLAGE_REGION), Math.floor(z / VILLAGE_REGION));
	}

	/** All villages whose centre lies within `range` blocks of (x, z). */
	villagesNear(x, z, range) {
		const out = [];
		for (let rx = Math.floor((x - range) / VILLAGE_REGION); rx <= Math.floor((x + range) / VILLAGE_REGION); rx++) {
			for (let rz = Math.floor((z - range) / VILLAGE_REGION); rz <= Math.floor((z + range) / VILLAGE_REGION); rz++) {
				const v = this.getVillage(rx, rz);
				if (v && Math.hypot(v.cx - x, v.cz - z) <= range) out.push(v);
			}
		}
		return out;
	}

	planVillage(rx, rz) {
		if (!Number.isFinite(rx) || !Number.isFinite(rz)) return null;
		const rng = new RNG(Math.floor(hash3i(rx, 901, rz, this.seed) * 0x7fffffff));
		if (!rng.chance(0.7)) return null;
		// Trim - storeys, porches, gardens, the animal pen - is drawn from a stream of its own,
		// so none of it moves a house: in a world already explored, every chest and every bed
		// stays exactly where the player left them.
		const orn = new RNG(Math.floor(hash3i(rx, 5701, rz, this.seed) * 0x7fffffff));
		const size = VILLAGE_REGION, margin = 44;
		const cx = rx * size + margin + rng.int(size - 2 * margin);
		const cz = rz * size + margin + rng.int(size - 2 * margin);
		const biome = this.biomeAt(cx, cz);
		if (biome !== 'plains' && biome !== 'desert' && biome !== 'snowy' && biome !== 'forest') return null;
		// site check: above sea level, no open water, and flat enough to build on -
		// gentle slopes are fine (every house levels its own terrace), but the
		// ground around the well must be fairly level
		let minH = 999, maxH = -1, sum = 0, n = 0, coreMin = 999, coreMax = -1;
		for (let dx = -24; dx <= 24; dx += 8) for (let dz = -24; dz <= 24; dz += 8) {
			const h = this.heightAt(cx + dx, cz + dz);
			if (this.biomeAt(cx + dx, cz + dz) === 'ocean') return null;   // open water in the village
			minH = Math.min(minH, h); maxH = Math.max(maxH, h); sum += h; n++;
			if (Math.abs(dx) <= 8 && Math.abs(dz) <= 8) { coreMin = Math.min(coreMin, h); coreMax = Math.max(coreMax, h); }
		}
		for (let dx = -4; dx <= 4; dx += 4) for (let dz = -4; dz <= 4; dz += 4) {
			const h = this.heightAt(cx + dx, cz + dz);
			coreMin = Math.min(coreMin, h); coreMax = Math.max(coreMax, h);
		}
		if (minH <= SEA + 1 || maxH - minH > 14 || coreMax - coreMin > 5) return null;
		// the level sits a little above the average so foundations show more often than cuts
		const level = Math.round((coreMin + coreMax) / 2 + 0.5);
		const M = biome === 'desert'
			? { wall: 'sandstone', corner: 'sandstone', floor: 'planks', roof: 'stairs_wood', fill: 'planks', cap: 'slab_wood', path: 'gravel', base: 'sandstone', lawn: 'sand' }
			: { wall: 'planks', corner: 'log_oak', floor: 'planks', roof: 'stairs_wood', fill: 'planks', cap: 'slab_wood', path: 'gravel', base: 'cobble', lawn: biome === 'snowy' ? 'snow_grass' : 'grass' };
		const v = { rx, rz, cx, cz, level, biome, M, rects: [], houses: [], paths: new Set(), lamps: [], writes: [], spawn: null, garden: new Set(), pen: null };

		// writes are absolute: [x, y, z, blockName, meta|null, tag|null, loot?]
		const set = (x, y, z, name, meta, tag, loot) => { v.writes.push([x, y, z, name, meta || null, tag || null, loot || null]); };
		const inRect = (x, z, r, pad) => x >= r.x0 - pad && x <= r.x1 + pad && z >= r.z0 - pad && z <= r.z1 + pad;
		// true when r comes within `pad` blocks of any building already placed
		const overlaps = (r, pad) => v.rects.some((o) => !(r.x1 + pad < o.x0 || r.x0 - pad > o.x1 || r.z1 + pad < o.z0 || r.z0 - pad > o.z1));
		// free ground: inside the village and at least `pad` blocks away from every building
		const isFree = (x, z, pad) => {
			if (Math.hypot(x - cx, z - cz) > VILLAGE_RADIUS) return false;
			for (const r of v.rects) if (inRect(x, z, r, pad === undefined ? 1 : pad)) return false;
			return true;
		};
		// flatten a footprint onto the village level: foundation below, open sky above
		const flatten = (r, clearTo) => {
			for (let x = r.x0; x <= r.x1; x++) for (let z = r.z0; z <= r.z1; z++) {
				const h = this.heightAt(x, z);
				for (let y = Math.max(1, h - 3); y < level; y++) set(x, y, z, M.base);
				for (let y = level + 1; y <= clearTo; y++) set(x, y, z, 'air');
			}
		};
		const rollLoot = (profession) => {
			const out = [];
			const add = (id, mn, mx, p) => { if (rng.chance(p)) out.push({ id, count: mn + rng.int(mx - mn + 1) }); };
			add('bread', 2, 5, 0.8); add('apple', 1, 4, 0.6); add('emerald', 1, 3, 0.5); add('coal', 3, 8, 0.4);
			if (profession === 'farmer') { add('wheat', 4, 8, 0.8); add('seeds', 3, 6, 0.6); add('carrot', 2, 5, 0.4); }
			else if (profession === 'librarian') { add('book', 1, 3, 0.8); add('paper', 3, 8, 0.6); }
			else if (profession === 'blacksmith') { add('iron_ingot', 2, 5, 0.8); add('coal', 4, 10, 0.6); if (rng.chance(0.4)) out.push({ id: 'iron_pickaxe', count: 1 }); }
			else if (profession === 'butcher') { add('beef', 2, 5, 0.7); add('cooked_porkchop', 1, 3, 0.4); }
			return out.length ? out : [{ id: 'bread', count: 2 }];
		};
		// which way a block "faces" (0:+z 1:+x 2:-z 3:-x), from a cell toward the room centre
		const facingToward = (x, z, hx, hz) => {
			const ax = hx - x, az = hz - z;
			return Math.abs(ax) >= Math.abs(az) ? (ax > 0 ? 1 : 3) : (az > 0 ? 0 : 2);
		};
		const DIRS4 = [[0, 1], [1, 0], [0, -1], [-1, 0]];
		const trim = [];   // written after every building is in place

		const buildHouse = (r, profession) => {
			const w = r.x1 - r.x0 + 1, d = r.z1 - r.z0 + 1;
			const hx = (r.x0 + r.x1) / 2, hz = (r.z0 + r.z1) / 2;
			// two kinds of house: the low cottage, and - where there is room - a tall one with a
			// loft up a ladder. Most doors get a little porch over the doorstep.
			const tall = w >= 6 && d >= 5 && orn.chance(0.32), WH = tall ? 6 : 3;
			const porch = orn.chance(0.65);
			// the bed goes in the corner farthest from the door
			const bedSpot = () => {
				if (side === 0 || side === 2) return { bx: r.x0 + 1, bz: side === 0 ? r.z0 + 1 : r.z1 - 1, bedFace: 1 };
				return { bx: side === 1 ? r.x0 + 1 : r.x1 - 1, bz: r.z0 + 1, bedFace: 0 };
			};

			// each house sits at its own level: the average ground under it, kept
			// close to the village level so the whole village steps down a slope
			let sum = 0, n = 0;
			for (let x = r.x0; x <= r.x1; x++) for (let z = r.z0; z <= r.z1; z++) { sum += this.heightAt(x, z); n++; }
			const hl = Math.max(level - 3, Math.min(level + 3, Math.round(sum / n)));

			// pick the door wall: prefer the side that faces the well, but never
			// point a door straight up a hill - score each side by the ground
			// in front of it (lower is better) and by how far it is from the well
			const toWell = Math.atan2(cz - hz, cx - hx);
			let side = 0, bestScore = Infinity;
			for (let s2 = 0; s2 < 4; s2++) {
				const dir = DIRS4[s2];
				let front = 0;
				for (let a = -1; a <= 1; a++) for (let b = 1; b <= 3; b++) {
					const fx = Math.round(hx) + dir[0] * (b + (w >> 1)) + (dir[0] === 0 ? a : 0);
					const fz = Math.round(hz) + dir[1] * (b + (d >> 1)) + (dir[1] === 0 ? a : 0);
					front += this.heightAt(fx, fz);
				}
				front /= 9;
				const facing = Math.abs(Math.atan2(Math.sin(Math.atan2(dir[1], dir[0]) - toWell), Math.cos(Math.atan2(dir[1], dir[0]) - toWell)));   // 0 = faces the well
				const score = Math.max(0, front - hl) * 2.2 + facing * 1.1;   // uphill in front of the door is the main penalty
				if (score < bestScore) { bestScore = score; side = s2; }
			}
			let dx, dz;
			if (side === 1) { dx = r.x1; dz = Math.round(hz); }
			else if (side === 3) { dx = r.x0; dz = Math.round(hz); }
			else if (side === 0) { dx = Math.round(hx); dz = r.z1; }
			else { dx = Math.round(hx); dz = r.z0; }
			const doorOut = [dx + DIRS4[side][0], dz + DIRS4[side][1]];

			// a two-block terrace all round, so the house never opens into a hillside
			const T = { x0: r.x0 - 2, x1: r.x1 + 2, z0: r.z0 - 2, z1: r.z1 + 2 };
			for (let x = T.x0; x <= T.x1; x++) for (let z = T.z0; z <= T.z1; z++) {
				if (v.rects.some((o) => o !== r && inRect(x, z, o, 1))) continue;
				const h = this.heightAt(x, z);
				const inHouse = inRect(x, z, r, 0);
				const ring = !inHouse && !inRect(x, z, r, 1);
				for (let y = Math.max(1, h - 3); y < hl; y++) set(x, y, z, M.base);
				if (inHouse) set(x, hl, z, M.floor);
				else if (h !== hl) set(x, hl, z, ring ? M.lawn : M.path);   // levelled ground: lawn outside, a gravel margin
				for (let y = hl + 1; y <= hl + (ring ? 9 : 13) + (WH - 3); y++) set(x, y, z, 'air');
			}
			// walls: log corners; a window in the middle of every wall and a pair
			// flanking the door (never in the corner or the doorway itself)
			const isDoorCell = (x, z) => x === dx && z === dz;
			const winOff = (len) => (len >= 7 ? 2 : 1);
			for (let x = r.x0; x <= r.x1; x++) for (let z = r.z0; z <= r.z1; z++) {
				const onX = x === r.x0 || x === r.x1, onZ = z === r.z0 || z === r.z1;
				if (!onX && !onZ) continue;
				const corner = onX && onZ;
				const offX = Math.abs(x - Math.round(hx)), offZ = Math.abs(z - Math.round(hz));
				const isWindow = !corner && !isDoorCell(x, z)
					&& ((onX && d >= 5 && (offZ === winOff(d) || offZ === 0)) || (onZ && w >= 5 && (offX === winOff(w) || offX === 0)));
				for (let y = hl + 1; y <= hl + WH; y++) {
					if (x === dx && z === dz && y <= hl + 2) continue;   // doorway
					set(x, y, z, corner ? M.corner : (isWindow && (y === hl + 2 || (tall && y === hl + 5)) ? 'glass' : M.wall));
				}
			}
			set(dx, hl + 1, dz, 'door', { facing: side, open: false });
			set(dx, hl + 2, dz, 'door_top', { facing: side, open: false });

			// a level gravel walkway leads from the door out over the terrace and
			// four blocks beyond, so the house never opens onto a hill or a drop.
			// It starts at the doorstep itself (b = 0): on naturally flat ground the terrace
			// leaves that cell alone, a block lower than the floor and the walkway - a dip
			// right outside the door that once needed a jump to get out of.
			const dir = DIRS4[side], perp = [dir[1], dir[0]];
			for (let a = -1; a <= 1; a++) for (let b = 0; b <= 6; b++) {
				const wx = doorOut[0] + perp[0] * a + dir[0] * b, wz = doorOut[1] + perp[1] * a + dir[1] * b;
				if (Math.hypot(wx - cx, wz - cz) > VILLAGE_RADIUS) continue;
				if (v.rects.some((o) => o !== r && inRect(wx, wz, o, 2))) continue;
				const h = this.heightAt(wx, wz);
				for (let y = Math.max(1, h - 3); y < hl; y++) set(wx, y, wz, M.base);
				set(wx, hl, wz, M.path);
				for (let y = hl + 1; y <= hl + 8; y++) set(wx, y, wz, 'air');
			}
			const pathStart = [doorOut[0] + dir[0] * 6, doorOut[1] + dir[1] * 6];

			// a porch over the doorstep: two posts at the edge of the walkway and three rows of
			// slabs from the wall out to them (the walkway clears the eave off the doorstep) -
			// clear of every other building. It is written once every house is down, so no
			// later terrace or walkway can cut it away.
			if (porch && [[-1, 2], [1, 2], [0, 1], [0, 2]].every(([a, b]) => {
				const qx = doorOut[0] + perp[0] * a + dir[0] * b, qz = doorOut[1] + perp[1] * a + dir[1] * b;
				return Math.hypot(qx - cx, qz - cz) <= VILLAGE_RADIUS && !v.rects.some((o) => o !== r && inRect(qx, qz, o, 2));
			})) {
				trim.push(() => {
					for (const a of [-1, 1]) for (let y = hl + 1; y <= hl + 3; y++) set(doorOut[0] + perp[0] * a + dir[0] * 2, y, doorOut[1] + perp[1] * a + dir[1] * 2, 'fence');
					for (let a = -1; a <= 1; a++) for (let b = 0; b <= 2; b++) set(doorOut[0] + perp[0] * a + dir[0] * b, hl + 4, doorOut[1] + perp[1] * a + dir[1] * b, M.cap);
				});
			}

			// pitched roof: the ridge runs along the longer axis, stairs step up to it
			const slopeX = w <= d;
			const Ws = slopeX ? w : d, Wr = slopeX ? d : w;
			const at = (p, q) => (slopeX ? [r.x0 + p, r.z0 + q] : [r.x0 + q, r.z0 + p]);
			const upFace = slopeX ? 1 : 0, downFace = slopeX ? 3 : 2;
			for (let L = 0; L < 8; L++) {
				const p0 = L - 1, p1 = Ws - L;      // this layer's span along the slope (with overhang)
				const y = hl + WH + 1 + L;
				if (p1 - p0 <= 3) {                 // ridge
					for (let p = p0 + 1; p <= p1 - 1; p++) for (let q = -1; q <= Wr; q++) {
						const [x, z] = at(p, q);
						set(x, y, z, M.cap);
					}
					break;
				}
				for (let p = p0; p <= p1; p++) for (let q = -1; q <= Wr; q++) {
					const [x, z] = at(p, q);
					set(x, y, z, p === p0 ? M.roof : p === p1 ? M.roof : M.fill, p === p0 || p === p1 ? { facing: p === p0 ? upFace : downFace } : null);
				}
			}

			// the loft of a tall house: a plank floor over the whole room, reached by a ladder in
			// the corner across from the bed, with a rug, a light and a barrel upstairs
			const { bx, bz, bedFace } = bedSpot();
			const hatch = tall ? [bx === r.x0 + 1 ? r.x1 - 1 : r.x0 + 1, bz === r.z0 + 1 ? r.z1 - 1 : r.z0 + 1] : null;
			if (hatch) {
				const ux0 = r.x0 + 1, ux1 = r.x1 - 1, uz0 = r.z0 + 1, uz1 = r.z1 - 1;
				for (let x = ux0; x <= ux1; x++) for (let z = uz0; z <= uz1; z++) if (!(x === hatch[0] && z === hatch[1])) set(x, hl + 4, z, M.floor);
				const face = hatch[0] === ux0 ? 1 : 3;         // the ladder leans on the wall beside it
				for (let y = hl + 1; y <= hl + 4; y++) set(hatch[0], y, hatch[1], 'ladder', { facing: face });
				let lit = false;
				for (let x = ux0; x <= ux1; x++) for (let z = uz0; z <= uz1; z++) {
					if (x === hatch[0] && z === hatch[1]) continue;
					const edge = x === ux0 || x === ux1 || z === uz0 || z === uz1;
					if (!edge) { set(x, hl + 5, z, lit ? 'white_carpet' : 'torch'); lit = true; }
				}
				// a barrel in the corner across the loft from the top of the ladder; a librarian's spare books beside it
				const cx2 = hatch[0] === ux1 ? ux0 : ux1, cz2 = hatch[1] === uz1 ? uz0 : uz1;
				set(cx2, hl + 5, cz2, 'barrel');
				if (profession === 'librarian') {
					const bx2 = hatch[0] === ux1 ? ux0 : ux1, bz2 = hatch[1] === uz1 ? uz0 + 1 : uz1 - 1;
					set(cx2, hl + 6, cz2, 'bookshelf');
					set(bx2, hl + 5, bz2, 'bookshelf');
				}
			}

			// interior: a bed in the corner farthest from the door, then profession gear
			set(bx, hl + 1, bz, 'bed', { facing: bedFace });
			set(bx + DIRS4[bedFace][0], hl + 1, bz + DIRS4[bedFace][1], 'bed_foot', { facing: bedFace });
			const entry = [dx - DIRS4[side][0], dz - DIRS4[side][1]];
			const free = [];
			for (let x = r.x0 + 1; x <= r.x1 - 1; x++) for (let z = r.z0 + 1; z <= r.z1 - 1; z++) {
				const isBed = (x === bx && z === bz) || (x === bx + DIRS4[bedFace][0] && z === bz + DIRS4[bedFace][1]);
				if (!isBed && !(x === entry[0] && z === entry[1]) && !(hatch && x === hatch[0] && z === hatch[1])) free.push([x, z]);
			}
			// farthest cells first, so furniture lines the back wall
			free.sort((a, b) => Math.hypot(a[0] - dx, a[1] - dz) - Math.hypot(b[0] - dx, b[1] - dz));
			const put = (name, meta, tag, loot) => {
				const c = free.shift();
				if (!c) return null;
				set(c[0], hl + 1, c[1], name, meta || (tag ? { facing: facingToward(c[0], c[1], hx, hz) } : null), tag, loot);
				return c;
			};
			put('crafting_table');
			if (profession === 'librarian') { put('bookshelf'); put('bookshelf'); put('bookshelf'); }
			if (profession === 'blacksmith') {
				const forge = put('furnace', null, 'furnace');
				put('iron_block');
				if (forge) {
					// a chimney above the forge, up through the roof and one block proud of it
					const p = slopeX ? forge[0] - r.x0 : forge[1] - r.z0;
					const cap = Math.min(Math.min(p + 1, Ws - p), Math.ceil((Ws - 2) / 2));
					for (let y = hl + 2; y <= hl + WH + 2 + cap; y++) set(forge[0], y, forge[1], M.base);
				}
			}
			put('chest', null, 'chest', rollLoot(profession));
			// a torch lights the room: the middle cell, or the first cell no furniture took
			const mid = [Math.round(hx), Math.round(hz)];
			const torchCell = free.some((c) => c[0] === mid[0] && c[1] === mid[1]) ? mid : free.shift();
			if (torchCell) set(torchCell[0], hl + 1, torchCell[1], 'torch');

			v.houses.push({ rect: r, profession, side, level: hl, door: [dx, dz], doorOut, pathStart, tall, porch });
			return pathStart;
		};

		const buildFarm = (r) => {
			const alongX = (r.x1 - r.x0) >= (r.z1 - r.z0);
			const hx = (r.x0 + r.x1) / 2, hz = (r.z0 + r.z1) / 2;
			// entrance on the side facing the well
			const gap = alongX
				? (cz > hz ? [Math.round(hx), r.z1] : [Math.round(hx), r.z0])
				: (cx > hx ? [r.x1, Math.round(hz)] : [r.x0, Math.round(hz)]);
			flatten(r, level + 6);
			for (let x = r.x0; x <= r.x1; x++) for (let z = r.z0; z <= r.z1; z++) {
				const edge = x === r.x0 || x === r.x1 || z === r.z0 || z === r.z1;
				if (edge) {
					set(x, level, z, M.corner);
					if (!(x === gap[0] && z === gap[1])) set(x, level + 1, z, 'fence');
					continue;
				}
				const wet = alongX ? z === Math.round(hz) : x === Math.round(hx);
				set(x, level, z, wet ? 'water' : 'farmland');
				if (!wet) set(x, level + 1, z, rng.pick(['wheat_1', 'wheat_2', 'wheat_2', 'wheat_3']));
			}
			v.farm = r;
			// the path starts just outside the gap
			const out = gap[0] === r.x0 ? [gap[0] - 1, gap[1]] : gap[0] === r.x1 ? [gap[0] + 1, gap[1]] : gap[1] === r.z0 ? [gap[0], gap[1] - 1] : [gap[0], gap[1] + 1];
			return out;
		};

		// ---- the well at the centre
		const well = { x0: cx - 2, x1: cx + 2, z0: cz - 2, z1: cz + 2 };
		v.rects.push(well);
		flatten(well, level + 6);
		for (let x = well.x0; x <= well.x1; x++) for (let z = well.z0; z <= well.z1; z++) {
			const edge = x === well.x0 || x === well.x1 || z === well.z0 || z === well.z1;
			const corner = (x === well.x0 || x === well.x1) && (z === well.z0 || z === well.z1);
			set(x, level - 1, z, 'cobble');
			set(x, level, z, edge ? 'cobble' : 'water');
			if (corner) { set(x, level + 1, z, 'cobble'); set(x, level + 2, z, 'cobble'); }
			set(x, level + 3, z, 'slab_cobble');
		}
		// a gravel plaza two blocks wide round the well, levelled with it, so the well
		// never stands on a mound or in a hollow (houses later terrace over its corners)
		for (let x = cx - 4; x <= cx + 4; x++) for (let z = cz - 4; z <= cz + 4; z++) {
			if (inRect(x, z, well, 0)) continue;
			const h = this.heightAt(x, z);
			for (let y = Math.max(1, h - 3); y < level; y++) set(x, y, z, M.base);
			set(x, level, z, M.path);
			for (let y = level + 1; y <= level + 8; y++) set(x, y, z, 'air');
		}

		// ---- buildings on two rings around the well
		const professions = ['farmer', 'librarian', 'blacksmith', 'butcher', 'farmer', 'none'];
		const slots = [];
		for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2 + rng.range(-0.2, 0.2), dd = 12 + rng.range(-1, 2); slots.push([Math.round(cx + Math.cos(a) * dd), Math.round(cz + Math.sin(a) * dd)]); }
		for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2 + rng.range(-0.25, 0.25), dd = 21 + rng.range(-2, 3); slots.push([Math.round(cx + Math.cos(a) * dd), Math.round(cz + Math.sin(a) * dd)]); }
		for (let i = slots.length - 1; i > 0; i--) { const j = rng.int(i + 1); [slots[i], slots[j]] = [slots[j], slots[i]]; }
		let farmDone = false, count = 0;
		const want = 5 + rng.int(4);
		const farmOut = [];
		for (const [sx, sz] of slots) {
			if (count >= want) break;
			const isFarm = !farmDone && count >= 1;
			const w = isFarm ? (rng.chance(0.5) ? 9 : 7) : 5 + rng.int(3);
			const d = isFarm ? (w === 9 ? 7 : 9) : 5 + rng.int(3);
			const r = { x0: sx - (w >> 1), x1: sx - (w >> 1) + w - 1, z0: sz - (d >> 1), z1: sz - (d >> 1) + d - 1 };
			if (r.x0 < cx - VILLAGE_RADIUS + 2 || r.x1 > cx + VILLAGE_RADIUS - 2 || r.z0 < cz - VILLAGE_RADIUS + 2 || r.z1 > cz + VILLAGE_RADIUS - 2) continue;
			const gapX = Math.max(r.x0 - cx, 0, cx - r.x1), gapZ = Math.max(r.z0 - cz, 0, cz - r.z1);
			if (Math.hypot(gapX, gapZ) < 4 || overlaps(r, 3)) continue;
			v.rects.push(r);
			if (isFarm) { farmOut.push(buildFarm(r)); farmDone = true; }
			else buildHouse(r, professions[rng.int(professions.length)]);
			count++;
		}
		if (v.houses.length === 0) return null;
		for (const t of trim) t();

		// ---- an animal pen: a fence on a log edge, level with the village, its gap facing the well
		for (let i = 0; i < 14 && !v.pen; i++) {
			const pw = 4 + orn.int(2), pd = 4 + orn.int(2);
			const a = orn.range(0, Math.PI * 2), dd = 12 + orn.range(0, 10);
			const sx = Math.round(cx + Math.cos(a) * dd), sz = Math.round(cz + Math.sin(a) * dd);
			const r = { x0: sx - (pw >> 1), x1: sx - (pw >> 1) + pw - 1, z0: sz - (pd >> 1), z1: sz - (pd >> 1) + pd - 1 };
			if (r.x0 < cx - VILLAGE_RADIUS + 2 || r.x1 > cx + VILLAGE_RADIUS - 2 || r.z0 < cz - VILLAGE_RADIUS + 2 || r.z1 > cz + VILLAGE_RADIUS - 2) continue;
			if (Math.hypot(Math.max(r.x0 - cx, 0, cx - r.x1), Math.max(r.z0 - cz, 0, cz - r.z1)) < 6 || overlaps(r, 3)) continue;
			v.rects.push(r);
			flatten(r, level + 6);
			const alongX = (r.x1 - r.x0) >= (r.z1 - r.z0), mx = Math.round((r.x0 + r.x1 - 1) / 2), mz = Math.round((r.z0 + r.z1 - 1) / 2);
			const gap = alongX ? (cz > (r.z0 + r.z1) / 2 ? [mx, r.z1] : [mx, r.z0]) : (cx > (r.x0 + r.x1) / 2 ? [r.x1, mz] : [r.x0, mz]);
			for (let x = r.x0; x <= r.x1; x++) for (let z = r.z0; z <= r.z1; z++) {
				const edge = x === r.x0 || x === r.x1 || z === r.z0 || z === r.z1;
				set(x, level, z, edge ? M.corner : M.lawn);
				if (edge && !(x === gap[0] && z === gap[1])) set(x, level + 1, z, 'fence');
			}
			v.pen = { rect: r, gap, level, x: (r.x0 + r.x1 + 1) / 2, z: (r.z0 + r.z1 + 1) / 2, kinds: orn.pick([['sheep', 'cow'], ['cow', 'pig'], ['chicken', 'pig'], ['sheep', 'chicken'], ['cow'], ['pig'], ['sheep']]) };
		}

		// ---- gravel paths: an L from every door to the well, two blocks wide
		const addPath = (fromX, fromZ) => {
			const cells = new Set();
			let x = fromX, z = fromZ;
			const walk = (axis, target) => { while ((axis === 'x' ? x : z) !== target) { if (axis === 'x') x += Math.sign(target - x); else z += Math.sign(target - z); cells.add(x + ',' + z); } };
			if (Math.abs(cx - fromX) >= Math.abs(cz - fromZ)) { walk('x', cx); walk('z', cz); } else { walk('z', cz); walk('x', cx); }
			for (const k of [...cells]) { const [px, pz] = k.split(',').map(Number); cells.add((px + 1) + ',' + pz); cells.add(px + ',' + (pz + 1)); }
			for (const k of cells) { const [px, pz] = k.split(',').map(Number); if (isFree(px, pz, 2)) v.paths.add(k); }
		};
		for (const h of v.houses) addPath(h.pathStart[0], h.pathStart[1]);
		for (const out of farmOut) addPath(out[0], out[1]);

		// ---- lamp posts: the well corners and beside each doorstep
		const addLamp = (x, z) => {
			if (!isFree(x, z, 3) || v.paths.has(x + ',' + z) || v.lamps.some(([lx, lz]) => Math.hypot(lx - x, lz - z) < 3)) return false;
			v.lamps.push([x, z]);
			return true;
		};
		for (const [ax, az] of [[4, 4], [-4, 4], [4, -4], [-4, -4]]) addLamp(cx + ax, cz + az);
		for (const h of v.houses) {
			const perp = h.side === 1 || h.side === 3 ? [0, 1] : [1, 0];
			const dir = DIRS4[h.side];
			let placed = false;
			for (const s of [1, -1]) {
				for (let f = 1; f <= 3 && !placed; f++) {
					placed = addLamp(h.doorOut[0] + perp[0] * 2 * s + dir[0] * f, h.doorOut[1] + perp[1] * 2 * s + dir[1] * f);
				}
			}
		}

		// ---- gardens: flowers in front of the houses, bushes on open ground, and pumpkins or
		// melons by the farm - never on a path, a walkway or a lamp post
		const onWalk = (x, z) => v.houses.some((h) => {
			const dir = DIRS4[h.side];
			const a = (x - h.doorOut[0]) * dir[1] + (z - h.doorOut[1]) * dir[0], b = (x - h.doorOut[0]) * dir[0] + (z - h.doorOut[1]) * dir[1];
			return Math.abs(a) <= 2 && b >= -1 && b <= 7;
		});
		const open = (x, z, pad) => Math.hypot(x - cx, z - cz) <= VILLAGE_RADIUS - 1 && isFree(x, z, pad) && !v.paths.has(x + ',' + z)
			&& !v.lamps.some(([lx, lz]) => Math.hypot(lx - x, lz - z) < 2) && !onWalk(x, z);
		const sow = (x, z, name) => { set(x, this.heightAt(x, z) + 1, z, name); v.garden.add(x + ',' + z); };
		if (v.biome === 'plains' || v.biome === 'forest') {
			for (const h of v.houses) {
				const dir = DIRS4[h.side], perp = [dir[1], dir[0]];
				for (const a of [-4, -3, 3, 4]) {
					const x = h.doorOut[0] + perp[0] * a + dir[0] * 2, z = h.doorOut[1] + perp[1] * a + dir[1] * 2;
					if (open(x, z, 1) && orn.chance(0.55)) sow(x, z, orn.pick(['flower_poppy', 'flower_dandelion', 'flower_blue', 'tall_grass']));
				}
			}
			for (let i = 0, n = 0; i < 70 && n < 8; i++) {
				const a = orn.range(0, Math.PI * 2), dd = 8 + orn.range(0, 14), x = Math.round(cx + Math.cos(a) * dd), z = Math.round(cz + Math.sin(a) * dd);
				if (!open(x, z, 2)) continue;
				const h = this.heightAt(x, z);
				set(x, h + 1, z, 'leaves_oak');
				if (orn.chance(0.35)) set(x, h + 2, z, 'leaves_oak');
				v.garden.add(x + ',' + z);
				n++;
			}
		}
		if (v.farm) {
			const fr = v.farm;
			for (let i = 0, n = 0; i < 40 && n < 3; i++) {
				const side = orn.int(4);
				let x, z;
				if (side < 2) { x = fr.x0 + orn.int(fr.x1 - fr.x0 + 1); z = side === 0 ? fr.z0 - 2 - orn.int(2) : fr.z1 + 2 + orn.int(2); }
				else { z = fr.z0 + orn.int(fr.z1 - fr.z0 + 1); x = side === 2 ? fr.x0 - 2 - orn.int(2) : fr.x1 + 2 + orn.int(2); }
				if (!open(x, z, 0) || !orn.chance(0.6)) continue;
				sow(x, z, orn.chance(0.5) ? 'pumpkin' : 'melon');
				n++;
			}
		}

		// ---- a safe spawn point just outside the well
		for (const [ax, az] of [[4, 0], [-4, 0], [0, 4], [0, -4]]) {
			if (v.rects.some((r) => inRect(cx + ax, cz + az, r, 1))) continue;
			v.spawn = { x: cx + ax + 0.5, z: cz + az + 0.5 };
			break;
		}
		return v;
	}

	/** Write the parts of the region's village that fall inside this chunk. */
	applyVillage(world, cx, cz, blocks) {
		const v = this.villageForBlock(cx * CHUNK + 8, cz * CHUNK + 8);
		if (!v) return;
		const ox = cx * CHUNK, oz = cz * CHUNK;
		const inside = (x, z) => x >= ox && x < ox + CHUNK && z >= oz && z < oz + CHUNK;
		const get = (lx, y, lz) => blocks[(y * CHUNK + lz) * CHUNK + lx];
		const setRaw = (lx, y, lz, id) => { if (y >= 0 && y < WORLD_H) blocks[(y * CHUNK + lz) * CHUNK + lx] = id; };
		// the real ground surface of a column (paths and lamp posts follow the terrain).
		// `from` lets lamp posts start above terraces that were built up higher than the natural ground
		const surface = (lx, lz, from) => {
			const h = this.heightAt(ox + lx, oz + lz);
			for (let y = Math.min(from === undefined ? h + 2 : Math.max(from, h + 2), WORLD_H - 2); y > 1; y--) {
				const id = get(lx, y, lz);
				if (id !== 0 && SOLID[id]) return y;
			}
			return h;
		};
		const air = blkId('air');
		const pathId = blkId(v.M.path), logId = blkId('log_oak'), torchId = blkId('torch');
		for (const k of v.paths) {
			const [x, z] = k.split(',').map(Number);
			if (!inside(x, z)) continue;
			const lx = x & 15, lz = z & 15;
			const y = surface(lx, lz);
			setRaw(lx, y, lz, pathId);
			for (let yy = y + 1; yy <= y + 3; yy++) setRaw(lx, yy, lz, air);
		}
		Structures.applyWrites(world, cx, cz, blocks, v.writes);
		// lamp posts last, so they stand on the finished terraces instead of being
		// buried or cut away by them
		for (const [x, z] of v.lamps) {
			if (!inside(x, z)) continue;
			const lx = x & 15, lz = z & 15;
			const y = surface(lx, lz, v.level + 7);
			if (y >= WORLD_H - 6) continue;
			for (let k = 1; k <= 3; k++) setRaw(lx, y + k, lz, logId);
			setRaw(lx, y + 4, lz, torchId);
		}
	}

	/** True when (x, z) must stay clear of trees / plants (a village stands there). */
	villageBlocked(x, z, tree) {
		const v = this.villageForBlock(x, z);
		if (!v) return false;
		// nothing sown in a garden may be grown over, and no tree may leaf over one
		if (v.garden && v.garden.has(x + ',' + z)) return true;
		if (tree && v.garden) for (const k of v.garden) { const [gx, gz] = k.split(',').map(Number); if (Math.abs(gx - x) <= 3 && Math.abs(gz - z) <= 3) return true; }
		if (tree && Math.hypot(x - v.cx, z - v.cz) < 26) return true;
		if (v.paths.has(x + ',' + z)) return true;
		for (let i = 0; i < v.lamps.length; i++) if (v.lamps[i][0] === x && v.lamps[i][1] === z) return true;
		for (const r of v.rects) if (x >= r.x0 - 3 && x <= r.x1 + 3 && z >= r.z0 - 3 && z <= r.z1 + 3) return true;
		return false;
	}
}
