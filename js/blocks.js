/* Block registry. Everything voxel: ids, shapes, hardness, tools, drops, light. */
'use strict';

const CHUNK = 16;          // horizontal chunk size
const WORLD_H = 80;        // world height in blocks
const SEA = 28;            // sea level
const B = { list: [], map: {}, nextId: 1 };

/** Tool tier order (for "requires at least stone pickaxe" checks). */
const TIER = { wood: 0, stone: 1, iron: 2, gold: 0, diamond: 3 };

/**
 * Register a block. Defaults: full opaque cube.
 * def fields:
 *   label, tiles {top,side,bottom,front}, shape, opaque, solid, boxes (collision),
 *   lightEmit, lightFilter, hardness (sec by hand; -1 unbreakable), tool, minTier
 *   (min pickaxe tier for drops), drops([{item,count,chance}] | fn(rng) -> []), dropSelf,
 *   replaceable, fluid, climbable, gravity (falls), interact, entity, mat (sound),
 *   place support rules are handled by world.js
 */
function regBlock(def) {
	const name = def.name;
	def.id = B.nextId++;
	def.shape = def.shape || 'cube';
	def.opaque = def.opaque !== undefined ? def.opaque : (def.shape === 'cube');
	def.solid = def.solid !== undefined ? def.solid : true;
	def.lightEmit = def.lightEmit || 0;
	def.lightFilter = def.lightFilter !== undefined ? def.lightFilter : (def.opaque ? 15 : (def.shape === 'cube' ? 1 : 0));
	def.hardness = def.hardness !== undefined ? def.hardness : 1.0;
	def.tool = def.tool || null;
	def.minTier = def.minTier !== undefined ? def.minTier : -1;   // -1: any/hand
	def.dropSelf = def.dropSelf !== undefined ? def.dropSelf : true;
	def.mat = def.mat || 'stone';
	def.stack = def.stack !== undefined ? def.stack : 64;
	B.map[name] = def;
	B.list[def.id] = def;
	return def;
}
const blk = (n) => B.map[n];
const blkId = (n) => B.map[n].id;

B.map.air = { id: 0, name: 'air', label: 'Air', shape: 'none', opaque: false, solid: false, lightEmit: 0, lightFilter: 0, hardness: -1, minTier: -1, dropSelf: false, mat: 'plant', stack: 0 };
B.list[0] = B.map.air;

/* ------------------------------------------------------------------ terrain */
regBlock({ name: 'grass', label: 'Grass Block', tiles: { top: 'grass_top', side: 'grass_side', bottom: 'dirt' }, tool: 'shovel', hardness: 0.6, mat: 'grass', drops: [{ item: 'dirt' }] });
regBlock({ name: 'dirt', label: 'Dirt', tiles: { all: 'dirt' }, tool: 'shovel', hardness: 0.5, mat: 'grass' });
regBlock({ name: 'stone', label: 'Stone', tiles: { all: 'stone' }, tool: 'pickaxe', hardness: 1.5, minTier: 0, drops: [{ item: 'cobble' }] });
regBlock({ name: 'cobble', label: 'Cobblestone', tiles: { all: 'cobble' }, tool: 'pickaxe', hardness: 2.0, minTier: 0 });
regBlock({ name: 'bedrock', label: 'Bedrock', tiles: { all: 'bedrock' }, hardness: -1, minTier: -1, dropSelf: false });
regBlock({ name: 'sand', label: 'Sand', tiles: { all: 'sand' }, tool: 'shovel', hardness: 0.5, mat: 'sand', gravity: true });
regBlock({ name: 'gravel', label: 'Gravel', tiles: { all: 'gravel' }, tool: 'shovel', hardness: 0.6, mat: 'sand', gravity: true, drops: [{ item: 'flint', count: 1, chance: 0.1 }, { item: 'gravel', fallback: true }] });
regBlock({ name: 'sandstone', label: 'Sandstone', tiles: { top: 'sandstone_top', side: 'sandstone_side', bottom: 'sandstone_top' }, tool: 'pickaxe', hardness: 0.8, minTier: 0 });
regBlock({ name: 'clay', label: 'Clay', tiles: { all: 'clay' }, tool: 'shovel', hardness: 0.6, mat: 'sand', drops: [{ item: 'clay_ball', count: 4 }] });
regBlock({ name: 'snow_grass', label: 'Snowy Grass', tiles: { top: 'snow', side: 'snow_side', bottom: 'dirt' }, tool: 'shovel', hardness: 0.6, mat: 'snow', drops: [{ item: 'dirt' }] });
regBlock({ name: 'snow_block', label: 'Snow Block', tiles: { all: 'snow' }, tool: 'shovel', hardness: 0.2, mat: 'snow', drops: [{ item: 'snowball', count: 4 }] });

