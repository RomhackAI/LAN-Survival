/* Mobs: boxy Minecraft-style models, AI, spawning, drops. */
'use strict';

/* ------------------------------------------------------------------ model kit */
function mkPart(parent, w, h, d, color, px, py, pz, pivotTop) {
	const geo = new THREE.BoxGeometry(w, h, d);
	if (pivotTop) geo.translate(0, -h / 2, 0);
	const mat = new THREE.MeshBasicMaterial({ color });
	mat.userData.base = new THREE.Color(color);
	const m = new THREE.Mesh(geo, mat);
	m.position.set(px, py, pz);
	parent.add(m);
	return m;
}
function mkEyes(parent, y, z, dx, color) {
	mkPart(parent, 0.08, 0.06, 0.04, color || 0x181818, -dx, y, z);
	mkPart(parent, 0.08, 0.06, 0.04, color || 0x181818, dx, y, z);
}

/* ------------------------------------------------------------------ defs */
/** Boxy spider: `coat` is the body colour, `eye` the colour of its four eyes. */
function spiderModel(coat, head, eye) {
	return (g) => {
		const body = mkPart(g, 0.8, 0.42, 0.8, coat, 0, 0.5, 0.15);
		const hd = mkPart(g, 0.44, 0.36, 0.4, head, 0, 0.48, -0.5);
		mkPart(hd, 0.1, 0.07, 0.04, eye, -0.1, 0.05, -0.2);
		mkPart(hd, 0.1, 0.07, 0.04, eye, 0.1, 0.05, -0.2);
		mkPart(hd, 0.07, 0.05, 0.04, eye, -0.17, -0.02, -0.2);
		mkPart(hd, 0.07, 0.05, 0.04, eye, 0.17, -0.02, -0.2);
		const legs = [];
		for (let i = 0; i < 4; i++) {
			const z = -0.25 + i * 0.2;
			const l1 = mkPart(g, 0.55, 0.08, 0.08, coat, -0.5, 0.55, z);
			l1.rotation.z = 0.5;
			const l2 = mkPart(g, 0.55, 0.08, 0.08, coat, 0.5, 0.55, z);
			l2.rotation.z = -0.5;
			legs.push(l1, l2);
		}
		return { legs, head: hd, body };
	};
}

