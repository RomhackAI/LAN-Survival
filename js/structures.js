/* Generated structures.
   Surface: desert pyramid, desert well, igloo, pillager outpost, ruined portal.
   Underground: abandoned mineshaft, stronghold (with its end portal room and library).

   Like villages, every structure is planned deterministically from its region
   coordinates, the plan is cached on the WorldGen, and each chunk applies only the
   blocks inside itself - so a structure may span any number of chunks without any
   cross-chunk state, and regenerates identically. */
'use strict';

const SURFACE_REGION = 96;        // one candidate surface structure per cell (6x6 chunks)
const MINESHAFT_REGION = 160;
const STRONGHOLD_REGION = 256;

const DIRS4 = [[0, 1], [1, 0], [0, -1], [-1, 0]];
const mod = (n, m) => ((n % m) + m) % m;
/** facing index (0:+z, 1:+x, 2:-z, 3:-x) of a horizontal direction */
const facingOf = (dx, dz) => (Math.abs(dx) > Math.abs(dz) ? (dx > 0 ? 1 : 3) : (dz > 0 ? 0 : 2));
const siteRng = (gen, rx, rz, salt) => new RNG(Math.floor(hash3i(rx, salt, rz, gen.seed) * 0x7fffffff));

const STRUCTURE_INFO = {
	desert_pyramid: { title: 'a Desert Pyramid', surface: true },
	desert_well: { title: 'a Desert Well', surface: true },
	igloo: { title: 'an Igloo', surface: true },
	pillager_outpost: { title: 'a Pillager Outpost', surface: true },
	ruined_portal: { title: 'a Ruined Portal', surface: true },
	mineshaft: { title: 'an Abandoned Mineshaft', surface: false },
	stronghold: { title: 'a Stronghold', surface: false },
};

/* ------------------------------------------------------------------ loot
   [item, min, max, weight]: each chest makes `rolls` draws, every draw picks one
   entry by weight. */
const LOOT = {
	pyramid: [['diamond', 1, 2, 3], ['emerald', 1, 3, 5], ['golden_apple', 1, 1, 1.5], ['gold_ingot', 2, 5, 10], ['gold_nugget', 2, 6, 10],
		['iron_ingot', 1, 4, 8], ['bone', 3, 8, 10], ['rotten_flesh', 2, 6, 10], ['string', 2, 6, 8], ['gunpowder', 2, 6, 8],
		['spider_eye', 1, 3, 8], ['arrow', 4, 10, 6], ['sand', 3, 8, 8], ['name_tag', 1, 1, 3], ['book', 1, 2, 5]],
	igloo: [['golden_apple', 1, 1, 8], ['bread', 1, 3, 10], ['coal', 2, 5, 8], ['iron_ingot', 1, 3, 7], ['emerald', 1, 2, 6], ['snowball', 1, 4, 6], ['redstone', 2, 6, 4]],
	outpost: [['crossbow', 1, 1, 7], ['arrow', 4, 12, 12], ['emerald', 1, 4, 9], ['iron_ingot', 1, 4, 8], ['bread', 2, 5, 10], ['apple', 1, 3, 8],
		['wool', 1, 4, 7], ['log_oak', 1, 4, 7], ['iron_helmet', 1, 1, 2.5], ['iron_chestplate', 1, 1, 2], ['iron_sword', 1, 1, 2.5]],
	portal: [['gold_ingot', 2, 6, 12], ['gold_nugget', 2, 8, 12], ['flint_and_steel', 1, 1, 7], ['obsidian', 1, 4, 9], ['iron_ingot', 1, 4, 8],
		['golden_apple', 1, 1, 2], ['golden_sword', 1, 1, 3], ['golden_helmet', 1, 1, 3], ['gold_block', 1, 1, 2], ['carrot', 2, 5, 5], ['golden_carrot', 1, 2, 3]],
	mineshaft: [['coal', 4, 10, 10], ['gold_ingot', 1, 3, 6], ['iron_ingot', 1, 4, 8], ['redstone', 4, 9, 6], ['lapis', 3, 7, 5], ['diamond', 1, 2, 2],
		['bread', 1, 3, 10], ['iron_pickaxe', 1, 1, 2.5], ['seeds', 3, 8, 8], ['bone', 2, 5, 8], ['gunpowder', 1, 4, 6], ['string', 2, 5, 8],
		['name_tag', 1, 1, 2], ['book', 1, 2, 4], ['emerald', 1, 2, 3], ['apple', 1, 2, 6], ['torch', 4, 10, 8]],
	stronghold: [['emerald', 1, 3, 6], ['diamond', 1, 3, 4], ['iron_ingot', 2, 6, 9], ['gold_ingot', 2, 6, 7], ['redstone', 4, 9, 8], ['lapis', 2, 6, 6],
		['bread', 2, 6, 12], ['apple', 1, 4, 10], ['iron_sword', 1, 1, 3], ['iron_pickaxe', 1, 1, 3], ['iron_chestplate', 1, 1, 2.5],
		['golden_apple', 1, 1, 1.6], ['coal', 5, 12, 10], ['ender_pearl', 1, 2, 4], ['name_tag', 1, 1, 3], ['book', 1, 3, 6]],
	library: [['paper', 4, 12, 14], ['book', 1, 5, 14], ['bookshelf', 1, 2, 6], ['name_tag', 1, 1, 6], ['emerald', 1, 3, 5], ['golden_apple', 1, 1, 1.2], ['ink_sac', 2, 5, 6], ['sugar', 2, 6, 5]],
};
function rollLoot(rng, table, rolls) {
	const total = table.reduce((s, e) => s + e[3], 0);
	const out = [];
	for (let i = 0; i < rolls; i++) {
		let r = rng.next() * total;
		for (const e of table) {
			r -= e[3];
			if (r <= 0) { out.push({ id: e[0], count: e[1] + rng.int(e[2] - e[1] + 1) }); break; }
		}
	}
	return out;
}

/* ------------------------------------------------------------------ plan helpers */
function siteStart(type, cx, cz, level, biome) {
	return { type, cx, cz, level, biome, writes: [], mobs: [], spawns: [], found: false, rect: null };
}

/** Level ground for a footprint: every column ends with `top` at the plan's level,
    sealed six blocks down (so no cave can open under the floor) and open above. */
function levelGround(st, gen, r, top, base, clearTo) {
	st.rect = r;
	const L = st.level, W = st.writes;
	for (let x = r.x0; x <= r.x1; x++) for (let z = r.z0; z <= r.z1; z++) {
		const h = gen.heightAt(x, z);
		for (let y = Math.max(1, Math.min(h, L) - 6); y < L; y++) W.push([x, y, z, base]);
		W.push([x, L, z, top]);
		for (let y = L + 1; y <= Math.max(clearTo, h + 3); y++) W.push([x, y, z, 'air']);
	}
}