/* ------------------------------------------------------------------ wood */
regBlock({ name: 'log_oak', label: 'Oak Log', tiles: { top: 'log_oak_top', side: 'log_oak', bottom: 'log_oak_top' }, tool: 'axe', hardness: 2.0, mat: 'wood' });
regBlock({ name: 'log_pine', label: 'Pine Log', tiles: { top: 'log_pine_top', side: 'log_pine', bottom: 'log_pine_top' }, tool: 'axe', hardness: 2.0, mat: 'wood' });
regBlock({ name: 'leaves_oak', label: 'Oak Leaves', tiles: { all: 'leaves_oak' }, opaque: false, lightFilter: 1, hardness: 0.2, mat: 'plant', drops: [{ item: 'sapling_oak', chance: 0.06 }, { item: 'apple', chance: 0.005 }] });
regBlock({ name: 'leaves_pine', label: 'Pine Leaves', tiles: { all: 'leaves_pine' }, opaque: false, lightFilter: 1, hardness: 0.2, mat: 'plant', drops: [{ item: 'sapling_pine', chance: 0.06 }] });
regBlock({ name: 'planks', label: 'Oak Planks', tiles: { all: 'planks' }, tool: 'axe', hardness: 2.0, mat: 'wood' });
regBlock({ name: 'bookshelf', label: 'Bookshelf', tiles: { top: 'planks', side: 'bookshelf', bottom: 'planks' }, tool: 'axe', hardness: 1.5, mat: 'wood', drops: [{ item: 'book', count: 3 }] });
regBlock({ name: 'crafting_table', label: 'Crafting Table', tiles: { top: 'table_top', side: 'table_front', bottom: 'planks' }, tool: 'axe', hardness: 2.5, mat: 'wood', interact: 'crafting' });
regBlock({ name: 'chest', label: 'Chest', tiles: { top: 'chest_top', side: 'chest_side', front: 'chest_front', bottom: 'chest_top' }, shape: 'chest', opaque: false, tool: 'axe', hardness: 2.5, mat: 'wood', interact: 'chest', entity: true });
regBlock({ name: 'barrel', label: 'Barrel', tiles: { top: 'barrel_top', side: 'barrel_side', bottom: 'barrel_top' }, shape: 'chest', opaque: false, tool: 'axe', hardness: 3.5, mat: 'wood', interact: 'chest', entity: true });
regBlock({ name: 'furnace', label: 'Furnace', tiles: { top: 'furnace_top', side: 'furnace_side', front: 'furnace_front', bottom: 'furnace_top' }, tool: 'pickaxe', hardness: 3.5, minTier: 0, interact: 'furnace', entity: true, frontTile: true });
regBlock({ name: 'furnace_lit', label: 'Furnace', tiles: { top: 'furnace_top', side: 'furnace_side', front: 'furnace_front_lit', bottom: 'furnace_top' }, tool: 'pickaxe', hardness: 3.5, minTier: 0, interact: 'furnace', entity: true, lightEmit: 13, frontTile: true, drops: [{ item: 'furnace' }] });
regBlock({ name: 'smoker', label: 'Smoker', tiles: { top: 'furnace_top', side: 'smoker_side', front: 'smoker_front', bottom: 'furnace_top' }, tool: 'pickaxe', hardness: 3.5, minTier: 0, interact: 'smoker', entity: true, frontTile: true });
regBlock({ name: 'smoker_lit', label: 'Smoker', tiles: { top: 'furnace_top', side: 'smoker_side', front: 'smoker_front_lit', bottom: 'furnace_top' }, tool: 'pickaxe', hardness: 3.5, minTier: 0, interact: 'smoker', entity: true, lightEmit: 13, frontTile: true, drops: [{ item: 'smoker' }] });
regBlock({ name: 'blast_furnace', label: 'Blast Furnace', tiles: { top: 'furnace_top', side: 'blast_side', front: 'blast_front', bottom: 'furnace_top' }, tool: 'pickaxe', hardness: 3.5, minTier: 0, interact: 'blast', entity: true, frontTile: true });
regBlock({ name: 'blast_furnace_lit', label: 'Blast Furnace', tiles: { top: 'furnace_top', side: 'blast_side', front: 'blast_front_lit', bottom: 'furnace_top' }, tool: 'pickaxe', hardness: 3.5, minTier: 0, interact: 'blast', entity: true, lightEmit: 13, frontTile: true, drops: [{ item: 'blast_furnace' }] });
regBlock({ name: 'ladder', label: 'Ladder', tiles: { all: 'ladder' }, shape: 'ladder', opaque: false, solid: false, climbable: true, tool: 'axe', hardness: 0.4, mat: 'wood', support: 'wall' });
regBlock({ name: 'fence', label: 'Oak Fence', tiles: { all: 'planks' }, shape: 'fence', opaque: false, tool: 'axe', hardness: 3.0, mat: 'wood', boxes: [[0.375, 0, 0.375, 0.625, 1.5, 0.625]] });
regBlock({ name: 'slab_wood', label: 'Oak Slab', tiles: { all: 'planks' }, shape: 'slab', opaque: false, tool: 'axe', hardness: 2.0, mat: 'wood' });
regBlock({ name: 'slab_stone', label: 'Stone Slab', tiles: { all: 'stone' }, shape: 'slab', opaque: false, tool: 'pickaxe', hardness: 2.0, minTier: 0 });
regBlock({ name: 'slab_cobble', label: 'Cobblestone Slab', tiles: { all: 'cobble' }, shape: 'slab', opaque: false, tool: 'pickaxe', hardness: 2.0, minTier: 0 });
regBlock({ name: 'stairs_wood', label: 'Oak Stairs', tiles: { all: 'planks' }, shape: 'stairs', opaque: false, tool: 'axe', hardness: 2.0, mat: 'wood' });
regBlock({ name: 'stairs_cobble', label: 'Cobblestone Stairs', tiles: { all: 'cobble' }, shape: 'stairs', opaque: false, tool: 'pickaxe', hardness: 2.0, minTier: 0 });
regBlock({ name: 'stairs_stone', label: 'Stone Brick Stairs', tiles: { all: 'stonebricks' }, shape: 'stairs', opaque: false, tool: 'pickaxe', hardness: 1.5, minTier: 0 });
regBlock({ name: 'door', label: 'Oak Door', tiles: { top: 'door_top', bottom: 'door_bottom', side: 'door_side' }, shape: 'door', opaque: false, solid: false, tool: 'axe', hardness: 3.0, mat: 'wood', interact: 'door', entity: true, support: 'below' });
regBlock({ name: 'door_top', label: 'Oak Door', tiles: { top: 'door_top', bottom: 'door_bottom', side: 'door_side' }, shape: 'door', opaque: false, solid: false, tool: 'axe', hardness: 3.0, mat: 'wood', dropSelf: false, support: 'above' });
regBlock({ name: 'trapdoor', label: 'Oak Trapdoor', tiles: { all: 'trapdoor' }, shape: 'trapdoor', opaque: false, solid: false, tool: 'axe', hardness: 3.0, mat: 'wood', interact: 'trapdoor', entity: true });
regBlock({ name: 'sign', label: 'Oak Sign', tiles: { all: 'planks' }, shape: 'sign', opaque: false, solid: false, tool: 'axe', hardness: 1.0, mat: 'wood', interact: 'sign', entity: true, stack: 16, support: 'floor' });
regBlock({ name: 'bed', label: 'Red Bed', tiles: { top: 'bed_head_top', bottom: 'planks', side: 'bed_side' }, shape: 'bed', opaque: false, tool: 'axe', hardness: 0.2, mat: 'wood', interact: 'bed', entity: true, stack: 1, support: 'floor', dropsBed: true, part: 'head' });
regBlock({ name: 'bed_foot', label: 'Red Bed', tiles: { top: 'bed_foot_top', bottom: 'planks', side: 'bed_side' }, shape: 'bed', opaque: false, tool: 'axe', hardness: 0.2, mat: 'wood', dropSelf: false, support: 'above', dropsBed: true, part: 'foot' });
regBlock({ name: 'sapling_oak', label: 'Oak Sapling', tiles: { all: 'sapling_oak' }, shape: 'cross', opaque: false, solid: false, hardness: 0, mat: 'plant', support: 'soil', stack: 16 });
regBlock({ name: 'sapling_pine', label: 'Pine Sapling', tiles: { all: 'sapling_pine' }, shape: 'cross', opaque: false, solid: false, hardness: 0, mat: 'plant', support: 'soil', stack: 16 });