const MOB_DEFS = {
	pig: {
		hp: 10, speed: 1.6, w: 0.45, h: 0.9, passive: true, sound: 'pig', aggro: 0,
		drops: [{ id: 'porkchop', mn: 1, mx: 3 }],
		build(g) {
			const legs = [];
			for (const [x, z] of [[-0.18, -0.32], [0.18, -0.32], [-0.18, 0.32], [0.18, 0.32]])
				legs.push(mkPart(g, 0.22, 0.36, 0.22, 0xf0a0a0, x, 0.36, z, true));
			const body = mkPart(g, 0.62, 0.5, 1.0, 0xf0a0a0, 0, 0.6, 0);
			const head = mkPart(g, 0.5, 0.5, 0.45, 0xf0a0a0, 0, 0.66, -0.62);
			mkPart(head, 0.24, 0.16, 0.06, 0xdd8484, 0, -0.06, -0.24);
			mkEyes(head, 0.1, -0.22, 0.13);
			return { legs, head, body };
		},
	},
	cow: {
		hp: 10, speed: 1.4, w: 0.45, h: 1.4, passive: true, sound: 'cow', milkable: true, aggro: 0,
		drops: [{ id: 'beef', mn: 1, mx: 3 }, { id: 'leather', mn: 0, mx: 2 }],
		build(g) {
			const legs = [];
			for (const [x, z] of [[-0.2, -0.35], [0.2, -0.35], [-0.2, 0.35], [0.2, 0.35]])
				legs.push(mkPart(g, 0.24, 0.65, 0.24, 0x8a6a52, x, 0.65, z, true));
			const body = mkPart(g, 0.68, 0.55, 1.1, 0x6b4a35, 0, 0.92, 0);
			mkPart(g, 0.68, 0.25, 0.35, 0xe8dcc8, 0, 0.7, 0.3);
			const head = mkPart(g, 0.45, 0.5, 0.45, 0x6b4a35, 0, 1.12, -0.68);
			mkPart(head, 0.34, 0.22, 0.1, 0xe8dcc8, 0, -0.1, -0.2);
			mkPart(head, 0.08, 0.08, 0.08, 0xd8d8d8, -0.26, 0.24, 0);
			mkPart(head, 0.08, 0.08, 0.08, 0xd8d8d8, 0.26, 0.24, 0);
			mkEyes(head, 0.12, -0.2, 0.14);
			return { legs, head, body };
		},
	},
	sheep: {
		hp: 8, speed: 1.4, w: 0.45, h: 1.25, passive: true, sound: 'sheep', shearable: true, aggro: 0,
		drops: [{ id: 'mutton', mn: 1, mx: 2 }, { id: 'wool', mn: 1, mx: 1 }],
		build(g) {
			const legs = [];
			for (const [x, z] of [[-0.18, -0.32], [0.18, -0.32], [-0.18, 0.32], [0.18, 0.32]])
				legs.push(mkPart(g, 0.2, 0.55, 0.2, 0xd8d0c0, x, 0.55, z, true));
			const body = mkPart(g, 0.72, 0.62, 1.05, 0xeeeae2, 0, 0.85, 0);
			const head = mkPart(g, 0.42, 0.42, 0.4, 0xd8cfc2, 0, 1.02, -0.62);
			mkEyes(head, 0.08, -0.18, 0.12);
			return { legs, head, body };
		},
	},
	chicken: {
		hp: 4, speed: 1.3, w: 0.25, h: 0.7, passive: true, sound: 'chicken', aggro: 0, laysEggs: true, slowFall: true,
		drops: [{ id: 'chicken_raw', mn: 1, mx: 1 }, { id: 'feather', mn: 0, mx: 2 }],
		build(g) {
			const legs = [];
			for (const x of [-0.09, 0.09]) legs.push(mkPart(g, 0.08, 0.28, 0.08, 0xe8b83a, x, 0.28, 0.02, true));
			const body = mkPart(g, 0.4, 0.4, 0.55, 0xf0f0ea, 0, 0.5, 0);
			const head = mkPart(g, 0.26, 0.3, 0.24, 0xf0f0ea, 0, 0.78, -0.2);
			mkPart(head, 0.14, 0.08, 0.1, 0xe8a020, 0, -0.04, -0.16);
			mkPart(head, 0.1, 0.1, 0.06, 0xd03030, 0, -0.14, -0.1);
			mkPart(head, 0.06, 0.1, 0.1, 0xd03030, 0, 0.2, 0);
			mkEyes(head, 0.06, -0.12, 0.08);
			const wings = [mkPart(g, 0.08, 0.3, 0.4, 0xe8e8e0, -0.24, 0.55, 0), mkPart(g, 0.08, 0.3, 0.4, 0xe8e8e0, 0.24, 0.55, 0)];
			return { legs, head, body, wings };
		},
	},
	rabbit: {
		hp: 3, speed: 2.2, w: 0.22, h: 0.5, passive: true, aggro: 0,
		drops: [{ id: 'rabbit_raw', mn: 0, mx: 1 }, { id: 'rabbit_hide', mn: 0, mx: 1 }],
		build(g) {
			const legs = [];
			for (const [x, z] of [[-0.1, -0.12], [0.1, -0.12], [-0.1, 0.12], [0.1, 0.12]])
				legs.push(mkPart(g, 0.1, 0.2, 0.1, 0xb89878, x, 0.2, z, true));
			const body = mkPart(g, 0.35, 0.3, 0.5, 0xb89878, 0, 0.34, 0);
			const head = mkPart(g, 0.3, 0.26, 0.26, 0xb89878, 0, 0.44, -0.3);
			mkPart(head, 0.07, 0.22, 0.1, 0xb89878, -0.08, 0.22, 0);
			mkPart(head, 0.07, 0.22, 0.1, 0xb89878, 0.08, 0.22, 0);
			mkEyes(head, 0.04, -0.12, 0.09);
			return { legs, head, body };
		},
	},
	wolf: {
		hp: 8, speed: 3.0, w: 0.3, h: 0.85, passive: true, neutral: true, tameable: true, sound: 'wolf', aggro: 0,
		drops: [],
		build(g) {
			const legs = [];
			for (const [x, z] of [[-0.13, -0.22], [0.13, -0.22], [-0.13, 0.22], [0.13, 0.22]])
				legs.push(mkPart(g, 0.14, 0.42, 0.14, 0xb0b0b0, x, 0.42, z, true));
			const body = mkPart(g, 0.42, 0.42, 0.72, 0xb8b8b8, 0, 0.6, 0);
			const head = mkPart(g, 0.36, 0.36, 0.36, 0xc4c4c4, 0, 0.72, -0.42);
			mkPart(head, 0.16, 0.12, 0.14, 0xa8a8a8, 0, -0.06, -0.22);
			mkPart(head, 0.1, 0.16, 0.06, 0xa8a8a8, -0.13, 0.22, 0.04);
			mkPart(head, 0.1, 0.16, 0.06, 0xa8a8a8, 0.13, 0.22, 0.04);
			mkEyes(head, 0.06, -0.16, 0.1);
			const tail = mkPart(g, 0.12, 0.12, 0.34, 0xb0b0b0, 0, 0.58, 0.42);
			return { legs, head, body, tail };
		},
	},
	bat: {
		hp: 5, speed: 2.5, w: 0.25, h: 0.45, passive: true, flies: true, aggro: 0, drops: [],
		build(g) {
			const body = mkPart(g, 0.25, 0.22, 0.16, 0x4a3a30, 0, 0.25, 0);
			const head = mkPart(g, 0.2, 0.2, 0.18, 0x4a3a30, 0, 0.38, -0.05);
			mkPart(head, 0.06, 0.12, 0.04, 0x4a3a30, -0.07, 0.14, 0);
			mkPart(head, 0.06, 0.12, 0.04, 0x4a3a30, 0.07, 0.14, 0);
			const wings = [mkPart(g, 0.32, 0.06, 0.2, 0x3a2e26, -0.26, 0.3, 0.06), mkPart(g, 0.32, 0.06, 0.2, 0x3a2e26, 0.26, 0.3, 0.06)];
			return { legs: [], head, body, wings };
		},
	},
	zombie: {
		hp: 20, speed: 1.9, w: 0.3, h: 1.95, passive: false, aggro: 18, damage: 3, burns: true, sound: 'zombie',
		drops: [{ id: 'rotten_flesh', mn: 0, mx: 2 }],
		dropsRare: [{ id: 'carrot', chance: 0.05 }, { id: 'potato', chance: 0.05 }],
		build(g) {
			const legs = [];
			for (const x of [-0.13, 0.13]) legs.push(mkPart(g, 0.24, 0.75, 0.24, 0x35466b, x, 0.75, 0, true));
			const body = mkPart(g, 0.55, 0.75, 0.3, 0x3a7a5a, 0, 1.12, 0);
			const arms = [];
			for (const x of [-0.4, 0.4]) {
				const a = mkPart(g, 0.22, 0.75, 0.22, 0x4a8a66, x, 1.42, 0, true);
				a.rotation.x = -Math.PI / 2.2;
				arms.push(a);
			}
			const head = mkPart(g, 0.5, 0.5, 0.5, 0x5a9a6a, 0, 1.75, 0);
			mkEyes(head, 0.08, -0.24, 0.13, 0x203018);
			return { legs, head, body, arms };
		},
	},
	skeleton: {
		hp: 20, speed: 2.0, w: 0.3, h: 1.95, passive: false, aggro: 18, ranged: true, burns: true, sound: 'skeleton',
		drops: [{ id: 'bone', mn: 0, mx: 2 }, { id: 'arrow', mn: 0, mx: 2 }],
		build(g) {
			const legs = [];
			for (const x of [-0.11, 0.11]) legs.push(mkPart(g, 0.16, 0.75, 0.16, 0xd8d8d0, x, 0.75, 0, true));
			const body = mkPart(g, 0.5, 0.75, 0.22, 0xc8c8c0, 0, 1.12, 0);
			const arms = [];
			for (const x of [-0.34, 0.34]) {
				const a = mkPart(g, 0.16, 0.75, 0.16, 0xd8d8d0, x, 1.42, 0, true);
				arms.push(a);
			}
			const head = mkPart(g, 0.5, 0.5, 0.5, 0xe0e0d8, 0, 1.75, 0);
			mkEyes(head, 0.08, -0.24, 0.13, 0x303030);
			const bow = mkPart(g, 0.06, 0.5, 0.06, 0x8a6a3a, -0.34, 1.1, -0.2);
			bow.rotation.x = Math.PI / 2;
			return { legs, head, body, arms };
		},
	},
	spider: {
		hp: 16, speed: 2.7, w: 0.65, h: 0.85, passive: false, aggro: 14, damage: 2, neutralDay: true, sound: 'spider',
		drops: [{ id: 'string', mn: 0, mx: 2 }],
		build: spiderModel(0x28221e, 0x322a24, 0xc03030),
	},
	// cave spiders: small, always hostile, and their bite is poisonous - but they do not burn in the sun
	cave_spider: {
		hp: 12, speed: 3.0, w: 0.42, h: 0.6, passive: false, aggro: 15, damage: 1, poison: 5, webWalker: true, scale: 0.6, sound: 'spider',
		drops: [{ id: 'string', mn: 0, mx: 2 }], dropsRare: [{ id: 'spider_eye', chance: 0.5 }],
		build: spiderModel(0x1c2a3c, 0x243650, 0xe05010),
	},
	creeper: {
		hp: 20, speed: 1.9, w: 0.3, h: 1.7, passive: false, aggro: 16, explodes: true,
		drops: [{ id: 'gunpowder', mn: 0, mx: 2 }],
		build(g) {
			const legs = [];
			for (const [x, z] of [[-0.14, -0.16], [0.14, -0.16], [-0.14, 0.16], [0.14, 0.16]])
				legs.push(mkPart(g, 0.24, 0.34, 0.26, 0x4a9a3a, x, 0.34, z, true));
			const body = mkPart(g, 0.5, 0.85, 0.32, 0x54a444, 0, 0.76, 0);
			const head = mkPart(g, 0.55, 0.55, 0.55, 0x5eb04a, 0, 1.42, 0);
			mkPart(head, 0.13, 0.13, 0.05, 0x141414, -0.13, 0.06, -0.26);
			mkPart(head, 0.13, 0.13, 0.05, 0x141414, 0.13, 0.06, -0.26);
			mkPart(head, 0.13, 0.22, 0.05, 0x141414, 0, -0.1, -0.26);
			mkPart(head, 0.1, 0.1, 0.05, 0x141414, -0.16, -0.14, -0.26);
			mkPart(head, 0.1, 0.1, 0.05, 0x141414, 0.16, -0.14, -0.26);
			return { legs, head, body };
		},
	},
	slime: {
		hp: 16, speed: 1.2, w: 0.5, h: 1.0, passive: false, aggro: 12, splits: true, contact: 2, sound: 'slime',
		drops: [{ id: 'slimeball', mn: 0, mx: 2 }],
		build(g) {
			const body = mkPart(g, 0.98, 0.98, 0.98, 0x58c858, 0, 0.5, 0);
			body.material.transparent = true;
			body.material.opacity = 0.75;
			const core = mkPart(g, 0.5, 0.5, 0.5, 0x38a838, 0, 0.45, 0);
			mkPart(g, 0.12, 0.12, 0.04, 0x181818, -0.18, 0.6, -0.48);
			mkPart(g, 0.12, 0.12, 0.04, 0x181818, 0.18, 0.6, -0.48);
			return { legs: [], head: body, body, core };
		},
	},
	enderman: {
		hp: 40, speed: 3.4, w: 0.35, h: 2.9, passive: false, aggro: 0, teleporter: true, eyes: true,
		drops: [{ id: 'ender_pearl', mn: 0, mx: 1 }],
		build(g) {
			const black = 0x16121c;
			const legs = [];
			for (const x of [-0.11, 0.11]) legs.push(mkPart(g, 0.14, 1.35, 0.14, black, x, 1.35, 0.05, true));
			const body = mkPart(g, 0.5, 0.85, 0.26, black, 0, 1.78, 0);
			const arms = [];
			for (const x of [-0.33, 0.33]) arms.push(mkPart(g, 0.12, 1.25, 0.12, black, x, 2.1, 0.1, true));
			const head = mkPart(g, 0.46, 0.46, 0.46, black, 0, 2.68, 0);
			// glowing purple eyes
			mkPart(head, 0.15, 0.05, 0.04, 0xc06aff, -0.11, 0.04, -0.24);
			mkPart(head, 0.15, 0.05, 0.04, 0xc06aff, 0.11, 0.04, -0.24);
			return { legs, head, body, arms };
		},
	},
	squid: {
		hp: 10, speed: 1.0, w: 0.4, h: 0.9, passive: true, aquatic: true, aggro: 0,
		drops: [{ id: 'ink_sac', mn: 0, mx: 2 }],
		build(g) {
			const body = mkPart(g, 0.72, 0.75, 0.85, 0x2a4a66, 0, 0.75, 0);
			mkPart(body, 0.18, 0.14, 0.04, 0xd8d8e0, -0.16, 0.1, -0.45);
			mkPart(body, 0.18, 0.14, 0.04, 0xd8d8e0, 0.16, 0.1, -0.45);
			const tentacles = [];
			for (const [x, z] of [[-0.22, -0.25], [0.22, -0.25], [-0.22, 0.25], [0.22, 0.25], [0, -0.28], [0, 0.28]]) {
				tentacles.push(mkPart(g, 0.1, 0.45, 0.1, 0x223d56, x, 0.42, z, true));
			}
			return { legs: tentacles, head: body, body };
		},
	},
	villager: {
		hp: 20, speed: 1.5, w: 0.3, h: 1.95, passive: true, villager: true, aggro: 0, sound: 'villager',
		drops: [],
		build(g) {
			const robe = 0x8a6a4a;   // recoloured per profession after construction
			const legs = [];
			for (const x of [-0.12, 0.12]) legs.push(mkPart(g, 0.22, 0.72, 0.22, 0x5a4a3a, x, 0.72, 0, true));
			const body = mkPart(g, 0.54, 0.78, 0.3, robe, 0, 1.11, 0);
			// folded arms resting in front
			const arms = [mkPart(g, 0.56, 0.2, 0.18, robe, 0, 1.3, -0.22)];
			const head = mkPart(g, 0.5, 0.5, 0.5, 0xc8a078, 0, 1.78, 0);
			mkPart(head, 0.5, 0.1, 0.5, 0x4a3525, 0, 0.2, 0);                       // hair
			mkPart(head, 0.1, 0.07, 0.04, 0x2a2a3a, -0.12, 0.06, -0.25);           // eyes
			mkPart(head, 0.1, 0.07, 0.04, 0x2a2a3a, 0.12, 0.06, -0.25);
			mkPart(head, 0.1, 0.18, 0.1, 0xb08860, 0, -0.04, -0.27);               // the nose
			return { legs, head, body, arms };
		},
	},
	// pillagers guard their outpost with crossbows; they never burn in daylight and
	// shoot villagers on sight
	pillager: {
		hp: 24, speed: 2.5, w: 0.3, h: 1.95, passive: false, aggro: 22, ranged: true, hatesVillagers: true, patrol: 26,
		shootCd: 2.6, arrowSpeed: 26, arrowDmg: 4, want: 11, sound: 'pillager',
		drops: [{ id: 'arrow', mn: 0, mx: 2 }], dropsRare: [{ id: 'crossbow', chance: 0.08 }, { id: 'emerald', chance: 0.06 }],
		build(g) {
			const skin = 0xc4b4a4, coat = 0x6a6e66;   // pale grey skin, a grey-green coat
			const legs = [];
			for (const x of [-0.13, 0.13]) legs.push(mkPart(g, 0.24, 0.75, 0.24, 0x6b6058, x, 0.75, 0, true));
			const body = mkPart(g, 0.55, 0.75, 0.3, coat, 0, 1.12, 0);
			// both arms held out, leveling a crossbow
			const arms = [];
			for (const x of [-0.4, 0.4]) {
				const a = mkPart(g, 0.22, 0.7, 0.22, coat, x, 1.42, 0, true);
				a.rotation.x = -Math.PI / 2.1;
				arms.push(a);
			}
			mkPart(g, 0.5, 0.08, 0.1, 0x7a5a34, 0, 1.42, -0.6);                 // the crossbow's stock
			mkPart(g, 0.08, 0.4, 0.08, 0x9a9aa0, 0, 1.42, -0.62);              // ... and its steel limb
			const head = mkPart(g, 0.5, 0.5, 0.5, skin, 0, 1.75, 0);
			mkPart(head, 0.36, 0.07, 0.05, 0x2e2620, 0, 0.1, -0.24);           // one thick, angry eyebrow
			mkPart(head, 0.1, 0.06, 0.04, 0x1c1c22, -0.12, 0.01, -0.24);
			mkPart(head, 0.1, 0.06, 0.04, 0x1c1c22, 0.12, 0.01, -0.24);
			mkPart(head, 0.12, 0.2, 0.12, 0xa08f80, 0, -0.05, -0.27);          // the long nose
			return { legs, head, body, arms };
		},
	},
};