/* ------------------------------------------------------------------ desert pyramid */
function buildPyramid(gen, st, rng) {
	const cx = st.cx, cz = st.cz, L = st.level, R = 10, W = st.writes;
	levelGround(st, gen, { x0: cx - R - 2, x1: cx + R + 2, z0: cz - R - 2, z1: cz + R + 2 }, 'sand', 'sandstone', L + 2);
	// the stepped body is solid sandstone, banded with cut and chiseled blocks and a line of terracotta
	for (let k = 0; k <= R; k++) {
		const s = R - k, y = L + 1 + k;
		for (let dx = -s; dx <= s; dx++) for (let dz = -s; dz <= s; dz++) {
			const ax = Math.abs(dx), az = Math.abs(dz);
			let name = 'sandstone';
			if (ax === s && az === s) name = 'chiseled_sandstone';
			else if (k === 2) name = (ax === 0 || az === 0) ? 'blue_terracotta' : 'orange_terracotta';
			else if (k >= R - 1) name = k === R ? 'chiseled_sandstone' : 'cut_sandstone';
			else if (k % 2 === 1) name = 'cut_sandstone';
			else if (ax === 0 || az === 0) name = 'chiseled_sandstone';
			W.push([cx + dx, y, cz + dz, name]);
		}
	}
	// entrance on a random side: a doorway through the two lowest layers into an entry chamber
	const d = DIRS4[rng.int(4)], p = [d[1], d[0]];
	const at = (a, u) => [cx + d[0] * a + p[0] * u, cz + d[1] * a + p[1] * u];
	for (let a = R - 7; a <= R; a++) for (let u = -2; u <= 1; u++) {
		const [x, z] = at(a, u);
		for (const y of [L + 1, L + 2, L + 3]) if (a <= R - 3 || y <= L + 2) W.push([x, y, z, 'air']);
		if (a <= R - 2) W.push([x, L, z, 'cut_sandstone']);
	}
	// the treasure room, deep under the apex
	const RY = L - 8;
	for (let dx = -5; dx <= 5; dx++) for (let dz = -5; dz <= 5; dz++) {
		const ax = Math.abs(dx), az = Math.abs(dz), m = Math.max(ax, az);
		const pillar = ax >= 3 && az >= 3;
		const floor = m <= 2 ? 'blue_terracotta' : m === 3 ? 'orange_terracotta' : 'smooth_sandstone';
		W.push([cx + dx, RY, cz + dz, floor]);
		for (let y = RY + 1; y <= RY + 4; y++) W.push([cx + dx, y, cz + dz, m === 5 ? 'cut_sandstone' : pillar ? 'chiseled_sandstone' : 'air']);
		W.push([cx + dx, RY + 5, cz + dz, 'cut_sandstone']);
	}
	// the trap: two layers of nine TNT blocks in a stone pit, right under a pressure plate in the middle of the floor
	for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) {
		const inner = Math.abs(dx) <= 1 && Math.abs(dz) <= 1;
		W.push([cx + dx, RY - 1, cz + dz, inner ? 'tnt' : 'stone']);
		W.push([cx + dx, RY - 2, cz + dz, inner ? 'tnt' : 'stone']);
		W.push([cx + dx, RY - 3, cz + dz, 'stone']);
	}
	W.push([cx, RY + 1, cz, 'stone_pressure_plate']);
	// three chests against the far walls (the fourth wall is where the ladder shaft comes down)...
	for (const [dx, dz, f] of [[3, 0, 3], [-3, 0, 1], [0, 3, 2], [0, -3, 0]]) {
		if (d[0] * dx + d[1] * dz === 3) continue;   // ...on the entrance side
		W.push([cx + dx, RY + 1, cz + dz, 'chest', { facing: f }, 'chest', rollLoot(rng, LOOT.pyramid, 4 + rng.int(4))]);
	}
	// ...and a smaller one just inside the doorway, to lure the greedy further down
	const lure = at(6, 1);
	W.push([lure[0], L + 1, lure[1], 'chest', { facing: facingOf(-p[0], -p[1]) }, 'chest', rollLoot(rng, LOOT.pyramid, 2 + rng.int(2))]);
	// a lined shaft with ladders leads from the chamber floor down through the ceiling of the room
	for (let a = 2; a <= 5; a++) for (let u = -2; u <= 1; u++) {
		const [x, z] = at(a, u);
		for (let y = RY + 5; y <= L - 1; y++) W.push([x, y, z, 'sandstone']);
		if (u === -2 || u === 1) for (let y = RY + 1; y <= RY + 4; y++) W.push([x, y, z, 'sandstone']);   // pilasters carrying the ladders
	}
	for (const a of [3, 4]) for (const u of [-1, 0]) {
		const [x, z] = at(a, u);
		for (let y = RY + 1; y <= L - 1; y++) W.push([x, y, z, 'air']);
		W.push([x, L, z, 'air']);
		W.push([x, RY + 5, z, 'air']);
		// the ladder hugs the pilaster beside it: u = 0 has its wall at u = 1, u = -1 at u = -2
		const f = u === 0 ? facingOf(-p[0], -p[1]) : facingOf(p[0], p[1]);
		for (let y = RY + 1; y <= L - 1; y++) W.push([x, y, z, 'ladder', { facing: f }]);
	}
	st.entry = { x: at(R + 1, 0)[0] + 0.5, y: L + 1, z: at(R + 1, 0)[1] + 0.5 };
	return true;
}

/* ------------------------------------------------------------------ desert well */
function buildWell(gen, st, rng) {
	const cx = st.cx, cz = st.cz, L = st.level, W = st.writes;
	levelGround(st, gen, { x0: cx - 4, x1: cx + 4, z0: cz - 4, z1: cz + 4 }, 'sand', 'sandstone', L + 2);
	for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) {
		W.push([cx + dx, L, cz + dz, 'sandstone']);
		if (Math.abs(dx) <= 1 && Math.abs(dz) <= 1 && (dx !== 0 || dz !== 0)) W.push([cx + dx, L + 1, cz + dz, 'sandstone']);
		if (Math.abs(dx) === 1 && Math.abs(dz) === 1) W.push([cx + dx, L + 2, cz + dz, 'sandstone']);
		if (Math.abs(dx) <= 1 && Math.abs(dz) <= 1) W.push([cx + dx, L + 3, cz + dz, 'sandstone_slab', { half: 'bottom' }]);
	}
	for (let y = L - 2; y <= L; y++) W.push([cx, y, cz, 'water']);
	return true;
}