/* ------------------------------------------------------------------ plants & farming */
regBlock({ name: 'tall_grass', label: 'Grass', tiles: { all: 'tallgrass' }, shape: 'cross', opaque: false, solid: false, hardness: 0, mat: 'plant', replaceable: true, dropSelf: false, drops: [{ item: 'seeds', chance: 0.15 }], support: 'soil' });
regBlock({ name: 'flower_poppy', label: 'Poppy', tiles: { all: 'flower_poppy' }, shape: 'cross', opaque: false, solid: false, hardness: 0, mat: 'plant', support: 'soil', stack: 64 });
regBlock({ name: 'flower_dandelion', label: 'Dandelion', tiles: { all: 'flower_dandelion' }, shape: 'cross', opaque: false, solid: false, hardness: 0, mat: 'plant', support: 'soil' });
regBlock({ name: 'flower_blue', label: 'Blue Flower', tiles: { all: 'flower_blue' }, shape: 'cross', opaque: false, solid: false, hardness: 0, mat: 'plant', support: 'soil' });
regBlock({ name: 'mushroom_brown', label: 'Brown Mushroom', tiles: { all: 'mushroom_brown' }, shape: 'cross', opaque: false, solid: false, hardness: 0, mat: 'plant', support: 'any' });
regBlock({ name: 'mushroom_red', label: 'Red Mushroom', tiles: { all: 'mushroom_red' }, shape: 'cross', opaque: false, solid: false, hardness: 0, mat: 'plant', support: 'any' });
regBlock({ name: 'sugar_cane', label: 'Sugar Cane', tiles: { all: 'sugarcane' }, shape: 'cross', opaque: false, solid: false, hardness: 0, mat: 'plant', support: 'cane' });
regBlock({ name: 'cactus', label: 'Cactus', tiles: { top: 'cactus_top', side: 'cactus_side', bottom: 'cactus_top' }, shape: 'cactus', opaque: false, tool: 'axe', hardness: 0.4, mat: 'plant', hurts: true, support: 'sand' });
regBlock({ name: 'farmland', label: 'Farmland', tiles: { top: 'farmland', side: 'dirt', bottom: 'dirt' }, tool: 'shovel', hardness: 0.6, mat: 'grass', drops: [{ item: 'dirt' }] });
regBlock({ name: 'wheat_0', label: 'Wheat', tiles: { all: 'wheat_0' }, shape: 'cross', opaque: false, solid: false, hardness: 0, mat: 'plant', dropSelf: false, support: 'farmland', crop: true, drops: [{ item: 'seeds' }] });
regBlock({ name: 'wheat_1', label: 'Wheat', tiles: { all: 'wheat_1' }, shape: 'cross', opaque: false, solid: false, hardness: 0, mat: 'plant', dropSelf: false, support: 'farmland', crop: true, drops: [{ item: 'seeds' }] });
regBlock({ name: 'wheat_2', label: 'Wheat', tiles: { all: 'wheat_2' }, shape: 'cross', opaque: false, solid: false, hardness: 0, mat: 'plant', dropSelf: false, support: 'farmland', crop: true, drops: [{ item: 'seeds', count: 2 }] });
regBlock({ name: 'wheat_3', label: 'Wheat', tiles: { all: 'wheat_3' }, shape: 'cross', opaque: false, solid: false, hardness: 0, mat: 'plant', dropSelf: false, support: 'farmland', crop: true, drops: [{ item: 'wheat', count: 1 }, { item: 'seeds', count: 2 }] });
regBlock({ name: 'pumpkin', label: 'Pumpkin', tiles: { top: 'pumpkin_top', side: 'pumpkin_side', front: 'pumpkin_face', bottom: 'pumpkin_top' }, tool: 'axe', hardness: 1.0, mat: 'plant', frontTile: true });
regBlock({ name: 'melon', label: 'Melon', tiles: { top: 'melon_top', side: 'melon_side', bottom: 'melon_top' }, tool: 'axe', hardness: 1.0, mat: 'plant', drops: [{ item: 'melon_slice', count: 5 }] });