/** What each villager profession buys and sells: [give id, give count, get id, get count]. */
const VILLAGER_ROBES = { farmer: 0xa8893a, librarian: 0xd8d8cc, blacksmith: 0x4a4a4a, butcher: 0xa83a3a, none: 0x6a8a4a };
const VILLAGER_TITLES = { farmer: 'Farmer', librarian: 'Librarian', blacksmith: 'Blacksmith', butcher: 'Butcher', none: 'Villager' };
const VILLAGER_TRADES = {
	farmer: [['wheat', 12, 'emerald', 1], ['potato', 10, 'emerald', 1], ['emerald', 1, 'bread', 6], ['emerald', 1, 'carrot', 4], ['emerald', 1, 'apple', 3]],
	butcher: [['beef', 8, 'emerald', 1], ['mutton', 6, 'emerald', 1], ['chicken_raw', 6, 'emerald', 1], ['emerald', 1, 'steak', 5], ['emerald', 1, 'cooked_chicken', 4]],
	librarian: [['paper', 10, 'emerald', 1], ['emerald', 1, 'book', 1], ['emerald', 3, 'bookshelf', 1], ['emerald', 2, 'bookshelf', 1], ['emerald', 1, 'paper', 6]],
	blacksmith: [['iron_ingot', 5, 'emerald', 1], ['coal', 10, 'emerald', 1], ['emerald', 3, 'iron_pickaxe', 1], ['emerald', 4, 'iron_sword', 1], ['emerald', 1, 'torch', 12], ['emerald', 2, 'iron_helmet', 1]],
	none: [['wheat', 14, 'emerald', 1], ['emerald', 1, 'bread', 4]],
};

