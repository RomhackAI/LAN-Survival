/* IndexedDB world persistence. */
'use strict';

const SaveDB = {
	_db: null,

	open() {
		if (this._db) return Promise.resolve(this._db);
		return new Promise((resolve, reject) => {
			const req = indexedDB.open('websurvival', 1);
			req.onupgradeneeded = () => {
				const db = req.result;
				if (!db.objectStoreNames.contains('worlds')) {
					db.createObjectStore('worlds', { keyPath: 'name' });
				}
			};
			req.onsuccess = () => { this._db = req.result; resolve(this._db); };
			req.onerror = () => reject(req.error);
		});
	},

	async listWorlds() {
		const db = await this.open();
		return new Promise((resolve) => {
			const tx = db.transaction('worlds', 'readonly');
			const req = tx.objectStore('worlds').getAll();
			req.onsuccess = () => {
				const out = (req.result || []).map((w) => ({
					name: w.name, seed: w.seed, mode: w.mode, difficulty: w.difficulty, playedAt: w.playedAt || 0,
					playTime: w.playTime || 0, time: w.time, playerPos: w.player && w.player.pos,
				})).sort((a, b) => b.playedAt - a.playedAt);
				resolve(out);
			};
			req.onerror = () => resolve([]);
		});
	},

	async saveWorld(data) {
		const db = await this.open();
		data.playedAt = Date.now();
		return new Promise((resolve) => {
			const tx = db.transaction('worlds', 'readwrite');
			tx.objectStore('worlds').put(data);
			tx.oncomplete = () => resolve(true);
			tx.onerror = () => resolve(false);
		});
	},

	async loadWorld(name) {
		const db = await this.open();
		return new Promise((resolve) => {
			const tx = db.transaction('worlds', 'readonly');
			const req = tx.objectStore('worlds').get(name);
			req.onsuccess = () => resolve(req.result || null);
			req.onerror = () => resolve(null);
		});
	},

	async deleteWorld(name) {
		const db = await this.open();
		return new Promise((resolve) => {
			const tx = db.transaction('worlds', 'readwrite');
			tx.objectStore('worlds').delete(name);
			tx.oncomplete = () => resolve(true);
			tx.onerror = () => resolve(false);
		});
	},
};

/** Serialize the live world state into a save object. */
function serializeWorld(name, world, player, extra) {
	const edits = [];
	for (const [k, id] of world.edits) {
		const [x, y, z] = k.split(',').map(Number);
		edits.push([x, y, z, id]);
	}
	const meta = [];
	for (const [k, v] of world.meta) meta.push([k, v]);
	const entities = [];
	for (const [k, v] of world.entities) {
		entities.push([k, JSON.parse(JSON.stringify(v))]);
	}
	return {
		name, seed: world.seed, mode: player.gameMode, difficulty: world.difficulty || 'normal', time: world.time, day: world.day || 1,
		player: player.serialize(), edits, meta, entities,
		playTime: (extra && extra.playTime) || 0,
		version: 1,
	};
}

/** Apply a save to a fresh world + player. */
function deserializeWorld(data, world, player) {
	for (const [x, y, z, id] of (data.edits || [])) {
		world.edits.set(bkey(x, y, z), id);
		const ck = ckey(x >> 4, z >> 4);
		if (!world.editsByChunk.has(ck)) world.editsByChunk.set(ck, new Map());
		world.editsByChunk.get(ck).set(cIdx(x & 15, y, z & 15), id);
	}
	for (const [k, v] of (data.meta || [])) world.meta.set(k, v);
	for (const [k, v] of (data.entities || [])) {
		world.entities.set(k, v);
		// pressure plates keep a quick index for their step check
		if (v && v.type === 'plate') world.plates.set(k, k.split(',').map(Number));
	}
	world.time = data.time ?? 0.3;
	world.day = data.day || 1;
	player.deserialize(data.player);
}