/* ------------------------------------------------------------------ minerals & light */
regBlock({ name: 'coal_ore', label: 'Coal Ore', tiles: { all: 'coal_ore' }, tool: 'pickaxe', hardness: 3.0, minTier: 0, drops: [{ item: 'coal' }] });
regBlock({ name: 'iron_ore', label: 'Iron Ore', tiles: { all: 'iron_ore' }, tool: 'pickaxe', hardness: 3.0, minTier: 1 });
regBlock({ name: 'gold_ore', label: 'Gold Ore', tiles: { all: 'gold_ore' }, tool: 'pickaxe', hardness: 3.0, minTier: 2 });
regBlock({ name: 'diamond_ore', label: 'Diamond Ore', tiles: { all: 'diamond_ore' }, tool: 'pickaxe', hardness: 3.0, minTier: 2, drops: [{ item: 'diamond' }] });
regBlock({ name: 'redstone_ore', label: 'Redstone Ore', tiles: { all: 'redstone_ore' }, tool: 'pickaxe', hardness: 3.0, minTier: 2, drops: [{ item: 'redstone', count: 4 }] });
regBlock({ name: 'lapis_ore', label: 'Lapis Ore', tiles: { all: 'lapis_ore' }, tool: 'pickaxe', hardness: 3.0, minTier: 1, drops: [{ item: 'lapis', count: 5 }] });
regBlock({ name: 'emerald_ore', label: 'Emerald Ore', tiles: { all: 'emerald_ore' }, tool: 'pickaxe', hardness: 3.0, minTier: 2, drops: [{ item: 'emerald' }] });
regBlock({ name: 'copper_ore', label: 'Copper Ore', tiles: { all: 'copper_ore' }, tool: 'pickaxe', hardness: 3.0, minTier: 1 });
regBlock({ name: 'obsidian', label: 'Obsidian', tiles: { all: 'obsidian' }, tool: 'pickaxe', hardness: 15, minTier: 3 });
regBlock({ name: 'glass', label: 'Glass', tiles: { all: 'glass' }, opaque: false, hardness: 0.3, mat: 'glass', dropSelf: false });
regBlock({ name: 'glass_pane', label: 'Glass Pane', tiles: { all: 'glass' }, shape: 'pane', opaque: false, solid: true, boxes: [[0.4375, 0, 0, 0.5625, 1, 1]], hardness: 0.3, mat: 'glass', dropSelf: false });
regBlock({ name: 'glowstone', label: 'Glowstone', tiles: { all: 'glowstone' }, lightEmit: 15, hardness: 0.3, mat: 'glass' });
regBlock({ name: 'torch', label: 'Torch', tiles: { all: 'torch' }, shape: 'torch', opaque: false, solid: false, lightEmit: 14, hardness: 0, mat: 'wood', support: 'torch' });
regBlock({ name: 'lantern', label: 'Lantern', tiles: { top: 'lantern_top', side: 'lantern_side', bottom: 'lantern_top' }, shape: 'lantern', opaque: false, lightEmit: 15, tool: 'pickaxe', hardness: 3.5, mat: 'iron', support: 'any', boxes: [[0.3125, 0, 0.3125, 0.6875, 0.5625, 0.6875]] });
regBlock({ name: 'campfire', label: 'Campfire', tiles: { all: 'campfire_log' }, shape: 'campfire', opaque: false, solid: false, lightEmit: 15, hardness: 2.0, mat: 'wood', entity: true, hurts: true, support: 'floor', boxes: [] });
regBlock({ name: 'ice', label: 'Ice', tiles: { all: 'ice' }, shape: 'liquid-ish', opaque: false, lightFilter: 2, hardness: 0.5, mat: 'glass', dropSelf: false, slippery: true });
regBlock({ name: 'packed_ice', label: 'Packed Ice', tiles: { all: 'packed_ice' }, hardness: 0.5, mat: 'glass' });

