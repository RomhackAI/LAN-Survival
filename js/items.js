/* Item registry: tools, armor, food, materials + auto block items. */
'use strict';

const I = { map: {}, list: [] };
function regItem(def) {
	def.stack = def.stack !== undefined ? def.stack : 64;
	def.category = def.category || 'materials';
	def.label = def.label || cap(def.name);
	I.map[def.name] = def;
	I.list.push(def);
	return def;
}
const item = (n) => I.map[n];

/* ------------------------------------------------------------------ icon helpers */
function dline(P, x0, y0, x1, y1, c, w) {
	w = w || 1;
	const dx = x1 - x0, dy = y1 - y0;
	const n = Math.max(Math.abs(dx), Math.abs(dy));
	for (let i = 0; i <= n; i++) {
		const x = Math.round(x0 + dx * i / n), y = Math.round(y0 + dy * i / n);
		for (let j = 0; j < w; j++) { P.px(x + j, y, c); P.px(x, y + j, c); }
	}
}
const TIER_COL = { wood: [140, 105, 60], stone: [126, 126, 126], iron: [216, 216, 220], gold: [250, 226, 90], diamond: [98, 231, 234] };
const TIER_EDGE = { wood: [110, 80, 45], stone: [90, 90, 90], iron: [150, 150, 158], gold: [200, 170, 40], diamond: [60, 190, 200] };
const HANDLE = [104, 78, 47];

function toolIcon(kind, tier) {
	const c = TIER_COL[tier], e = TIER_EDGE[tier];
	return (P) => {
		if (kind === 'pickaxe') {
			dline(P, 4, 13, 11, 6, HANDLE, 1); P.px(3, 13, HANDLE); P.px(3, 14, HANDLE);
			const head = [[4, 4], [5, 3], [6, 2], [7, 2], [8, 1], [9, 1], [10, 2], [11, 2], [12, 3], [13, 4], [13, 5], [14, 6]];
			for (const [x, y] of head) { P.px(x, y, c); P.px(x, y + 1, c); }
			P.px(8, 2, e); P.px(9, 2, e);
		} else if (kind === 'axe') {
			dline(P, 3, 14, 9, 8, HANDLE, 1);
			P.rect(8, 1, 5, 3, c); P.rect(7, 2, 2, 5, c); P.rect(11, 4, 2, 2, c);
			P.hline(3, 8, 12, e); P.vline(7, 2, 6, e);
		} else if (kind === 'shovel') {
			dline(P, 3, 14, 10, 7, HANDLE, 1);
			P.rect(9, 1, 5, 4, c); P.px(10, 5, c); P.px(12, 5, c);
			P.rect(9, 1, 5, 1, e);
		} else if (kind === 'sword') {
			dline(P, 5, 10, 12, 3, c, 2); P.px(13, 2, e); P.px(12, 2, e);
			P.rect(4, 10, 3, 1, [90, 70, 40]); P.px(4, 9, [90, 70, 40]); P.px(6, 11, [90, 70, 40]);
			dline(P, 3, 14, 5, 12, HANDLE, 1); P.px(2, 13, HANDLE);
		} else if (kind === 'hoe') {
			dline(P, 3, 14, 10, 7, HANDLE, 1);
			P.rect(8, 2, 5, 2, c); P.rect(8, 4, 2, 2, c); P.hline(2, 8, 12, e);
		}
	};
}
function armorIcon(slot, c) {
	return (P) => {
		if (slot === 0) { P.rect(4, 6, 8, 4, c); P.rect(3, 4, 10, 3, c); P.rect(5, 3, 6, 2, c); P.rect(4, 9, 2, 2, c); P.rect(10, 9, 2, 2, c); P.rect(6, 3, 4, 2, [Math.max(0, c[0] - 40), Math.max(0, c[1] - 40), Math.max(0, c[2] - 40)]); }
		if (slot === 1) { P.rect(4, 2, 8, 2, c); P.rect(3, 4, 3, 4, c); P.rect(10, 4, 3, 4, c); P.rect(5, 6, 6, 7, c); P.hline(2, 3, 12, [c[0] - 30, c[1] - 30, c[2] - 30]); }
		if (slot === 2) { P.rect(4, 2, 8, 3, c); P.rect(4, 5, 3, 9, c); P.rect(9, 5, 3, 9, c); P.hline(3, 4, 11, [c[0] - 30, c[1] - 30, c[2] - 30]); }
		if (slot === 3) { P.rect(3, 6, 4, 3, c); P.rect(9, 6, 4, 3, c); P.rect(3, 9, 4, 2, c); P.rect(9, 9, 4, 2, c); P.rect(3, 11, 5, 1, [c[0] - 40, c[1] - 40, c[2] - 40]); P.rect(8, 11, 5, 1, [c[0] - 40, c[1] - 40, c[2] - 40]); }
	};
}
function pileIcon(c) { return (P, r) => { for (let i = 0; i < 26; i++) { const x = 4 + r() * 8 | 0, y = 8 + r() * 6 | 0; P.px(x, y, [c[0] + r() * 20 - 10, c[1] + r() * 20 - 10, c[2] + r() * 20 - 10]); } }; }
function blobIcon(c, hi) { return (P, r) => { for (let y = 3; y < 14; y++) for (let x = 3; x < 14; x++) { const dx = x - 8, dy = y - 8; if (dx * dx + dy * dy < 30) P.px(x, y, [c[0] + r() * 14 - 7, c[1] + r() * 14 - 7, c[2] + r() * 14 - 7]); } P.px(6, 6, hi || [c[0] + 40, c[1] + 40, c[2] + 40]); P.px(7, 6, hi || [c[0] + 40, c[1] + 40, c[2] + 40]); }; }
function ingotIcon(c) { return (P) => { P.rect(3, 7, 10, 5, c); P.rect(4, 5, 10, 3, [c[0] + 15, c[1] + 15, c[2] + 15]); P.hline(12, 4, 13, [c[0] - 30, c[1] - 30, c[2] - 30]); P.hline(11, 5, 13, [c[0] - 30, c[1] - 30, c[2] - 30]); P.hline(6, 4, 13, [c[0] + 30, c[1] + 30, c[2] + 30]); }; }
function meatIcon(c, cooked) {
	return (P, r) => {
		for (let i = 0; i < 60; i++) { const x = 4 + r() * 9 | 0, y = 3 + r() * 9 | 0; P.px(x, y, [c[0] + r() * 16 - 8, c[1] + r() * 16 - 8, c[2] + r() * 16 - 8]); }
		if (!cooked) { P.rect(4, 12, 3, 3, [235, 230, 215]); P.px(4, 13, [200, 195, 180]); }
	};
}
function fishIcon(c) {
	return (P) => {
		P.rect(4, 6, 8, 4, c); P.px(11, 5, c); P.px(11, 10, c);
		P.px(14, 7, [c[0] - 30, c[1] - 30, c[2] - 30]); P.px(14, 8, [c[0] - 30, c[1] - 30, c[2] - 30]); P.px(15, 6, [c[0] - 30, c[1] - 30, c[2] - 30]); P.px(15, 9, [c[0] - 30, c[1] - 30, c[2] - 30]);
		P.px(5, 7, [30, 30, 30]);
	};
}
function bowlIcon(stewC) {
	return (P) => {
		P.hline(8, 4, 11, [150, 110, 60]); P.hline(9, 3, 12, [130, 95, 50]); P.hline(10, 4, 11, [120, 88, 45]); P.hline(11, 5, 10, [110, 80, 40]);
		if (stewC) { P.rect(5, 7, 6, 2, stewC); }
	};
}

