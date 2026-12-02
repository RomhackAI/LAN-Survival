/* Seeded world generation: biomes, terrain, caves, ores, trees, dungeons. */
'use strict';

const BIOMES = {
	ocean: { name: 'Ocean' }, beach: { name: 'Beach' }, plains: { name: 'Plains' },
	forest: { name: 'Forest' }, desert: { name: 'Desert' }, snowy: { name: 'Snowy Taiga' }, mountains: { name: 'Mountains' },
};

class WorldGen {
	constructor(seed) {
		this.seed = seed >>> 0;
		const s = this.seed;
		this.sH = s + 11; this.sDetail = s + 29; this.sRidge = s + 47;
		this.sTemp = s + 73; this.sMoist = s + 101;
		this.sCave1 = s + 131; this.sCave2 = s + 167; this.sCave3 = s + 193;
		this._heightCache = new Map();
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
		const h = this.heightAt(x, z);
		if (h < SEA - 1) return 'ocean';
		if (h <= SEA + 1) return 'beach';
		const { t, m } = this.climate(x, z);
		if (h > 46) return 'mountains';
		if (t < 0.34) return 'snowy';
		if (t > 0.66 && m < 0.4) return 'desert';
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

	/** Find a good spawn: solid grass-ish land above sea level. */
	findSpawn() {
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
		const gravel = blkId('gravel'), clay = blkId('clay'), ice = blkId('ice');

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
					if (this.isCave(x, y, z)) set(lx, y, lz, 0);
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

		this.placeOres(blocks, rng);
		world.applyPending(cx, cz, blocks);
		this.decorate(world, cx, cz, blocks, rng);

		// cave mushrooms (on any cave floor)
		for (let i = 0; i < 14; i++) {
			const lx = rng.int(16), lz = rng.int(16);
			const x = cx * CHUNK + lx, z = cz * CHUNK + lz;
			const h = this.heightAt(x, z);
			const y = 6 + rng.int(Math.max(1, h - 12));
			const below = get(lx, y - 1, lz), at = get(lx, y, lz);
			if (at === 0 && (below === stone || below === dirt)) {
				set(lx, y, lz, rng.chance(0.7) ? blkId('mushroom_brown') : blkId('mushroom_red'));
			}
		}
		chunk.generated = true;
		return chunk;
	}

	placeOres(blocks, rng) {
		const stone = blkId('stone');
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
			const id = blkId(name);
			for (let t = 0; t < tries; t++) {
				let x = rng.int(16), z = rng.int(16), y = yMin + rng.int(Math.max(1, yMax - yMin));
				const n = size + rng.int(Math.max(1, size - 1));
				for (let s = 0; s < n; s++) {
					if (x >= 0 && x < 16 && z >= 0 && z < 16 && y > 2 && y < WORLD_H - 2 && get(x, y, z) === stone) set(x, y, z, id);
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
			setW(x, ground + 1, z, blkId('tall_grass'));
		}

		// pumpkins / melons
		if ((biome0 === 'plains' || biome0 === 'forest') && rng.chance(0.06)) {
			const lx = rng.int(16), lz = rng.int(16);
			const x = cx * CHUNK + lx, z = cz * CHUNK + lz;
			const h = heightAt(x, z);
			if (h > SEA && h < 44) {
				const ground = topSolid(lx, lz, h + 1);
				const gb = ground > SEA ? get(lx, ground, lz) : 0;
				if (gb === grass || gb === dirt) setW(x, ground + 1, z, blkId(rng.chance(0.7) ? 'pumpkin' : 'melon'));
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
		if (rng.chance(1 / 34)) this.buildDungeon(world, setW, cx, cz, rng, blocks);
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
		// only in solid stone areas
		const local = (x, y, z) => {
			const lx = x - cx * CHUNK, lz = z - cz * CHUNK;
			if (lx < 0 || lx > 15 || lz < 0 || lz > 15 || y < 0 || y >= WORLD_H) return null;
			return blocks[(y * CHUNK + lz) * CHUNK + lx];
		};
		let solidCount = 0;
		for (let dx = -1; dx <= w; dx++) for (let dz = -1; dz <= d; dz++) for (let dy = -1; dy <= hh; dy++) {
			const b = local(ox + dx, oy + dy, oz + dz);
			if (b === null || b !== blkId('stone')) { solidCount -= 5; } else solidCount++;
		}
		if (solidCount < (w * d * hh) / 2) return;
		const cobble = blkId('cobble'), mossy = blkId('mossy_cobble');
		for (let dx = -1; dx <= w; dx++) for (let dz = -1; dz <= d; dz++) for (let dy = -1; dy <= hh; dy++) {
			const edge = dx === -1 || dz === -1 || dx === w || dz === d || dy === -1 || dy === hh;
			const id = edge ? (rng.chance(0.4) ? mossy : cobble) : 0;
			setW(ox + dx, oy + dy, oz + dz, id);
		}
		// spawner in the middle
		setW(ox + (w >> 1), oy, oz + (d >> 1), blkId('spawner'));
		world.setSpawner(ox + (w >> 1), oy, oz + (d >> 1), 'zombie');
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
}