/* ------------------------------------------------------------------ wool (16 colors) */
const WOOL_COLORS = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'];
for (let i = 0; i < 16; i++) {
	regBlock({ name: 'wool_' + WOOL_COLORS[i], label: cap(WOOL_COLORS[i]) + ' Wool', tiles: { all: 'wool_' + i }, tool: 'shears', hardness: 0.8, mat: 'wool' });
}
regBlock({ name: 'brick_block', label: 'Bricks', tiles: { all: 'bricks' }, tool: 'pickaxe', hardness: 2.0, minTier: 0 });
regBlock({ name: 'stone_bricks', label: 'Stone Bricks', tiles: { all: 'stonebricks' }, tool: 'pickaxe', hardness: 1.5, minTier: 0 });
regBlock({ name: 'cracked_stone_bricks', label: 'Cracked Stone Bricks', tiles: { all: 'stonebricks_cracked' }, tool: 'pickaxe', hardness: 1.5, minTier: 0 });
regBlock({ name: 'mossy_cobble', label: 'Mossy Cobblestone', tiles: { all: 'mossy' }, tool: 'pickaxe', hardness: 2.0, minTier: 0 });
regBlock({ name: 'terracotta', label: 'Terracotta', tiles: { all: 'terracotta' }, tool: 'pickaxe', hardness: 1.25, minTier: 0 });
regBlock({ name: 'iron_block', label: 'Block of Iron', tiles: { all: 'iron_block' }, tool: 'pickaxe', hardness: 5.0, minTier: 1 });
regBlock({ name: 'gold_block', label: 'Block of Gold', tiles: { all: 'gold_block' }, tool: 'pickaxe', hardness: 3.0, minTier: 2 });
regBlock({ name: 'diamond_block', label: 'Block of Diamond', tiles: { all: 'diamond_block' }, tool: 'pickaxe', hardness: 5.0, minTier: 2 });
regBlock({ name: 'emerald_block', label: 'Block of Emerald', tiles: { all: 'emerald_block' }, tool: 'pickaxe', hardness: 5.0, minTier: 2 });
regBlock({ name: 'coal_block', label: 'Block of Coal', tiles: { all: 'coal_block' }, tool: 'pickaxe', hardness: 5.0, minTier: 0 });
regBlock({ name: 'lapis_block', label: 'Block of Lapis', tiles: { all: 'lapis_block' }, tool: 'pickaxe', hardness: 3.0, minTier: 1 });

