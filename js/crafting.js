/* Crafting recipes (shaped + shapeless), smelting, and the inventory model. */
'use strict';

/* ------------------------------------------------------------------ inventory */
class Inv {
	constructor(n) { this.slots = new Array(n).fill(null); }
	get(i) { return this.slots[i]; }
	set(i, s) { this.slots[i] = s; }

	/** Add items; returns leftover count. dur: durability for tools. */
	add(id, count, dur) {
		const max = itemStackMax(id);
		const def = item(id);
		if (!def) return count;
		const isTool = def.maxDur || def.tool || def.armor;
		if (!isTool) {
			for (let i = 0; i < this.slots.length && count > 0; i++) {
				const s = this.slots[i];
				if (s && s.id === id && s.count < max) {
					const n = Math.min(max - s.count, count);
					s.count += n; count -= n;
				}
			}
		}
		for (let i = 0; i < this.slots.length && count > 0; i++) {
			if (!this.slots[i]) {
				const n = isTool ? 1 : Math.min(max, count);
				this.slots[i] = { id, count: n, dur: dur !== undefined ? dur : (def.maxDur || 0) };
				count -= n;
			}
		}
		return count;
	}
	addStack(stack) { return this.add(stack.id, stack.count, stack.dur); }
	count(id) { let n = 0; for (const s of this.slots) if (s && s.id === id) n += s.count; return n; }
	remove(id, n) {
		for (let i = 0; i < this.slots.length && n > 0; i++) {
			const s = this.slots[i];
			if (s && s.id === id) {
				const take = Math.min(s.count, n);
				s.count -= take; n -= take;
				if (s.count <= 0) this.slots[i] = null;
			}
		}
		return n === 0;
	}
	findStack(id) { for (let i = 0; i < this.slots.length; i++) if (this.slots[i] && this.slots[i].id === id) return i; return -1; }
	/** Damage the tool in slot i; returns true if it broke. */
	damageTool(i, amount) {
		const s = this.slots[i];
		if (!s || !item(s.id)?.maxDur) return false;
		s.dur -= amount;
		if (s.dur <= 0) { this.slots[i] = null; return true; }
		return false;
	}
	firstEmpty() { for (let i = 0; i < this.slots.length; i++) if (!this.slots[i]) return i; return -1; }
	isEmpty() { for (const s of this.slots) if (s) return false; return true; }
	clear() { this.slots.fill(null); }
}

/* ------------------------------------------------------------------ groups */
const ALL_WOOL = ['wool'].concat(WOOL_COLORS.map((c) => 'wool_' + c));
const ALL_DYE = WOOL_COLORS.map((c) => 'dye_' + c);
const G = {
	LOGS: ['log_oak', 'log_pine'],
	PLANKS: ['planks'],
	STICK: ['stick'],
	COBBLE: ['cobble'],
	SAND: ['sand'],
	IRON: ['iron_ingot'],
	GOLD: ['gold_ingot'],
	DIAMOND: ['diamond'],
	WOOL: ALL_WOOL,
	DYE: ALL_DYE,
	STRING: ['string'],
	SLIMEBALL: ['slimeball'],
	COAL: ['coal', 'charcoal'],
};

/* ------------------------------------------------------------------ recipes */
const RECIPES = [];
/** Ingredients may be a string or a group array; normalize to arrays so
    matching uses exact membership (a bare string would fall back to
    String.includes → substring matches, e.g. one 'coal' matching 'coal_block'). */
const normIng = (i) => (Array.isArray(i) ? i : [i]);
const R = (out, count, shape) => RECIPES.push({ out, count: count || 1, shape: shape.map((row) => row.map((cell) => (cell === null ? null : normIng(cell)))) });
const RS = (out, count, items) => RECIPES.push({ out, count: count || 1, shapeless: items.map(normIng) });