/* ------------------------------------------------------------------ igloo */
function buildIgloo(gen, st, rng) {
	const cx = st.cx, cz = st.cz, L = st.level, W = st.writes;
	levelGround(st, gen, { x0: cx - 7, x1: cx + 7, z0: cz - 7, z1: cz + 7 }, 'snow_grass', 'dirt', L + 2);
	const e = DIRS4[rng.int(4)], p = [e[1], e[0]];
	const at = (a, u, y, name, meta, tag, loot) => { W.push([cx + e[0] * a + p[0] * u, y, cz + e[1] * a + p[1] * u, name, meta, tag, loot]); };
	for (let a = -3; a <= 3; a++) for (let u = -3; u <= 3; u++) {
		const m = Math.max(Math.abs(a), Math.abs(u));
		at(a, u, L, 'snow_block');
		// two layers of 7x7 wall, then 5x5, 3x3 and the cap
		for (let y = L + 1; y <= L + 5; y++) if (m === (y <= L + 2 ? 3 : 3 - (y - L - 2))) at(a, u, y, 'snow_block');
		if (m <= 2) for (const y of [L + 1, L + 2]) at(a, u, y, 'air');
	}
	// the entrance tunnel: through the wall and two blocks beyond
	for (const a of [3, 4, 5]) {
		at(a, 0, L + 1, 'air'); at(a, 0, L + 2, 'air');
		if (a === 3) continue;
		for (const u of [-1, 1]) { at(a, u, L, 'snow_block'); at(a, u, L + 1, 'snow_block'); at(a, u, L + 2, 'snow_block'); }
		for (let u = -1; u <= 1; u++) at(a, u, L + 3, 'snow_block');
	}
	// a bed, a crafting table and a furnace, with a white carpet in the middle
	const f = facingOf(p[0], p[1]);
	at(-2, -1, L + 1, 'bed', { facing: f }); at(-2, 0, L + 1, 'bed_foot', { facing: f });
	at(-2, 1, L + 1, 'crafting_table');
	at(-2, 2, L + 1, 'furnace', { facing: facingOf(-p[0], -p[1]) }, 'furnace');
	at(2, -2, L + 1, 'torch');
	for (let a = -1; a <= 1; a++) for (let u = -1; u <= 1; u++) at(a, u, L + 1, 'white_carpet');
	// half of all igloos hide a basement under the carpet: a ladder down to a small laboratory
	// and a cell where a villager is held behind iron bars
	if (rng.chance(0.5)) {
		at(0, 0, L, 'trapdoor', { facing: 0, open: false });
		for (let a = -3; a <= 3; a++) for (let u = -5; u <= 5; u++) {
			const edge = a === -3 || a === 3 || u === -5 || u === 5;
			at(a, u, L - 6, edge ? 'cobble' : 'planks');
			for (let y = L - 5; y <= L - 3; y++) at(a, u, y, edge ? 'cobble' : 'air');
			at(a, u, L - 2, 'planks');
		}
		for (let a = -2; a <= 2; a++) for (let y = L - 5; y <= L - 3; y++) at(a, 2, y, y > L - 5 && Math.abs(a) <= 1 ? 'iron_bars' : 'cobble');
		at(-2, -4, L - 5, 'furnace', { facing: facingOf(e[0], e[1]) }, 'furnace');
		at(-2, -3, L - 5, 'crafting_table');
		at(-2, -1, L - 5, 'chest', { facing: facingOf(e[0], e[1]) }, 'chest', rollLoot(rng, LOOT.igloo, 3 + rng.int(2)));
		at(-1, -3, L - 5, 'torch');
		at(2, 4, L - 5, 'torch');
		// the shaft, lined with cobblestone so it never opens into a cave
		for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) for (let y = L - 3; y <= L - 1; y++) W.push([cx + dx, y, cz + dz, 'cobble']);
		for (let y = L - 5; y <= L - 1; y++) { W.push([cx - 1, y, cz, 'cobble']); W.push([cx, y, cz, 'ladder', { facing: 1 }]); }
		st.basement = true;
		st.mobs.push({ type: 'villager', x: cx + p[0] * 3.5, y: L - 5 + 0.05, z: cz + p[1] * 3.5, opts: { profession: 'librarian' }, role: 'captive' });
	}
	st.entry = { x: cx + e[0] * 6.5, y: L + 1, z: cz + e[1] * 6.5 };
	return true;
}

/* ------------------------------------------------------------------ ruined portal */
function buildPortal(gen, st, rng) {
	const cx = st.cx, cz = st.cz, L = st.level, W = st.writes;
	const sandy = st.biome === 'desert' || st.biome === 'beach';
	const top = sandy ? 'sand' : st.biome === 'snowy' ? 'snow_grass' : st.biome === 'mountains' ? 'stone' : 'grass';
	levelGround(st, gen, { x0: cx - 7, x1: cx + 7, z0: cz - 7, z1: cz + 7 }, top, sandy ? 'sandstone' : 'stone', L + 7);
	const rot = rng.int(2), B = L - rng.int(3);   // some ruins have sunk into the ground
	const at = (a, u, y, name, meta, tag, loot) => { W.push([rot ? cx + u : cx + a, y, rot ? cz + a : cz + u, name, meta, tag, loot]); };
	// scorched netherrack ground, with seams of magma and a pool of lava
	for (let a = -5; a <= 5; a++) for (let u = -5; u <= 5; u++) {
		if ((a * a) / 30 + (u * u) / 20 > 1) continue;
		for (let y = B + 1; y <= L + 6; y++) at(a, u, y, 'air');
		at(a, u, B, rng.chance(0.13) ? 'magma_block' : 'netherrack');
	}
	// the frame: corners gone, some blocks missing, some weeping
	for (let u = -1; u <= 2; u++) for (let y = B + 1; y <= B + 5; y++) {
		const corner = (y === B + 1 || y === B + 5) && (u === -1 || u === 2);
		const side = y === B + 1 || y === B + 5 || u === -1 || u === 2;
		if (corner || !side) continue;
		const r = rng.next();
		at(0, u, y, r < 0.2 ? 'air' : r < 0.42 ? 'crying_obsidian' : 'obsidian');
		if (y === B + 1) at(0, u, B, 'obsidian');
	}
	for (const u of [0, 1]) for (const a of [2, 3]) at(a, u, B, 'lava');
	at(-3, -2, B + 1, 'gold_block');
	if (rng.chance(0.5)) at(-3, 3, B + 1, 'gold_block');
	at(-2, 3, B + 1, 'chest', { facing: rot ? 2 : 3 }, 'chest', rollLoot(rng, LOOT.portal, 4 + rng.int(4)));
	// rubble and old cobwebs
	for (let i = 0; i < 9; i++) {
		const a = -5 + rng.int(11), u = -5 + rng.int(11);
		if ((a * a) / 30 + (u * u) / 20 > 1 || (a === 0 && u >= -2 && u <= 3) || (a >= 2 && a <= 3 && u <= 1)) continue;
		at(a, u, B + 1, rng.pick(['netherrack', 'netherrack', 'netherrack', 'magma_block', 'obsidian', 'crying_obsidian']));
	}
	at(1, -2, B + 2, 'cobweb'); at(1, 3, B + 3, 'cobweb'); at(-1, -2, B + 1, 'cobweb');
	st.entry = { x: rot ? cx - 5.5 : cx, y: B + 1, z: rot ? cz : cz - 5.5 };
	return true;
}