/* ------------------------------------------------------------------ utility */
regBlock({ name: 'tnt', label: 'TNT', tiles: { top: 'tnt_top', side: 'tnt_side', bottom: 'tnt_bottom' }, hardness: 0, mat: 'grass', interact: 'tnt' });
regBlock({ name: 'spawner', label: 'Monster Spawner', tiles: { all: 'spawner' }, opaque: false, tool: 'pickaxe', hardness: 5.0, minTier: 0, dropSelf: false, entity: true, mat: 'iron' });
regBlock({ name: 'water', label: 'Water', tiles: { all: 'water' }, shape: 'liquid', opaque: false, solid: false, lightFilter: 3, hardness: -1, replaceable: true, fluid: true, dropSelf: false, mat: 'water' });

/* ================================================================ added later
   Saved worlds store block ids as numbers, so every block that existed before
   must keep its id: new blocks are ONLY ever appended here, at the end.
   Extra def fields used below: lava (fluid kind), plate (pressure plate),
   web (cobweb), noSway (cross shape that does not wave), blastProof, portal. */

/* ---- the deepslate layer at the bottom of the world */
regBlock({ name: 'deepslate', label: 'Deepslate', tiles: { top: 'deepslate_top', side: 'deepslate', bottom: 'deepslate_top' }, tool: 'pickaxe', hardness: 3.0, minTier: 0, drops: [{ item: 'cobbled_deepslate' }] });
regBlock({ name: 'cobbled_deepslate', label: 'Cobbled Deepslate', tiles: { all: 'cobbled_deepslate' }, tool: 'pickaxe', hardness: 3.5, minTier: 0 });
regBlock({ name: 'polished_deepslate', label: 'Polished Deepslate', tiles: { all: 'polished_deepslate' }, tool: 'pickaxe', hardness: 3.5, minTier: 0 });
regBlock({ name: 'deepslate_bricks', label: 'Deepslate Bricks', tiles: { all: 'deepslate_bricks' }, tool: 'pickaxe', hardness: 3.5, minTier: 0 });
regBlock({ name: 'deepslate_tiles', label: 'Deepslate Tiles', tiles: { all: 'deepslate_tiles' }, tool: 'pickaxe', hardness: 3.5, minTier: 0 });
regBlock({ name: 'chiseled_deepslate', label: 'Chiseled Deepslate', tiles: { all: 'chiseled_deepslate' }, tool: 'pickaxe', hardness: 3.5, minTier: 0 });
regBlock({ name: 'reinforced_deepslate', label: 'Reinforced Deepslate', tiles: { all: 'reinforced_deepslate' }, hardness: -1, dropSelf: false, blastProof: true });
regBlock({ name: 'tuff', label: 'Tuff', tiles: { all: 'tuff' }, tool: 'pickaxe', hardness: 1.5, minTier: 0 });
regBlock({ name: 'polished_tuff', label: 'Polished Tuff', tiles: { all: 'polished_tuff' }, tool: 'pickaxe', hardness: 1.5, minTier: 0 });
regBlock({ name: 'tuff_bricks', label: 'Tuff Bricks', tiles: { all: 'tuff_bricks' }, tool: 'pickaxe', hardness: 1.5, minTier: 0 });
regBlock({ name: 'mossy_stone_bricks', label: 'Mossy Stone Bricks', tiles: { all: 'stonebricks_mossy' }, tool: 'pickaxe', hardness: 1.5, minTier: 0 });
// slabs and stairs for the new stone families (they reuse the parent's texture)
for (const [n, tile, hardness] of [
	['deepslate', 'deepslate', 3.0], ['cobbled_deepslate', 'cobbled_deepslate', 3.5], ['polished_deepslate', 'polished_deepslate', 3.5],
	['deepslate_brick', 'deepslate_bricks', 3.5], ['deepslate_tile', 'deepslate_tiles', 3.5], ['tuff', 'tuff', 1.5],
	['tuff_brick', 'tuff_bricks', 1.5], ['sandstone', 'sandstone_side', 0.8],
]) {
	regBlock({ name: n + '_slab', label: cap(n) + ' Slab', tiles: { all: tile }, shape: 'slab', opaque: false, tool: 'pickaxe', hardness, minTier: 0 });
	regBlock({ name: n + '_stairs', label: cap(n) + ' Stairs', tiles: { all: tile }, shape: 'stairs', opaque: false, tool: 'pickaxe', hardness, minTier: 0 });
}
// the same ores, embedded in deepslate: harder, and they light the deep caves
for (const ore of ['coal', 'copper', 'iron', 'gold', 'lapis', 'redstone', 'diamond', 'emerald']) {
	const base = B.map[ore + '_ore'];
	regBlock({ name: 'deepslate_' + ore + '_ore', label: 'Deepslate ' + base.label, tiles: { all: 'deepslate_' + ore + '_ore' }, tool: 'pickaxe', hardness: 4.5, minTier: base.minTier, drops: base.drops });
}