/* ------------------------------------------------------------------ tools */
const TOOL_TIERS = {
	wood: { tier: 0, speed: 2, dur: 59, dmg: 0, fuel: 10 },
	stone: { tier: 1, speed: 4, dur: 131, dmg: 1, fuel: 0 },
	iron: { tier: 2, speed: 6, dur: 250, dmg: 2, fuel: 0 },
	gold: { tier: 0, speed: 12, dur: 32, dmg: 0, fuel: 0 },
	diamond: { tier: 3, speed: 8, dur: 1561, dmg: 3, fuel: 0 },
};
const TOOL_KINDS = { pickaxe: [2, 1, 4, 12, 2, 5, 6, 3, 4], axe: [3, 4, 5, 13, 3, 6, 7, 4, 5], shovel: [1, 2, 3, 4, 1, 2, 5, 4, 5], sword: [4, 5, 6, 4, 7, 2, 3, 4, 5], hoe: [1, 1, 2, 1, 3, 1, 2, 3, 4] };
// order: wood, stone, iron, gold, diamond damage per kind
const TOOL_DMG = {
	pickaxe: { wood: 2, stone: 3, iron: 4, gold: 2, diamond: 5 },
	axe: { wood: 7, stone: 9, iron: 9, gold: 7, diamond: 9 },
	shovel: { wood: 2, stone: 3, iron: 4, gold: 2, diamond: 5 },
	sword: { wood: 4, stone: 5, iron: 6, gold: 4, diamond: 7 },
	hoe: { wood: 1, stone: 1, iron: 1, gold: 1, diamond: 1 },
};
for (const kind of ['pickaxe', 'axe', 'shovel', 'sword', 'hoe']) {
	for (const tier of Object.keys(TOOL_TIERS)) {
		const t = TOOL_TIERS[tier];
		const label = cap(tier) + ' ' + cap(kind);
		regItem({
			name: tier + '_' + kind, label, stack: 1, category: 'tools',
			tool: { kind, tier: t.tier, speed: t.speed, damage: TOOL_DMG[kind][tier] },
			maxDur: t.dur, fuel: t.fuel, icon: toolIcon(kind, tier),
		});
	}
}
regItem({ name: 'shears', label: 'Shears', stack: 1, category: 'tools', tool: { kind: 'shears', tier: 0, speed: 5, damage: 1 }, maxDur: 238, icon: (P) => { dline(P, 4, 3, 12, 11, [200, 200, 205], 1); dline(P, 12, 3, 4, 11, [200, 200, 205], 1); P.rect(3, 11, 3, 3, [160, 100, 60]); P.rect(11, 11, 3, 3, [160, 100, 60]); } });
regItem({ name: 'flint_and_steel', label: 'Flint and Steel', stack: 1, category: 'tools', maxDur: 64, icon: (P) => { P.rect(3, 8, 5, 4, [90, 90, 95]); P.rect(4, 6, 3, 3, [140, 140, 146]); P.rect(9, 4, 4, 4, [60, 58, 55]); P.px(10, 5, [120, 118, 112]); P.px(11, 7, [120, 118, 112]); } });
regItem({ name: 'fishing_rod', label: 'Fishing Rod', stack: 1, category: 'tools', maxDur: 64, icon: (P) => { dline(P, 3, 13, 11, 5, [130, 95, 55], 1); dline(P, 11, 5, 13, 9, [220, 220, 220], 1); P.px(13, 10, [200, 200, 60]); } });
regItem({ name: 'bow', label: 'Bow', stack: 1, category: 'combat', maxDur: 384, icon: (P) => { dline(P, 11, 2, 6, 5, [130, 95, 55], 1); dline(P, 6, 5, 4, 9, [130, 95, 55], 1); dline(P, 4, 9, 5, 13, [130, 95, 55], 1); dline(P, 11, 2, 5, 13, [230, 230, 230], 1); } });
regItem({ name: 'crossbow', label: 'Crossbow', stack: 1, category: 'combat', maxDur: 465, icon: (P) => { dline(P, 3, 3, 12, 12, [130, 95, 55], 2); dline(P, 3, 3, 3, 12, [130, 95, 55], 1); dline(P, 12, 3, 12, 12, [130, 95, 55], 1); P.rect(6, 7, 5, 2, [160, 160, 165]); } });
regItem({ name: 'arrow', label: 'Arrow', stack: 64, category: 'combat', icon: (P) => { dline(P, 4, 12, 11, 5, [130, 95, 55], 1); P.px(12, 4, [80, 80, 84]); P.px(11, 3, [80, 80, 84]); P.px(12, 3, [80, 80, 84]); P.px(4, 13, [230, 230, 235]); P.px(3, 13, [230, 230, 235]); P.px(5, 12, [230, 230, 235]); } });
regItem({ name: 'shield', label: 'Shield', stack: 1, category: 'combat', maxDur: 336, icon: (P) => { P.rect(4, 2, 8, 3, [110, 80, 50]); P.rect(3, 5, 10, 6, [160, 120, 70]); P.rect(4, 11, 8, 2, [110, 80, 50]); P.rect(7, 4, 2, 8, [200, 200, 205]); P.border([70, 60, 40]); } });
regItem({ name: 'snowball', label: 'Snowball', stack: 16, category: 'combat', icon: blobIcon([235, 240, 250], [255, 255, 255]) });
regItem({ name: 'egg', label: 'Egg', stack: 16, category: 'misc', icon: (P) => { for (let y = 3; y < 14; y++) for (let x = 4; x < 12; x++) { const dx = (x - 8) / 4.5, dy = (y - 8.5) / 5.5; if (dx * dx + dy * dy < 1) P.px(x, y, [240, 238, 230]); } P.px(6, 5, [255, 255, 255]); } });
regItem({ name: 'bucket', label: 'Bucket', stack: 1, category: 'tools', icon: (P) => { P.rect(4, 5, 8, 8, [180, 180, 186]); P.hline(5, 6, 13, [140, 140, 146]); P.rect(3, 4, 10, 2, [210, 210, 216]); } });
regItem({ name: 'water_bucket', label: 'Water Bucket', stack: 1, category: 'tools', icon: (P) => { P.rect(4, 5, 8, 8, [180, 180, 186]); P.hline(5, 6, 13, [140, 140, 146]); P.rect(3, 4, 10, 2, [50, 100, 200]); P.px(4, 5, [80, 140, 230]); P.px(11, 5, [80, 140, 230]); } });
regItem({ name: 'lava_bucket', label: 'Lava Bucket', stack: 1, category: 'tools', fuel: 800, icon: (P) => { P.rect(4, 5, 8, 8, [180, 180, 186]); P.hline(5, 6, 13, [140, 140, 146]); P.rect(3, 4, 10, 2, [236, 104, 18]); P.px(4, 5, [252, 200, 70]); P.px(11, 5, [252, 200, 70]); P.px(7, 4, [255, 232, 130]); } });
regItem({ name: 'milk_bucket', label: 'Milk Bucket', stack: 1, category: 'food', icon: (P) => { P.rect(4, 5, 8, 8, [180, 180, 186]); P.hline(5, 6, 13, [140, 140, 146]); P.rect(3, 4, 10, 2, [245, 245, 245]); }, drink_milk: true });