/* ------------------------------------------------------------------ mob */
class Mob {
	constructor(type, world, x, y, z, opts) {
		opts = opts || {};
		this.type = type;
		this.def = MOB_DEFS[type];
		this.world = world;
		this.body = new VoxelBody(world, this.def.w, this.def.h);
		this.body.pos = { x, y, z };
		this.hp = opts.hp || this.def.hp;
		this.maxHp = this.def.hp;
		this.group = new THREE.Group();
		this.parts = this.def.build(this.group);
		this.mats = [];
		this.group.traverse((o) => { if (o.material) this.mats.push(o.material); });
		this.walkPhase = Math.random() * 10;
		this.wanderTimer = Math.random() * 3;
		this.wander = null;
		this.attackCd = 0;
		this.hurtT = 0;
		this.dieT = -1;
		this.fuse = 0;
		this.angry = 0;
		this.tamed = false;
		this.sitting = false;
		this.sheared = false;
		this.woolTimer = 0;
		this.eggTimer = 120 + Math.random() * 240;
		this.burnT = 0;
		this.lightTimer = 0;
		this.name = opts.name || '';
		this.hopCd = 0;
		this.size = opts.size || 1;   // slime size
		this.flightTarget = null;
		this.targetMob = null;
		this.lastSound = Math.random() * 8;
		this.home = null;             // villagers: the centre of their village; guards: their post
		this.captiveOf = null;        // a villager held in a structure's cell or cage
		if (this.def.scale) this.group.scale.setScalar(this.def.scale);
		if (type === 'villager') {
			// the robe shows the profession: straw-gold farmer, white librarian, ...
			this.profession = opts.profession && VILLAGER_ROBES[opts.profession] ? opts.profession : 'none';
			const robe = VILLAGER_ROBES[this.profession];
			for (const part of [this.parts.body, ...this.parts.arms]) {
				part.material.userData.base.setHex(robe);
				part.material.color.setHex(robe);
			}
		}
	}

	get pos() { return this.body.pos; }

	takeDamage(n, knockDir, byPlayer) {
		if (this.dieT >= 0) return;
		this.hp -= n;
		this.hurtT = 0.35;
		Sfx.play('mobhurt', 1);
		if (this.def.passive && !this.def.neutral) { this.fleeT = 6; this.fleeFrom = null; }   // animals run when hurt
		if (knockDir) {
			this.body.vel.x += knockDir.x * 7;
			this.body.vel.z += knockDir.z * 7;
			this.body.vel.y = Math.max(this.body.vel.y, 4.5);
		}
		if (byPlayer) {
			this.angry = 12;
			if (this.def.neutral) this.targetPlayer = true;
		}
		if (this.hp <= 0) this.die(byPlayer);
	}

	die(byPlayer) {
		this.dieT = 0;
		// drops
		if (byPlayer !== false) {
			for (const d of this.def.drops || []) {
				const n = d.mn + Math.floor(Math.random() * (d.mx - d.mn + 1));
				if (n > 0) this.spawnDrop(d.id, n);
			}
			for (const d of this.def.dropsRare || []) {
				if (Math.random() < d.chance) this.spawnDrop(d.id, 1);
			}
		}
	}

	spawnDrop(id, count) {
		if (this.onDrop) this.onDrop(this.body.pos.x, this.body.pos.y + 0.5, this.body.pos.z, { id, count, dur: item(id)?.maxDur || 0 });
	}