// basics
RS('planks', 4, [G.LOGS]);
R('stick', 4, [[G.PLANKS], [G.PLANKS]]);
R('crafting_table', 1, [[G.PLANKS, G.PLANKS], [G.PLANKS, G.PLANKS]]);
R('furnace', 1, [[G.COBBLE, G.COBBLE, G.COBBLE], [G.COBBLE, null, G.COBBLE], [G.COBBLE, G.COBBLE, G.COBBLE]]);
R('chest', 1, [[G.PLANKS, G.PLANKS, G.PLANKS], [G.PLANKS, null, G.PLANKS], [G.PLANKS, G.PLANKS, G.PLANKS]]);
R('barrel', 1, [[G.PLANKS, G.PLANKS, G.PLANKS], [G.PLANKS, 'slab_wood', G.PLANKS], [G.PLANKS, G.PLANKS, G.PLANKS]]);
R('smoker', 1, [[null, G.LOGS, null], [G.LOGS, 'furnace', G.LOGS], [null, G.LOGS, null]]);
R('blast_furnace', 1, [[G.IRON, G.IRON, G.IRON], [G.IRON, 'furnace', G.IRON], [G.COBBLE, G.COBBLE, G.COBBLE]]);
R('torch', 4, [[G.COAL], [G.STICK]]);

// tools per tier
const TIER_MATS = { wood: 'planks', stone: 'cobble', iron: 'iron_ingot', gold: 'gold_ingot', diamond: 'diamond' };
for (const tier of Object.keys(TIER_MATS)) {
	const M = [TIER_MATS[tier]];
	R(tier + '_pickaxe', 1, [[M, M, M], [null, G.STICK, null], [null, G.STICK, null]]);
	R(tier + '_axe', 1, [[M, M, null], [M, G.STICK, null], [null, G.STICK, null]]);
	R(tier + '_shovel', 1, [[M], [G.STICK], [G.STICK]]);
	R(tier + '_hoe', 1, [[M, M, null], [null, G.STICK, null], [null, G.STICK, null]]);
	R(tier + '_sword', 1, [[M], [M], [G.STICK]]);
}

// utility tools
R('shears', 1, [[null, G.IRON], [G.IRON, null]]);
RS('flint_and_steel', 1, [G.IRON, 'flint']);
R('fishing_rod', 1, [[null, null, G.STICK], [null, G.STICK, G.STRING], [G.STICK, null, G.STRING]]);
R('bow', 1, [[null, G.STICK, G.STRING], [G.STICK, null, G.STRING], [null, G.STICK, G.STRING]]);
R('crossbow', 1, [[G.STICK, G.IRON, G.STICK], [G.STRING, 'bow', G.STRING], [null, null, null]]);
R('arrow', 4, [['flint'], [G.STICK], ['feather']]);
R('shield', 1, [[G.PLANKS, G.IRON, G.PLANKS], [G.PLANKS, G.PLANKS, G.PLANKS], [null, G.PLANKS, null]]);
R('bucket', 1, [[G.IRON, null, G.IRON], [null, G.IRON, null]]);
R('compass', 1, [[null, G.IRON, null], [G.IRON, 'redstone', G.IRON], [null, G.IRON, null]]);
R('clock', 1, [[null, G.GOLD, null], [G.GOLD, 'redstone', G.GOLD], [null, G.GOLD, null]]);
RS('lead', 1, [G.STRING, G.STRING, G.STRING, G.STRING, G.SLIMEBALL]);

// armor per tier
const ARMOR_MATS = { leather: 'leather', chain: 'iron_nugget', iron: 'iron_ingot', gold: 'gold_ingot', diamond: 'diamond' };
for (const tier of Object.keys(ARMOR_MATS)) {
	const M = [ARMOR_MATS[tier]];
	R(tier + '_helmet', 1, [[M, M, M], [M, null, M]]);
	R(tier + '_chestplate', 1, [[M, null, M], [M, M, M], [M, M, M]]);
	R(tier + '_leggings', 1, [[M, M, M], [M, null, M], [M, null, M]]);
	R(tier + '_boots', 1, [[M, null, M], [M, null, M]]);
}

