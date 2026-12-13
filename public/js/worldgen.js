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

/* ---------------------------------------------------------- trees */
/** Blocks that only the decoration passes make: to tell growth from the ground. */
let DECO_IDS = null;
const decorationIds = () => DECO_IDS || (DECO_IDS = new Set(['log_oak', 'log_pine', 'leaves_oak', 'leaves_pine', 'tall_grass', 'flower_poppy', 'flower_dandelion', 'flower_blue',
	'mushroom_brown', 'mushroom_red', 'sugar_cane', 'cactus', 'pumpkin', 'melon', 'sapling_oak', 'sapling_pine'].map(blkId)));
/** The soft ones among them - tufts and the like - that anything else may grow over. */
let SOFT_IDS = null;
let WOOD_IDS = null;
const woodIds = () => WOOD_IDS || (WOOD_IDS = new Set(['log_oak', 'log_pine'].map(blkId)));
const softIds = () => SOFT_IDS || (SOFT_IDS = new Set(['tall_grass', 'flower_poppy', 'flower_dandelion', 'flower_blue', 'mushroom_brown', 'mushroom_red'].map(blkId)));

/** A tree while it is planned. Wood and foliage are kept apart, so foliage can never
    overwrite a branch; and every leaf can be checked to hang within reach of a log (further
    than that from any wood, it would decay as soon as anything next to it changed). */