	update(dt, ctx) {
		const { player, dayNight, effects } = ctx;
		if (this.dieT >= 0) {
			this.dieT += dt;
			this.group.rotation.z = Math.min(Math.PI / 2, this.dieT * 5);
			if (this.dieT > 0.5) this.dead = true;
			return;
		}
		const b = this.body;
		b.sample();
		const p = player.body.pos;
		const dx = p.x - b.pos.x, dz = p.z - b.pos.z;
		const dist = Math.hypot(dx, dz);
		const dy = p.y - b.pos.y;

		this.attackCd -= dt;
		this.angry = Math.max(0, this.angry - dt);
		this.hurtT = Math.max(0, this.hurtT - dt);
		this.lastSound -= dt;
		if (this.lastSound <= 0) {
			this.lastSound = 6 + Math.random() * 10;
			if (this.def.sound && dist < 18) Sfx.play(this.def.sound, Math.max(0.05, 1 - dist / 20));
		}

		const dayF = dayNight.dayFactor;
		// burning in sunlight
		if (this.def.burns && dayF > 0.65) {
			const sky = this.world.getSky(Math.floor(b.pos.x), Math.floor(b.pos.y + this.def.h * 0.8), Math.floor(b.pos.z));
			if (sky >= 14) {
				this.burnT += dt;
				if (Math.random() < dt * 6) effects.fireParticles(b.pos.x, b.pos.y + this.def.h * 0.7, b.pos.z);
				if (this.burnT > 0.5) { this.burnT = 0; this.takeDamage(2, null, false); }
			}
		}

		// --- enderman: aggro when the player looks at its eyes, teleports ---
		if (this.type === 'enderman') {
			if (!player.dead && dist < 26 && dayF < 0.6) {
				// is the player looking at the enderman's head?
				const eye = player.eye();
				const hx = b.pos.x - eye.x, hy = (b.pos.y + 2.6) - eye.y, hz = b.pos.z - eye.z;
				const hl = Math.hypot(hx, hy, hz) || 1;
				const look = player.lookDir();
				const dot = (hx / hl) * look.x + (hy / hl) * look.y + (hz / hl) * look.z;
				if (dot > 0.982) {
					if (this.angry <= 0) {
						this.angry = 20;
						Sfx.play('teleport', 0.8);
						ctx.effects.burst(b.pos.x, b.pos.y + 1.5, b.pos.z, [180, 90, 255], 16, 2, 2, { g: -1, life: 0.8 });
					} else this.angry = 20;
				}
			}
			this.tpCd = (this.tpCd || 0) - dt;
			if (this.angry > 0) {
				if (this.tpCd <= 0 && dist > 1.6) {
					this.tpCd = 2 + Math.random() * 2.2;
					this.teleportNear(player);
				}
				if (dist < 1.8 && this.attackCd <= 0) {
					this.attackCd = 1;
					player.damage(6, 'mob');
				}
				if (dist > 30) { this.angry = 0; this.teleportAway(player); }
			}
			// water hurts & scatters them
			if (b.inWater) {
				this.waterT = (this.waterT || 0) + dt;
				if (this.waterT > 0.4) { this.waterT = 0; this.takeDamage(1, null, false); this.teleportAway(player); }
			}
			// endermen don't take the generic hostile path
			if (this.angry <= 0) {
				this.wanderTimer -= dt;
				if (this.wanderTimer <= 0) {
					this.wanderTimer = 3 + Math.random() * 5;
					const a = Math.random() * Math.PI * 2;
					this.wander = Math.random() < 0.5 ? { x: b.pos.x + Math.cos(a) * 10, z: b.pos.z + Math.sin(a) * 10 } : null;
				}
				let mX = 0, mZ = 0;
				if (this.wander) {
					const wdx = this.wander.x - b.pos.x, wdz = this.wander.z - b.pos.z;
					const wl = Math.hypot(wdx, wdz);
					if (wl > 0.8) { mX = wdx / wl; mZ = wdz / wl; } else this.wander = null;
				}
				const spd = this.def.speed * 0.4;
				b.vel.x += (mX * spd - b.vel.x) * Math.min(1, 8 * dt);
				b.vel.z += (mZ * spd - b.vel.z) * Math.min(1, 8 * dt);
				b.vel.y -= 28 * dt;
				b.onGround = false;
				const hit = b.move(dt);
				if ((hit.x || hit.z) && b.onGround && (mX !== 0 || mZ !== 0)) b.vel.y = 8;
				this.animateWalk(dt, 0.5);
				this.updateVisual(dt, ctx, mX, mZ, dist, this.angry > 0);
				return;
			}
		}

		// --- squid: swims in water, flops on land ---
		if (this.def.aquatic) {
			this.wanderTimer -= dt;
			if (this.wanderTimer <= 0 || !this.wander) {
				this.wanderTimer = 2 + Math.random() * 3;
				const a = Math.random() * Math.PI * 2;
				this.wander = { x: b.pos.x + Math.cos(a) * 6, y: b.pos.y + (Math.random() - 0.5) * 3, z: b.pos.z + Math.sin(a) * 6 };
			}
			if (b.inWater) {
				const tdx = this.wander.x - b.pos.x, tdy = this.wander.y - b.pos.y, tdz = this.wander.z - b.pos.z;
				const l = Math.hypot(tdx, tdy, tdz) || 1;
				b.vel.x += (tdx / l * 1.4 - b.vel.x) * Math.min(1, 3 * dt);
				b.vel.y += (tdy / l * 1.1 - b.vel.y) * Math.min(1, 3 * dt);
				b.vel.z += (tdz / l * 1.4 - b.vel.z) * Math.min(1, 3 * dt);
				b.vel.y += Math.sin(performance.now() / 600) * 0.4 * dt;
			} else {
				// flop helplessly on land
				b.vel.y -= 20 * dt;
				b.vel.x *= 0.98; b.vel.z *= 0.98;
				if (b.onGround && Math.random() < dt * 2) { b.vel.y = 3.5; b.vel.x += (Math.random() - 0.5) * 2; b.vel.z += (Math.random() - 0.5) * 2; }
			}
			b.onGround = false;
			b.move(dt);
			this.animateWalk(dt, 0.3);
			this.updateVisual(dt, ctx, b.vel.x, b.vel.z, dist, false);
			return;
		}

		let moveX = 0, moveZ = 0, speed = this.def.speed;
		const hostileToPlayer = !this.def.passive && (this.angry > 0 || !this.def.neutralDay || dayF < 0.5) && !player.isCreative() && !player.dead;
		const isAggro = (this.def.aggro > 0 && dist < this.def.aggro && Math.abs(dy) < 8) || this.angry > 0;
		// mobs bound to a place (guards, captives) do not chase anyone beyond its radius
		const homeDist = this.home ? Math.hypot(this.home.x - b.pos.x, this.home.z - b.pos.z) : 0;
		const farFromHome = !!this.home && homeDist > (this.def.patrol || 12);

		if (this.def.flies) {
			// bat: flappy random flight
			this.flightTimer = (this.flightTimer || 0) - dt;
			if (this.flightTimer <= 0 || !this.flightTarget) {
				this.flightTimer = 2 + Math.random() * 3;
				this.flightTarget = { x: b.pos.x + (Math.random() - 0.5) * 14, y: Math.max(8, b.pos.y + (Math.random() - 0.3) * 8), z: b.pos.z + (Math.random() - 0.5) * 14 };
			}
			const tdx = this.flightTarget.x - b.pos.x, tdy = this.flightTarget.y - b.pos.y, tdz = this.flightTarget.z - b.pos.z;
			const l = Math.hypot(tdx, tdy, tdz) || 1;
			b.vel.x += (tdx / l * 4 - b.vel.x) * dt * 3;
			b.vel.y += (tdy / l * 2.5 - b.vel.y) * dt * 3;
			b.vel.z += (tdz / l * 4 - b.vel.z) * dt * 3;
			if (this.parts.wings) for (const w of this.parts.wings) w.rotation.x = Math.sin(performance.now() / 50) * 0.8;
		} else if (this.def.splits) {
			// slime: hop toward player
			this.hopCd -= dt;
			if (b.onGround && this.hopCd <= 0) {
				this.hopCd = 1.2 + Math.random() * 0.8;
				let ax = 0, az = 0;
				if (isAggro && hostileToPlayer && dist < 14) { ax = dx / dist; az = dz / dist; }
				else { const a = Math.random() * Math.PI * 2; ax = Math.cos(a); az = Math.sin(a); }
				b.vel.x = ax * 3.4; b.vel.z = az * 3.4; b.vel.y = 6.2;
				Sfx.play('slime', 0.5);
			}
			// contact damage
			if (isAggro && hostileToPlayer && dist < 1.3 && Math.abs(dy) < 1.5 && this.attackCd <= 0) {
				this.attackCd = 1;
				player.damage(this.def.contact || 2, 'mob');
			}
		} else if (this.tamed) {
			// tamed wolf: follow / sit / fight for the player
			if (this.sitting) { b.vel.x *= 0.8; b.vel.z *= 0.8; }
			else if (dist > 32) { b.pos.x = p.x; b.pos.z = p.z; b.pos.y = p.y + 1; }
			else if (dist > 4) { moveX = dx / dist; moveZ = dz / dist; speed = 3.4; }
			else { b.vel.x *= 0.8; b.vel.z *= 0.8; }
			// attack nearby hostiles
			if (!this.targetMob || this.targetMob.dead) {
				this.targetMob = null;
				for (const m of ctx.mobs.mobs) {
					if (m === this || m.def.passive || m.tamed) continue;
					const md = Math.hypot(m.pos.x - p.x, m.pos.z - p.z);
					if (md < 7) { this.targetMob = m; break; }
				}
			}
			if (this.targetMob && !this.sitting) {
				const m = this.targetMob;
				const tdx = m.pos.x - b.pos.x, tdz = m.pos.z - b.pos.z;
				const tl = Math.hypot(tdx, tdz) || 1;
				moveX = tdx / tl; moveZ = tdz / tl; speed = 3.6;
				if (tl < 1.4 && this.attackCd <= 0) {
					this.attackCd = 0.8;
					m.takeDamage(4, { x: tdx / tl, z: tdz / tl }, player);
				}
			}
		} else if (this.def.passive || (this.def.neutralDay && dayF >= 0.5 && this.angry <= 0 && !this.tamed)) {
			// peaceful wandering / fleeing
			if (this.angry > 0 && this.def.neutral) {
				// angry wolf attacks
				if (dist < 1.6 && this.attackCd <= 0) { this.attackCd = 1; player.damage(3, 'mob'); }
				if (dist < 14) { moveX = -dx / dist; moveZ = -dz / dist; speed = this.def.speed * 1.6; }
			} else if (this.fleeT > 0) {
				this.fleeT -= dt;
				// run away from whatever scared them: a monster, or the player who hit them
				let fx = dx, fz = dz;
				if (this.fleeFrom && !this.fleeFrom.dead) { fx = this.pos.x - this.fleeFrom.pos.x; fz = this.pos.z - this.fleeFrom.pos.z; }
				const fl = Math.hypot(fx, fz) || 1;
				moveX = fx / fl; moveZ = fz / fl;
				speed = this.def.speed * 1.8;
			} else {
				// villagers run from monsters that come close
				if (this.def.villager) {
					this._fearTimer = (this._fearTimer || 0) - dt;
					if (this._fearTimer <= 0) {
						this._fearTimer = 0.4;
						for (const m of ctx.mobs.mobs) {
							if (m.def.passive || m.dieT >= 0) continue;
							const md = Math.hypot(m.pos.x - b.pos.x, m.pos.z - b.pos.z);
							if (md < 7) { this.fleeT = 2.5; this.fleeFrom = m; break; }
						}
					}
				}
				this.wanderTimer -= dt;
				if (this.wanderTimer <= 0) {
					this.wanderTimer = 3 + Math.random() * 6;
					if (Math.random() < 0.6) {
						const a = Math.random() * Math.PI * 2;
						// villagers stay near their home village
						const ox = this.home ? this.home.x : b.pos.x, oz = this.home ? this.home.z : b.pos.z;
						this.wander = { x: ox + Math.cos(a) * 10, z: oz + Math.sin(a) * 10 };
					} else this.wander = null;
				}
				if (this.wander) {
					const wdx = this.wander.x - b.pos.x, wdz = this.wander.z - b.pos.z;
					const wl = Math.hypot(wdx, wdz);
					if (wl > 0.8) { moveX = wdx / wl; moveZ = wdz / wl; speed = this.def.speed * 0.55; }
					else this.wander = null;
				}
			}
		} else if (this.def.explodes) {
			// creeper
			if (isAggro && hostileToPlayer) {
				if (dist < 2.6) {
					this.fuse += dt;
					if (Math.random() < dt * 8) Sfx.play('creeper', 0.6);
					if (this.fuse >= 1.5) {
						this.dieT = 0;
						this.explodeNow = true;
						return;
					}
				} else {
					this.fuse = Math.max(0, this.fuse - dt * 2);
					if (dist < this.def.aggro) { moveX = dx / dist; moveZ = dz / dist; }
				}
			} else this.fuse = 0;
		} else if (this.def.ranged) {
			// archers (skeletons, pillagers) keep their range and shoot
			const want = this.def.want || 9;
			let target = null;
			if (isAggro && hostileToPlayer && !farFromHome) target = p;
			else if (this.def.hatesVillagers && !farFromHome) {
				// pillagers also take shots at villagers who wander too close
				for (const m of ctx.mobs.mobs) {
					if (m.type !== 'villager' || m.dieT >= 0) continue;
					if (Math.hypot(m.pos.x - b.pos.x, m.pos.z - b.pos.z) < 12) { target = m.pos; break; }
				}
			}
			if (target) {
				const tdx = target.x - b.pos.x, tdz = target.z - b.pos.z;
				const td = Math.hypot(tdx, tdz) || 1;
				if (td > want + 2) { moveX = tdx / td; moveZ = tdz / td; }
				else if (td < want - 3) { moveX = -tdx / td; moveZ = -tdz / td; }
				if (this.attackCd <= 0 && td < 16) {
					this.attackCd = this.def.shootCd || 2.2;
					const eye = { x: b.pos.x, y: b.pos.y + 1.6, z: b.pos.z };
					const tx = target.x - eye.x, ty = (target.y + 1.2) - eye.y, tz = target.z - eye.z;
					const l = Math.hypot(tx, ty, tz) || 1;
					const inacc = 0.08;
					ctx.projectiles.spawnArrow(eye.x, eye.y, eye.z,
						{ x: tx / l + (Math.random() - 0.5) * inacc, y: ty / l + 0.08 + (Math.random() - 0.5) * inacc, z: tz / l + (Math.random() - 0.5) * inacc },
						this.def.arrowSpeed || 22, this.def.arrowDmg || 3, 'mob', { shooter: this });
					Sfx.play('bow', 0.8);
				}
			}
		} else {
			// melee hostile (zombie, spider at night)
			if (isAggro && hostileToPlayer && !farFromHome) {
				moveX = dx / dist; moveZ = dz / dist;
				if (this.def.neutralDay) speed = this.def.speed;
				if (dist < 1.5 && Math.abs(dy) < 2 && this.attackCd <= 0) {
					this.attackCd = 1.1;
					player.damage(this.def.damage || 2, 'mob');
					if (this.def.poison) player.effects.poison = Math.max(player.effects.poison || 0, this.def.poison);
					player.body.vel.x += moveX * 5; player.body.vel.z += moveZ * 5; player.body.vel.y = 3;
				}
				// spider lunge
				if (this.def.neutralDay && dist < 3.5 && dist > 1.8 && b.onGround && Math.random() < dt * 2) {
					b.vel.y = 6; b.vel.x = moveX * 5; b.vel.z = moveZ * 5;
				}
			}
		}
		// guards with nobody to shoot drift back to their post and patrol around it
		if (this.home && !this.def.passive && !this.def.flies && !this.def.splits) {
			if (farFromHome) {
				moveX = (this.home.x - b.pos.x) / homeDist; moveZ = (this.home.z - b.pos.z) / homeDist;
				speed = this.def.speed;
				this.angry = 0;
			} else if (!moveX && !moveZ && !isAggro) {
				this.wanderTimer -= dt;
				if (this.wanderTimer <= 0 || !this.wander) {
					this.wanderTimer = 2 + Math.random() * 5;
					const a = Math.random() * Math.PI * 2, r = 3 + Math.random() * 9;
					this.wander = { x: this.home.x + Math.cos(a) * r, z: this.home.z + Math.sin(a) * r };
				}
				const wdx = this.wander.x - b.pos.x, wdz = this.wander.z - b.pos.z;
				const wl = Math.hypot(wdx, wdz);
				if (wl > 0.8) { moveX = wdx / wl; moveZ = wdz / wl; speed = this.def.speed * 0.5; }
				else this.wander = null;
			}
		}

		// physics
		const target = { x: moveX * speed, z: moveZ * speed };
		const accel = (b.onGround ? 12 : 3) * (this.def.flies ? 0 : 1);
		b.vel.x += (target.x - b.vel.x) * Math.min(1, accel * dt);
		b.vel.z += (target.z - b.vel.z) * Math.min(1, accel * dt);
		if (!this.def.flies) {
			if (b.inWater || b.inLava) {
				b.vel.y -= 5 * dt;
				if (b.vel.y < -1.5) b.vel.y = -1.5;
				b.vel.y = Math.min(b.vel.y + 10 * dt, 2.4);
			} else {
				b.vel.y -= 28 * dt;
				if (this.def.slowFall && b.vel.y < -2) b.vel.y = -2;
			}
		}
		// cobwebs hold anything that is not a cave spider
		if (b.inWeb && !this.def.webWalker) { b.vel.x *= 0.12; b.vel.z *= 0.12; if (b.vel.y < -0.4) b.vel.y = -0.4; }
		b.onGround = false;
		const hit = b.move(dt);
		// jump if blocked
		if ((hit.x || hit.z) && b.onGround && (moveX !== 0 || moveZ !== 0) && !this.def.splits) b.vel.y = 8;
		if (b.onLadder) b.vel.y = 2;

		// lava sets mobs alight; the fire burns for a few seconds, and water puts it out
		if (b.inLava) {
			this.lavaT = (this.lavaT || 0) + dt;
			this.fireT = 4;
			if (this.lavaT > 0.5) { this.lavaT = 0; this.takeDamage(4, null, false); }
		}
		if (this.fireT > 0) {
			if (b.inWater) this.fireT = 0;
			else {
				this.fireT -= dt;
				if (Math.random() < dt * 8) effects.fireParticles(b.pos.x, b.pos.y + this.def.h * 0.6, b.pos.z);
				this.burnTick = (this.burnTick || 0) + dt;
				if (this.burnTick > 1) { this.burnTick = 0; this.takeDamage(1, null, false); }
			}
		}

		// chicken lays eggs
		if (this.def.laysEggs) {
			this.eggTimer -= dt;
			if (this.eggTimer <= 0) {
				this.eggTimer = 200 + Math.random() * 160;
				this.spawnDrop('egg', 1);
			}
		}
		// sheep wool regrow
		if (this.sheared) {
			this.woolTimer -= dt;
			if (this.woolTimer <= 0) {
				this.sheared = false;
				if (this.parts.body) this.parts.body.scale.set(1, 1, 1);
			}
		}

		// creeper explode check
		if (this.explodeNow) {
			this.dead = true;
			explode(this.world, ctx.drops, player, ctx.mobs, b.pos.x, b.pos.y + 0.5, b.pos.z, 2.8, true);
			return;
		}

		// visuals
		this.animateWalk(dt, 1);
		this.updateVisual(dt, ctx, moveX, moveZ, dist, isAggro);
	}