/* ------------------------------------------------------------------ pillager outpost */
function buildOutpost(gen, st, rng) {
	const cx = st.cx, cz = st.cz, L = st.level, W = st.writes;
	const sandy = st.biome === 'desert';
	levelGround(st, gen, { x0: cx - 8, x1: cx + 8, z0: cz - 8, z1: cz + 8 }, sandy ? 'sand' : st.biome === 'snowy' ? 'snow_grass' : 'grass', sandy ? 'sandstone' : 'cobble', L + 2);
	const at = (a, u, y, name, meta, tag, loot) => { W.push([cx + a, y, cz + u, name, meta, tag, loot]); };
	const H = 9;   // top deck at L + H
	// the watchtower: two storeys of planks between log corners, and an open deck on top
	for (let a = -3; a <= 3; a++) for (let u = -3; u <= 3; u++) {
		const m = Math.max(Math.abs(a), Math.abs(u)), corner = m === 3 && Math.abs(a) === 3;
		at(a, u, L, 'planks');
		for (let y = L + H; y <= L + H + 1; y++) if (y === L + H || (m === 3 && !corner)) at(a, u, y, y === L + H ? 'planks' : 'fence');
		if (corner) { for (let y = L + 1; y <= L + H + 1; y++) at(a, u, y, 'log_oak'); continue; }
		if (m === 3) {
			for (let y = L + 1; y <= L + H - 1; y++) {
				const window = y === L + 3 || y === L + 7;
				at(a, u, y, window && Math.abs(a) + Math.abs(u) === 4 ? 'air' : 'planks');
			}
		} else {
			for (let y = L + 1; y <= L + H - 1; y++) at(a, u, y, y === L + 5 ? 'planks' : 'air');
		}
	}
	// one ladder climbs from the ground floor through both ceilings to the deck
	for (let y = L + 1; y <= L + H; y++) at(-2, 0, y, 'ladder', { facing: 1 });
	// door on the south face
	at(0, 3, L + 1, 'door', { facing: 0, open: false }); at(0, 3, L + 2, 'door_top', { facing: 0, open: false });
	// ground floor and first floor
	at(-2, -2, L + 1, 'chest', { facing: 0 }, 'chest', rollLoot(rng, LOOT.outpost, 3 + rng.int(3)));
	at(-2, 2, L + 1, 'crafting_table');
	at(2, -2, L + 1, 'torch');
	at(2, 2, L + 6, 'chest', { facing: 2 }, 'chest', rollLoot(rng, LOOT.outpost, 4 + rng.int(3)));
	at(-2, 2, L + 6, 'torch');
	// the lookout's chest sits on the deck, with torches at the corners
	at(0, 0, L + H + 1, 'chest', { facing: 2 }, 'chest', rollLoot(rng, LOOT.outpost, 5 + rng.int(3)));
	for (const [a, u] of [[2, -2], [2, 2], [-2, -2]]) at(a, u, L + H + 1, 'torch');
	// a white canopy: four posts and a woollen roof, with a workbench and supplies underneath
	for (const [a, u] of [[4, -8], [8, -8], [4, -4], [8, -4]]) for (let y = L + 1; y <= L + 3; y++) at(a, u, y, 'fence');
	for (let a = 4; a <= 8; a++) for (let u = -8; u <= -4; u++) at(a, u, L + 4, 'wool_white');
	at(5, -7, L + 1, 'crafting_table');
	at(7, -7, L + 1, 'chest', { facing: 0 }, 'chest', rollLoot(rng, LOOT.outpost, 3 + rng.int(3)));
	at(6, -5, L + 1, 'torch');
	// two cages on fence legs: iron bars all round, one still holding a captive
	const cage = (ca, cu, broken) => {
		for (let a = -1; a <= 1; a++) for (let u = -1; u <= 1; u++) {
			const edge = Math.abs(a) === 1 && Math.abs(u) === 1;
			if (edge) at(ca + a, cu + u, L + 1, 'fence');
			at(ca + a, cu + u, L + 2, 'planks');
			for (let y = L + 3; y <= L + 5; y++) {
				if (y < L + 5 && a === 0 && u === 0) continue;
				if (broken && a === 1 && u === 0 && y <= L + 4) continue;
				at(ca + a, cu + u, y, 'iron_bars');
			}
		}
	};
	cage(-6, 5, false); cage(6, 5, true);
	// the middle of cage(-6, 5): cell cx - 6, so its centre is cx - 5.5 (cx - 6.5 was the cell west of
	// it, inside the bars - the captive only ever got out because bodies could slip through blocks)
	st.mobs.push({ type: 'villager', x: cx - 5.5, y: L + 3 + 0.05, z: cz + 5.5, opts: { profession: 'farmer' }, role: 'captive' });
	for (const [a, u] of [[5, 2], [-5, 0], [0, 7], [2, -6], [-7, -2], [6, 8], [-2, 8]]) st.spawns.push({ x: cx + a + 0.5, y: L + 1.05, z: cz + u + 0.5 });
	st.guardians = { type: 'pillager', target: 4 + rng.int(3), radius: 30 };
	st.entry = { x: cx + 0.5, y: L + 1, z: cz + 7.5 };
	return true;
}

/* ------------------------------------------------------------------ surface plans */
const SURFACE_POOL = {
	desert: [['desert_pyramid', 5], ['desert_well', 2], ['pillager_outpost', 2], ['ruined_portal', 2]],
	plains: [['pillager_outpost', 4], ['ruined_portal', 3]],
	snowy: [['igloo', 4], ['pillager_outpost', 2], ['ruined_portal', 2]],
	forest: [['pillager_outpost', 2], ['ruined_portal', 3]],
	mountains: [['ruined_portal', 1]],
	beach: [['ruined_portal', 1]],
};
const SITE = {
	desert_pyramid: { r: 10, slope: 9 },
	desert_well: { r: 3, slope: 3 },
	igloo: { r: 4, slope: 6 },
	pillager_outpost: { r: 9, slope: 11 },
	ruined_portal: { r: 6, slope: 12, minH: SEA },
};
const BUILDERS = { desert_pyramid: buildPyramid, desert_well: buildWell, igloo: buildIgloo, pillager_outpost: buildOutpost, ruined_portal: buildPortal };

function planSurface(gen, rx, rz) {
	if (!Number.isFinite(rx) || !Number.isFinite(rz)) return null;
	const rng = siteRng(gen, rx, rz, 517);
	if (!rng.chance(0.6)) return null;
	for (let attempt = 0; attempt < 3; attempt++) {
		const cx = rx * SURFACE_REGION + 20 + rng.int(56), cz = rz * SURFACE_REGION + 20 + rng.int(56);
		const biome = gen.biomeAt(cx, cz);
		const pool = SURFACE_POOL[biome];
		if (!pool) continue;
		// never on top of a village
		if (gen.villagesNear(cx, cz, 30 + 24).length) continue;
		let type = null, acc = 0;
		const total = pool.reduce((s, e) => s + e[1], 0), pick = rng.next() * total;
		for (const [t, w] of pool) { acc += w; if (pick < acc) { type = t; break; } }
		const S = SITE[type];
		let minH = 999, maxH = -1, sum = 0, n = 0, wet = false;
		for (let dx = -S.r; dx <= S.r; dx += 3) for (let dz = -S.r; dz <= S.r; dz += 3) {
			const h = gen.heightAt(cx + dx, cz + dz);
			if (gen.biomeAt(cx + dx, cz + dz) === 'ocean') wet = true;
			minH = Math.min(minH, h); maxH = Math.max(maxH, h); sum += h; n++;
		}
		if (wet || minH <= (S.minH || SEA + 1) || maxH - minH > S.slope) continue;
		const st = siteStart(type, cx, cz, Math.round(sum / n + 0.35), biome);
		st.rx = rx; st.rz = rz;
		if (BUILDERS[type](gen, st, rng)) return st;
	}
	return null;
}