// building
R('slab_wood', 6, [[G.PLANKS, G.PLANKS, G.PLANKS]]);
R('slab_stone', 6, [['stone', 'stone', 'stone']]);
R('slab_cobble', 6, [[G.COBBLE, G.COBBLE, G.COBBLE]]);
R('stairs_wood', 4, [[G.PLANKS, null, null], [G.PLANKS, G.PLANKS, null], [G.PLANKS, G.PLANKS, G.PLANKS]]);
R('stairs_cobble', 4, [[G.COBBLE, null, null], [G.COBBLE, G.COBBLE, null], [G.COBBLE, G.COBBLE, G.COBBLE]]);
R('stairs_stone', 4, [['stone_bricks', null, null], ['stone_bricks', 'stone_bricks', null], ['stone_bricks', 'stone_bricks', 'stone_bricks']]);
R('ladder', 3, [[G.STICK, null, G.STICK], [G.STICK, G.STICK, G.STICK], [G.STICK, null, G.STICK]]);
R('fence', 3, [[G.PLANKS, G.PLANKS, G.PLANKS], [G.STICK, G.STICK, G.STICK]]);
R('trapdoor', 2, [[G.PLANKS, G.PLANKS, G.PLANKS], [G.PLANKS, G.PLANKS, G.PLANKS]]);
R('door', 3, [[G.PLANKS, G.PLANKS], [G.PLANKS, G.PLANKS], [G.PLANKS, G.PLANKS]]);
R('sign', 3, [[G.PLANKS, G.PLANKS, G.PLANKS], [G.PLANKS, G.PLANKS, G.PLANKS], [null, G.STICK, null]]);
R('bed', 1, [[G.WOOL, G.WOOL, G.WOOL], [G.PLANKS, G.PLANKS, G.PLANKS]]);
R('bookshelf', 1, [[G.PLANKS, G.PLANKS, G.PLANKS], ['book', 'book', 'book'], [G.PLANKS, G.PLANKS, G.PLANKS]]);
R('glass_pane', 16, [['glass', 'glass', 'glass'], ['glass', 'glass', 'glass']]);
R('sandstone', 1, [[G.SAND, G.SAND], [G.SAND, G.SAND]]);
R('stone_bricks', 4, [['stone', 'stone'], ['stone', 'stone']]);
R('brick_block', 1, [['brick', 'brick'], ['brick', 'brick']]);
R('tnt', 1, [['gunpowder', G.SAND, 'gunpowder'], [G.SAND, 'gunpowder', G.SAND], ['gunpowder', G.SAND, 'gunpowder']]);
R('campfire', 1, [[null, G.LOGS, null], [G.LOGS, G.COAL, G.LOGS], [null, null, null]]);
R('lantern', 1, [[G.IRON, G.IRON, G.IRON], [G.IRON, 'torch', G.IRON], [G.IRON, G.IRON, G.IRON]]);
RS('snowball', 4, ['snow_block']);
RS('snow_block', 1, ['snowball', 'snowball', 'snowball', 'snowball']);

// deepslate & tuff (the stone at the bottom of the world), desert building stone, traps
RS('cobbled_deepslate', 1, ['deepslate']);
R('polished_deepslate', 4, [['cobbled_deepslate', 'cobbled_deepslate'], ['cobbled_deepslate', 'cobbled_deepslate']]);
R('deepslate_bricks', 4, [['deepslate', 'deepslate'], ['deepslate', 'deepslate']]);
R('deepslate_tiles', 4, [['polished_deepslate', 'polished_deepslate'], ['polished_deepslate', 'polished_deepslate']]);
RS('chiseled_deepslate', 1, ['deepslate_slab', 'deepslate_slab']);
R('polished_tuff', 4, [['tuff', 'tuff'], ['tuff', 'tuff']]);
R('tuff_bricks', 4, [['polished_tuff', 'polished_tuff'], ['polished_tuff', 'polished_tuff']]);
R('cut_sandstone', 4, [['sandstone', 'sandstone'], ['sandstone', 'sandstone']]);
RS('chiseled_sandstone', 1, ['cut_sandstone', 'cut_sandstone']);
for (const base of ['deepslate', 'cobbled_deepslate', 'polished_deepslate', 'deepslate_brick', 'deepslate_tile', 'tuff', 'tuff_brick', 'sandstone']) {
	const full = base.endsWith('_brick') || base.endsWith('_tile') ? base + 's' : base;   // bricks & tiles come in plural
	R(base + '_slab', 6, [[full, full, full]]);
	R(base + '_stairs', 4, [[full, null, null], [full, full, null], [full, full, full]]);
}
R('stone_pressure_plate', 1, [['stone'], ['stone']]);
R('iron_bars', 16, [[G.IRON, G.IRON, G.IRON], [G.IRON, G.IRON, G.IRON]]);
R('white_carpet', 3, [['wool_white', 'wool_white', 'wool_white']]);
RS('eye_of_ender', 1, ['ender_pearl', 'gunpowder']);