	/** Leg swing + wing flap, scaled by movement speed. */
	animateWalk(dt, scale) {
		const b = this.body;
		this.walkPhase += dt * Math.hypot(b.vel.x, b.vel.z) * 6;
		const swing = Math.sin(this.walkPhase) * 0.6 * (scale || 1);
		if (this.parts.legs) {
			for (let i = 0; i < this.parts.legs.length; i++) {
				this.parts.legs[i].rotation.x = (i % 2 === 0 ? swing : -swing);
			}
		}
		if (this.parts.wings && !this.def.flies) {
			const flap = b.vel.y < -0.5 ? Math.sin(performance.now() / 60) * 0.9 : 0;
			this.parts.wings[0].rotation.z = -flap;
			this.parts.wings[1].rotation.z = flap;
		}
	}

	/** Enderman-style teleport near the player (attack range). */
	teleportNear(player) {
		const b = this.body;
		const prev = { x: b.pos.x, y: b.pos.y, z: b.pos.z };   // a teleport that lands in a block is undone
		this.teleportFx(b.pos.x, b.pos.y + 1, b.pos.z);
		for (let attempt = 0; attempt < 8; attempt++) {
			const a = Math.random() * Math.PI * 2;
			const d = 2 + Math.random() * 3;
			const x = Math.floor(player.pos.x + Math.cos(a) * d);
			const z = Math.floor(player.pos.z + Math.sin(a) * d);
			const y = this.world.getBlock(x, Math.floor(player.pos.y) + 1, z) === 0
				&& this.world.getBlock(x, Math.floor(player.pos.y) + 2, z) === 0
				&& isSolid(this.world.getBlock(x, Math.floor(player.pos.y), z))
				? Math.floor(player.pos.y) + 0.01 : null;
			if (y !== null) {
				b.pos.x = x + 0.5; b.pos.y = y; b.pos.z = z + 0.5;
				b.vel = { x: 0, y: 0, z: 0 };
				if (b.stuck() && !b.pushOut()) { Object.assign(b.pos, prev); continue; }   // no room for this body here
				this.teleportFx(x + 0.5, y + 1, z + 0.5);
				Sfx.play('teleport', 0.7);
				return true;
			}
		}
		return false;
	}