/* ------------------------------------------------------------------ armor */
const ARMOR_TIERS = {
	leather: { col: [150, 90, 55], points: [1, 3, 2, 1], dur: 56, label: 'Leather' },
	chain: { col: [180, 180, 190], points: [2, 5, 4, 1], dur: 166, label: 'Chainmail' },
	iron: { col: [216, 216, 220], points: [2, 6, 5, 2], dur: 241, label: 'Iron' },
	gold: { col: [250, 226, 90], points: [2, 5, 3, 1], dur: 113, label: 'Golden' },
	diamond: { col: [98, 231, 234], points: [3, 8, 6, 3], dur: 529, label: 'Diamond' },
};
const ARMOR_SLOTS = ['helmet', 'chestplate', 'leggings', 'boots'];
for (const tier of Object.keys(ARMOR_TIERS)) {
	const a = ARMOR_TIERS[tier];
	for (let s = 0; s < 4; s++) {
		regItem({
			name: tier + '_' + ARMOR_SLOTS[s], label: a.label + ' ' + cap(ARMOR_SLOTS[s]), stack: 1, category: 'combat',
			armor: { slot: s, points: a.points[s] }, maxDur: a.dur - s * 10, icon: armorIcon(s, a.col),
		});
	}
}

/* ------------------------------------------------------------------ materials */
regItem({ name: 'stick', label: 'Stick', fuel: 5, icon: (P) => { dline(P, 4, 12, 11, 5, [130, 95, 55], 1); dline(P, 5, 12, 12, 5, [110, 80, 45], 1); } });
regItem({ name: 'coal', label: 'Coal', fuel: 80, icon: blobIcon([38, 38, 38], [70, 70, 70]) });
regItem({ name: 'charcoal', label: 'Charcoal', fuel: 80, icon: blobIcon([60, 52, 45], [90, 80, 70]) });
regItem({ name: 'iron_ingot', label: 'Iron Ingot', icon: ingotIcon([216, 216, 220]) });
regItem({ name: 'gold_ingot', label: 'Gold Ingot', icon: ingotIcon([250, 226, 90]) });
regItem({ name: 'copper_ingot', label: 'Copper Ingot', icon: ingotIcon([224, 128, 83]) });
regItem({ name: 'iron_nugget', label: 'Iron Nugget', icon: (P) => { P.rect(5, 6, 4, 3, [216, 216, 220]); P.rect(9, 9, 3, 2, [200, 200, 206]); P.px(6, 5, [240, 240, 245]); } });
regItem({ name: 'gold_nugget', label: 'Gold Nugget', icon: (P) => { P.rect(5, 6, 4, 3, [250, 226, 90]); P.rect(9, 9, 3, 2, [230, 200, 70]); P.px(6, 5, [255, 245, 160]); } });
regItem({ name: 'diamond', label: 'Diamond', icon: (P) => { for (let y = 2; y < 14; y++) { const w = y < 6 ? (y - 1) : (13 - y); for (let x = 8 - w; x <= 8 + w - 1; x++) P.px(x, y, [98, 231, 234]); } P.vline(7, 3, 5, [190, 250, 250]); P.px(6, 4, [190, 250, 250]); } });
regItem({ name: 'emerald', label: 'Emerald', icon: (P) => { P.rect(6, 2, 4, 2, [50, 220, 110]); P.rect(5, 4, 6, 5, [23, 217, 111]); P.rect(6, 9, 4, 3, [50, 220, 110]); P.rect(4, 5, 1, 3, [40, 190, 95]); P.px(6, 4, [150, 255, 200]); } });
regItem({ name: 'lapis', label: 'Lapis Lazuli', icon: pileIcon([38, 85, 204]) });
regItem({ name: 'redstone', label: 'Redstone Dust', icon: pileIcon([255, 50, 40]) });
regItem({ name: 'flint', label: 'Flint', icon: (P) => { P.rect(6, 3, 5, 5, [55, 55, 58]); P.rect(7, 8, 3, 3, [55, 55, 58]); P.px(6, 4, [90, 90, 95]); P.px(7, 5, [90, 90, 95]); } });
regItem({ name: 'clay_ball', label: 'Clay Ball', icon: blobIcon([159, 164, 177]) });
regItem({ name: 'brick', label: 'Brick', icon: (P) => { P.rect(4, 5, 9, 6, [150, 97, 83]); P.hline(5, 4, 12, [170, 112, 96]); P.hline(10, 4, 12, [130, 82, 70]); } });
regItem({ name: 'leather', label: 'Leather', icon: (P) => { P.rect(3, 4, 10, 9, [150, 90, 55]); P.px(4, 5, [180, 120, 80]); P.rect(6, 3, 4, 1, [150, 90, 55]); P.rect(6, 13, 4, 1, [150, 90, 55]); } });
regItem({ name: 'rabbit_hide', label: 'Rabbit Hide', icon: (P) => { P.rect(4, 4, 8, 8, [190, 160, 120]); P.px(5, 5, [220, 190, 150]); P.px(10, 9, [160, 130, 95]); } });
regItem({ name: 'feather', label: 'Feather', icon: (P) => { dline(P, 4, 12, 11, 4, [235, 235, 235], 2); dline(P, 5, 13, 12, 5, [200, 200, 205], 1); } });
regItem({ name: 'string', label: 'String', icon: (P) => { dline(P, 4, 3, 11, 7, [230, 230, 230], 1); dline(P, 11, 7, 5, 12, [230, 230, 230], 1); } });
regItem({ name: 'bone', label: 'Bone', icon: (P) => { dline(P, 5, 10, 11, 4, [235, 232, 220], 2); P.rect(3, 10, 2, 3, [235, 232, 220]); P.rect(11, 2, 2, 3, [235, 232, 220]); P.px(4, 11, [200, 197, 185]); P.px(12, 3, [200, 197, 185]); } });
regItem({ name: 'bone_meal', label: 'Bone Meal', icon: pileIcon([235, 232, 220]) });
regItem({ name: 'gunpowder', label: 'Gunpowder', icon: pileIcon([100, 100, 100]) });
regItem({ name: 'slimeball', label: 'Slimeball', icon: blobIcon([140, 200, 90], [200, 255, 160]) });
regItem({ name: 'ink_sac', label: 'Ink Sac', icon: blobIcon([25, 25, 28], [60, 60, 65]) });
regItem({ name: 'sugar', label: 'Sugar', icon: pileIcon([235, 235, 240]) });
regItem({ name: 'paper', label: 'Paper', icon: (P) => { P.rect(4, 2, 8, 12, [240, 240, 238]); P.hline(2, 4, 11, [215, 215, 212]); P.vline(4, 2, 13, [215, 215, 212]); P.px(6, 5, [200, 200, 196]); } });
regItem({ name: 'book', label: 'Book', icon: (P) => { P.rect(4, 2, 9, 12, [140, 90, 50]); P.rect(5, 3, 7, 10, [235, 235, 230]); P.rect(4, 2, 2, 12, [110, 68, 38]); P.hline(7, 5, 11, [210, 210, 205]); P.hline(9, 5, 11, [210, 210, 205]); } });
regItem({ name: 'bowl', label: 'Bowl', icon: bowlIcon(null) });
regItem({ name: 'name_tag', label: 'Name Tag', icon: (P) => { P.rect(3, 5, 10, 6, [235, 235, 230]); P.rect(4, 6, 8, 4, [250, 250, 246]); dline(P, 7, 11, 10, 14, [180, 180, 180], 1); P.rect(5, 7, 6, 1, [150, 150, 150]); P.rect(5, 9, 4, 1, [150, 150, 150]); } });
regItem({ name: 'lead', label: 'Lead', icon: (P) => { for (let i = 0; i < 10; i++) P.px(4 + i, 4 + (i % 3), [180, 160, 120]); P.rect(11, 8, 3, 3, [150, 120, 80]); P.px(4, 12, [180, 160, 120]); } });
// these two always had recipes, but were never registered as items (so they crafted into blank icons)
regItem({ name: 'compass', label: 'Compass', category: 'tools', stack: 1, icon: (P) => { for (let y = 3; y < 14; y++) for (let x = 3; x < 14; x++) { const dx = (x - 8) / 5, dy = (y - 8) / 5; if (dx * dx + dy * dy < 1) P.px(x, y, dx * dx + dy * dy > 0.55 ? [70, 70, 76] : [150, 152, 160]); } dline(P, 10, 5, 7, 9, [214, 40, 36], 1); dline(P, 6, 11, 7, 9, [236, 236, 240], 1); P.px(8, 8, [30, 30, 34]); } });
regItem({ name: 'clock', label: 'Clock', category: 'tools', stack: 1, icon: (P) => { for (let y = 3; y < 14; y++) for (let x = 3; x < 14; x++) { const dx = (x - 8) / 5, dy = (y - 8) / 5; if (dx * dx + dy * dy < 1) P.px(x, y, dx * dx + dy * dy > 0.6 ? [214, 176, 60] : [236, 238, 240]); } dline(P, 8, 8, 8, 5, [40, 40, 46], 1); dline(P, 8, 8, 10, 9, [40, 40, 46], 1); P.px(8, 8, [40, 40, 46]); } });
regItem({ name: 'ender_pearl', label: 'Ender Pearl', category: 'misc', icon: (P) => { for (let y = 3; y < 13; y++) for (let x = 4; x < 12; x++) { const dx = (x - 8) / 4.2, dy = (y - 8.5) / 5.2; if (dx * dx + dy * dy < 1) P.px(x, y, [22, 66, 80]); } P.px(6, 5, [110, 200, 220]); P.px(7, 6, [90, 170, 200]); P.px(9, 9, [14, 44, 56]); }, throw: 'pearl' });
// thrown like a pearl, but it flies toward the nearest stronghold instead of where you look
regItem({ name: 'eye_of_ender', label: 'Eye of Ender', category: 'misc', stack: 16, icon: (P) => { for (let y = 2; y < 14; y++) for (let x = 3; x < 13; x++) { const dx = (x - 8) / 5, dy = (y - 8) / 6; if (dx * dx + dy * dy < 1) P.px(x, y, [30, 96, 78]); } P.rect(6, 6, 4, 4, [206, 236, 150]); P.px(7, 7, [20, 40, 30]); P.px(8, 7, [20, 40, 30]); P.px(5, 4, [120, 190, 150]); } });