/* ---- desert building stone */
regBlock({ name: 'cut_sandstone', label: 'Cut Sandstone', tiles: { top: 'sandstone_top', side: 'cut_sandstone', bottom: 'sandstone_top' }, tool: 'pickaxe', hardness: 0.8, minTier: 0 });
regBlock({ name: 'chiseled_sandstone', label: 'Chiseled Sandstone', tiles: { top: 'sandstone_top', side: 'chiseled_sandstone', bottom: 'sandstone_top' }, tool: 'pickaxe', hardness: 0.8, minTier: 0 });
regBlock({ name: 'smooth_sandstone', label: 'Smooth Sandstone', tiles: { all: 'smooth_sandstone' }, tool: 'pickaxe', hardness: 2.0, minTier: 0 });
regBlock({ name: 'orange_terracotta', label: 'Orange Terracotta', tiles: { all: 'orange_terracotta' }, tool: 'pickaxe', hardness: 1.25, minTier: 0 });
regBlock({ name: 'blue_terracotta', label: 'Blue Terracotta', tiles: { all: 'blue_terracotta' }, tool: 'pickaxe', hardness: 1.25, minTier: 0 });

/* ---- the nether, as far as ruined portals brought it here */
regBlock({ name: 'netherrack', label: 'Netherrack', tiles: { all: 'netherrack' }, tool: 'pickaxe', hardness: 0.4, minTier: 0 });
regBlock({ name: 'magma_block', label: 'Magma Block', tiles: { all: 'magma' }, tool: 'pickaxe', hardness: 0.5, minTier: 0, lightEmit: 3, hurts: true });
regBlock({ name: 'crying_obsidian', label: 'Crying Obsidian', tiles: { all: 'crying_obsidian' }, tool: 'pickaxe', hardness: 50, minTier: 3, lightEmit: 10 });
regBlock({ name: 'lava', label: 'Lava', tiles: { all: 'lava' }, shape: 'liquid', opaque: false, solid: false, lightFilter: 15, lightEmit: 15, hardness: -1, replaceable: true, fluid: true, lava: true, dropSelf: false, mat: 'lava' });