	/** Teleport far away from the player (de-aggro). */
	teleportAway(player) {
		const b = this.body;
		const prev = { x: b.pos.x, y: b.pos.y, z: b.pos.z };
		this.teleportFx(b.pos.x, b.pos.y + 1, b.pos.z);
		for (let attempt = 0; attempt < 10; attempt++) {
			const a = Math.random() * Math.PI * 2;
			const d = 14 + Math.random() * 10;
			const x = Math.floor(player.pos.x + Math.cos(a) * d);
			const z = Math.floor(player.pos.z + Math.sin(a) * d);
			for (let y = Math.min(this.world.gen.heightAt(x, z) + 3, WORLD_H - 3); y > 2; y--) {
				if (isSolid(this.world.getBlock(x, y, z)) && this.world.getBlock(x, y + 1, z) === 0 && this.world.getBlock(x, y + 2, z) === 0) {
					b.pos.x = x + 0.5; b.pos.y = y + 1; b.pos.z = z + 0.5;
					b.vel = { x: 0, y: 0, z: 0 };
					if (b.stuck() && !b.pushOut()) { Object.assign(b.pos, prev); continue; }   // no room for this body here
					this.teleportFx(x + 0.5, y + 2, z + 0.5);
					Sfx.play('teleport', 0.5);
					return true;
				}
			}
		}
		return false;
	}

	teleportFx(x, y, z) {
		if (this.onFx) this.onFx(x, y, z, [170, 90, 255]);
	}

	/** Body position, facing, squish, hurt flash and light tinting. */
	updateVisual(dt, ctx, moveX, moveZ, dist, isAggro) {
		const b = this.body;
		const player = ctx.player;
		const dx = player.pos.x - b.pos.x, dz = player.pos.z - b.pos.z;
		// orientation
		let faceX = moveX, faceZ = moveZ;
		if (this.def.passive === false || this.tamed || this.angry > 0) { if (dist < 10 && (isAggro || this.tamed || this.angry > 0)) { faceX = dx; faceZ = dz; } }
		if (Math.hypot(faceX, faceZ) > 0.1) {
			const yaw = Math.atan2(-faceX, -faceZ);
			let cur = this.group.rotation.y;
			let diff = yaw - cur;
			while (diff > Math.PI) diff -= Math.PI * 2;
			while (diff < -Math.PI) diff += Math.PI * 2;
			this.group.rotation.y = cur + diff * Math.min(1, dt * 8);
		}
		this.group.position.set(b.pos.x, b.pos.y, b.pos.z);
		// slime squish
		if (this.def.splits) {
			const s = b.onGround ? 1 + Math.sin(this.walkPhase * 3) * 0.06 : 1.1;
			this.group.scale.set(1 / s * this.size, s * this.size, 1 / s * this.size);
		}
		// hurt flash + light tint
		this.lightTimer -= dt;
		if (this.lightTimer <= 0 || this.hurtT > 0) {
			this.lightTimer = 0.25;
			const bx = Math.floor(b.pos.x), by = Math.floor(b.pos.y + this.def.h * 0.5), bz = Math.floor(b.pos.z);
			const sky = this.world.getSky(bx, by, bz) / 15 * Mesher.uniforms().uDay.value;
			const bl = this.world.getBlockLight(bx, by, bz) / 15;
			let bright = Math.max(0.2, Math.max(sky, bl));
			if (this.def.flies) bright = 1;
			for (const m of this.mats) {
				const base = m.userData.base;
				if (this.hurtT > 0) m.color.setRGB(1, base.g * 0.35 * bright, base.b * 0.35 * bright);
				else m.color.setRGB(base.r * bright, base.g * bright, base.b * bright);
			}
			// creeper fuse flash
			if (this.fuse > 0) {
				const f = Math.sin(this.fuse * 20) > 0 ? 1.8 : 1;
				for (const m of this.mats) m.color.multiplyScalar(f);
			}
		}
	}
}

/* ------------------------------------------------------------------ manager */
const GRASS_ID = blkId('grass'), SNOW_GRASS_ID = blkId('snow_grass');   // animals spawn on either
class MobManager {
	constructor(world, scene, drops, effects) {
		this.world = world;
		this.scene = scene;
		this.drops = drops;
		this.effects = effects;
		this.mobs = [];
		this.spawnTimer = 2;
		this.group = new THREE.Group();
		scene.add(this.group);
	}

	spawn(type, x, y, z, opts) {
		const m = new Mob(type, this.world, x, y, z, opts);
		m.onDrop = (px, py, pz, stack) => this.drops.spawn(px, py, pz, stack);
		m.onFx = (px, py, pz, rgb) => this.effects.burst(px, py, pz, rgb, 14, 2, 2, { g: -1, life: 0.7 });
		// a mob that starts inside solid blocks is nudged out; with no way out it is dropped
		// rather than left invisible in the rock (bodies no longer slip through walls)
		if (m.body.stuck() && !m.body.pushOut()) m.dead = true;
		this.mobs.push(m);
		this.group.add(m.group);
		return m;
	}

	/** Find the walkable surface at x,z (top solid + 1). */
	surfaceAt(x, z, fromY) {
		for (let y = Math.min(fromY ?? WORLD_H - 2, WORLD_H - 2); y > 1; y--) {
			const id = this.world.getBlock(x, y, z);
			if (id !== 0 && SOLID[id]) {
				if (this.world.getBlock(x, y + 1, z) === 0 && this.world.getBlock(x, y + 2, z) === 0) return y + 1;
				return null;   // covered
			}
		}
		return null;
	}

	update(dt, ctx) {
		const { player, dayNight } = ctx;
		for (let i = this.mobs.length - 1; i >= 0; i--) {
			const m = this.mobs[i];
			const d = Math.hypot(m.pos.x - player.pos.x, m.pos.z - player.pos.z);
			if (m.dead || (d > 90 && !m.def.passive) || (d > 120 && m.def.passive)) {
				this.group.remove(m.group);
				this.mobs.splice(i, 1);
				continue;
			}
			m.update(dt, ctx);
		}
		this.spawnTimer -= dt;
		if (this.spawnTimer <= 0) {
			this.spawnTimer = 2;
			this.trySpawns(player, dayNight);
			this.populateVillages(player, this.world.rng);
			this.populateStructures(player, this.world.rng);
		}
	}

	/** Structures keep their population, the way villages do: outposts their guard of
	    pillagers, igloos and outposts the villager held in their cell or cage. The
	    captives and guards despawn with distance like every mob, and are replaced
	    when the player comes back. */
	populateStructures(player, rnd) {
		for (const st of this.world.gen.structuresNear(player.pos.x, player.pos.z, 72)) {
			if (st.type === 'pillager_outpost' && st.guardians) {
				if (difficultyOf(this.world).hostiles === 0) continue;   // peaceful: the guards are gone
				if (!this.world.readyAround(st.cx, st.cz)) continue;
				let n = 0;
				for (const m of this.mobs) if (m.type === 'pillager' && m.home && m.dieT < 0 && Math.hypot(m.home.x - st.cx, m.home.z - st.cz) < 40) n++;
				let toSpawn = Math.min(2, st.guardians.target - n);
				while (toSpawn > 0) {
					const s = st.spawns[rnd.int(st.spawns.length)];
					if (!this.world.readyAround(s.x, s.z)) break;
					const m = this.spawn('pillager', s.x, s.y, s.z);
					m.home = { x: st.cx, z: st.cz };
					toSpawn--;
				}
			}
			for (const spec of st.mobs || []) {
				let held = false;
				for (const m of this.mobs) if (m.captiveOf === st && m.dieT < 0) held = true;
				if (held || !this.world.readyAround(spec.x, spec.z)) continue;
				const m = this.spawn(spec.type, spec.x, spec.y, spec.z, spec.opts);
				m.home = { x: st.cx, z: st.cz };
				m.captiveOf = st;
			}
		}
	}