/* ------------------------------------------------------------------ mineshaft */
function planMineshaft(gen, rx, rz) {
	if (!Number.isFinite(rx) || !Number.isFinite(rz)) return null;
	const rng = siteRng(gen, rx, rz, 631);
	if (!rng.chance(0.55)) return null;
	const size = MINESHAFT_REGION;
	const mx = rx * size + 40 + rng.int(size - 80), mz = rz * size + 40 + rng.int(size - 80);
	const y = 11 + rng.int(12);   // floor level of every corridor: y 11-22, down into the deepslate
	const alongX = rng.chance(0.5), spacing = 11 + rng.int(4);
	const ms = { type: 'mineshaft', rx, rz, cx: mx, cz: mz, y, lines: [], spawner: null, found: false };
	// keep each corridor where the ground above it is thick enough to stay underground
	const clip = (line) => {
		const len = line.to - line.from;
		let bestS = 0, bestLen = 0, runStart = null;
		const end = (s) => {
			if (runStart === null) return;
			const l = s - runStart;
			if (l > bestLen) { bestLen = l; bestS = runStart; }
			runStart = null;
		};
		for (let s = 0; s <= len; s += 3) {
			const x = line.axis === 'x' ? line.from + s : line.at, z = line.axis === 'x' ? line.at : line.from + s;
			// seven blocks of ground above a corridor leaves four solid blocks over its ceiling
			if (gen.heightAt(x, z) >= y + 7 && gen.biomeAt(x, z) !== 'ocean') runStart = runStart === null ? s : runStart;
			else end(s);
		}
		end(len);
		if (bestLen < 12) return false;
		line.from += bestS; line.to = line.from + bestLen;
		return true;
	};
	for (let k = -2; k <= 2; k++) {
		if (!rng.chance(0.75)) continue;
		const len = 30 + rng.int(50), start = (alongX ? mx : mz) - (len >> 1);
		const line = { axis: alongX ? 'x' : 'z', at: (alongX ? mz : mx) + k * spacing, from: start, to: start + len };
		if (clip(line)) ms.lines.push(line);
	}
	const mains = ms.lines.slice();
	// cross corridors join neighbouring main corridors
	for (let j = -2; j <= 2; j++) {
		if (!rng.chance(0.55) || mains.length < 2) continue;
		const at = (alongX ? mx : mz) + j * 16;
		const from = (alongX ? mz : mx) - 2 * spacing - 6;
		const line = { axis: alongX ? 'z' : 'x', at, from, to: from + 4 * spacing + 12 };
		if (clip(line)) ms.lines.push(line);
	}
	if (ms.lines.length === 0) return null;
	// the spider's nest: where two corridors meet, or the middle of the longest one
	const cross = ms.lines.find(l => l.axis !== ms.lines[0].axis);
	if (cross) {
		const main = ms.lines.find(l => l.axis !== cross.axis && cross.from <= l.at && cross.to >= l.at);
		if (main) ms.spawner = { x: cross.at, z: main.at };
	}
	if (!ms.spawner) {
		const l = ms.lines.slice().sort((a, b) => (b.to - b.from) - (a.to - a.from))[0];
		ms.spawner = { x: l.axis === 'x' ? (l.from + l.to >> 1) : l.at, z: l.axis === 'x' ? l.at : (l.from + l.to >> 1) };
	}
	// a few chests are certain in every mineshaft: the diggers left in a hurry
	ms.chests = [];
	for (let i = 0, n = 2 + rng.int(3); i < n && ms.lines.length; i++) {
		const l = ms.lines[rng.int(ms.lines.length)];
		if (l.to - l.from < 12) continue;
		const s = l.from + 6 + rng.int(l.to - l.from - 11), c = rng.chance(0.5) ? -1 : 1;
		const x = l.axis === 'x' ? s : l.at + c, z = l.axis === 'x' ? l.at + c : s;
		if (Math.hypot(x - ms.spawner.x, z - ms.spawner.z) < 6) continue;
		ms.chests.push({ x, z, facing: facingOf(l.axis === 'x' ? 0 : -c, l.axis === 'x' ? -c : 0) });
	}
	return ms;
}

function applyMineshaft(gen, world, cx, cz, blocks, ms) {
	const ox = cx * CHUNK, oz = cz * CHUNK, y = ms.y;
	const inside = (x, z) => x >= ox && x < ox + CHUNK && z >= oz && z < oz + CHUNK;
	const set = (x, yy, z, name) => {
		if (!inside(x, z) || yy < 1 || yy >= WORLD_H - 1) return false;
		blocks[(yy * CHUNK + (z & 15)) * CHUNK + (x & 15)] = blkId(name);
		return true;
	};
	const solidAt = (x, yy, z) => inside(x, z) && SOLID[blocks[(yy * CHUNK + (z & 15)) * CHUNK + (x & 15)]] === 1;
	for (const line of ms.lines) {
		if (line.axis === 'x' ? (line.at + 2 < oz || line.at - 2 > oz + 15) : (line.at + 2 < ox || line.at - 2 > ox + 15)) continue;
		const a0 = Math.max(line.from, line.axis === 'x' ? ox : oz), a1 = Math.min(line.to, line.axis === 'x' ? ox + 15 : oz + 15);
		for (let s = a0; s <= a1; s++) for (let c = -2; c <= 2; c++) {
			const x = line.axis === 'x' ? s : line.at + c, z = line.axis === 'x' ? line.at + c : s;
			// posts stand in the wall beside the walkway, with a beam over it every fifth block
			if (c === 2 || c === -2) {
				if (mod(s, 5) === 0) { set(x, y + 1, z, 'fence'); set(x, y + 2, z, 'fence'); set(x, y + 3, z, 'planks'); }
				continue;
			}
			const r = hash3i(x, y, z, gen.seed ^ 0x51a7);
			const support = mod(s, 5) === 0;
			for (let dy = 1; dy <= 3; dy++) set(x, y + dy, z, support && dy === 3 ? 'planks' : 'air');
			if (support) set(x, y, z, 'planks');
			else if (!solidAt(x, y, z)) set(x, y, z, 'planks');   // a cave under the floor gets planked over
			else if (c !== 0 && r < 0.05) set(x, y, z, 'dirt');
			if (support || c === 0) continue;
			// torches, cobwebs and the odd chest left behind along the walls
			if (r > 0.965) set(x, y + 1, z, 'torch');
			else if (r > 0.925) set(x, y + (r > 0.945 ? 2 : 1), z, 'cobweb');
			else if (mod(s, 7) === 3 && r > 0.3 && r < 0.64) {
				const f = facingOf(line.axis === 'x' ? 0 : -c, line.axis === 'x' ? -c : 0);
				if (set(x, y + 1, z, 'chest')) {
					world.meta.set(bkey(x, y + 1, z), { facing: f });
					world.setChestLoot(x, y + 1, z, rollLoot(new RNG(Math.floor(r * 2147483647)), LOOT.mineshaft, 3 + (Math.floor(r * 100) % 3)));
				}
			}
		}
	}
	// the chests every mineshaft is promised
	for (const c of ms.chests) {
		if (set(c.x, y + 1, c.z, 'chest')) {
			world.meta.set(bkey(c.x, y + 1, c.z), { facing: c.facing });
			world.setChestLoot(c.x, y + 1, c.z, rollLoot(new RNG(Math.floor(hash3i(c.x, y, c.z, gen.seed ^ 0x33ee) * 2147483647)), LOOT.mineshaft, 3 + (c.x & 1) + (c.z & 1)));
		}
	}
	const sp = ms.spawner;
	if (!sp) return;
	for (let dx = -3; dx <= 3; dx++) for (let dz = -3; dz <= 3; dz++) {
		const x = sp.x + dx, z = sp.z + dz;
		if (!solidAt(x, y, z)) set(x, y, z, 'dirt');
		for (let dy = 1; dy <= 4; dy++) {
			if (Math.abs(dx) <= 1 && Math.abs(dz) <= 1 && dy === 1) { set(x, y + 1, z, 'air'); continue; }
			if (dy === 4) { if (!solidAt(x, y + 4, z)) set(x, y + 4, z, 'planks'); continue; }
			set(x, y + dy, z, hash3i(x, y + dy, z, gen.seed ^ 0xc0bb) < 0.42 ? 'cobweb' : 'air');
		}
	}
	if (set(sp.x, y + 1, sp.z, 'spawner')) world.setSpawner(sp.x, y + 1, sp.z, 'cave_spider');
}