/* dyes (16 colors, wool palette colors) */
for (let i = 0; i < 16; i++) {
	const c = WOOL_PALETTE[i];
	regItem({ name: 'dye_' + WOOL_COLORS[i], label: cap(WOOL_COLORS[i]) + ' Dye', icon: (P, r) => { for (let j = 0; j < 24; j++) { const x = 5 + r() * 7 | 0, y = 6 + r() * 6 | 0; P.px(x, y, [c[0] + r() * 16 - 8, c[1] + r() * 16 - 8, c[2] + r() * 16 - 8]); } } });
}

/* ------------------------------------------------------------------ farming & food */
regItem({ name: 'seeds', label: 'Wheat Seeds', category: 'food', plant: 'wheat_0', icon: (P) => { for (const [x, y] of [[5, 5], [8, 4], [11, 6], [6, 8], [9, 9], [12, 10], [7, 11], [10, 12]]) { P.px(x, y, [90, 160, 60]); P.px(x + 1, y, [110, 180, 70]); } } });
regItem({ name: 'wheat', label: 'Wheat', category: 'food', icon: (P) => { for (const x of [4, 7, 10, 13]) { P.vline(x, 3, 13, [200, 180, 80]); P.rect(x - 1, 2, 1, 3, [230, 210, 120]); P.rect(x + 1, 3, 1, 3, [230, 210, 120]); } } });
regItem({ name: 'apple', label: 'Apple', category: 'food', food: { hunger: 4, sat: 2.4 }, icon: (P) => { for (let y = 4; y < 14; y++) for (let x = 4; x < 13; x++) { const dx = (x - 8) / 4.5, dy = (y - 9) / 5; if (dx * dx + dy * dy < 1) P.px(x, y, [200, 40, 30]); } P.px(8, 3, [100, 70, 40]); P.px(8, 2, [80, 130, 50]); P.px(9, 2, [80, 130, 50]); P.px(6, 6, [240, 100, 90]); } });
regItem({ name: 'golden_apple', label: 'Golden Apple', category: 'food', food: { hunger: 4, sat: 9.6, effect: 'regen' }, icon: (P) => { for (let y = 4; y < 14; y++) for (let x = 4; x < 13; x++) { const dx = (x - 8) / 4.5, dy = (y - 9) / 5; if (dx * dx + dy * dy < 1) P.px(x, y, [245, 215, 70]); } P.px(8, 3, [180, 130, 40]); P.px(6, 6, [255, 255, 200]); } });
regItem({ name: 'bread', label: 'Bread', category: 'food', food: { hunger: 5, sat: 6 }, icon: (P) => { for (let i = 0; i < 30; i++) { const x = 3 + i / 2 | 0, y = 7 - Math.abs(Math.sin(i * 0.5)) * 3 | 0; P.rect(x, y, 2, 8 - y + 4, [190, 140, 70]); } P.px(5, 8, [220, 170, 90]); P.px(9, 10, [220, 170, 90]); } });
regItem({ name: 'cookie', label: 'Cookie', category: 'food', food: { hunger: 2, sat: 0.4 }, icon: (P) => { for (let y = 3; y < 13; y++) for (let x = 3; x < 13; x++) { const dx = (x - 8) / 5, dy = (y - 8) / 5; if (dx * dx + dy * dy < 1) P.px(x, y, [190, 150, 90]); } P.px(6, 6, [60, 40, 25]); P.px(9, 8, [60, 40, 25]); P.px(7, 10, [60, 40, 25]); } });
regItem({ name: 'porkchop', label: 'Raw Porkchop', category: 'food', food: { hunger: 3, sat: 1.8 }, icon: meatIcon([240, 130, 130], false) });
regItem({ name: 'cooked_porkchop', label: 'Cooked Porkchop', category: 'food', food: { hunger: 8, sat: 12.8 }, icon: meatIcon([180, 110, 70], true) });
regItem({ name: 'beef', label: 'Raw Beef', category: 'food', food: { hunger: 3, sat: 1.8 }, icon: meatIcon([200, 60, 60], false) });
regItem({ name: 'steak', label: 'Steak', category: 'food', food: { hunger: 8, sat: 12.8 }, icon: meatIcon([140, 85, 55], true) });
regItem({ name: 'mutton', label: 'Raw Mutton', category: 'food', food: { hunger: 2, sat: 1.2 }, icon: meatIcon([200, 70, 70], false) });
regItem({ name: 'cooked_mutton', label: 'Cooked Mutton', category: 'food', food: { hunger: 6, sat: 9.6 }, icon: meatIcon([150, 90, 60], true) });
regItem({ name: 'chicken_raw', label: 'Raw Chicken', category: 'food', food: { hunger: 2, sat: 1.2, effect: 'poison030' }, icon: meatIcon([235, 180, 170], false) });
regItem({ name: 'cooked_chicken', label: 'Cooked Chicken', category: 'food', food: { hunger: 6, sat: 7.2 }, icon: meatIcon([200, 140, 60], true) });
regItem({ name: 'rabbit_raw', label: 'Raw Rabbit', category: 'food', food: { hunger: 2, sat: 1.2 }, icon: meatIcon([190, 80, 80], false) });
regItem({ name: 'cooked_rabbit', label: 'Cooked Rabbit', category: 'food', food: { hunger: 6, sat: 9.6 }, icon: meatIcon([150, 95, 60], true) });
regItem({ name: 'fish', label: 'Raw Fish', category: 'food', food: { hunger: 2, sat: 1.2 }, icon: fishIcon([150, 160, 170]) });
regItem({ name: 'cooked_fish', label: 'Cooked Fish', category: 'food', food: { hunger: 5, sat: 6 }, icon: fishIcon([180, 150, 100]) });
regItem({ name: 'salmon', label: 'Raw Salmon', category: 'food', food: { hunger: 2, sat: 1.2 }, icon: fishIcon([220, 120, 90]) });
regItem({ name: 'cooked_salmon', label: 'Cooked Salmon', category: 'food', food: { hunger: 6, sat: 9.6 }, icon: fishIcon([190, 110, 70]) });
regItem({ name: 'carrot', label: 'Carrot', category: 'food', food: { hunger: 3, sat: 3.6 }, icon: (P) => { for (let i = 0; i < 8; i++) P.rect(4 + i, 12 - i, 1, 2 + (i > 4 ? 1 : 0), [220, 120, 30]); P.px(12, 3, [80, 150, 50]); P.px(13, 4, [80, 150, 50]); P.px(11, 4, [80, 150, 50]); P.px(13, 2, [80, 150, 50]); } });
regItem({ name: 'golden_carrot', label: 'Golden Carrot', category: 'food', food: { hunger: 6, sat: 14.4 }, icon: (P) => { for (let i = 0; i < 8; i++) P.rect(4 + i, 12 - i, 1, 2 + (i > 4 ? 1 : 0), [250, 210, 60]); P.px(12, 3, [250, 220, 70]); P.px(13, 4, [250, 220, 70]); } });
regItem({ name: 'potato', label: 'Potato', category: 'food', food: { hunger: 1, sat: 0.6 }, icon: blobIcon([200, 170, 110]) });
regItem({ name: 'baked_potato', label: 'Baked Potato', category: 'food', food: { hunger: 5, sat: 6 }, icon: blobIcon([170, 130, 75]) });
regItem({ name: 'poisonous_potato', label: 'Poisonous Potato', category: 'food', food: { hunger: 2, sat: 1.2, effect: 'poison' }, icon: (P) => { for (let y = 4; y < 13; y++) for (let x = 4; x < 13; x++) { const dx = (x - 8) / 4.5, dy = (y - 8.5) / 4.5; if (dx * dx + dy * dy < 1) P.px(x, y, [180, 170, 90]); } P.px(6, 6, [90, 140, 60]); P.px(9, 9, [90, 140, 60]); P.px(10, 6, [90, 140, 60]); } });
regItem({ name: 'beetroot', label: 'Beetroot', category: 'food', food: { hunger: 1, sat: 1.2 }, icon: (P) => { for (let y = 6; y < 14; y++) for (let x = 4; x < 12; x++) { const dx = (x - 8) / 4, dy = (y - 10) / 4; if (dx * dx + dy * dy < 1) P.px(x, y, [160, 30, 40]); } P.px(6, 7, [200, 80, 90]); P.rect(7, 3, 1, 3, [90, 130, 50]); P.px(9, 4, [90, 130, 50]); P.px(5, 4, [90, 130, 50]); } });
regItem({ name: 'beetroot_soup', label: 'Beetroot Soup', category: 'food', stack: 1, food: { hunger: 6, sat: 7.2, consume_to: 'bowl' }, icon: bowlIcon([170, 40, 50]) });
regItem({ name: 'mushroom_stew', label: 'Mushroom Stew', category: 'food', stack: 1, food: { hunger: 6, sat: 7.2, consume_to: 'bowl' }, icon: bowlIcon([180, 140, 110]) });
regItem({ name: 'melon_slice', label: 'Melon Slice', category: 'food', food: { hunger: 2, sat: 1.2 }, icon: (P) => { for (let y = 2; y < 14; y++) for (let x = 2; x < 14; x++) { if (x + y > 15 || x + y < 6) continue; P.px(x, y, [200, 50, 45]); if (x + y > 13) P.px(x, y, [110, 160, 45]); } P.px(9, 6, [40, 30, 25]); P.px(7, 8, [40, 30, 25]); P.px(10, 9, [40, 30, 25]); } });
regItem({ name: 'pumpkin_pie', label: 'Pumpkin Pie', category: 'food', food: { hunger: 8, sat: 4.8 }, icon: (P) => { for (let y = 6; y < 14; y++) for (let x = 2; x < 14; x++) { if ((x - 8) * (x - 8) / 36 + (y - 13) * (y - 13) / 49 < 1) P.px(x, y, [220, 165, 80]); } P.rect(3, 4, 10, 3, [230, 180, 90]); P.px(7, 4, [180, 110, 40]); P.px(9, 5, [180, 110, 40]); } });
regItem({ name: 'rotten_flesh', label: 'Rotten Flesh', category: 'food', food: { hunger: 4, sat: 0.8, effect: 'hunger' }, icon: (P, r) => { for (let i = 0; i < 50; i++) { const x = 3 + r() * 10 | 0, y = 4 + r() * 9 | 0; P.px(x, y, [130 + r() * 40, 90 + r() * 30, 70]); } P.px(6, 7, [70, 50, 40]); P.px(10, 10, [70, 50, 40]); } });
regItem({ name: 'spider_eye', label: 'Spider Eye', category: 'food', food: { hunger: 2, sat: 3.2, effect: 'poison' }, icon: (P) => { for (let y = 4; y < 12; y++) for (let x = 4; x < 12; x++) { const dx = (x - 8) / 4, dy = (y - 8) / 4; if (dx * dx + dy * dy < 1) P.px(x, y, [160, 40, 40]); } P.px(8, 8, [40, 20, 20]); P.px(7, 7, [40, 20, 20]); P.px(9, 7, [40, 20, 20]); P.px(8, 9, [40, 20, 20]); } });
regItem({ name: 'sweet_berries', label: 'Sweet Berries', category: 'food', food: { hunger: 2, sat: 0.4 }, icon: (P) => { for (const [cx, cy] of [[6, 7], [10, 9], [8, 12]]) { for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) if (x * x + y * y < 5) P.px(cx + x, cy + y, [190, 40, 60]); P.px(cx, cy - 1, [230, 90, 110]); } } });