/* ---- traps, cages and cobwebs */
// plates and carpets are flat (1/16 high) and walkable: no collision box, so you never have to jump onto one
regBlock({ name: 'stone_pressure_plate', label: 'Stone Pressure Plate', shape: 'flat', tiles: { all: 'pressure_plate' }, opaque: false, solid: false, boxes: [], tool: 'pickaxe', hardness: 0.5, minTier: 0, plate: true, entity: true, support: 'floor' });
regBlock({ name: 'white_carpet', label: 'White Carpet', shape: 'flat', tiles: { all: 'white_carpet' }, opaque: false, solid: false, boxes: [], hardness: 0.1, mat: 'wool', support: 'floor' });
regBlock({ name: 'iron_bars', label: 'Iron Bars', shape: 'bars', tiles: { all: 'iron_bars' }, opaque: false, tool: 'pickaxe', hardness: 5.0, minTier: 0, mat: 'iron', boxes: [[0.375, 0, 0.375, 0.625, 1, 0.625]] });
regBlock({ name: 'cobweb', label: 'Cobweb', shape: 'cross', noSway: true, tiles: { all: 'cobweb' }, opaque: false, solid: false, hardness: 1.0, mat: 'plant', dropSelf: false, drops: [], web: true });

/* ---- the end portal (strongholds) */
regBlock({ name: 'end_portal_frame', label: 'End Portal Frame', tiles: { top: 'end_frame_top', side: 'end_frame_side', bottom: 'end_frame_bottom' }, hardness: -1, dropSelf: false, frame: true });
regBlock({ name: 'end_portal_frame_eye', label: 'End Portal Frame', tiles: { top: 'end_frame_eye_top', side: 'end_frame_side', bottom: 'end_frame_bottom' }, hardness: -1, dropSelf: false, frame: true, lightEmit: 3 });
regBlock({ name: 'end_portal', label: 'End Portal', shape: 'flat', tiles: { all: 'end_portal' }, opaque: false, solid: false, boxes: [], lightEmit: 15, hardness: -1, dropSelf: false, portal: 'end' });

/* ------------------------------------------------------------------ derived lookups (hot paths) */
const N_BLOCKS = B.list.length;
const OPAQUE = new Uint8Array(N_BLOCKS);
const SOLID = new Uint8Array(N_BLOCKS);
const EMIT = new Uint8Array(N_BLOCKS);
const FILTER = new Uint8Array(N_BLOCKS);
for (let id = 0; id < N_BLOCKS; id++) {
	const d = B.list[id] || B.map.air;
	OPAQUE[id] = d.opaque ? 1 : 0;
	SOLID[id] = d.solid ? 1 : 0;
	// which blocks never read meta (the mesher skips their meta lookup)
	d.noMeta = (d.shape === 'cube' && !d.frontTile) || d.shape === 'liquid' || d.shape === 'cross' || d.shape === 'campfire';
	EMIT[id] = d.lightEmit | 0;
	FILTER[id] = d.lightFilter | 0;
}
const isOpaque = (id) => OPAQUE[id] === 1;
const isSolid = (id) => SOLID[id] === 1;

/** Which block an item with the same name places (planks→planks). */
const ITEM_TO_BLOCK = {};   // filled by items.js
function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' '); }

/** Roll drops for a broken block. tool: {tool:'pickaxe', tier:2} | null. */
function blockDrops(id, rng, tool) {
	const d = B.list[id];
	if (!d) return [];
	// stone, ores, deepslate... give nothing without a pickaxe of the required tier
	if (d.minTier >= 0 && !toolOk(d, tool)) return [];
	if (!d.drops) {
		if (d && d.dropSelf && toolOk(d, tool)) return [{ item: d.name, count: 1 }];
		return [];
	}
	const out = [];
	let usedFallback = false;
	for (const e of d.drops) {
		if (e.fallback) { usedFallback = true; continue; }
		if (e.chance === undefined || rng.chance(e.chance)) out.push({ item: e.item, count: e.count || 1 });
	}
	if (out.length === 0 && usedFallback && toolOk(d, tool)) out.push({ item: d.name, count: 1 });
	if (out.length === 0 && !d.dropSelf && !usedFallback && d.drops.length === 0 && toolOk(d, tool)) out.push({ item: d.name, count: 1 });
	return out;
}

/** Does the tool meet the block's tier requirement (drops)? */
function toolOk(d, tool) {
	if (d.minTier < 0) return true;
	return !!tool && tool.tool === 'pickaxe' && tool.tier >= d.minTier;
}

/** Can this block support things placed on it (solid top)? */
function canSupportTop(id) {
	const d = B.list[id];
	if (!d || !d.solid) return false;
	if (d.shape === 'slab') return true;
	return d.shape === 'cube' || d.shape === 'cactus';
}