// storage blocks
RS('iron_block', 1, [G.IRON, G.IRON, G.IRON, G.IRON, G.IRON, G.IRON, G.IRON, G.IRON, G.IRON]);
RS('gold_block', 1, [G.GOLD, G.GOLD, G.GOLD, G.GOLD, G.GOLD, G.GOLD, G.GOLD, G.GOLD, G.GOLD]);
RS('diamond_block', 1, [G.DIAMOND, G.DIAMOND, G.DIAMOND, G.DIAMOND, G.DIAMOND, G.DIAMOND, G.DIAMOND, G.DIAMOND, G.DIAMOND]);
RS('emerald_block', 1, ['emerald', 'emerald', 'emerald', 'emerald', 'emerald', 'emerald', 'emerald', 'emerald', 'emerald']);
RS('coal_block', 1, ['coal', 'coal', 'coal', 'coal', 'coal', 'coal', 'coal', 'coal', 'coal']);
RS('lapis_block', 1, ['lapis', 'lapis', 'lapis', 'lapis', 'lapis', 'lapis', 'lapis', 'lapis', 'lapis']);
for (const [block, mat] of [['iron_block', 'iron_ingot'], ['gold_block', 'gold_ingot'], ['diamond_block', 'diamond'], ['emerald_block', 'emerald'], ['coal_block', 'coal'], ['lapis_block', 'lapis']]) {
	RS(mat, 9, [block]);
}
RS('iron_nugget', 9, [G.IRON]);
RS('gold_nugget', 9, [G.GOLD]);
RS('iron_ingot', 1, ['iron_nugget', 'iron_nugget', 'iron_nugget', 'iron_nugget', 'iron_nugget', 'iron_nugget', 'iron_nugget', 'iron_nugget', 'iron_nugget']);
RS('gold_ingot', 1, ['gold_nugget', 'gold_nugget', 'gold_nugget', 'gold_nugget', 'gold_nugget', 'gold_nugget', 'gold_nugget', 'gold_nugget', 'gold_nugget']);

// paper, books, wool
R('paper', 3, [['sugar_cane', 'sugar_cane', 'sugar_cane']]);
RS('book', 1, ['paper', 'paper', 'paper', 'leather']);
RS('wool', 1, [G.STRING, G.STRING, G.STRING, G.STRING]);
RS('leather', 1, ['rabbit_hide', 'rabbit_hide', 'rabbit_hide', 'rabbit_hide']);

// food
R('bread', 1, [['wheat', 'wheat', 'wheat']]);
RS('cookie', 8, ['wheat', 'wheat', 'sugar']);
RS('sugar', 1, ['sugar_cane']);
RS('mushroom_stew', 1, ['mushroom_brown', 'mushroom_red', 'bowl']);
RS('beetroot_soup', 1, ['beetroot', 'beetroot', 'beetroot', 'beetroot', 'bowl']);
R('bowl', 4, [[G.PLANKS, null, G.PLANKS], [null, G.PLANKS, null]]);
R('golden_apple', 1, [[G.GOLD, G.GOLD, G.GOLD], [G.GOLD, 'apple', G.GOLD], [G.GOLD, G.GOLD, G.GOLD]]);
R('golden_carrot', 1, [['gold_nugget', 'gold_nugget', 'gold_nugget'], ['gold_nugget', 'carrot', 'gold_nugget'], ['gold_nugget', 'gold_nugget', 'gold_nugget']]);
RS('pumpkin_pie', 1, ['pumpkin', 'sugar', 'egg']);

// dyes
RS('bone_meal', 3, ['bone']);
RS('dye_red', 1, ['flower_poppy']);
RS('dye_yellow', 1, ['flower_dandelion']);
RS('dye_blue', 1, ['lapis']);
RS('dye_green', 1, ['cactus']);
RS('dye_black', 1, ['ink_sac']);
RS('dye_light_blue', 2, ['dye_blue', 'bone_meal']);
RS('dye_pink', 2, ['dye_red', 'bone_meal']);
RS('dye_lime', 2, ['dye_green', 'bone_meal']);
RS('dye_gray', 2, ['dye_black', 'bone_meal']);
RS('dye_light_gray', 2, ['dye_gray', 'bone_meal']);
RS('dye_cyan', 2, ['dye_green', 'dye_blue']);
RS('dye_purple', 2, ['dye_red', 'dye_blue']);
RS('dye_magenta', 2, ['dye_purple', 'dye_pink']);
RS('dye_orange', 2, ['dye_red', 'dye_yellow']);
RS('dye_brown', 2, ['dye_green', 'dye_black']);