/* ------------------------------------------------------------------ wool item (places white wool) */
regItem({ name: 'wool', label: 'Wool', place: 'wool_white', category: 'blocks', icon: (P, r) => { for (let y = 3; y < 14; y++) for (let x = 3; x < 14; x++) P.px(x, y, [230 + r() * 20 - 10, 232 + r() * 20 - 10, 234 + r() * 16 - 8]); P.px(5, 5, [255, 255, 255]); } });

/* ------------------------------------------------------------------ block items (auto) */
const NO_ITEM = new Set(['air', 'water', 'lava', 'end_portal', 'door_top', 'bed_foot', 'furnace_lit', 'smoker_lit', 'blast_furnace_lit', 'wheat_0', 'wheat_1', 'wheat_2', 'wheat_3', 'tall_grass', 'farmland', 'spawner']);

/** Isometric block icon drawn from atlas tiles. */
function blockIconCanvas(blockName) {
	const bdef = B.map[blockName];
	const flatShapes = new Set(['cross', 'torch', 'ladder', 'liquid', 'sign', 'none']);
	if (!bdef || flatShapes.has(bdef.shape)) {
		// flat icon = the side tile
		const tileName = bdef ? (bdef.tiles.side || bdef.tiles.all || bdef.tiles.top) : null;
		const idx = tileName ? (TileIndex[tileName] || 0) : 0;
		const cv = document.createElement('canvas');
		cv.width = TILE; cv.height = TILE;
		const ctx = cv.getContext('2d');
		ctx.imageSmoothingEnabled = false;
		ctx.drawImage(atlasCanvas, (idx % ATLAS_TILES) * TILE, Math.floor(idx / ATLAS_TILES) * TILE, TILE, TILE, 0, 0, TILE, TILE);
		return cv;
	}
	const tileUVs = (which) => {
		const t = bdef.tiles[which] || bdef.tiles.all || bdef.tiles.side || bdef.tiles.top;
		const idx = TileIndex[t] || 0;
		return [(idx % ATLAS_TILES) * TILE, Math.floor(idx / ATLAS_TILES) * TILE];
	};
	const cv = document.createElement('canvas');
	cv.width = TILE; cv.height = TILE;
	const ctx = cv.getContext('2d');
	ctx.imageSmoothingEnabled = false;
	const drawFace = (tileXY, m, dark) => {
		ctx.save();
		ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
		ctx.drawImage(atlasCanvas, tileXY[0], tileXY[1], TILE, TILE, 0, 0, 1, 1);
		if (dark > 0) { ctx.fillStyle = 'rgba(0,0,0,' + dark + ')'; ctx.fillRect(0, 0, 1, 1); }
		ctx.restore();
	};
	// isometric cube in 16x16 pixels: top rhombus, left face, right face.
	// the unit square (drawImage dest 0,0,1,1) maps through these matrices
	// into the face parallelograms in canvas-pixel units.
	drawFace(tileUVs('top'), [7.5, 3.75, -7.5, 3.75, 8, 0.5], 0);
	drawFace(tileUVs('side'), [7.5, 3.75, 0, 8, 0.5, 4.25], 0.22);
	drawFace(tileUVs('side'), [7.5, -3.75, 0, 8, 8, 8], 0.38);
	return cv;
}