/* ------------------------------------------------------------------ stronghold */
function mkPiece(kind, ox, oz, dx, dz, w, d, h) {
	const px = dz, pz = -dx, half = (w - 1) / 2;
	const wx = (a, b) => ox + dx * b + px * a, wz = (a, b) => oz + dz * b + pz * a;
	const xs = [-half, half].map(a => [wx(a, 0), wx(a, d - 1)]).flat(), zs = [-half, half].map(a => [wz(a, 0), wz(a, d - 1)]).flat();
	return { kind, ox, oz, dx, dz, px, pz, w, d, h, half, wx, wz,
		doors: [{ a: 0, b: 0, side: 'near' }],
		bx0: Math.min(...xs), bx1: Math.max(...xs), bz0: Math.min(...zs), bz1: Math.max(...zs) };
}
const isDoor = (pc, a, b) => pc.doors.some(dr => {
	if (dr.side === 'near' || dr.side === 'far') return b === (dr.side === 'near' ? 0 : pc.d - 1) && Math.abs(a - dr.a) <= 1;
	return Math.abs(a) === pc.half && Math.sign(a) === (dr.side === 'right' ? 1 : -1) && Math.abs(b - dr.b) <= 1;
});
/** The cell just outside a door, and the direction a piece attached there would run. */
function doorOut(pc, door) {
	if (door.side === 'near') return [pc.ox - pc.dx, pc.oz - pc.dz, -pc.dx, -pc.dz];
	if (door.side === 'far') return [pc.wx(0, pc.d), pc.wz(0, pc.d), pc.dx, pc.dz];
	const s = door.side === 'right' ? 1 : -1;
	return [pc.wx(pc.half * s, door.b) + pc.px * s, pc.wz(pc.half * s, door.b) + pc.pz * s, pc.px * s, pc.pz * s];
}

function planStronghold(gen, rx, rz) {
	if (!Number.isFinite(rx) || !Number.isFinite(rz)) return null;
	const rng = siteRng(gen, rx, rz, 733);
	if (!rng.chance(0.9)) return null;
	const size = STRONGHOLD_REGION;
	const cx = rx * size + 70 + rng.int(size - 140), cz = rz * size + 70 + rng.int(size - 140);
	const y = 11 + rng.int(10);   // one floor level for the whole stronghold
	const st = { type: 'stronghold', rx, rz, cx, cz, y, pieces: [], writes: [], portal: null, library: null, found: false };
	const used = new Set();
	const fits = (pc) => {
		for (let b = 0; b < pc.d; b++) for (let a = -pc.half; a <= pc.half; a++) {
			const x = pc.wx(a, b), z = pc.wz(a, b);
			if (Math.abs(x - cx) > 68 || Math.abs(z - cz) > 68 || used.has(x + ',' + z)) return false;
		}
		return true;
	};
	const place = (pc) => {
		st.pieces.push(pc);
		for (let b = 0; b < pc.d; b++) for (let a = -pc.half; a <= pc.half; a++) used.add(pc.wx(a, b) + ',' + pc.wz(a, b));
	};
	const chestAt = (pc, a, b, dy, table, rolls) => {
		st.writes.push([pc.wx(a, b), y + dy, pc.wz(a, b), 'chest', { facing: facingOf(-pc.dx, -pc.dz) }, 'chest', rollLoot(rng, table, rolls)]);
	};
	// the entrance hall: one exit on every side
	const start = mkPiece('start', cx, cz - 3, 0, 1, 7, 7, 5);
	start.doors = [{ a: 0, b: 0, side: 'near' }, { a: 0, b: 6, side: 'far' }, { a: -3, b: 3, side: 'left' }, { a: 3, b: 3, side: 'right' }];
	place(start);
	const frontier = start.doors.map(dr => { const [x, z, dx, dz] = doorOut(start, dr); return [x, z, dx, dz, 1]; });
	// then a maze grows outward from every open doorway
	for (let guard = 0; frontier.length && st.pieces.length < 64 && guard < 500; guard++) {
		const [x, z, dx, dz, depth] = frontier.splice(rng.int(frontier.length), 1)[0];
		if (depth > 9) continue;
		const roll = rng.next();
		let pc;
		if (!st.portal && depth >= 3 && roll < 0.3) pc = mkPiece('portal', x, z, dx, dz, 13, 13, 7);
		else if (!st.library && depth >= 2 && roll < 0.45) pc = mkPiece('library', x, z, dx, dz, 11, 9, 8);
		else if (roll < 0.72) pc = mkPiece('corridor', x, z, dx, dz, 5, 4 + rng.int(6), 4);
		else if (roll < 0.9) pc = mkPiece(rng.pick(['empty', 'storage', 'fountain', 'empty']), x, z, dx, dz, 5 + 2 * rng.int(3), 5 + 2 * rng.int(3), 4 + rng.int(2));
		else pc = mkPiece('dead', x, z, dx, dz, 5, 5, 4);
		if (!fits(pc)) continue;
		const half = (pc.w - 1) / 2, mid = (pc.d - 1) >> 1;
		if (pc.kind === 'portal') st.portal = { x: pc.wx(0, 6), z: pc.wz(0, 6), y: y + 1, pc };
		else if (pc.kind === 'library') st.library = pc;
		else if (pc.kind === 'corridor') pc.doors.push({ a: 0, b: pc.d - 1, side: 'far' });
		else if (pc.kind !== 'dead') {
			if (rng.chance(0.55)) pc.doors.push({ a: 0, b: pc.d - 1, side: 'far' });
			if (rng.chance(0.6)) pc.doors.push({ a: -half, b: mid, side: 'left' });
			if (rng.chance(0.6)) pc.doors.push({ a: half, b: mid, side: 'right' });
			if (pc.kind === 'storage') {
				const farDoor = pc.doors.some(dr => dr.side === 'far');
				for (let a = -half + 2; a <= half - 2; a += 3) if (!(farDoor && Math.abs(a) <= 1)) chestAt(pc, a, pc.d - 2, 1, LOOT.stronghold, 3 + rng.int(4));
			} else if (pc.kind === 'fountain') {
				st.writes.push([pc.wx(0, mid), y, pc.wz(0, mid), 'water']);
			}
		}
		place(pc);
		for (const dr of pc.doors) if (dr.side !== 'near') { const [nx, nz, ndx, ndz] = doorOut(pc, dr); frontier.push([nx, nz, ndx, ndz, depth + 1]); }
	}
	if (st.pieces.length < 4) return null;
	if (st.library) {
		const pc = st.library;
		st.writes.push([pc.wx(1, 6), y + 5, pc.wz(1, 6), 'chest', { facing: facingOf(-pc.dx, -pc.dz) }, 'chest', rollLoot(rng, LOOT.library, 5 + rng.int(3))]);
		st.writes.push([pc.wx(-2, 6), y + 5, pc.wz(-2, 6), 'chest', { facing: facingOf(-pc.dx, -pc.dz) }, 'chest', rollLoot(rng, LOOT.library, 4 + rng.int(3))]);
	}
	return st;
}