class TreePlan {
	constructor() { this.wood = new Map(); this.leaf = new Map(); this.cells = []; }
	log(x, y, z, id) { const k = x + ',' + y + ',' + z; this.leaf.delete(k); this.wood.set(k, [x, y, z, id]); }
	leafAt(x, y, z, id) { const k = x + ',' + y + ',' + z; if (!this.wood.has(k)) this.leaf.set(k, [x, y, z, id]); }
	/** A ragged cluster of leaves round (cx, cy, cz), which is - or becomes - a block of wood. */
	blob(cx, cy, cz, rx, ry, rz, id, rnd, rag) {
		const ax = Math.ceil(rx), ay = Math.ceil(ry), az = Math.ceil(rz);
		for (let dy = -ay; dy <= ay; dy++) for (let dx = -ax; dx <= ax; dx++) for (let dz = -az; dz <= az; dz++) {
			const d = (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry) + (dz * dz) / (rz * rz);
			if (d > 1) continue;
			if (rag && d > 0.5 && rnd.next() < rag * (d - 0.5) * 2) continue;   // ragged: the shell thins out
			this.leafAt(cx + dx, cy + dy, cz + dz, id);
		}
	}
	/** Write the tree: foliage first, then wood, so wood always wins. A leaf that no log
	    holds, and anything that would land inside the ground, is left out. */
	flush(setW, gen) {
		const wood = [...this.wood.values()], box = gen._ownBox, own = gen._own;
		for (const [x, y, z, id] of this.leaf.values()) {
			// a leaf that a log stands on goes in wherever the land lies; any other leaf that
			// would land in the ground is left out
			if (y < 1 || y >= WORLD_H || (!this.wood.has(x + ',' + (y + 1) + ',' + z) && gen.groundIn(x, y, z))) continue;
			let held = false;
			for (let i = 0; i < wood.length && !held; i++) {
				const w = wood[i], dx = Math.abs(x - w[0]), dy = Math.abs(y - w[1]), dz = Math.abs(z - w[2]);
				if (dx <= 4 && dy <= 4 && dz <= 4 && dx + dy + dz <= 6) held = true;
			}
			if (!held) continue;
			setW(x, y, z, id);
			this.cells.push(x, y, z, id);
			if (gen._live && x >= box[0] && x < box[0] + CHUNK && z >= box[1] && z < box[1] + CHUNK) own[(y * CHUNK + (z - box[1])) * CHUNK + (x - box[0])] = 1;
		}
		for (const [x, y, z, id] of wood) {
			if (y < 0 || y >= WORLD_H) continue;
			setW(x, y, z, id);
			this.cells.push(x, y, z, id);
			if (gen._live && x >= box[0] && x < box[0] + CHUNK && z >= box[1] && z < box[1] + CHUNK) own[(y * CHUNK + (z - box[1])) * CHUNK + (x - box[0])] = 1;
		}
	}
}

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
		// ... and last: nothing that lost its footing while all this was written stays behind
		this.settle(world, blocks);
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
	/** Everything that grows, in two passes. The first replays the random stream the
	    decoration pass has always drawn on, decision for decision, so the trees stand on
	    exactly the cells they always did (a player may have built round any of them). The
	    second shapes those trees, and adds ground cover and the texture of the surface,
	    from streams seeded by position and the world seed alone. */
	decorate(world, cx, cz, blocks, rng) {
		const setW = (x, y, z, id) => world.genSetBlock(x, y, z, id, blocks, cx, cz);
		const ox = cx * CHUNK, oz = cz * CHUNK;
		const get = (lx, y, lz) => blocks[(y * CHUNK + lz) * CHUNK + lx];

		// villages: keep trees off the whole clearing and plants off paths / buildings.
		// Surface structures level their own ground, so nothing may grow there either.
		const village = this.villageForBlock(ox + 8, oz + 8);
		const blocked = (x, z, tree) => (village ? this.villageBlocked(x, z, tree) : false) || Structures.blocked(this, x, z, tree);
		const biome0 = this.biomeAt(ox + 8, oz + 8);

		// ---- pass 1: where the trees stood, and the dungeon under them
		const trees = this.replayOldGrowth(world, cx, cz, blocks, rng, biome0, blocked, village);

		// ---- pass 2: the trees themselves. What they write inside their own chunk is
		// remembered, so the cover below can tell it from what a neighbouring chunk grew.
		const own = this._own || (this._own = new Uint8Array(CHUNK * CHUNK * WORLD_H));
		own.fill(0);
		this._ownBox = [ox, oz];
		this._blocks = blocks;
		this._live = { world, blocks, get: (x, y, z) => world.getBlock(x, y, z) };
		this._trees = [];
		const keep = (plan, t) => { this._trees.push({ x: t.x, y: t.y, z: t.z, cells: plan.cells }); return plan; };
		for (const t of trees) {
			const r = new RNG(Math.floor(hash3i(t.x, 7701, t.z, this.seed) * 0x7fffffff));
			const cold = t.biome === 'snowy' || t.biome === 'mountains', forest = t.biome === 'forest';
			const roll = r.next();
			if (cold) {
				// in the snow: the spruce, some tall and slim, some young, a few bare and dead
				if (roll < 0.07) keep(this.snagTree(setW, t.x, t.y, t.z, r), t);
				else {
					const form = roll < 0.62 ? 0 : roll < 0.84 ? 1 : 2;
					keep(this.spruceTree(setW, t.x, t.y, t.z, form === 0 ? 9 + r.int(5) : form === 1 ? 13 + r.int(5) : 4 + r.int(3), form, r, t.biome === 'snowy'), t);
				}
			} else if (roll < (forest ? 0.1 : 0.04)) {
				// the odd spruce among the oaks, for contrast
				const slim = r.chance(0.5);
				keep(this.spruceTree(setW, t.x, t.y, t.z, (slim ? 13 : 9) + r.int(5), slim ? 1 : 0, r, false), t);
			}
			else if (roll < (forest ? 0.4 : 0.48)) keep(this.oakTree(setW, t.x, t.y, t.z, 4 + r.int(3), 0, r), t);
			else if (roll < (forest ? 0.54 : 0.62)) keep(this.oakTree(setW, t.x, t.y, t.z, 5 + r.int(3), 1, r), t);
			else if (roll < (forest ? 0.62 : 0.82)) keep(this.oakTree(setW, t.x, t.y, t.z, 6 + r.int(3), 2, r), t);
			else if (roll < 0.94) keep(this.oakTree(setW, t.x, t.y, t.z, 2 + r.int(2), 3, r), t);
			else keep(this.snagTree(setW, t.x, t.y, t.z, r), t);
		}
		this.groundCover(world, cx, cz, blocks, get, trees, biome0, blocked);
	}

	/** Called when everything else has been written into a chunk. A tree that has lost the
	    ground it stood on - a corridor was dug under it, a terrace cut away - is taken back
	    out whole, wood and leaves, wherever it reached; and whatever the cover pass stood on
	    the ground is taken back if what it stood on is gone (a path gravelled over its soil,
	    a terrace cut from under it). Nothing generated is left hanging. */
	settle(world, blocks) {
		const o = this._ownBox, col = CHUNK * CHUNK;
		for (const t of this._trees || []) {
			const rooted = t.y >= 1 && t.y < WORLD_H && SOLID[blocks[((t.y - 1) * CHUNK + (t.z - o[1])) * CHUNK + (t.x - o[0])]] === 1;
			for (let i = 0; i < t.cells.length; i += 4) {
				const x = t.cells[i], y = t.cells[i + 1], z = t.cells[i + 2], lx = x - o[0], lz = z - o[1];
				if (y < 0 || y >= WORLD_H) continue;
				const inside = lx >= 0 && lx < CHUNK && lz >= 0 && lz < CHUNK, idx = y * col + lz * CHUNK + lx;
				if (rooted) {
					// the tree stands: only a root (wood at the foot of the trunk) left lying over
					// ground that is gone comes out - leaves are held by the wood above them
					if (y !== t.y || (x === t.x && z === t.z) || !inside || !woodIds().has(t.cells[i + 3]) || SOLID[blocks[idx - col]] === 1) continue;
					blocks[idx] = 0;
				} else if (inside) blocks[idx] = 0;
				else this.takeBack(world, x, y, z, t.cells[i + 3]);   // only what this tree itself wrote there
			}
		}
		this._trees = null;
		const placed = this._placed, BL = B.list;
		for (let i = 0; i < (placed || []).length; i += 2) {
			const idx = placed[i], id = placed[i + 1];
			if (idx < col || blocks[idx] !== id || this.supported(BL[id].support, blocks[idx - col])) continue;
			blocks[idx] = 0;
		}
		this._placed = null;
		this._live = null;
	}

	/** The rule world.js applies when something next to a block changes: does `below` carry
	    a block that this kind needs under it? */
	supported(support, below) {
		if (support === 'soil') return below === blkId('grass') || below === blkId('dirt') || below === blkId('snow_grass') || below === blkId('farmland');
		if (support === 'cane') return below === blkId('sugar_cane') || below === blkId('grass') || below === blkId('dirt') || below === blkId('sand');
		if (support === 'sand') return below === blkId('sand') || below === blkId('cactus');
		return SOLID[below] === 1;
	}

	/** Remove a block of a tree this chunk grew from a cell outside itself - also from the
	    writes still waiting for a chunk that does not exist yet. */
	takeBack(world, x, y, z, id) {
		const k = ckey(x >> 4, z >> 4), i = (y * CHUNK + (z & 15)) * CHUNK + (x & 15);
		if (world.chunks.has(k)) {
			if (world.getBlock(x, y, z) === id) world.setBlock(x, y, z, 0, { save: false });
			return;
		}
		const list = world.pending.get(k);
		if (list) { const at = list.findIndex((e) => e[0] === i && e[1] === id); if (at >= 0) list.splice(at, 1); }
	}

	/** Is solid ground in this cell, as far as can be told while a chunk is being generated?
	    The chunk itself and the chunks round it that exist already are read for real (a cave
	    may have taken the surface away, or something may stand there); for a chunk that does
	    not exist yet the lie of the land is all there is. Foliage and tufts do not count as
	    ground. Outside generation (a sapling growing) only the lie of the land is known. */
	groundIn(x, y, z) {
		const live = this._live;
		if (y < 0) return true;
		if (y >= WORLD_H) return false;
		let id = -1;
		if (live) {
			const lx = x - this._ownBox[0], lz = z - this._ownBox[1];
			if (lx >= 0 && lx < CHUNK && lz >= 0 && lz < CHUNK) id = live.blocks[(y * CHUNK + lz) * CHUNK + lx];
			else if (live.world.chunks.has(ckey(x >> 4, z >> 4))) id = live.get(x, y, z);
		}
		if (id < 0) return y <= this.heightAt(x, z);
		return SOLID[id] === 1 && !decorationIds().has(id);
	}

	/** Draws from `rng` exactly what the decoration pass always drew, in the same order and
	    under the same conditions, and returns where its trees stood. The only state the old
	    pass saw beyond the bare ground was what it had grown itself in this chunk before, so
	    that is all this looks at: what a neighbouring chunk grew never reaches it. */
	replayOldGrowth(world, cx, cz, blocks, rng, biome0, blocked, village) {
		const ox = cx * CHUNK, oz = cz * CHUNK;
		const setW = (x, y, z, id) => world.genSetBlock(x, y, z, id, blocks, cx, cz);
		const O = this._old || (this._old = new Uint8Array(CHUNK * CHUNK * WORLD_H));
		O.fill(0);
		const heightAt = (x, z) => this.heightAt(x, z);
		const grass = blkId('grass'), dirt = blkId('dirt'), snowGrass = blkId('snow_grass'), sand = blkId('sand');
		const soil = (id) => id === grass || id === dirt || id === snowGrass;
		const grown = decorationIds();
		const at = (lx, y, lz) => {
			const i = (y * CHUNK + lz) * CHUNK + lx, own = O[i];
			if (own) return own;
			const x = ox + lx, z = oz + lz, h = heightAt(x, z);
			if (y > h) return 0;   // above its ground a column held nothing but this chunk's own trees
			const cur = blocks[i];
			return grown.has(cur) ? (this.isCave(x, y, z) ? 0 : dirt) : cur;   // another chunk's growth counts for nothing
		};
		const top = (lx, lz, fromY) => {
			for (let y = Math.min(fromY, WORLD_H - 1); y > 0; y--) { const b = at(lx, y, lz); if (b !== 0 && SOLID[b]) return y; }
			return 0;
		};
		const put = (x, y, z, id) => {
			const lx = x - ox, lz = z - oz;
			if (lx >= 0 && lx < CHUNK && lz >= 0 && lz < CHUNK && y >= 0 && y < WORLD_H) O[(y * CHUNK + lz) * CHUNK + lx] = id;
		};
		const logO = blkId('log_oak'), leafO = blkId('leaves_oak'), logP = blkId('log_pine'), leafP = blkId('leaves_pine');

		// trees. An oak drew nine more numbers than a pine did: one for its height, one for
		// each corner of its lower foliage.
		const trees = [];
		let n = { forest: 7, plains: 1, snowy: 4, mountains: 1 }[biome0] || 0;
		if (biome0 === 'plains' && rng.chance(0.4)) n = 2;
		for (let i = 0; i < n; i++) {
			const lx = rng.int(16), lz = rng.int(16);
			const x = ox + lx, z = oz + lz, h = heightAt(x, z), b = this.biomeAt(x, z);
			if (h <= SEA + 1 || h > 46) continue;
			if (blocked(x, z, true)) continue;
			const pine = b === 'snowy' || b === 'mountains';
			if (b !== 'forest' && b !== 'plains' && b !== 'snowy' && b !== 'mountains') continue;
			const ground = top(lx, lz, h + 1);
			if (ground <= SEA + 1 || !soil(at(lx, ground, lz))) continue;
			const y = ground + 1;
			if (pine) {
				const H = 6 + rng.int(4), tip = y + H - 1;
				for (let k = 0; k < H; k++) put(x, y + k, z, logP);
				let r = 0;
				for (let dy = 0; dy >= -5; dy--) {
					for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
						if (Math.abs(dx) === r && Math.abs(dz) === r && r > 1) continue;
						if (dx === 0 && dz === 0 && dy > -3) continue;
						put(x + dx, tip + dy, z + dz, leafP);
					}
					r = (r + 1) % 3;
					if (dy === -1) r = 1;
				}
				put(x, y + H, z, leafP);
			} else {
				const H = 4 + rng.int(3), tip = y + H - 1;
				for (let k = 0; k < H; k++) put(x, y + k, z, logO);
				for (let dy = -2; dy <= 1; dy++) {
					const r = dy <= -1 ? 2 : 1;
					for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
						if (dy === 1 && Math.abs(dx) + Math.abs(dz) > 1) continue;
						if (Math.abs(dx) === r && Math.abs(dz) === r && dy <= -1 && rng.next() < 0.6) continue;
						if (dx === 0 && dz === 0 && dy <= 0) continue;
						put(x + dx, tip + dy + 1, z + dz, leafO);
					}
				}
				put(x, tip + 2, z, leafO);
			}
			trees.push({ x, y, z, biome: b });
		}

		// flowers and grass: two numbers per try, one more for a flower that was planted
		const tries = { plains: 7, forest: 3, snowy: 1, mountains: 1 }[biome0] || 0;
		for (let i = 0; i < tries; i++) {
			const lx = rng.int(16), lz = rng.int(16);
			const x = ox + lx, z = oz + lz, h = heightAt(x, z);
			if (h <= SEA || h > 46) continue;
			const b = this.biomeAt(x, z);
			if (b !== 'plains' && b !== 'forest' && rng.chance(0.5)) continue;
			if (blocked(x, z, false)) continue;
			const ground = top(lx, lz, h + 1);
			if (ground <= SEA || !soil(at(lx, ground, lz))) continue;
			rng.next();
		}
		for (let i = 0, m = { plains: 16, forest: 7, snowy: 2, mountains: 1 }[biome0] || 0; i < m; i++) { rng.int(16); rng.int(16); }
		// a pumpkin or a melon, sometimes: one number for the chance, two for the spot, one for the kind
		if (biome0 === 'plains' || biome0 === 'forest') {
			if (rng.chance(0.06)) {
				const lx = rng.int(16), lz = rng.int(16);
				const x = ox + lx, z = oz + lz, h = heightAt(x, z);
				if (h > SEA && h < 44) {
					const ground = top(lx, lz, h + 1), gb = ground > SEA ? at(lx, ground, lz) : 0;
					if ((gb === grass || gb === dirt) && !blocked(x, z, false)) rng.next();
				}
			}
		}
		// cactus: two numbers per try, a third for the height of each one that grew (a later
		// try could land on an earlier one and stack on top of it)
		if (biome0 === 'desert') {
			const cactusB = blkId('cactus');
			for (let i = 0; i < 4; i++) {
				const lx = rng.int(16), lz = rng.int(16);
				const x = ox + lx, z = oz + lz, h = heightAt(x, z);
				if (h <= SEA || h > 46) continue;
				const ground = top(lx, lz, h + 1), gb = at(lx, ground, lz);
				if (gb !== sand && gb !== cactusB) continue;
				if (blocked(x, z, true)) continue;
				const m = 1 + rng.int(3);
				for (let k = 0; k < m; k++) put(x, ground + 1 + k, z, cactusB);
			}
		}
		// sugar cane near water: the same
		const caneB = blkId('sugar_cane');
		for (let i = 0; i < 6; i++) {
			const lx = rng.int(16), lz = rng.int(16);
			const x = ox + lx, z = oz + lz, h = heightAt(x, z);
			if (h !== SEA && h !== SEA + 1) continue;
			if (!(heightAt(x + 1, z) < SEA || heightAt(x - 1, z) < SEA || heightAt(x, z + 1) < SEA || heightAt(x, z - 1) < SEA)) continue;
			const ground = top(lx, lz, h + 1), gb = at(lx, ground, lz);
			if (gb !== sand && gb !== grass && gb !== dirt && gb !== caneB) continue;
			if (blocked(x, z, true)) continue;
			rng.int(3);
		}
		// clay patches under shallow water
		if (rng.chance(0.3)) {
			const x = ox + rng.int(16), z = oz + rng.int(16), h = heightAt(x, z);
			if (h >= SEA - 4 && h < SEA) {
				for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
					const hh = heightAt(x + dx, z + dz);
					if (hh < SEA && rng.chance(0.8)) setW(x + dx, hh, z + dz, blkId('clay'));
				}
			}
		}
		// dungeon
		if (rng.chance(1 / 34) && !village) this.buildDungeon(world, setW, cx, cz, rng, blocks);
		return trees;
	}

	/** The look of the ground's surface (the stuff it is made of, never its shape), and
	    everything low that grows on it. All of it comes from where it is: no stream that any
	    other pass draws on is touched. */
	groundCover(world, cx, cz, blocks, get, trees, biome0, blocked) {
		const ox = cx * CHUNK, oz = cz * CHUNK, S = this.seed;
		const heightAt = (x, z) => this.heightAt(x, z);
		const field = (x, z, period, salt) => noise2(x / period, z / period, S + salt);
		const luck = (x, z, salt, p) => hash3i(x, salt, z, S) < p;
		const placed = this._placed = [];
		/** Change the surface itself: ground needs no footing under it. */
		const lay = (lx, y, lz, id) => { if (y >= 0 && y < WORLD_H) blocks[(y * CHUNK + lz) * CHUNK + lx] = id; };
		/** Stand something on the ground, and remember it: `settle` takes back whatever is left without a footing. */
		const grow = (lx, y, lz, id) => { lay(lx, y, lz, id); placed.push((y * CHUNK + lz) * CHUNK + lx, id); };
		const grass = blkId('grass'), dirt = blkId('dirt'), snowGrass = blkId('snow_grass'), sand = blkId('sand'), stone = blkId('stone');
		const gravel = blkId('gravel'), cobble = blkId('cobble'), snow = blkId('snow_block'), sandstone = blkId('sandstone');
		const soil = (id) => id === grass || id === dirt || id === snowGrass;
		const cane = blkId('sugar_cane'), cactus = blkId('cactus'), shroomB = blkId('mushroom_brown'), shroomR = blkId('mushroom_red'), tuft = blkId('tall_grass');
		const occupied = (lx, y, lz) => !this._free((y * CHUNK + lz) * CHUNK + lx);
		const flowers = ['flower_poppy', 'flower_dandelion', 'flower_blue'];
		const id = (name) => blkId(name);

		// the lie of the land: the ground round the chunk, and the tree trunks in it
		const G = this._grid || (this._grid = new Int16Array(18 * 18));
		for (let lx = 0; lx < 18; lx++) for (let lz = 0; lz < 18; lz++) G[lx * 18 + lz] = heightAt(ox + lx - 1, oz + lz - 1);
		const trunk = new Uint8Array(CHUNK * CHUNK);
		for (const t of trees) trunk[(t.x - ox) * CHUNK + (t.z - oz)] = 1;

		for (let lx = 0; lx < CHUNK; lx++) {
			for (let lz = 0; lz < CHUNK; lz++) {
				const x = ox + lx, z = oz + lz, c = (lx + 1) * 18 + (lz + 1), h = G[c];
				const b = this.biomeAt(x, z);
				let lo = h, hi = h;
				for (const k of [c - 18, c + 18, c - 1, c + 1]) { if (G[k] < lo) lo = G[k]; if (G[k] > hi) hi = G[k]; }
				const drop = h - lo, rise = hi - h, level = drop + rise <= 1;   // ground that lies fairly level
				if (h < SEA) {
					// the bed: sand in the shallows, bars of gravel, rock in the deep
					const top = get(lx, h, lz);
					if (top === sand && ((h >= SEA - 3 && field(x, z, 8, 11) > 0.76) || (h < SEA - 3 && field(x, z, 11, 12) > 0.47))) lay(lx, h, lz, gravel);
					else if (top === gravel && h < SEA - 5 && field(x, z, 7, 13) > 0.78) lay(lx, h, lz, stone);
					continue;
				}
				let top = get(lx, h, lz);
				if (top === 0) continue;   // a cave opened the surface here
				if (!trunk[lx * CHUNK + lz]) {
					// ---- what the surface is made of
					if (b === 'plains' || b === 'forest' || b === 'mountains') {
						// a crag: under a rim of turf, the face shows rock instead of soil
						if (drop >= 3 && (b === 'mountains' || field(x, z, 7, 21) > 0.42)) {
							for (let y = Math.max(1, h - 3); y < h; y++) { const cur = get(lx, y, lz); if (cur === grass || cur === dirt) lay(lx, y, lz, stone); }
						} else if (drop === 2 && field(x, z, 6, 21) > 0.58 && soil(top)) { lay(lx, h, lz, dirt); top = dirt; }   // a worn lip
						else if (rise >= 3 && field(x, z, 5, 22) > 0.44 && soil(top)) {      // scree at the foot of a crag
							const r = hash3i(x, 23, z, S);
							if (r < 0.42) { top = r < 0.3 ? gravel : cobble; lay(lx, h, lz, top); }
						} else if (level && field(x, z, 7, 24) > 0.75 && soil(top) && !this.villageForBlock(x, z)) {   // patches of coarse, trodden ground (the village keeps its lawn)
							const r = hash3i(x, 25, z, S);
							top = r < 0.13 ? gravel : r < 0.17 ? stone : dirt;
							lay(lx, h, lz, top);
						} else if (b === 'mountains' && h > 54 && rise <= 1 && top === snowGrass && field(x, z, 6, 26) > 0.4) { lay(lx, h, lz, snow); top = snow; }   // caps of clean snow
					} else if (b === 'snowy') {
						// snow lies deep here: the face of every step shows snow, and only a tall crag
						// shows rock at its foot
						for (let y = Math.max(1, h - 3); y < h; y++) {
							if (get(lx, y, lz) !== dirt) continue;
							if (drop >= 3 && y <= h - 3) lay(lx, y, lz, stone);
							else if (drop >= 2) lay(lx, y, lz, snow);
						}
						// the wind has swept a patch bare (outside the villages, where the snow lies untrodden)
						if (level && field(x, z, 12, 27) < 0.2 && top === snowGrass && !this.villageForBlock(x, z)) { lay(lx, h, lz, dirt); top = dirt; }
					} else if (b === 'desert') {
						if (drop >= 3) { for (let y = Math.max(1, h - 3); y <= h; y++) if (get(lx, y, lz) === sand) lay(lx, y, lz, sandstone); top = get(lx, h, lz); }   // a clean cut of bedrock
						else if (level && field(x, z, 8, 28) > 0.8 && top === sand) { lay(lx, h, lz, sandstone); top = sandstone; }   // desert pavement
					}
				}
				if (occupied(lx, h + 1, lz) || blocked(x, z, false)) continue;
				// ---- snow drifts: a mound here and there on level ground
				if (b === 'snowy' && level && field(x, z, 7, 44) > 0.69 && luck(x, z, 45, 0.5)) { grow(lx, h + 1, lz, snow); continue; }
				// ---- sugar cane: reeds along every shore that is not frozen
				if ((h === SEA || h === SEA + 1) && b !== 'snowy' && lo < SEA && (top === sand || top === grass || top === dirt) && field(x, z, 5, 41) > 0.48 && luck(x, z, 42, 0.6)) {
					if (!blocked(x, z, true)) for (let k = 0, m = luck(x, z, 46, 0.45) ? 3 : 2; k < m; k++) grow(lx, h + 1 + k, lz, cane);
					continue;
				}
				if (!soil(top)) continue;
				// ---- low plants, each kind where it thrives: tufts in patches, flowers in drifts of one kind
				if (b === 'plains' || b === 'forest') {
					const near = trees.some((t) => Math.abs(t.x - x) <= 2 && Math.abs(t.z - z) <= 2);
					if (near && luck(x, z, 47, b === 'forest' ? 0.075 : 0.05)) grow(lx, h + 1, lz, luck(x, z, 48, 0.7) ? shroomB : shroomR);   // mushrooms in the shade of trees
					else if (field(x, z, 6.5, 31) > (b === 'forest' ? 0.5 : 0.52) && luck(x, z, 33, 0.46)) grow(lx, h + 1, lz, tuft);
					else if (field(x, z, 14, 32) > (b === 'forest' ? 0.67 : 0.64)) {
						if (luck(x, z, 34, 0.42)) grow(lx, h + 1, lz, id(flowers[Math.floor(hash2i(Math.floor(x / 14), Math.floor(z / 14), S + 36) * 3) % 3]));
					} else if (luck(x, z, 35, 0.008)) grow(lx, h + 1, lz, id(flowers[Math.floor(hash3i(x, 49, z, S) * 3) % 3]));
				} else if (b === 'snowy' || b === 'mountains') {
					const near = trees.some((t) => Math.abs(t.x - x) <= 2 && Math.abs(t.z - z) <= 2);
					if (near && luck(x, z, 47, 0.04)) grow(lx, h + 1, lz, shroomB);
					else if (b === 'mountains' ? field(x, z, 6.5, 31) > 0.5 && luck(x, z, 33, 0.3) : luck(x, z, 33, 0.013)) grow(lx, h + 1, lz, tuft);
				}
			}
		}
		// heaped round the trunks
		for (const t of trees) {
			if (t.biome !== 'snowy') continue;
			for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
				const lx = t.x + dx - ox, lz = t.z + dz - oz;
				if (lx < 0 || lx >= CHUNK || lz < 0 || lz >= CHUNK || t.y < 1 || t.y >= WORLD_H || get(lx, t.y - 1, lz) !== snowGrass || occupied(lx, t.y, lz) || blocked(t.x + dx, t.z + dz, false) || !luck(t.x + dx, t.z + dz, 50, 0.6)) continue;
				grow(lx, t.y, lz, snow);
			}
		}

		// ---- things that stand out, each placed where the ground takes it
		const deco = new RNG(Math.floor(hash3i(cx, 8191, cz, S) * 0x7fffffff));
		/** A spot of open, level ground for something `w` by `d`, nothing growing on it. */
		const spot = (w, d, pad) => {
			const lx = pad + deco.int(CHUNK - 2 * pad - w + 1), lz = pad + deco.int(CHUNK - 2 * pad - d + 1), h = G[(lx + 1) * 18 + lz + 1];
			for (let ax = lx; ax < lx + w; ax++) for (let az = lz; az < lz + d; az++) {
				const c = (ax + 1) * 18 + az + 1;
				if (G[c] !== h || G[c - 18] !== h || G[c + 18] !== h || G[c - 1] !== h || G[c + 1] !== h || !soil(get(ax, h, az)) || occupied(ax, h + 1, az) || occupied(ax, h + 2, az)) return null;
				if (blocked(ox + ax, oz + az, true) || trunk[ax * CHUNK + az]) return null;
			}
			return [lx, lz, h];
		};
		const on = (p) => deco.chance(p), forest = biome0 === 'forest';
		if (forest || biome0 === 'plains') {
			if (on(forest ? 0.5 : 0.22)) {
				const s = spot(3, 3, 1);
				if (s) {
					// a bush: a short stem inside a low cluster of leaves
					const [lx, lz, h] = s, leaf = id('leaves_oak');
					grow(lx + 1, h + 1, lz + 1, id('log_oak'));
					for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
						if (deco.next() < (Math.abs(dx) + Math.abs(dz) === 1 ? 0.72 : 0.28)) grow(lx + 1 + dx, h + 1, lz + 1 + dz, leaf);
					}
					grow(lx + 1, h + 2, lz + 1, leaf);
					if (deco.chance(0.4)) grow(lx + 1 + (deco.chance(0.5) ? 1 : -1), h + 2, lz + 1, leaf);
				}
			}
			if (on(forest ? 0.13 : 0.11)) {
				const s = spot(3, 3, 1);
				if (s) {
					// a boulder, some of it grown over with moss
					const [lx, lz, h] = s, rock = deco.chance(0.5) ? cobble : stone;
					grow(lx + 1, h + 1, lz + 1, rock);
					for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (deco.chance(0.5)) grow(lx + 1 + dx, h + 1, lz + 1 + dz, deco.chance(0.3) ? id('mossy_cobble') : rock);
					if (deco.chance(0.45)) grow(lx + 1, h + 2, lz + 1, rock);
				}
			}
			if (on(forest ? 0.12 : 0.07)) {
				const s = spot(3, 3, 0), fruit = deco.chance(forest ? 0.5 : 0.82) ? 'pumpkin' : 'melon';
				if (s) {
					// a patch of pumpkins or melons, each turned its own way
					const [lx, lz, h] = s;
					for (let k = 0, m = 2 + deco.int(4); k < m; k++) {
						const ax = lx + deco.int(3), az = lz + deco.int(3);
						if (soil(get(ax, h, az)) && !occupied(ax, h + 1, az) && !blocked(ox + ax, oz + az, false)) {
							grow(ax, h + 1, az, id(fruit));
							world.meta.set(bkey(ox + ax, h + 1, oz + az), { facing: deco.int(4) });
						}
					}
				}
			}
			if (on(forest ? 0.34 : 0.07)) {   // a fallen trunk
				const alongX = deco.chance(0.5), len = 2 + deco.int(2), s = spot(alongX ? len : 1, alongX ? 1 : len, 0);
				if (s) {
					const [lx, lz, h] = s, log = deco.chance(0.75) ? 'log_oak' : 'log_pine';
					for (let k = 0; k < len; k++) grow(lx + (alongX ? k : 0), h + 1, lz + (alongX ? 0 : k), id(log));
				}
			}
			if (on(forest ? 0.3 : 0.06)) {   // a stump, sawn or broken
				const s = spot(1, 1, 0);
				if (s) { grow(s[0], s[1] + 1, s[2], id('log_oak')); if (deco.chance(0.45)) grow(s[0], s[1] + 2, s[2], id('log_oak')); }
			}
		} else if (biome0 === 'mountains') {
			if (on(0.24)) {
				const s = spot(3, 3, 1);
				if (s) {
					const [lx, lz, h] = s, rock = deco.chance(0.6) ? stone : cobble;
					grow(lx + 1, h + 1, lz + 1, rock);
					for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (deco.chance(0.6)) grow(lx + 1 + dx, h + 1, lz + 1 + dz, rock);
					if (deco.chance(0.6)) grow(lx + 1, h + 2, lz + 1, rock);
				}
			}
		} else if (biome0 === 'desert') {
			// cacti in clumps: a tall one with younger ones round it, never side by side
			for (let c = 0, m = 1 + (deco.chance(0.5) ? 1 : 0) + (deco.chance(0.25) ? 1 : 0); c < m; c++) {
				const lx = deco.int(16), lz = deco.int(16), h = G[(lx + 1) * 18 + lz + 1];
				let placedAny = 0;
				for (let k = 0, n = 1 + deco.int(3); k < n; k++) {
					const ax = lx + deco.int(3) - 1, az = lz + deco.int(3) - 1;
					if (ax < 1 || ax >= CHUNK - 1 || az < 1 || az >= CHUNK - 1 || h <= SEA || G[(ax + 1) * 18 + az + 1] !== h || get(ax, h, az) !== sand || occupied(ax, h + 1, az) || blocked(ox + ax, oz + az, true)) continue;
					if (get(ax + 1, h + 1, az) === cactus || get(ax - 1, h + 1, az) === cactus || get(ax, h + 1, az + 1) === cactus || get(ax, h + 1, az - 1) === cactus) continue;
					for (let y = 1, tall = 1 + deco.int(3); y <= tall; y++) grow(ax, h + y, az, cactus);
					placedAny++;
				}
				if (!placedAny) break;
			}
		}
	}

	/** Is this cell of the chunk being generated free for something new to stand in? Tufts and
	    the like that a neighbouring chunk grew there do not count (whether they are there yet
	    depends on the order the chunks happened to load in); wood and leaves do. */
	_free(i) {
		const id = this._blocks[i];
		return id === 0 || (this._own[i] !== 1 && softIds().has(id));
	}

	/** A tree grown from a sapling (world.growTree): the round-crowned oak, the full spruce,
	    at the size the sapling's own stream asks for. */
	buildOak(setW, x, y, z, trunkH, rng) { this.oakTree(setW, x, y, z, trunkH, 0, rng); }
	buildPine(setW, x, y, z, trunkH, rng) { this.spruceTree(setW, x, y, z, trunkH, 0, rng, false); }

	/** A branch: `len` logs out from the trunk at (x, y, z) toward (dx, dz), rising `rise`
	    blocks at its end, with foliage laid under it so that no log is ever left on air.
	    Returns the last block of the branch. */
	branch(t, x, y, z, dx, dz, len, rise, log, leaf) {
		let ex = x, ez = z, ey = y, reach = 0;
		for (let k = 1; k <= len; k++) {
			const ax = x + dx * k, az = z + dz * k;
			if (this.groundIn(ax, y, az)) break;   // the branch runs into rising ground: it ends here
			// the leaf under the log is what holds it up. It is always planned: where ground
			// turns out to be there for real, the leaf is left out again when the tree is written.
			t.leafAt(ax, y - 1, az, leaf);
			t.log(ax, y, az, log);
			ex = ax; ez = az; reach = k;
		}
		if (reach) for (let k = 1; k <= rise; k++) {
			if (this.groundIn(ex, y + k, ez)) break;
			t.log(ex, y + k, ez, log);
			ey = y + k;
		}
		return [ex, ey, ez];
	}

	/** An oak with `H` blocks of trunk: form 0 the round-crowned oak, 1 a tall one that
	    forks into two leaders, 2 a wide one with rising branches, 3 a young tree. */
	oakTree(setW, x, y, z, H, form, rnd) {
		const t = new TreePlan(), log = blkId('log_oak'), leaf = blkId('leaves_oak');
		for (let k = 0; k < H; k++) t.log(x, y + k, z, log);
		const top = y + H - 1;
		if (form === 3) {
			const r = 1.2 + rnd.range(0, 0.5);
			t.blob(x, top, z, r, 1.25, r, leaf, rnd, 0.12);
		} else if (form === 1) {
			const D8 = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
			const L1 = 2 + rnd.int(2), d = D8[rnd.int(8)];
			for (let k = 1; k <= L1; k++) t.log(x, top + k, z, log);
			const e = this.branch(t, x, top - 1, z, d[0], d[1], 1, 1 + rnd.int(2), log, leaf);
			t.blob(x, top + L1, z, 2 + rnd.range(0, 0.3), 1.7, 2 + rnd.range(-0.3, 0.3), leaf, rnd, 0.3);
			t.blob(e[0], e[1], e[2], 1.8 + rnd.range(0, 0.3), 1.5, 1.8 + rnd.range(-0.3, 0.3), leaf, rnd, 0.35);
			this.oakArms(t, x, top, z, 1 + rnd.int(2), 1, 2, 2, 3, log, leaf, rnd, 1.6);
		} else {
			const wide = form === 2, r = (wide ? 2.3 : 1.9) + rnd.range(0, 0.4);
			t.blob(x, top, z, r, wide ? 1.6 : 1.7, r + rnd.range(-0.3, 0.3), leaf, rnd, 0.3);
			if (wide) this.oakArms(t, x, top, z, 3 + rnd.int(2), 2, 3, 1, 4, log, leaf, rnd, 1.9);
			else this.oakArms(t, x, top, z, 2 + rnd.int(2), 1, 2, 1, 2, log, leaf, rnd, 1.6);
		}
		t.flush(setW, this);
		return t;
	}

	/** `n` branches that leave the trunk `lo`..`hi` blocks below its top, run `minLen`..`maxLen`
	    blocks out, rise one, and each carry a cluster of foliage at the tip. */
	oakArms(t, x, top, z, n, minLen, maxLen, lo, hi, log, leaf, rnd, r) {
		const a0 = rnd.range(0, 6.283);
		for (let i = 0; i < n; i++) {
			const a = a0 + (i / n) * 6.283 + rnd.range(-0.4, 0.4), dx = Math.round(Math.cos(a)), dz = Math.round(Math.sin(a));
			const e = this.branch(t, x, top - lo - rnd.int(hi - lo + 1), z, dx, dz, minLen + rnd.int(maxLen - minLen + 1), 1, log, leaf);
			const rr = r + rnd.range(0, 0.5);
			t.blob(e[0], e[1], e[2], rr, 1.35, rr, leaf, rnd, 0.35);
		}
	}

	/** A spruce: a bare pole of trunk under a cone of foliage that widens in tiers, each
	    tier's rim hanging a block lower at the tips. In snow the rims carry snow.
	    form 0 the full spruce, 1 a tall slim one, 2 a young one. */
	spruceTree(setW, x, y, z, H, form, rnd, snowy) {
		const t = new TreePlan(), log = blkId('log_pine'), leaf = blkId('leaves_pine'), white = blkId('snow_block');
		for (let k = 0; k < H; k++) t.log(x, y + k, z, log);
		const top = y + H - 1, young = form === 2, layers = H - (young ? 1 : form === 1 ? 4 + rnd.int(2) : 3 + rnd.int(2));
		const maxR = layers >= 10 ? 3 : 2, widen = 2 * (maxR - 1), sparse = snowy && rnd.chance(0.3);
		for (let i = 0; i < layers; i++) {
			const yy = top - i;
			let r = 1;
			if (i > 1) { const big = Math.min(maxR, 1 + Math.floor(i / widen)); r = i % 2 ? big : Math.max(1, big - 1); }
			if (young) r = Math.min(r, i < 2 ? 1 : 2);
			for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
				const m = Math.max(Math.abs(dx), Math.abs(dz)), rim = m === r;
				if (m === r && Math.abs(dx) === r) continue;   // no corner blocks: the rim stays round
				if (rim && sparse && rnd.chance(0.4)) continue;
				t.leafAt(x + dx, yy, z + dz, snowy && rim && r >= 2 && rnd.chance(0.8) ? white : leaf);
				if (rim && r >= 2 && rnd.chance(0.6)) t.leafAt(x + dx, yy - 1, z + dz, leaf);
			}
		}
		t.leafAt(x, top + 1, z, leaf);
		t.flush(setW, this);
		return t;
	}

	/** A dead tree: a bare trunk with its roots showing. Nothing forks, since a branch
	    would be wood standing on air. */
	snagTree(setW, x, y, z, rnd) {
		const log = rnd.chance(0.75) ? blkId('log_oak') : blkId('log_pine'), t = new TreePlan(), b = this._live ? this._ownBox : null;
		for (let k = 0, H = 3 + rnd.int(4); k < H; k++) t.log(x, y + k, z, log);
		for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
			const nx = x + dx, nz = z + dz;
			// roots only on real, level soil inside the tree's own chunk, where nothing stands yet
			if (!b || y < 1) continue;
			const i = (y * CHUNK + (nz - b[1])) * CHUNK + (nx - b[0]), under = this._blocks[i - CHUNK * CHUNK];
			if (!rnd.chance(0.45) || nx < b[0] || nx >= b[0] + CHUNK || nz < b[1] || nz >= b[1] + CHUNK || !this._free(i) || !this.groundIn(nx, y - 1, nz)) continue;
			if (!(under === blkId('grass') || under === blkId('dirt') || under === blkId('snow_grass'))) continue;
			t.log(nx, y, nz, log);
		}
		t.flush(setW, this);
		return t;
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
		// Where the room's open air would fall in a chunk that exists already, on the wood or
		// foliage of a tree there, the block is left: the tree must not be cut off its feet.
		const wood = blkId('log_oak'), woodP = blkId('log_pine'), leafO = blkId('leaves_oak'), leafP = blkId('leaves_pine');
		const carve = (x, y, z, id) => {
			if (id === 0 && ((x >> 4) !== cx || (z >> 4) !== cz)) {
				const c = world.chunks.get(ckey(x >> 4, z >> 4));
				if (c && c.generated) { const cur = world.getBlock(x, y, z); if (cur === wood || cur === woodP || cur === leafO || cur === leafP) return; }
			}
			setW(x, y, z, id);
		};
		for (let dx = -1; dx <= w; dx++) for (let dz = -1; dz <= d; dz++) for (let dy = -1; dy <= hh; dy++) {
			const edge = dx === -1 || dz === -1 || dx === w || dz === d || dy === -1 || dy === hh;
			const id = edge ? (rng.chance(0.4) ? mossy : cobble) : 0;
			carve(ox + dx, oy + dy, oz + dz, id);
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
		// and so is everything added to the look of the village since: timber, roofs, chimneys,
		// lights, steps, benches. None of it may draw on rng or orn either.
		const det = new RNG(Math.floor(hash3i(rx, 6203, rz, this.seed) * 0x7fffffff));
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
		// what the village builds with: oak and cobble, brick and stone on grass; dark pine
		// timber under the snow; sandstone banded with terracotta in the desert. A roof is
		// [stairs, ridge, what the steps are filled in with]
		const M = biome === 'desert'
			? { wall: 'sandstone', corner: 'chiseled_sandstone', timber: 'cut_sandstone', band: 'orange_terracotta', floor: 'planks', roof: 'stairs_wood', fill: 'planks', cap: 'slab_wood', path: 'gravel', base: 'sandstone', lawn: 'sand',
				post: 'cut_sandstone', chimney: 'sandstone', step: 'sandstone_stairs', roofs: [['sandstone_stairs', 'sandstone_slab', 'sandstone'], ['sandstone_stairs', 'sandstone_slab', 'sandstone'], ['sandstone_stairs', 'smooth_sandstone', 'smooth_sandstone']] }
			: { wall: 'planks', corner: biome === 'snowy' ? 'log_pine' : 'log_oak', timber: biome === 'snowy' ? 'log_pine' : 'log_oak', floor: 'planks', roof: 'stairs_wood', fill: 'planks', cap: 'slab_wood', path: 'gravel', base: 'cobble', lawn: biome === 'snowy' ? 'snow_grass' : 'grass',
				post: 'log_oak', chimney: 'brick_block', step: 'stairs_cobble', roofs: biome === 'snowy' ? [['stairs_wood', 'slab_wood', 'planks'], ['stairs_wood', 'slab_wood', 'planks'], ['stairs_cobble', 'slab_cobble', 'cobble'], ['stairs_stone', 'slab_stone', 'stone_bricks']]
					: [['stairs_wood', 'slab_wood', 'planks'], ['stairs_wood', 'slab_wood', 'planks'], ['stairs_cobble', 'slab_cobble', 'cobble'], ['stairs_stone', 'slab_stone', 'stone_bricks']] };
		M.band = M.band || M.timber;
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
			/** Is (x, z) a window in the wall of this house? */
			const windowAt = (x, z) => {
				const onX = x === r.x0 || x === r.x1, onZ = z === r.z0 || z === r.z1;
				if ((onX && onZ) || (!onX && !onZ) || isDoorCell(x, z)) return false;
				const offX = Math.abs(x - Math.round(hx)), offZ = Math.abs(z - Math.round(hz));
				return (onX && d >= 5 && (offZ === winOff(d) || offZ === 0)) || (onZ && w >= 5 && (offX === winOff(w) || offX === 0));
			};
			for (let x = r.x0; x <= r.x1; x++) for (let z = r.z0; z <= r.z1; z++) {
				const onX = x === r.x0 || x === r.x1, onZ = z === r.z0 || z === r.z1;
				if (!onX && !onZ) continue;
				const corner = onX && onZ, isWindow = windowAt(x, z);
				// half-timbered: a frame of beams - the plinth, the wall plate, the loft's rail, and
				// a stud beside a window where the wall has room for one - round panels of walling
				const stud = !corner && !isWindow && !isDoorCell(x, z) && (windowAt(x + 1, z) || windowAt(x - 1, z) || windowAt(x, z + 1) || windowAt(x, z - 1));
				for (let y = hl + 1; y <= hl + WH; y++) {
					if (x === dx && z === dz && y <= hl + 2) continue;   // doorway
					const frame = y === hl + 1 || y === hl + WH || (tall && y === hl + 4) || stud, band = y === hl + 1 || y === hl + WH;
					set(x, y, z, corner ? M.corner : isWindow && (y === hl + 2 || (tall && y === hl + 5)) ? 'glass' : frame ? (band ? M.band : M.timber) : M.wall);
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

			// a torch on the wall either side of the door, under the eave: the doorstep is lit at night
			for (const sgn of [-1, 1]) set(doorOut[0] + perp[0] * sgn, hl + 3, doorOut[1] + perp[1] * sgn, 'torch', { wall: [-dir[0], -dir[1]] });

			// where the natural ground lies one block below the terrace, a stone step is let into
			// its edge instead of a sheer lip - never in front of the door, where the walkway runs
			for (let x = T.x0; x <= T.x1; x++) for (let z = T.z0; z <= T.z1; z++) {
				if (inRect(x, z, r, 1) || !inRect(x, z, T, 0) || v.rects.some((o) => o !== r && inRect(x, z, o, 2))) continue;
				const a = (x - doorOut[0]) * perp[0] + (z - doorOut[1]) * perp[1], b = (x - doorOut[0]) * dir[0] + (z - doorOut[1]) * dir[1];
				if ((Math.abs(a) <= 2 && b >= -1 && b <= 7) || this.heightAt(x, z) !== hl - 1 || !det.chance(0.5)) continue;
				set(x, hl, z, M.step, { facing: facingToward(x, z, hx, hz) });
			}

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
			// what covers it is this house's own choice; each gable carries a beam up its middle
			const [cover, ridge, packing] = M.roofs[det.int(M.roofs.length)], king = (Ws - 1) / 2;
			for (let L = 0; L < 8; L++) {
				const p0 = L - 1, p1 = Ws - L;      // this layer's span along the slope (with overhang)
				const y = hl + WH + 1 + L;
				if (p1 - p0 <= 3) {                 // ridge
					for (let p = p0 + 1; p <= p1 - 1; p++) for (let q = -1; q <= Wr; q++) {
						const [x, z] = at(p, q);
						set(x, y, z, ridge);
					}
					break;
				}
				for (let p = p0; p <= p1; p++) for (let q = -1; q <= Wr; q++) {
					const [x, z] = at(p, q);
					if (p === p0 || p === p1) set(x, y, z, cover, { facing: p === p0 ? upFace : downFace });
					else set(x, y, z, (q === -1 || q === Wr) && p === king ? M.timber : packing);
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
			// a chimney of brick above a hearth: up through the roof and two blocks proud of it
			const chimney = (forge) => {
				const p = slopeX ? forge[0] - r.x0 : forge[1] - r.z0;
				const cap = Math.min(Math.min(p + 1, Ws - p), Math.ceil((Ws - 2) / 2)), top = hl + WH + 2 + cap;
				for (let y = hl + 2; y <= top; y++) set(forge[0], y, forge[1], tall && y === hl + 4 ? 'cobble' : M.chimney);
			};
			if (profession === 'blacksmith') {
				const forge = put('furnace', null, 'furnace');
				put('iron_block');
				if (forge) chimney(forge);
			} else if (det.chance(0.55)) {
				const forge = put('furnace', null, 'furnace');   // most other houses keep a hearth too: a fire is what makes a home
				if (forge) chimney(forge);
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
				if (wet) continue;
				rng.pick(['wheat_1', 'wheat_2', 'wheat_2', 'wheat_3']);   // drawn as it always was; the plots say what grows
				// the plots: strips of two rows along the channel, each sown at another time, and
				// the far corner given over to pumpkins and melons
				const row = alongX ? z - r.z0 : x - r.x0, far = alongX ? x - r.x0 : z - r.z0;
				const squash = far >= (alongX ? r.x1 - r.x0 : r.z1 - r.z0) - 1 && row >= (alongX ? r.z1 - r.z0 : r.x1 - r.x0) - 2 && (row + far) % 2 === 0;
				if (squash) set(x, level + 1, z, det.chance(0.65) ? 'pumpkin' : 'melon', { facing: det.int(4) });
				else set(x, level + 1, z, ['wheat_1', 'wheat_2', 'wheat_3'][Math.floor(row / 2) % 3]);
			}
			set(r.x0, level + 2, r.z0, 'pumpkin', { facing: facingOf(1, 1) });   // a scarecrow on a corner post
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
			// a ring of cobble, some of it grown over, round the water; posts at the corners with
			// a rail between them and a roof of slabs on those; and a torch on each side of the rim
			set(x, level - 1, z, 'cobble');
			set(x, level, z, edge ? (det.chance(0.35) ? 'mossy_cobble' : 'cobble') : 'water');
			if (corner) { set(x, level + 1, z, M.post); set(x, level + 2, z, M.post); }
			else if (edge) {
				set(x, level + 2, z, 'fence');
				if (Math.abs(x - cx) + Math.abs(z - cz) === 2) set(x, level + 1, z, 'torch');
			}
			set(x, level + 3, z, biome === 'desert' ? 'sandstone_slab' : 'slab_cobble');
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
				// trodden ground inside: bare earth in patches among the grass
				set(x, level, z, edge ? M.corner : M.lawn !== 'sand' && det.chance(0.3) ? 'dirt' : M.lawn);
				if (edge && !(x === gap[0] && z === gap[1])) set(x, level + 1, z, 'fence');
			}
			// a lantern on each of the two posts beside the gap
			for (const sgn of [-1, 1]) {
				const px = gap[0] + (alongX ? sgn : 0), pz = gap[1] + (alongX ? 0 : sgn);
				if (inRect(px, pz, r, 0)) set(px, level + 2, pz, 'lantern');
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
		// the ground as the village has left it in a column: what it built there, if anything
		const built = new Map();
		for (const wr of v.writes) if (wr[3] !== 'air' && wr[1] >= level - 4 && wr[1] <= level + 6) { const k = wr[0] + ',' + wr[2]; if (!built.has(k) || built.get(k) < wr[1]) built.set(k, wr[1]); }
		const groundOf = (x, z) => Math.max(this.heightAt(x, z), built.get(x + ',' + z) || 0);
		const sow = (x, z, name) => { set(x, groundOf(x, z) + 1, z, name); v.garden.add(x + ',' + z); };
		if (v.biome === 'plains' || v.biome === 'forest') {
			for (const h of v.houses) {
				const dir = DIRS4[h.side], perp = [dir[1], dir[0]];
				for (const a of [-4, -3, 3, 4]) {
					const x = h.doorOut[0] + perp[0] * a + dir[0] * 2, z = h.doorOut[1] + perp[1] * a + dir[1] * 2;
					if (open(x, z, 1) && orn.chance(0.55)) {
						const kind = orn.pick(['flower_poppy', 'flower_dandelion', 'flower_blue', 'tall_grass']);
						sow(x, z, kind);
						// a bed, not a lone plant: the same flower round it where nothing else goes on
						if (kind !== 'tall_grass') for (const [gx, gz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
							// ... and never on the ring round the well, which is kept clear to walk on
							if (Math.hypot(x + gx - cx, z + gz - cz) > 6.5 && open(x + gx, z + gz, 1) && det.chance(0.7)) sow(x + gx, z + gz, kind);
						}
					}
				}
			}
			for (let i = 0, n = 0; i < 70 && n < 8; i++) {
				const a = orn.range(0, Math.PI * 2), dd = 8 + orn.range(0, 14), x = Math.round(cx + Math.cos(a) * dd), z = Math.round(cz + Math.sin(a) * dd);
				if (!open(x, z, 2)) continue;
				const h = groundOf(x, z);
				set(x, h + 1, z, 'log_oak');   // on a stem: leaves with no wood near them would decay
				set(x, h + 2, z, 'leaves_oak');
				if (orn.chance(0.35)) set(x, h + 3, z, 'leaves_oak');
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

		// ---- benches round the well, facing it
		for (const [ax, az] of [[3, 0], [-3, 0], [0, 3], [0, -3]]) {
			if (det.chance(0.8)) set(cx + ax, level + 1, cz + az, 'stairs_wood', { facing: facingOf(ax, az) });
		}

		// ---- a woodpile or a barrel beside most houses, on the margin round it: never in front
		// of a door, on a path, in a garden, or within reach of a lamp post
		for (const h of v.houses) {
			if (!det.chance(0.75)) continue;
			const r = h.rect, dir = DIRS4[h.side], perp = [dir[1], dir[0]], cells = [];
			for (let x = r.x0 - 2; x <= r.x1 + 2; x++) for (let z = r.z0 - 2; z <= r.z1 + 2; z++) {
				if (x > r.x0 - 2 && x < r.x1 + 2 && z > r.z0 - 2 && z < r.z1 + 2) continue;
				const a = (x - h.doorOut[0]) * perp[0] + (z - h.doorOut[1]) * perp[1], b = (x - h.doorOut[0]) * dir[0] + (z - h.doorOut[1]) * dir[1];
				if (Math.abs(a) <= 2 && b >= -1 && b <= 7) continue;
				if (v.paths.has(x + ',' + z) || v.garden.has(x + ',' + z)) continue;
				if (v.rects.some((o) => o !== r && x >= o.x0 - 2 && x <= o.x1 + 2 && z >= o.z0 - 2 && z <= o.z1 + 2)) continue;
				if (v.lamps.some(([lx, lz]) => Math.abs(lx - x) <= 1 && Math.abs(lz - z) <= 1) || Math.hypot(x - cx, z - cz) > VILLAGE_RADIUS) continue;
				cells.push([x, z]);
			}
			if (!cells.length) continue;
			const [x, z] = cells[det.int(cells.length)];
			if (det.chance(0.6)) {
				set(x, h.level + 1, z, M.timber);
				if (cells.some(([nx, nz]) => nx === x + 1 && nz === z) && det.chance(0.7)) set(x + 1, h.level + 1, z, M.timber);
				if (det.chance(0.6)) set(x, h.level + 2, z, M.timber);
			} else set(x, h.level + 1, z, det.chance(0.6) ? 'barrel' : 'crafting_table');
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
		const pathId = blkId(v.M.path), logId = blkId('log_oak'), torchId = blkId('torch'), fenceId = blkId('fence');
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
			if (y >= WORLD_H - 7) continue;
			// a slim fence post, a block of oak on top of it, the torch on that
			setRaw(lx, y + 1, lz, fenceId);
			setRaw(lx, y + 2, lz, fenceId);
			setRaw(lx, y + 3, lz, logId);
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