/** Register an item for every placeable block. */
function registerBlockItems() {
	for (const bdef of B.list) {
		if (!bdef || bdef.id === 0) continue;
		if (NO_ITEM.has(bdef.name)) continue;
		if (I.map[bdef.name]) { I.map[bdef.name].place = bdef.name; continue; }
		regItem({
			name: bdef.name, label: bdef.label, place: bdef.name, category: 'blocks',
			stack: bdef.stack, fuel: bdef.mat === 'wood' ? 15 : 0,
			iconFn: () => blockIconCanvas(bdef.name),
		});
	}
	// fuel refinements
	if (I.map.planks) I.map.planks.fuel = 15;
	if (I.map.log_oak) I.map.log_oak.fuel = 15;
	if (I.map.log_pine) I.map.log_pine.fuel = 15;
	if (I.map.bookshelf) I.map.bookshelf.fuel = 15;
	if (I.map.coal_block) I.map.coal_block.fuel = 800;
	if (I.map.sapling_oak) I.map.sapling_oak.fuel = 5;
	if (I.map.sapling_pine) I.map.sapling_pine.fuel = 5;
	if (I.map.slabs) {}
	if (I.map.slab_wood) I.map.slab_wood.fuel = 7.5;
}

/** Get the icon canvas for an item (cached). */
const _iconCanvasCache = {};
function itemIconCanvas(itemId) {
	if (!_iconCanvasCache[itemId]) {
		const def = I.map[itemId];
		if (!def) return null;
		if (def.iconFn) _iconCanvasCache[itemId] = def.iconFn();
		else if (def.icon) _iconCanvasCache[itemId] = iconCanvas(itemId, def.icon);
		else _iconCanvasCache[itemId] = makeIcon(() => {}, 1);
	}
	return _iconCanvasCache[itemId];
}
const _iconURLCache = {};
function itemIconURL(itemId) {
	if (!_iconURLCache[itemId]) {
		const cv = itemIconCanvas(itemId);
		_iconURLCache[itemId] = cv ? cv.toDataURL() : null;
	}
	return _iconURLCache[itemId];
}
const _iconTexCache = {};
function itemIconTexture(itemId) {
	if (!_iconTexCache[itemId]) {
		const cv = itemIconCanvas(itemId);
		if (!cv) return null;
		const t = new THREE.CanvasTexture(cv);
		t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter; t.generateMipmaps = false;
		_iconTexCache[itemId] = t;
	}
	return _iconTexCache[itemId];
}

/* item queries */
function itemStackMax(id) { const d = I.map[id]; return d ? d.stack : 64; }
function itemLabel(id) { const d = I.map[id]; return d ? d.label : id; }
function isBlockItem(id) { const d = I.map[id]; return !!(d && d.place); }
function toolOf(id) { const d = I.map[id]; return d ? d.tool || null : null; }
function fuelOf(id) { const d = I.map[id]; return d ? (d.fuel || 0) : 0; }