function applyStronghold(gen, world, cx, cz, blocks, st) {
	const ox = cx * CHUNK, oz = cz * CHUNK, y0 = st.y;
	const inside = (x, z) => x >= ox && x < ox + CHUNK && z >= oz && z < oz + CHUNK;
	const set = (x, yy, z, name) => {
		if (!inside(x, z) || yy < 1 || yy >= WORLD_H - 1) return;
		blocks[(yy * CHUNK + (z & 15)) * CHUNK + (x & 15)] = blkId(name);
	};
	// weathered stone bricks, with a share of cracked, mossy and plain cobble
	const wall = (x, yy, z) => {
		const r = hash3i(x, yy, z, gen.seed ^ 0x57a1);
		return r < 0.1 ? 'cracked_stone_bricks' : r < 0.16 ? 'mossy_stone_bricks' : r < 0.2 ? 'cobble' : 'stone_bricks';
	};
	for (const pc of st.pieces) {
		if (pc.bx1 < ox || pc.bx0 > ox + 15 || pc.bz1 < oz || pc.bz0 > oz + 15) continue;
		for (let x = Math.max(pc.bx0, ox); x <= Math.min(pc.bx1, ox + 15); x++) for (let z = Math.max(pc.bz0, oz); z <= Math.min(pc.bz1, oz + 15); z++) {
			const b = (x - pc.ox) * pc.dx + (z - pc.oz) * pc.dz, a = (x - pc.ox) * pc.px + (z - pc.oz) * pc.pz;
			if (b < 0 || b > pc.d - 1 || Math.abs(a) > pc.half) continue;
			const edge = b === 0 || b === pc.d - 1 || Math.abs(a) === pc.half;
			set(x, y0 + pc.h, z, wall(x, y0 + pc.h, z));
			if (pc.kind !== 'portal') set(x, y0, z, wall(x, y0, z));
			for (let dy = 1; dy < pc.h; dy++) {
				if (!edge) { set(x, y0 + dy, z, 'air'); continue; }
				set(x, y0 + dy, z, dy <= 3 && isDoor(pc, a, b) ? 'air' : wall(x, y0 + dy, z));
			}
			// torches on the floor along the walls, at loose intervals
			if (!edge && pc.kind !== 'portal' && pc.kind !== 'library' && (Math.abs(a) === pc.half - 1 || b === 1 || b === pc.d - 2) && mod(x * 3 + z, 11) === 0) set(x, y0 + 1, z, 'torch');
		}
		decoratePiece(gen, world, pc, y0, inside, set);
	}
	Structures.applyWrites(world, cx, cz, blocks, st.writes);
}

/** The rooms that are more than four walls: the portal room and the library. */
function decoratePiece(gen, world, pc, y0, inside, set) {
	if (pc.kind === 'portal') {
		// a stone path leads in to a 5x5 platform in a lake of lava; the twelve frame
		// blocks of the end portal stand round its centre, under iron-barred windows
		for (let a = -5; a <= 5; a++) for (let b = 1; b <= 11; b++) {
			const x = pc.wx(a, b), z = pc.wz(a, b);
			if (!inside(x, z)) continue;
			const m = Math.max(Math.abs(a), Math.abs(b - 6));
			const platform = m <= 2, path = Math.abs(a) <= 1 && b <= 3;
			set(x, y0, z, platform || path ? 'stone_bricks' : 'lava');
			if (Math.abs(a) === 5 && (b === 1 || b === 11)) { for (let dy = 1; dy <= 6; dy++) set(x, y0 + dy, z, 'stone_bricks'); continue; }
			// the twelve frame blocks stand round the edge of the platform, corners left free
			if (m === 2 && !(Math.abs(a) === 2 && Math.abs(b - 6) === 2)) { set(x, y0 + 1, z, 'end_portal_frame'); continue; }
			if (platform && m === 2 && Math.abs(a) === 2 && Math.abs(b - 6) === 2) set(x, y0 + 1, z, 'torch');
		}
		for (const s of [-1, 1]) for (const b of [4, 5, 7, 8]) for (const dy of [3, 4]) {
			const x = pc.wx(6 * s, b), z = pc.wz(6 * s, b);
			if (inside(x, z)) set(x, y0 + dy, z, 'iron_bars');
		}
		return;
	}
	if (pc.kind === 'library') {
		// two storeys of bookshelves with a railed wooden balcony, reached by a ladder
		for (let a = -4; a <= 4; a++) for (let b = 1; b <= 7; b++) {
			const x = pc.wx(a, b), z = pc.wz(a, b);
			if (!inside(x, z)) continue;
			if ((b === 3 || b === 5) && a !== 0) { set(x, y0 + 1, z, 'bookshelf'); set(x, y0 + 2, z, 'bookshelf'); }
			const balcony = b >= 5 || a === -4;
			if (balcony && !(a === -4 && b === 1)) set(x, y0 + 4, z, 'planks');
			if (b === 5 || (a === -3 && b <= 4)) set(x, y0 + 5, z, 'fence');
			if (b === 7 || (Math.abs(a) === 4 && b >= 5)) { set(x, y0 + 5, z, 'bookshelf'); set(x, y0 + 6, z, 'bookshelf'); }
		}
		const lx = pc.wx(-4, 1), lz = pc.wz(-4, 1);   // the ladder hangs on the entrance wall
		for (let dy = 1; dy <= 4; dy++) {
			set(lx, y0 + dy, lz, 'ladder');
			if (inside(lx, lz)) world.meta.set(bkey(lx, y0 + dy, lz), { facing: facingOf(pc.dx, pc.dz) });
		}
		set(pc.wx(1, 1), y0 + 1, pc.wz(1, 1), 'torch');
		set(pc.wx(-1, 6), y0 + 5, pc.wz(-1, 6), 'torch');
	}
}