/* ------------------------------------------------------------------ matching */
/** Match a crafting grid (array of stacks or null, width w) against RECIPES. */
function matchRecipe(grid, w) {
	const h = grid.length / w;
	// bounding box
	let x0 = 99, y0 = 99, x1 = -1, y1 = -1;
	for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
		if (grid[y * w + x]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
	}
	if (x1 < 0) return null;
	const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
	const items = [];
	for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) items.push(grid[y * w + x]);
	// shapeless recipes & the dye case only care about the actual items
	const nonNull = items.filter(Boolean);

	// wool dyeing special case
	if (nonNull.length === 2) {
		const a = nonNull[0], b = nonNull[1];
		for (const [s1, s2] of [[a, b], [b, a]]) {
			if (s1 && s2 && ALL_WOOL.includes(s1.id) && ALL_DYE.includes(s2.id)) {
				const color = s2.id.slice(4);
				const out = 'wool_' + color;
				if (B.map[out] && I.map[out]) return { out, count: 1 };
				return { out: 'wool', count: 1 };
			}
		}
	}

	for (const rec of RECIPES) {
		if (rec.shapeless) {
			if (nonNull.length !== rec.shapeless.length) continue;
			const pool = nonNull.map((s) => s.id);
			let ok = true;
			for (const ing of rec.shapeless) {
				const idx = pool.findIndex((id) => ing.includes(id));
				if (idx < 0) { ok = false; break; }
				pool.splice(idx, 1);
			}
			if (ok && pool.length === 0) return { out: rec.out, count: rec.count };
			continue;
		}
		const rows = rec.shape;
		if (rows.length !== bh) continue;
		let widthOk = true;
		for (const row of rows) if (row.length !== bw) { widthOk = false; break; }
		if (!widthOk) continue;
		let ok = true;
		let k = 0;
		for (const row of rows) {
			for (const cell of row) {
				const s = items[k];
				if (cell === null) { if (s) { ok = false; break; } }
				else { if (!s || !cell.includes(s.id)) { ok = false; break; } }
				k++;
			}
			if (!ok) break;
		}
		if (ok) return { out: rec.out, count: rec.count };
	}
	return null;
}

/** Consume one set of ingredients from a grid after crafting. */
function consumeGrid(grid, w) {
	for (let i = 0; i < grid.length; i++) {
		const s = grid[i];
		if (!s) continue;
		s.count -= 1;
		if (s.count <= 0) grid[i] = null;
	}
	return grid;
}

/* ------------------------------------------------------------------ smelting */
const SMELT = {
	iron_ore: 'iron_ingot', gold_ore: 'gold_ingot', copper_ore: 'copper_ingot',
	sand: 'glass', cobble: 'stone', clay_ball: 'brick', clay: 'terracotta',
	log_oak: 'charcoal', log_pine: 'charcoal',
	porkchop: 'cooked_porkchop', beef: 'steak', mutton: 'cooked_mutton',
	chicken_raw: 'cooked_chicken', rabbit_raw: 'cooked_rabbit',
	fish: 'cooked_fish', salmon: 'cooked_salmon', potato: 'baked_potato',
	stone_bricks: 'cracked_stone_bricks', cactus: 'dye_green',
	cobbled_deepslate: 'deepslate', sandstone: 'smooth_sandstone',
};
const FOOD_SMELT = new Set(['porkchop', 'beef', 'mutton', 'chicken_raw', 'rabbit_raw', 'fish', 'salmon', 'potato']);
const ORE_SMELT = new Set(['iron_ore', 'gold_ore', 'copper_ore']);

/** Smelt result for a furnace variant ('furnace'|'smoker'|'blast'). */
function getSmeltResult(id, variant) {
	const out = SMELT[id];
	if (!out) return null;
	if (variant === 'smoker' && !FOOD_SMELT.has(id)) return null;
	if (variant === 'blast' && !ORE_SMELT.has(id)) return null;
	return { id: out, count: 1 };
}