	/** How many hostile mobs are alive right now. */
	hostileCount() {
		let n = 0;
		for (const m of this.mobs) if (!m.def.passive && m.dieT < 0 && !m.dead) n++;
		return n;
	}

	/** Apply a change of difficulty at once: on Peaceful every monster disappears. */
	applyDifficulty() {
		if (difficultyOf(this.world).hostiles > 0) return;
		for (const m of this.mobs) if (!m.def.passive && m.dieT < 0) m.dead = true;
	}

	trySpawns(player, dayNight) {
		const night = dayNight.isNight();
		let hostiles = 0, passives = 0;
		for (const m of this.mobs) (m.def.passive ? passives++ : hostiles++);
		const px = Math.floor(player.pos.x), pz = Math.floor(player.pos.z);
		const rnd = this.world.rng;
		// hostile spawns (dark spots, night or caves), capped by the difficulty;
		// peaceful has no monsters at all - any that exist drift away
		const D = difficultyOf(this.world);
		if (D.hostiles === 0) {
			this.applyDifficulty();
		} else if (hostiles < D.hostiles) {
			for (let attempt = 0; attempt < 6 && hostiles < D.hostiles; attempt++) {
				const ang = rnd.next() * Math.PI * 2;
				const dist = 22 + rnd.next() * 30;
				const x = px + Math.round(Math.cos(ang) * dist);
				const z = pz + Math.round(Math.sin(ang) * dist);
				const deep = rnd.chance(0.25);
				const fromY = deep ? 6 + rnd.int(24) : undefined;
				const y = this.surfaceAt(x, z, fromY);
				if (y === null) continue;
				const sky = this.world.getSky(x, y, z);
				const bl = this.world.getBlockLight(x, y, z);
				if (bl >= 6) continue;
				if (!night && sky >= 8) continue;
				const below = this.world.getBlock(x, y - 1, z);
				if (!SOLID[below]) continue;
				const roll = rnd.next();
				let type;
				if (deep && roll < 0.3) type = 'slime';
				else if (roll < 0.04) type = 'enderman';
				else if (roll < 0.44) type = 'zombie';
				else if (roll < 0.72) type = 'zombie';
				else if (roll < 0.87) type = 'skeleton';
				else if (roll < 0.96) type = 'spider';
				else type = 'creeper';
				this.spawn(type, x + 0.5, y, z + 0.5);
				hostiles++;
			}
		}
		// passive spawns (day, grass) + squids in ocean water
		if (!night && passives < 14) {
			for (let attempt = 0; attempt < 3 && passives < 14; attempt++) {
				const ang = rnd.next() * Math.PI * 2;
				const dist = 20 + rnd.next() * 28;
				const x = px + Math.round(Math.cos(ang) * dist);
				const z = pz + Math.round(Math.sin(ang) * dist);
				// squid: spawn in ocean water columns
				if (this.world.gen.biomeAt(x, z) === 'ocean' && this.world.getBlock(x, SEA - 2, z) === blkId('water')) {
					let squids = 0;
					for (const m of this.mobs) if (m.type === 'squid') squids++;
					if (squids < 8) { this.spawn('squid', x + 0.5, SEA - 2.2, z + 0.5); passives++; }
					continue;
				}
				const y = this.surfaceAt(x, z);
				if (y === null) continue;
				const below = this.world.getBlock(x, y - 1, z);
				if (below !== GRASS_ID && below !== SNOW_GRASS_ID) continue;   // snowy ground counts too: the taiga has animals
				const sky = this.world.getSky(x, y, z);
				if (sky < 9) continue;
				const roll = rnd.next();
				const type = roll < 0.3 ? 'pig' : roll < 0.55 ? 'cow' : roll < 0.8 ? 'sheep' : roll < 0.92 ? 'chicken' : 'rabbit';
				this.spawn(type, x + 0.5, y, z + 0.5);
				passives++;
			}
		}
	}

	/** Villages keep their population. The first round deals one villager per house in
	    rotation - so every profession with a house is always represented - then extras
	    pick houses at random until the village reaches its natural population. */
	populateVillages(player, rnd) {
		const px = player.pos.x, pz = player.pos.z;
		for (const v of this.world.gen.villagesNear(px, pz, 96)) {
			const len = v.houses.length;
			if (len === 0) continue;
			const centre = this.world.chunks.get(ckey(Math.floor(v.cx / CHUNK), Math.floor(v.cz / CHUNK)));
			if (!centre || !centre.generated) continue;
			let n = 0;
			for (const m of this.mobs) if (m.type === 'villager' && m.home && Math.hypot(m.home.x - v.cx, m.home.z - v.cz) < 40) n++;
			if (v._rr === undefined) v._rr = 0;
			const target = Math.min(2 * len, Math.max(len + 2, 6));
			let toSpawn = Math.min(3, target - n);
			let guard = 0;
			while (toSpawn > 0 && guard++ < len) {
				const dealing = v._rr < len;
				const h = v.houses[dealing ? v._rr % len : rnd.int(len)];
				const x = h.doorOut[0] + 0.5, z = h.doorOut[1] + 0.5;
				// the doorstep is levelled to the house's terrace; wait for its ground to exist
				if (!this.world.readyAround(x, z)) { if (dealing) v._rr++; continue; }
				const m = this.spawn('villager', x, h.level + 0.05, z, { profession: h.profession });
				m.home = { x: v.cx, z: v.cz };
				toSpawn--;
				n++;
				if (dealing) v._rr++;
			}
		}
	}

	/** Populate animals around spawn. */
	initialPopulate(player) {
		const rnd = this.world.rng;
		for (let i = 0; i < 14; i++) {
			const ang = rnd.next() * Math.PI * 2;
			const dist = 8 + rnd.next() * 30;
			const x = Math.floor(player.pos.x + Math.cos(ang) * dist);
			const z = Math.floor(player.pos.z + Math.sin(ang) * dist);
			const y = this.surfaceAt(x, z);
			if (y === null) continue;
			const ground = this.world.getBlock(x, y - 1, z);
			if (ground !== GRASS_ID && ground !== SNOW_GRASS_ID) continue;
			const roll = rnd.next();
			const type = roll < 0.3 ? 'pig' : roll < 0.55 ? 'cow' : roll < 0.8 ? 'sheep' : roll < 0.92 ? 'chicken' : 'rabbit';
			this.spawn(type, x + 0.5, y, z + 0.5);
		}
	}

	/** Ray vs mob AABBs: find the first mob hit within maxDist. */
	raycast(origin, dir, maxDist) {
		let best = null, bestT = maxDist;
		for (const m of this.mobs) {
			if (m.dieT >= 0) continue;
			const b = m.body;
			// slab test
			const min = { x: b.pos.x - b.hw - 0.1, y: b.pos.y, z: b.pos.z - b.hw - 0.1 };
			const max = { x: b.pos.x + b.hw + 0.1, y: b.pos.y + m.def.h, z: b.pos.z + b.hw + 0.1 };
			let t0 = 0, t1 = bestT;
			let ok = true;
			for (const ax of ['x', 'y', 'z']) {
				const d = dir[ax], o = origin[ax];
				if (Math.abs(d) < 1e-9) { if (o < min[ax] || o > max[ax]) { ok = false; break; } continue; }
				let ta = (min[ax] - o) / d, tb = (max[ax] - o) / d;
				if (ta > tb) [ta, tb] = [tb, ta];
				t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
				if (t0 > t1) { ok = false; break; }
			}
			if (ok && t0 < bestT) { bestT = t0; best = m; }
		}
		return best ? { mob: best, dist: bestT } : null;
	}

	nearCount(x, z, r) {
		let n = 0;
		for (const m of this.mobs) if (Math.hypot(m.pos.x - x, m.pos.z - z) < r) n++;
		return n;
	}

	clear() {
		for (const m of this.mobs) this.group.remove(m.group);
		this.mobs.length = 0;
	}
}