/* ------------------------------------------------------------------ module */
const Structures = {
	/** Write the part of a plan's block list inside this chunk. Later writes win, and
	    only the surviving block leaves meta, a container or a plate behind. */
	applyWrites(world, cx, cz, blocks, writes) {
		const ox = cx * CHUNK, oz = cz * CHUNK;
		const final = new Map();
		for (const w of writes) {
			const [x, y, z] = w;
			if (x < ox || x >= ox + CHUNK || z < oz || z >= oz + CHUNK || y < 0 || y >= WORLD_H) continue;
			final.set((y * CHUNK + (z & 15)) * CHUNK + (x & 15), w);
		}
		for (const [idx, [x, y, z, name, meta, tag, loot]] of final) {
			const id = blkId(name);
			blocks[idx] = id;
			const key = bkey(x, y, z);
			if (meta) world.meta.set(key, { ...meta });
			// containers get their contents once per generation, unless the player already changed that block
			if (tag && !world.edits.has(key)) {
				if (tag === 'chest') world.setChestLoot(x, y, z, loot);
				else if (tag === 'furnace' && !world.entities.has(key)) world.entities.set(key, world.makeEntity(B.list[id], x, y, z));
			}
			if (B.list[id].plate) world.addPlate(x, y, z);
		}
	},

	applySurface(gen, world, cx, cz, blocks) {
		const st = gen.getSurface(Math.floor(cx * CHUNK / SURFACE_REGION), Math.floor(cz * CHUNK / SURFACE_REGION));
		if (st) this.applyWrites(world, cx, cz, blocks, st.writes);
	},

	applyUnderground(gen, world, cx, cz, blocks) {
		const x = cx * CHUNK, z = cz * CHUNK;
		const ms = gen.getMineshaft(Math.floor(x / MINESHAFT_REGION), Math.floor(z / MINESHAFT_REGION));
		if (ms) applyMineshaft(gen, world, cx, cz, blocks, ms);
		const sh = gen.getStronghold(Math.floor(x / STRONGHOLD_REGION), Math.floor(z / STRONGHOLD_REGION));
		if (sh) applyStronghold(gen, world, cx, cz, blocks, sh);
	},

	/** True when (x, z) belongs to a surface structure, so trees and plants must stay off it. */
	blocked(gen, x, z, tree) {
		const st = gen.getSurface(Math.floor(x / SURFACE_REGION), Math.floor(z / SURFACE_REGION));
		if (!st || !st.rect) return false;
		const pad = tree ? 3 : 0, r = st.rect;
		return x >= r.x0 - pad && x <= r.x1 + pad && z >= r.z0 - pad && z <= r.z1 + pad;
	},

	/** Structures whose footprint the player has entered (for the discovery toast). */
	discoverNear(gen, px, py, pz) {
		const out = [];
		for (const st of gen.structuresNear(px, pz, 40)) {
			if (st.found) continue;
			let here = false;
			if (st.type === 'mineshaft') {
				if (Math.abs(py - st.y) > 7) continue;
				for (const l of st.lines) {
					if (l.axis === 'x' ? (Math.abs(pz - l.at) <= 4 && px >= l.from - 4 && px <= l.to + 4) : (Math.abs(px - l.at) <= 4 && pz >= l.from - 4 && pz <= l.to + 4)) { here = true; break; }
				}
			} else if (st.type === 'stronghold') {
				if (Math.abs(py - st.y) > 9) continue;
				for (const pc of st.pieces) if (px >= pc.bx0 - 2 && px <= pc.bx1 + 2 && pz >= pc.bz0 - 2 && pz <= pc.bz1 + 2) { here = true; break; }
			} else {
				// surface structures only count when you are anywhere near the surface
				const r = st.rect;
				here = Math.abs(py - st.level) <= 24 && r && px >= r.x0 - 10 && px <= r.x1 + 10 && pz >= r.z0 - 10 && pz <= r.z1 + 10;
			}
			if (here) out.push(st);
		}
		return out;
	},
};

/* Region lookups live on the WorldGen, next to the villages'. */
Object.assign(WorldGen.prototype, {
	getSurface(rx, rz) {
		if (!this._surface) this._surface = new Map();
		const key = rx + ',' + rz;
		if (!this._surface.has(key)) this._surface.set(key, planSurface(this, rx, rz));
		return this._surface.get(key);
	},
	getMineshaft(rx, rz) {
		if (!this._mineshafts) this._mineshafts = new Map();
		const key = rx + ',' + rz;
		if (!this._mineshafts.has(key)) this._mineshafts.set(key, planMineshaft(this, rx, rz));
		return this._mineshafts.get(key);
	},
	getStronghold(rx, rz) {
		if (!this._strongholds) this._strongholds = new Map();
		const key = rx + ',' + rz;
		if (!this._strongholds.has(key)) this._strongholds.set(key, planStronghold(this, rx, rz));
		return this._strongholds.get(key);
	},
	/** Every structure of the given type (or of any type) whose centre lies within `range` blocks. */
	structuresNear(x, z, range, type) {
		const out = [];
		const scan = (region, get, reach) => {
			for (let rx = Math.floor((x - reach) / region); rx <= Math.floor((x + reach) / region); rx++) {
				for (let rz = Math.floor((z - reach) / region); rz <= Math.floor((z + reach) / region); rz++) {
					const st = get.call(this, rx, rz);
					if (!st || (type && st.type !== type)) continue;
					if (Math.hypot(st.cx - x, st.cz - z) <= reach) out.push(st);
				}
			}
		};
		scan(SURFACE_REGION, this.getSurface, range + 14);
		scan(MINESHAFT_REGION, this.getMineshaft, range + 60);
		scan(STRONGHOLD_REGION, this.getStronghold, range + 70);
		return out;
	},
	/** The stronghold whose portal an eye of ender should fly to from here (or null). */
	nearestStronghold(x, z, range) {
		let best = null, bestD = Infinity;
		for (let rx = Math.floor((x - range) / STRONGHOLD_REGION); rx <= Math.floor((x + range) / STRONGHOLD_REGION); rx++) {
			for (let rz = Math.floor((z - range) / STRONGHOLD_REGION); rz <= Math.floor((z + range) / STRONGHOLD_REGION); rz++) {
				const st = this.getStronghold(rx, rz);
				if (!st || !st.portal) continue;
				const d = Math.hypot(st.portal.x - x, st.portal.z - z);
				if (d < bestD) { bestD = d; best = st; }
			}
		}
		return best;
	},
});
