/* The voxel world: chunks, lighting (sky+block BFS), edits, block entities,
   raycasting, physics bodies, ticking (furnaces, crops, water, falling blocks). */
'use strict';

/** Chunk key: one number per chunk column. It is built on every block lookup, so it is
    arithmetic instead of a string. (cz is offset to keep the two apart.) */
const ckey = (cx, cz) => cx * 65536 + (cz + 32768);
/** The two halves of a chunk key. Plain arithmetic, valid for every key the double can hold:
    JavaScript's % keeps the sign of the dividend, so a negative key needs the wrap below.
    (Getting this wrong once left every chunk west of x = 0 unmeshed and unloaded every two
    seconds - the decode sent the neighbour lookups 65,000 chunks away.) */
const ckeyX = (k) => Math.floor(k / 65536);
const ckeyZ = (k) => ((k % 65536) + 65536) % 65536 - 32768;
const bkey = (x, y, z) => x + ',' + y + ',' + z;
const cIdx = (lx, y, lz) => (y * CHUNK + lz) * CHUNK + lx;

const DIRS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
/** facing index (0:+z, 1:+x, 2:-z, 3:-x) -> [dx, dz] */
const FACING2 = [[0, 1], [1, 0], [0, -1], [-1, 0]];
const WATER_ID = blkId('water'), LAVA_ID = blkId('lava'), WEB_ID = blkId('cobweb'), LADDER_ID = blkId('ladder');

/* ------------------------------------------------------------------ chunk */
class Chunk {
	constructor(cx, cz) {
		this.cx = cx; this.cz = cz;
		this.blocks = new Uint8Array(CHUNK * WORLD_H * CHUNK);
		this.sky = new Uint8Array(CHUNK * WORLD_H * CHUNK);
		this.light = new Uint8Array(CHUNK * WORLD_H * CHUNK);
		this.generated = false; this.lit = false; this.meshed = false;
		this.meshO = null; this.meshC = null; this.meshW = null; this.meshF = null; this.meshL = null;
	}
}

/* ------------------------------------------------------------------ voxel body (shared physics) */
class VoxelBody {
	constructor(world, halfW, height) {
		this.world = world;
		this.hw = halfW; this.h = height;
		this.pos = { x: 0, y: 0, z: 0 };   // feet center
		this.vel = { x: 0, y: 0, z: 0 };
		this.onGround = false;
		this.inWater = false; this.headInWater = false;
		this.inLava = false; this.headInLava = false;
		this.inWeb = false;
		this.onLadder = false;
		this.stepAccum = 0;
		this.stepUp = 0;              // how far the body was lifted by stepping this move (for the camera)
		this.stepHeight = 0.6;        // obstacles up to this height are stepped onto, not walked into
	}
	aabb() {
		return { x0: this.pos.x - this.hw, x1: this.pos.x + this.hw, y0: this.pos.y, y1: this.pos.y + this.h, z0: this.pos.z - this.hw, z1: this.pos.z + this.hw };
	}
	/** Axis-sweep movement against voxel collision boxes. Returns collided axes. */
	move(dt) {
		const hit = { x: false, y: false, z: false };
		this.stepUp = 0;
		// a block may have appeared in the body since it last moved
		if (this.stuck()) this.pushOut();
		let dx = this.vel.x * dt, dy = this.vel.y * dt, dz = this.vel.z * dt;
		// sub-step to avoid tunneling
		const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) / 0.4));
		for (let s = 0; s < steps; s++) {
			this._axis('y', dy / steps, hit);
			this._axis('x', dx / steps, hit);
			this._axis('z', dz / steps, hit);
		}
		return hit;
	}
	_axis(axis, d, hit) {
		if (d === 0) return;
		if (typeof d !== 'number' || !isFinite(d)) {
			if (!this._nanLogged) { this._nanLogged = true; console.error('VoxelBody NaN delta', axis, d, new Error('trace').stack); window.__errors && window.__errors.push('VoxelBody NaN delta ' + axis + ': ' + d); }
			return;
		}
		const before = this.pos[axis];
		this.pos[axis] += d;
		let bb = this.aabb();
		const boxes = this.world.getCollisionBoxes(bb.x0, bb.y0, bb.z0, bb.x1, bb.y1, bb.z1);
		for (const b of boxes) {
			// b = [x0, y0, z0, x1, y1, z1]
			if (bb.x1 <= b[0] || bb.x0 >= b[3] || bb.y1 <= b[1] || bb.y0 >= b[4] || bb.z1 <= b[2] || bb.z0 >= b[5]) continue;
			// walking into something low (a slab, a stair, a bed): step up onto it instead
			// of stopping - but only from the ground, a fluid or a ladder, with room above.
			// (Lava was left out of this once, so nothing could climb out of a lava pool.)
			if (axis !== 'y' && this.stepHeight > 0 && (this.onGround || this.inWater || this.inLava || this.onLadder)) {
				const rise = b[4] - this.pos.y;
				if (rise > 0 && rise <= this.stepHeight) {
					const y0 = b[4] + 0.001, top = y0 + this.h;
					// nothing may overlap the body at the raised height (sharing a cell is fine)
					let free = true;
					for (const rb of this.world.getCollisionBoxes(bb.x0, y0, bb.z0, bb.x1, top, bb.z1)) {
						if (bb.x1 > rb[0] && bb.x0 < rb[3] && top > rb[1] && y0 < rb[4] && bb.z1 > rb[2] && bb.z0 < rb[5]) { free = false; break; }
					}
					if (free) {
						this.pos.y = y0;
						this.stepUp += rise;
						const nb = this.aabb();
						bb.x0 = nb.x0; bb.x1 = nb.x1; bb.y0 = nb.y0; bb.y1 = nb.y1; bb.z0 = nb.z0; bb.z1 = nb.z1;
						continue;
					}
				}
			}
			// the plain resolution puts the body back against the face it came from
			let resolved;
			if (axis === 'y') resolved = d < 0 ? b[4] : b[1] - this.h;
			else resolved = (d < 0 ? b[axis === 'x' ? 3 : 5] : b[axis === 'x' ? 0 : 2]) + (d < 0 ? this.hw + 0.001 : -this.hw - 0.001);
			if (Math.abs(resolved - before) > Math.abs(d) + 0.002) {
				// The body was inside this block before it moved (a block appeared in it, a
				// teleport landed in rock). The plain resolution would put it on the FAR side
				// of the block, and the next move through the next one: that is how a body
				// once walked out of a tunnel into a cave or rose through solid rock to the
				// surface. The shortest way out into open space is the only safe answer.
				const out = this.pushOut();
				if (!out) this.pos[axis] = before;   // no way out: the move is refused, not taken through the block
				else if (out.axis === 'y' && out.dir > 0 && d < 0) this.onGround = true;
				this.vel[axis] = 0;
				hit[axis] = true;
				bb = this.aabb();
				continue;
			}
			if (axis === 'y') {
				if (d < 0) { this.pos.y = b[4]; if (this.vel.y < 0) this.vel.y = 0; this.onGround = true; }
				else { this.pos.y = b[1] - this.h; if (this.vel.y > 0) this.vel.y = 0; }
				hit.y = true;
			} else if (axis === 'x') {
				this.pos.x = d < 0 ? b[3] + this.hw + 0.001 : b[0] - this.hw - 0.001;
				this.vel.x = 0; hit.x = true;
			} else {
				this.pos.z = d < 0 ? b[5] + this.hw + 0.001 : b[2] - this.hw - 0.001;
				this.vel.z = 0; hit.z = true;
			}
			// recompute bounds after resolution
			const nb = this.aabb();
			bb.x0 = nb.x0; bb.x1 = nb.x1; bb.y0 = nb.y0; bb.y1 = nb.y1; bb.z0 = nb.z0; bb.z1 = nb.z1;
		}
	}
	/** Does a body's box (as aabb() gives it) overlap a collision box? Sharing a face does not count. */
	static overlap(bb, b) {
		return bb.x1 > b[0] && bb.x0 < b[3] && bb.y1 > b[1] && bb.y0 < b[4] && bb.z1 > b[2] && bb.z0 < b[5];
	}
	/** Is the body inside solid blocks right now? */
	stuck() {
		const bb = this.aabb();
		const boxes = this.world.getCollisionBoxes(bb.x0, bb.y0, bb.z0, bb.x1, bb.y1, bb.z1);
		for (const b of boxes) if (VoxelBody.overlap(bb, b)) return true;
		return false;
	}
	/** The body overlaps blocks it was not moved into (a block appeared in it, a teleport
	    landed in rock). Move it out the shortest way that leads into open space - never
	    through a block. Wedged in two blocks at once, it takes the smallest way out, then
	    the next. Returns { axis, dir } of the last push when the body ended up free. */
	pushOut() {
		const start = { x: this.pos.x, y: this.pos.y, z: this.pos.z };
		const around = (bb) => this.world.getCollisionBoxes(bb.x0 - 1, bb.y0 - 1, bb.z0 - 1, bb.x1 + 1, bb.y1 + 1, bb.z1 + 1);
		let last = null;
		for (let round = 0; round < 4; round++) {
			const bb = this.aabb();
			const hits = around(bb).filter((b) => VoxelBody.overlap(bb, b));
			if (hits.length === 0) {                                   // free: never stuck, or just pushed out
				if (last && this.vel[last.axis] * last.dir < 0) this.vel[last.axis] = 0;
				return last;
			}
			// every way out of every block the body is in: how deep it sits, and which side is nearer
			const cands = [];
			const lo = [bb.x0, bb.y0, bb.z0], hi = [bb.x1, bb.y1, bb.z1];
			for (const b of hits) for (let i = 0; i < 3; i++) {
				const depth = Math.min(hi[i], b[i + 3]) - Math.max(lo[i], b[i]);
				if (depth <= 0) continue;
				const near = lo[i] + hi[i] >= b[i] + b[i + 3] ? 1 : -1;
				cands.push({ axis: 'xyz'[i], depth, dir: near, far: 0 }, { axis: 'xyz'[i], depth, dir: -near, far: 1 });
			}
			if (cands.length === 0) break;
			cands.sort((a, b) => a.depth - b.depth || a.far - b.far);
			let moved = false;
			for (const c of cands) {
				const saved = this.pos[c.axis];
				this.pos[c.axis] = saved + c.dir * (c.depth + 0.002);
				const nb = this.aabb();
				// the push must not run into a block the body was clear of (the far wall of a
				// tunnel, for instance): that would trade one embed for a worse one
				const worse = around(nb).some((b) => VoxelBody.overlap(nb, b) && !hits.includes(b));
				if (!worse) { last = c; moved = true; break; }
				this.pos[c.axis] = saved;
			}
			if (!moved) break;
		}
		if (this.stuck()) { this.pos = start; return null; }   // no way out: better to stay put
		return last;
	}
	/** Sample environmental state at this body's position. */
	sample() {
		const { x, y, z } = this.pos;
		const w = this.world, fx = Math.floor(x), fz = Math.floor(z);
		const at = (yy) => w.getBlock(fx, Math.floor(yy), fz);
		const low = at(y + 0.2), mid = at(y + this.h * 0.6);
		this.inWater = low === WATER_ID || mid === WATER_ID;
		this.inLava = low === LAVA_ID || mid === LAVA_ID;
		this.headInWater = at(y + this.h - 0.15) === WATER_ID;
		this.headInLava = at(y + this.h - 0.15) === LAVA_ID;
		this.onLadder = at(y + 0.5) === LADDER_ID;
		// cobwebs grab anything that reaches into them (checked at the body's corners)
		this.inWeb = at(y + 0.3) === WEB_ID || at(y + this.h - 0.3) === WEB_ID;
		if (!this.inWeb && this.hw > 0.15) {
			const r = this.hw * 0.8;
			for (const [sx, sz] of [[r, 0], [-r, 0], [0, r], [0, -r]]) {
				if (w.getBlock(Math.floor(x + sx), Math.floor(y + 0.3), Math.floor(z + sz)) === WEB_ID) { this.inWeb = true; break; }
			}
		}
	}
}

/* ------------------------------------------------------------------ world */
class World {
	constructor(seed, scene) {
		this.seed = seed >>> 0;
		this.scene = scene;
		this.gen = new WorldGen(this.seed);
		this.chunks = new Map();
		this.edits = new Map();          // bkey -> id
		this.editsByChunk = new Map();   // ckey -> Map(idx -> id)
		this.meta = new Map();           // bkey -> {facing, open, half, text, ...}
		this.entities = new Map();       // bkey -> entity obj
		this.pending = new Map();        // ckey -> [[idx, id], ...]
		this.dirtyQueue = [];            // chunk keys needing remesh
		this.dirtySet = new Set();
		this.falling = [];               // falling block entities
		this.waterQueue = [];            // [x,y,z,depth]
		this.lavaQueue = [];             // [x,y,z,depth] - lava flows on a slower tick
		this.plates = new Map();         // bkey -> [x,y,z] pressure plates
		this.scheduled = [];             // {x,y,z,at,type}
		this.group = new THREE.Group();
		scene.add(this.group);
		this.rng = new RNG(this.seed ^ 0x5eed);
		this.time = 0.03;                // day fraction [0..1): new worlds begin at sunrise, with a whole day ahead
		this.day = 1;                     // day counter (survived days)
		this.weather = { type: 'clear', timer: 90 + Math.random() * 180, intensity: 0 };
		this.difficulty = 'normal';   // peaceful | easy | normal | hard (saved with the world)
		this.renderDist = 6;
		this.meshBudget = 2;
		this.genBudget = 2;
		this.streamBudget = 6;     // milliseconds per frame for generating + meshing while playing
		this._lightTick = 0;
		this._randTick = 0;
		this._waterTick = 0;
		this._lavaTick = 0;
		this._plateTick = 0;
		this.saveDirty = false;
		this._lastChunk = null; this._lastKey = '';
	}

	/* ---------------------------------------------------------- block access */
	chunkAt(x, z) {
		const key = ckey(x >> 4, z >> 4);
		if (key === this._lastKey) return this._lastChunk;
		const c = this.chunks.get(key) || null;
		this._lastKey = key; this._lastChunk = c;
		return c;
	}
	getBlock(x, y, z) {
		if (y < 0 || y >= WORLD_H) return 0;
		const c = this.chunkAt(x, z);
		if (!c) return 0;
		return c.blocks[cIdx(x & 15, y, z & 15)];
	}
	isWater(x, y, z) {
		if (y < 0 || y >= WORLD_H) return false;
		const c = this.chunkAt(Math.floor(x), Math.floor(z));
		if (!c) return false;
		return c.blocks[cIdx(Math.floor(x) & 15, Math.floor(y), Math.floor(z) & 15)] === blkId('water');
	}
	setBlockRaw(x, y, z, id) {
		if (y < 0 || y >= WORLD_H) return;
		const c = this.chunkAt(x, z);
		if (!c) return;
		c.blocks[cIdx(x & 15, y, z & 15)] = id;
	}
	setMeta(x, y, z, obj) {
		const key = bkey(x, y, z);
		if (obj === null) this.meta.delete(key);
		else this.meta.set(key, obj);
		this.saveDirty = true;
		this.markDirty(x, y, z);
	}
	getMeta(x, y, z) { return this.meta.get(bkey(x, y, z)) || null; }
	getEntity(x, y, z) { return this.entities.get(bkey(x, y, z)) || null; }

	/** The main setter. opts: {save, keepEntity, noNeighbor, force} */
	setBlock(x, y, z, id, opts) {
		opts = opts || {};
		if (y < 0 || y >= WORLD_H) return false;
		const c = this.chunkAt(x, z);
		if (!c) return false;
		const old = c.blocks[cIdx(x & 15, y, z & 15)];
		if (old === id && !opts.force) { if (opts.meta) this.setMeta(x, y, z, opts.meta); return true; }
		c.blocks[cIdx(x & 15, y, z & 15)] = id;

		// edits tracking
		if (opts.save !== false) {
			const key = bkey(x, y, z);
			this.edits.set(key, id);
			const ck = ckey(x >> 4, z >> 4);
			if (!this.editsByChunk.has(ck)) this.editsByChunk.set(ck, new Map());
			this.editsByChunk.get(ck).set(cIdx(x & 15, y, z & 15), id);
			this.saveDirty = true;
		}

		// entities
		const oldDef = B.list[old], newDef = B.list[id];
		const key = bkey(x, y, z);
		if (oldDef && oldDef.entity && !opts.keepEntity) {
			const ent = this.entities.get(key);
			if (ent && ent.type === 'chest' && ent.pair) {
				const pair = this.entities.get(ent.pair);
				if (pair) pair.pair = null;
			}
			this.entities.delete(key);
		}
		if (newDef && newDef.entity && !this.entities.has(key)) {
			this.entities.set(key, this.makeEntity(newDef, x, y, z));
		}
		if (oldDef && oldDef.plate && !(newDef && newDef.plate)) this.plates.delete(key);
		if (newDef && newDef.plate) this.plates.set(key, [x, y, z]);
		if (opts.meta !== undefined) this.setMeta(x, y, z, opts.meta);
		else if (oldDef && (oldDef.entity || this.meta.has(key)) && !newDef?.entity) this.meta.delete(key);

		// lighting
		this.updateLightOnChange(x, y, z, old, id);

		// remesh
		this.markDirty(x, y, z);

		// neighbor updates (pop off torches, sand falls, water spreads...)
		if (!opts.noNeighbor) this.scheduleNeighbors(x, y, z);
		return true;
	}

	makeEntity(def, x, y, z) {
		if (def.interact === 'chest') return { type: 'chest', items: new Array(27).fill(null), facing: 0, pair: null, pos: [x, y, z] };
		if (def.interact === 'furnace' || def.interact === 'smoker' || def.interact === 'blast') return { type: 'furnace', variant: def.interact, input: null, fuel: null, output: null, burn: 0, burnMax: 0, cook: 0 };
		if (def.interact === 'sign') return { type: 'sign', text: '', facing: 0 };
		if (def.name === 'spawner') return { type: 'spawner', kind: 'zombie', timer: 0, cooldown: 0 };
		if (def.name === 'campfire') return { type: 'campfire', lit: true };
		if (def.plate) return { type: 'plate', pressed: false };
		return { type: 'generic' };
	}

	/** Register a pressure plate that was generated with the world (not placed through setBlock). */
	addPlate(x, y, z) {
		const key = bkey(x, y, z);
		this.plates.set(key, [x, y, z]);
		if (!this.entities.has(key)) this.entities.set(key, { type: 'plate', pressed: false });
	}

	/* ---------------------------------------------------------- lighting */
	getSky(x, y, z) {
		if (y < 0) return 0;
		if (y >= WORLD_H) return 15;
		const c = this.chunkAt(x, z);
		if (!c) return 0;
		return c.sky[cIdx(x & 15, y, z & 15)];
	}
	getBlockLight(x, y, z) {
		if (y < 0 || y >= WORLD_H) return 0;
		const c = this.chunkAt(x, z);
		if (!c) return 0;
		return c.light[cIdx(x & 15, y, z & 15)];
	}
	setSky(x, y, z, v) {
		const c = this.chunkAt(x, z);
		if (!c || y < 0 || y >= WORLD_H) return;
		c.sky[cIdx(x & 15, y, z & 15)] = v;
		this.markDirty(x, y, z, true);
	}
	setBlockLight(x, y, z, v) {
		const c = this.chunkAt(x, z);
		if (!c || y < 0 || y >= WORLD_H) return;
		c.light[cIdx(x & 15, y, z & 15)] = v;
		this.markDirty(x, y, z, true);
	}

	/** Propagate light (BFS). queue: flat [x,y,z,level,...]. `quiet` skips the per-cell
	    dirty marking for bulk lighting (the caller queues the chunks once). */
	propagate(queue, channel, quiet) {
		const sky = channel === 'sky';
		let head = 0;
		while (head < queue.length) {
			const x = queue[head], y = queue[head + 1], z = queue[head + 2], level = queue[head + 3];
			head += 4;
			if (level <= 1) continue;
			for (let d = 0; d < 6; d++) {
				const nx = x + DIRS[d][0], ny = y + DIRS[d][1], nz = z + DIRS[d][2];
				if (ny < 0 || ny >= WORLD_H) continue;
				const c = this.chunkAt(nx, nz);
				if (!c) continue;
				const ni = cIdx(nx & 15, ny, nz & 15);
				const nid = c.blocks[ni];
				const f = FILTER[nid];
				if (f >= 15) continue;
				let nl;
				if (sky && d === 3 && level === 15 && f === 0) nl = 15;   // downward sun beam
				else nl = level - Math.max(1, f);
				const cur = sky ? c.sky[ni] : c.light[ni];
				if (nl > cur) {
					if (sky) c.sky[ni] = nl; else c.light[ni] = nl;
					if (!quiet) this.markDirty(nx, ny, nz, true);
					queue.push(nx, ny, nz, nl);
				}
			}
			if (queue.length > 200000) queue.splice(0, head), head = 0; // cap memory
		}
	}

	/** Remove light (two-queue algorithm) then re-propagate border light. */
	unpropagate(x, y, z, channel) {
		const sky = channel === 'sky';
		const c = this.chunkAt(x, z);
		if (!c) return;
		const idx = cIdx(x & 15, y, z & 15);
		const old = sky ? c.sky[idx] : c.light[idx];
		if (old === 0) return;
		if (sky) c.sky[idx] = 0; else c.light[idx] = 0;
		this.markDirty(x, y, z, true);
		const q = [x, y, z, old];
		const reseed = [];
		let head = 0;
		while (head < q.length) {
			const px = q[head], py = q[head + 1], pz = q[head + 2], level = q[head + 3];
			head += 4;
			for (let d = 0; d < 6; d++) {
				const nx = px + DIRS[d][0], ny = py + DIRS[d][1], nz = pz + DIRS[d][2];
				if (ny < 0 || ny >= WORLD_H) continue;
				const nc = this.chunkAt(nx, nz);
				if (!nc) continue;
				const ni = cIdx(nx & 15, ny, nz & 15);
				const nl = sky ? nc.sky[ni] : nc.light[ni];
				if (nl === 0) continue;
				const downSun = sky && d === 3 && nl === 15;
				if (nl < level || downSun) {
					if (sky) nc.sky[ni] = 0; else nc.light[ni] = 0;
					this.markDirty(nx, ny, nz, true);
					q.push(nx, ny, nz, nl);
				} else if (nl >= level) {
					reseed.push(nx, ny, nz, nl);
				}
			}
		}
		this.propagate(reseed, channel);
	}

	updateLightOnChange(x, y, z, oldId, newId) {
		const oldEmit = EMIT[oldId], newEmit = EMIT[newId];
		const oldF = FILTER[oldId], newF = FILTER[newId];
		// block light
		if (oldEmit > 0) this.unpropagate(x, y, z, 'block');
		if (newEmit > 0) {
			this.setBlockLight(x, y, z, newEmit);
			this.propagate([x, y, z, newEmit], 'block');
		}
		// an opaque block blocks the light of others - unless it is a light source itself (lava)
		if (newF >= 15 && oldF < 15 && newEmit === 0) this.unpropagate(x, y, z, 'block');
		if (newF < 15 && oldF >= 15) this.pullLight(x, y, z, 'block');
		// sky light
		if (newF >= 15 && oldF < 15) this.unpropagate(x, y, z, 'sky');
		if (newF < 15 && oldF >= 15) this.pullLight(x, y, z, 'sky');
	}

	/** A cell became transparent: pull light in from neighbors. */
	pullLight(x, y, z, channel) {
		const sky = channel === 'sky';
		let best = 0;
		for (let d = 0; d < 6; d++) {
			const nx = x + DIRS[d][0], ny = y + DIRS[d][1], nz = z + DIRS[d][2];
			const nl = sky ? this.getSky(nx, ny, nz) : this.getBlockLight(nx, ny, nz);
			const downSun = sky && d === 2 && nl === 15;   // from above
			const v = downSun ? 15 : nl - 1;
			if (v > best) best = v;
		}
		if (best > 0) {
			if (sky) this.setSky(x, y, z, best); else this.setBlockLight(x, y, z, best);
			this.propagate([x, y, z, best], channel);
		}
	}

	initChunkLight(c) {
		const blocks = c.blocks, skyA = c.sky;
		const seeds = [];
		// vertical sun beams
		for (let lx = 0; lx < CHUNK; lx++) {
			for (let lz = 0; lz < CHUNK; lz++) {
				let level = 15;
				for (let y = WORLD_H - 1; y >= 0; y--) {
					const i = cIdx(lx, y, lz);
					const f = FILTER[blocks[i]];
					if (f >= 15) { level = 0; skyA[i] = 0; continue; }
					if (f > 0) level = Math.max(0, level - f);
					skyA[i] = level;
					if (level > 1) seeds.push(c.cx * CHUNK + lx, y, c.cz * CHUNK + lz, level);
				}
			}
		}
		// block light sources
		const bseeds = [];
		for (let i = 0; i < blocks.length; i++) {
			const e = EMIT[blocks[i]];
			if (e > 0) {
				const y = (i / (CHUNK * CHUNK)) | 0;
				const rem = i - y * CHUNK * CHUNK;
				const lz = (rem / CHUNK) | 0, lx = rem - lz * CHUNK;
				c.light[i] = e;
				bseeds.push(c.cx * CHUNK + lx, y, c.cz * CHUNK + lz, e);
			}
		}
		// pull light from existing neighbor chunks (both channels)
		const neighborSeeds = (arr) => {
			const out = [];
			for (let side = 0; side < 4; side++) {
				const nc = side === 0 ? this.chunks.get(ckey(c.cx - 1, c.cz)) : side === 1 ? this.chunks.get(ckey(c.cx + 1, c.cz)) : side === 2 ? this.chunks.get(ckey(c.cx, c.cz - 1)) : this.chunks.get(ckey(c.cx, c.cz + 1));
				if (!nc || !nc.lit) continue;
				for (let t = 0; t < CHUNK; t++) {
					for (let y = 0; y < WORLD_H; y++) {
						let v, wx, wz;
						if (side === 0) { v = arr[cIdx(15, y, t)]; wx = c.cx * CHUNK - 1; wz = c.cz * CHUNK + t; }
						else if (side === 1) { v = arr[cIdx(0, y, t)]; wx = c.cx * CHUNK; wz = c.cz * CHUNK + t; }
						else if (side === 2) { v = arr[cIdx(t, y, 15)]; wx = c.cx * CHUNK + t; wz = c.cz * CHUNK - 1; }
						else { v = arr[cIdx(t, y, 0)]; wx = c.cx * CHUNK + t; wz = c.cz * CHUNK; }
						if (v > 1) out.push(wx, y, wz, v);
					}
				}
			}
			return out;
		};
		this.propagate(seeds, 'sky', true);
		this.propagate(neighborSeeds(c.sky), 'sky', true);
		const bNeighbors = neighborSeeds(c.light);
		this.propagate(bseeds, 'block', true);
		this.propagate(bNeighbors, 'block', true);
		c.lit = true;   // ensureChunk queues this chunk and its neighbours for meshing afterwards
	}

	/* ---------------------------------------------------------- generation glue */
	genSetBlock(x, y, z, id, blocks, cx, cz) {
		if (y < 0 || y >= WORLD_H) return;
		if ((x >> 4) === cx && (z >> 4) === cz) {
			blocks[cIdx(x & 15, y, z & 15)] = id;
			return;
		}
		const c = this.chunks.get(ckey(x >> 4, z >> 4));
		if (c && c.generated) {
			this.setBlock(x, y, z, id, { save: false });
		} else {
			const k = ckey(x >> 4, z >> 4);
			if (!this.pending.has(k)) this.pending.set(k, []);
			this.pending.get(k).push([cIdx(x & 15, y, z & 15), id]);
		}
	}
	applyPending(cx, cz, blocks) {
		const k = ckey(cx, cz);
		const list = this.pending.get(k);
		if (!list) return;
		for (const [idx, id] of list) blocks[idx] = id;
		this.pending.delete(k);
	}
	setChestLoot(x, y, z, loot) {
		const key = bkey(x, y, z);
		if (this.entities.has(key)) return;
		this.entities.set(key, { type: 'chest', items: this.lootToSlots(loot, 27), facing: 0, pair: null, pos: [x, y, z] });
	}
	setSpawner(x, y, z, kind) {
		const key = bkey(x, y, z);
		if (this.entities.has(key)) return;
		this.entities.set(key, { type: 'spawner', kind, timer: 0, cooldown: 5 });
	}
	lootToSlots(loot, n) {
		const items = new Array(n).fill(null);
		const spots = [];
		for (let i = 0; i < n; i++) spots.push(i);
		for (const l of loot) {
			if (spots.length === 0) break;
			const s = spots.splice(this.rng.int(spots.length), 1)[0];
			items[s] = { id: l.id, count: l.count, dur: item(l.id)?.maxDur || 0 };
		}
		return items;
	}

	ensureChunk(cx, cz) {
		const k = ckey(cx, cz);
		let c = this.chunks.get(k);
		if (c && c.generated) return c;
		c = this.gen.generateChunk(this, cx, cz);
		c.lit = false;
		this.chunks.set(k, c);
		this._lastKey = '';   // cache invalidation
		// apply saved edits
		const ed = this.editsByChunk.get(k);
		if (ed) for (const [idx, id] of ed) c.blocks[idx] = id;
		this.initChunkLight(c);
		this.markDirty(c.cx * CHUNK, 0, c.cz * CHUNK, false, c);
		// a new chunk can complete the neighborhood of already-generated chunks
		// that were waiting for it - re-queue them so they finally mesh
		for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
			const nk = ckey(c.cx + dx, c.cz + dz);
			if (this.chunks.has(nk)) this.markDirty((c.cx + dx) * CHUNK, 0, (c.cz + dz) * CHUNK);
		}
		return c;
	}

	/** Mark chunk (and border neighbors) for remesh. */
	markDirty(x, y, z, lightOnly, chunk) {
		const cx = x >> 4, cz = z >> 4;
		const lx = x & 15, lz = z & 15;
		const add = (cx2, cz2) => {
			const k = ckey(cx2, cz2);
			if (!this.dirtySet.has(k) && this.chunks.has(k)) {
				this.dirtySet.add(k);
				this.dirtyQueue.push(k);
			}
		};
		add(cx, cz);
		if (lx === 0) add(cx - 1, cz);
		if (lx === 15) add(cx + 1, cz);
		if (lz === 0) add(cx, cz - 1);
		if (lz === 15) add(cx, cz + 1);
	}

	/* ---------------------------------------------------------- collision */
	getCollisionBoxes(x0, y0, z0, x1, y1, z1) {
		const boxes = [];
		const bx0 = Math.floor(x0), bx1 = Math.floor(x1);
		const by0 = Math.max(0, Math.floor(y0)), by1 = Math.min(WORLD_H - 1, Math.floor(y1));
		const bz0 = Math.floor(z0), bz1 = Math.floor(z1);
		for (let x = bx0; x <= bx1; x++) {
			for (let z = bz0; z <= bz1; z++) {
				const c = this.chunkAt(x, z);
				if (!c) { if (this.requireLoadedCollision()) boxes.push([x, 0, z, x + 1, WORLD_H, z + 1]); continue; }
				for (let y = by0; y <= by1; y++) {
					const id = c.blocks[cIdx(x & 15, y, z & 15)];
					if (id === 0 || !SOLID[id]) continue;
					this.blockBoxes(B.list[id], this.meta.get(bkey(x, y, z)), x, y, z, boxes);
				}
			}
		}
		return boxes;
	}

	/** The collision boxes a solid block of this kind, with this meta, has in the cell (x, y, z).
	    Physics and "may this be placed here?" both ask here, so they can never disagree. */
	blockBoxes(def, meta, x, y, z, boxes) {
		let bb = null;
		if (def.shape === 'slab') {
			const top = meta && meta.half === 'top';
			bb = [x, y + (top ? 0.5 : 0), z, x + 1, y + (top ? 1 : 0.5), z + 1];
		} else if (def.shape === 'stairs') {
			// two collision boxes: base + the raised half (toward facing)
			const f = (meta && meta.facing) || 0;
			boxes.push([x, y, z, x + 1, y + 0.5, z + 1]);
			if (f === 0) boxes.push([x, y + 0.5, z + 0.5, x + 1, y + 1, z + 1]);
			else if (f === 1) boxes.push([x + 0.5, y + 0.5, z, x + 1, y + 1, z + 1]);
			else if (f === 2) boxes.push([x, y + 0.5, z, x + 1, y + 1, z + 0.5]);
			else boxes.push([x, y + 0.5, z, x + 0.5, y + 1, z + 1]);
		} else if (def.shape === 'trapdoor') {
			if (meta && meta.open) {
				const f = (meta && meta.facing) || 0;
				if (f === 0) bb = [x, y, z, x + 1, y + 1, z + 0.2];
				else if (f === 1) bb = [x, y, z + 0.8, x + 1, y + 1, z + 1];
				else if (f === 2) bb = [x, y, z, x + 0.2, y + 1, z + 1];
				else bb = [x + 0.8, y, z, x + 1, y + 1, z + 1];
			} else {
				const top = meta && meta.top;
				bb = [x, y + (top ? 0.8 : 0), z, x + 1, y + (top ? 1 : 0.2), z + 1];
			}
		} else if (def.shape === 'door') {
			if (!(meta && meta.open)) {
				const f = (meta && meta.facing) || 0;
				if (f === 0) bb = [x, y, z, x + 1, y + 1, z + 0.2];
				else if (f === 1) bb = [x, y, z + 0.8, x + 1, y + 1, z + 1];
				else if (f === 2) bb = [x, y, z, x + 0.2, y + 1, z + 1];
				else bb = [x + 0.8, y, z, x + 1, y + 1, z + 1];
			}
		} else if (def.shape === 'chest') {
			bb = [x + 0.06, y, z + 0.06, x + 0.94, y + 0.88, z + 0.94];
		} else if (def.shape === 'bed') {
			bb = [x, y, z, x + 1, y + 0.5625, z + 1];
		} else if (def.shape === 'campfire' || def.shape === 'none') {
			bb = null;
		} else if (def.shape === 'cactus') {
			bb = [x + 0.06, y, z + 0.06, x + 0.94, y + 1, z + 0.94];
		} else if (def.boxes) {
			bb = [x + def.boxes[0][0], y + def.boxes[0][1], z + def.boxes[0][2], x + def.boxes[0][3], y + def.boxes[0][4], z + def.boxes[0][5]];
		} else if (def.solid) {
			bb = [x, y, z, x + 1, y + 1, z + 1];
		}
		if (bb) boxes.push(bb);
		// fence posts and iron bars join up: two neighbouring posts on their own leave a gap at
		// their junction that a player fits through sideways, so a fence line or a cage of bars
		// never really held anybody. Each post adds an arm toward a post of its own kind.
		if (def.shape === 'fence' || def.shape === 'bars') {
			for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
				if (this.getBlock(x + dx, y, z + dz) !== def.id) continue;
				if (dx === 1) boxes.push([x + 0.625, y, z + 0.375, x + 1, y + 1, z + 0.625]);
				else if (dx === -1) boxes.push([x, y, z + 0.375, x + 0.375, y + 1, z + 0.625]);
				else if (dz === 1) boxes.push([x + 0.375, y, z + 0.625, x + 0.625, y + 1, z + 1]);
				else boxes.push([x + 0.375, y, z, x + 0.625, y + 1, z + 0.375]);
			}
		}
	}
	requireLoadedCollision() { return false; }   // unloaded chunks are non-solid

	/* ---------------------------------------------------------- raycast (DDA) */
	raycast(ox, oy, oz, dx, dy, dz, maxDist, opts) {
		opts = opts || {};
		let x = Math.floor(ox), y = Math.floor(oy), z = Math.floor(oz);
		const stepX = dx > 0 ? 1 : -1, stepY = dy > 0 ? 1 : -1, stepZ = dz > 0 ? 1 : -1;
		const tdx = Math.abs(dx) > 1e-9 ? 1 / Math.abs(dx) : Infinity;
		const tdy = Math.abs(dy) > 1e-9 ? 1 / Math.abs(dy) : Infinity;
		const tdz = Math.abs(dz) > 1e-9 ? 1 / Math.abs(dz) : Infinity;
		let tmx = Math.abs(dx) > 1e-9 ? ((stepX > 0 ? x + 1 - ox : ox - x) * tdx) : Infinity;
		let tmy = Math.abs(dy) > 1e-9 ? ((stepY > 0 ? y + 1 - oy : oy - y) * tdy) : Infinity;
		let tmz = Math.abs(dz) > 1e-9 ? ((stepZ > 0 ? z + 1 - oz : oz - z) * tdz) : Infinity;
		let face = [0, 0, 0];
		let t = 0;
		for (let i = 0; i < 256; i++) {
			const id = this.getBlock(x, y, z);
			if (id !== 0 && id !== undefined) {
				const def = B.list[id];
				if (def) {
					const isFluid = !!def.fluid;
					if ((opts.fluids && isFluid) || (!isFluid && !(opts.skipPlants && def.shape === 'cross'))) {
						return { x, y, z, id, face, dist: t };
					}
				}
			}
			if (tmx < tmy && tmx < tmz) { x += stepX; t = tmx; tmx += tdx; face = [-stepX, 0, 0]; }
			else if (tmy < tmz) { y += stepY; t = tmy; tmy += tdy; face = [0, -stepY, 0]; }
			else { z += stepZ; t = tmz; tmz += tdz; face = [0, 0, -stepZ]; }
			if (t > maxDist) return null;
			if (y < -1 || y > WORLD_H + 1) return null;
		}
		return null;
	}

	/* ---------------------------------------------------------- neighbor updates */
	scheduleNeighbors(x, y, z) {
		const list = [[x, y, z]];
		for (const d of DIRS) list.push([x + d[0], y + d[1], z + d[2]]);
		for (const [nx, ny, nz] of list) this.neighborUpdate(nx, ny, nz);
	}
	neighborUpdate(x, y, z) {
		const id = this.getBlock(x, y, z);
		if (id === 0) {
			// air appeared next to a fluid? schedule it to spread
			for (const d of DIRS) {
				const n = this.getBlock(x + d[0], y + d[1], z + d[2]);
				if (n === WATER_ID) this.waterQueue.push([x + d[0], y + d[1], z + d[2], 0]);
				else if (n === LAVA_ID) this.lavaQueue.push([x + d[0], y + d[1], z + d[2], 0]);
			}
			return;
		}
		// something changed beside a fluid: let it reconsider where it can go
		if (id === WATER_ID) { this.waterQueue.push([x, y, z, 0]); return; }
		if (id === LAVA_ID) { this.lavaQueue.push([x, y, z, 0]); return; }
		const def = B.list[id];
		if (!def) return;
		const below = this.getBlock(x, y - 1, z);
		const belowDef = B.list[below];
		// gravity blocks
		if (def.gravity && (below === 0 || (B.list[below] || {}).replaceable)) {
			this.setBlock(x, y, z, 0, { save: true });
			const mesh = Mesher.makeBlockMesh(id);
			if (mesh) {
				mesh.position.set(x + 0.5, y + 0.5, z + 0.5);
				this.group.add(mesh);
			}
			this.falling.push({ id, x: x + 0.5, y, z: z + 0.5, vy: 0, mesh });
			return;
		}
		// support rules
		if (def.support === 'floor' || def.support === 'soil' || def.support === 'sand' || def.support === 'any') {
			const ok = this.supportOk(def, below);
			if (!ok) { this.breakBlockNatural(x, y, z); return; }
		}
		if (def.support === 'wall') {
			const meta = this.getMeta(x, y, z);
			const f = meta ? meta.facing : 0;
			const d = FACING2[f] || [0, 1];
			const wall = this.getBlock(x - d[0], y, z - d[1]);
			if (!isSolid(wall)) { this.breakBlockNatural(x, y, z); return; }
		}
		if (def.support === 'torch') {
			const meta = this.getMeta(x, y, z);
			const ok = meta && meta.wall !== undefined ? isSolid(this.getBlock(x + meta.wall[0], y, z + meta.wall[1])) : canSupportTop(below);
			if (!ok) { this.breakBlockNatural(x, y, z); return; }
		}
		if (def.support === 'above') {
			// these blocks need their pair directly above or beside them
			if (def.name === 'door_top' && below !== blkId('door')) { this.breakBlockNatural(x, y, z); return; }
			if (def.name === 'bed_foot') {
				const f = (this.getMeta(x, y, z) || {}).facing || 0;
				const d = FACING2[f] || [0, 1];
				if (this.getBlock(x - d[0], y, z - d[1]) !== blkId('bed')) { this.breakBlockNatural(x, y, z); return; }
			}
		}
		if (def.support === 'below') {
			if (def.name === 'door') {
				if (this.getBlock(x, y + 1, z) !== blkId('door_top')) this.breakBlockNatural(x, y, z);
			}
		}
		if (def.crop) {
			if (below !== blkId('farmland')) this.breakBlockNatural(x, y, z);
		}
		if (def.name === 'bed') {
			const f = (this.getMeta(x, y, z) || {}).facing || 0;
			const d = FACING2[f] || [0, 1];
			if (this.getBlock(x + d[0], y, z + d[1]) !== blkId('bed_foot')) this.breakBlockNatural(x, y, z);
		}
		if (def.name === 'chest') this.checkChestPair(x, y, z);
		// leaves decay check (scheduled, not immediate)
		if ((def.name === 'leaves_oak' || def.name === 'leaves_pine')) {
			this.scheduled.push({ x, y, z, at: this.timeMs + 500 + Math.random() * 1500, type: 'leafdecay' });
		}
		if (def.name === 'farmland' || below === blkId('farmland')) {
			const above = this.getBlock(x, y + 1, z);
			const ad = B.list[above];
			if (below === blkId('farmland') && ad && ad.crop && def.name === 'farmland') return;
		}
	}
	supportOk(def, below) {
		const belowDef = B.list[below] || B.map.air;
		switch (def.support) {
			case 'floor': return isSolid(below);
			case 'soil': return below === blkId('grass') || below === blkId('dirt') || below === blkId('snow_grass') || below === blkId('farmland');
			case 'sand': return below === blkId('sand') || below === blkId('cactus');
			case 'cane': return below === blkId('sugar_cane') || below === blkId('grass') || below === blkId('dirt') || below === blkId('sand');
			case 'any': return isSolid(below);
			default: return true;
		}
	}
	/** Break without player (torch pops off, etc). Drops the item. */
	breakBlockNatural(x, y, z) {
		const id = this.getBlock(x, y, z);
		if (id === 0) return;
		const drops = blockDrops(id, this.rng, null);
		this.setBlock(x, y, z, 0);
		for (const d of drops) this.onNaturalDrop && this.onNaturalDrop(x + 0.5, y + 0.5, z + 0.5, d);
	}
	checkChestPair(x, y, z) {
		const ent = this.getEntity(x, y, z);
		if (!ent || ent.type !== 'chest') return;
		for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
			if (this.getBlock(x + dx, y, z + dz) === blkId('chest')) {
				const other = this.getEntity(x + dx, y, z + dz);
				if (other && other.type === 'chest') {
					ent.pair = bkey(x + dx, y, z + dz);
					other.pair = bkey(x, y, z);
					this.saveDirty = true;
					return;
				}
			}
		}
		if (ent.pair) {
			const other = this.entities.get(ent.pair);
			if (other) other.pair = null;
			ent.pair = null;
		}
	}

	/* ---------------------------------------------------------- ticking */
	tick(dt, player) {
		this.timeMs = (this.timeMs || 0) + dt * 1000;
		this.tickFurnaces(dt);
		this.tickRandom(dt, player);
		this.tickFluids(dt);
		this.tickFalling(dt);
		this.tickScheduled(player);
		this.tickSpawners(dt, player);
		this.tickWeather(dt);
		this.tickPlates(dt, player);
	}

	/** Weather cycle: clear -> rain/storm -> clear. Intensity ramps smoothly. */
	tickWeather(dt) {
		const w = this.weather;
		w.timer -= dt;
		if (w.timer <= 0) {
			if (w.type === 'clear') {
				w.type = Math.random() < 0.28 ? 'storm' : 'rain';
				w.timer = 40 + Math.random() * 90;
				if (this.onWeatherStart) this.onWeatherStart(w.type);
			} else {
				w.type = 'clear';
				w.timer = 150 + Math.random() * 300;
			}
		}
		const target = w.type === 'clear' ? 0 : (w.type === 'storm' ? 1 : 0.65);
		w.intensity += (target - w.intensity) * Math.min(1, dt * 0.35);
	}

	tickFurnaces(dt) {
		for (const [key, ent] of this.entities) {
			if (ent.type !== 'furnace') continue;
			const smeltSpeed = ent.variant === 'smoker' || ent.variant === 'blast' ? 2 : 1;
			const canSmelt = ent.input && getSmeltResult(ent.input.id) && this.furnaceCanOutput(ent);
			if (ent.burn > 0) {
				ent.burn -= dt * smeltSpeed;
				if (canSmelt) {
					ent.cook += dt * smeltSpeed;
					if (ent.cook >= 10) {
						ent.cook = 0;
						const res = getSmeltResult(ent.input.id);
						if (ent.output && ent.output.id === res.id) ent.output.count += res.count;
						else if (!ent.output) ent.output = { id: res.id, count: res.count, dur: item(res.id)?.maxDur || 0 };
						ent.input.count -= 1;
						if (ent.input.count <= 0) ent.input = null;
						this.saveDirty = true;
					}
				} else ent.cook = 0;
			} else {
				if (canSmelt && ent.fuel) {
					const fuelTime = fuelOf(ent.fuel.id);
					if (fuelTime > 0) {
						ent.burnMax = ent.burn = fuelTime;   // coal = 80s = 8 items at 10s each
						const wasLava = ent.fuel.id === 'lava_bucket';   // a bucket of lava burns 100 items long, and leaves the empty bucket
						ent.fuel.count -= 1;
						if (ent.fuel.count <= 0) ent.fuel = wasLava ? { id: 'bucket', count: 1, dur: 0 } : null;
						this.saveDirty = true;
					}
				} else if (ent.cook > 0) ent.cook = Math.max(0, ent.cook - dt * 2);
			}
			// lit state
			const [x, y, z] = key.split(',').map(Number);
			const id = this.getBlock(x, y, z);
			const shouldLit = ent.burn > 0;
			const isLit = id === blkId('furnace_lit') || id === blkId('smoker_lit') || id === blkId('blast_furnace_lit');
			if (shouldLit !== isLit) {
				const base = ent.variant === 'smoker' ? 'smoker' : ent.variant === 'blast' ? 'blast_furnace' : 'furnace';
				const cur = B.list[id];
				const nextId = blkId(shouldLit ? base + '_lit' : base);
				if (cur && (cur.name === base || cur.name === base + '_lit')) {
					this.setBlock(x, y, z, nextId, { keepEntity: true });
				}
			}
			if (this.onFurnaceUpdate) this.onFurnaceUpdate(key, ent);
		}
	}
	furnaceCanOutput(ent) {
		const res = getSmeltResult(ent.input.id);
		if (!res) return false;
		if (!ent.output) return true;
		return ent.output.id === res.id && ent.output.count + res.count <= itemStackMax(res.id);
	}

	tickRandom(dt, player) {
		this._randTick += dt;
		if (this._randTick < 0.5) return;
		this._randTick = 0;
		const pcx = Math.floor(player.pos.x / CHUNK), pcz = Math.floor(player.pos.z / CHUNK);
		for (let cx = pcx - 2; cx <= pcx + 2; cx++) {
			for (let cz = pcz - 2; cz <= pcz + 2; cz++) {
				const c = this.chunks.get(ckey(cx, cz));
				if (!c || !c.generated) continue;
				for (let i = 0; i < 3; i++) {
					const lx = this.rng.int(16), lz = this.rng.int(16);
					const y = this.rng.int(WORLD_H);
					const x = cx * CHUNK + lx, z = cz * CHUNK + lz;
					const id = c.blocks[cIdx(lx, y, lz)];
					if (id === 0) continue;
					const lightOk = Math.max(this.getSky(x, y + 1, z), this.getBlockLight(x, y + 1, z)) >= 9;
					const name = B.list[id].name;
					if ((name === 'wheat_0' || name === 'wheat_1' || name === 'wheat_2') && lightOk && this.rng.chance(0.35)) {
						this.setBlock(x, y, z, blkId('wheat_' + (Number(name.slice(-1)) + 1)));
					} else if ((name === 'sapling_oak' || name === 'sapling_pine') && lightOk && this.rng.chance(0.12)) {
						this.growTree(x, y, z, name === 'sapling_pine');
					} else if (name === 'grass') {
						const above = this.getBlock(x, y + 1, z);
						if (FILTER[above] >= 15) this.setBlock(x, y, z, blkId('dirt'));
						else if (this.rng.chance(0.15)) {
							const dx = this.rng.int(3) - 1, dz = this.rng.int(3) - 1, dy = this.rng.int(3) - 1;
							const tx = x + dx, ty = y + dy, tz = z + dz;
							if (this.getBlock(tx, ty, tz) === blkId('dirt') && this.getBlock(tx, ty + 1, tz) === 0) {
								this.setBlock(tx, ty, tz, blkId('grass'));
							}
						}
					} else if (name === 'sugar_cane' && lightOk && this.rng.chance(0.2)) {
						let h = 1; while (this.getBlock(x, y - h, z) === blkId('sugar_cane')) h++;
						if (h < 3 && this.getBlock(x, y + 1, z) === 0) this.setBlock(x, y + 1, z, blkId('sugar_cane'));
					} else if (name === 'cactus' && lightOk && this.rng.chance(0.2)) {
						let h = 1; while (this.getBlock(x, y - h, z) === blkId('cactus')) h++;
						if (h < 3 && this.getBlock(x, y + 1, z) === 0 && !(this.blocksEntity && this.blocksEntity(x, y + 1, z, blkId('cactus')))) this.setBlock(x, y + 1, z, blkId('cactus'));
					}
				}
			}
		}
	}

	growTree(x, y, z, pine) {
		// the tree is planned first, so it can wait when a player or a mob stands where the trunk goes
		const plan = [];
		const setW = (px, py, pz, id) => { if (py >= 0 && py < WORLD_H) plan.push([px, py, pz, id]); };
		const rng = new RNG((x * 341873128 + z * 132897987 + y) | 0);
		if (pine) this.gen.buildPine(setW, x, y, z, 6 + rng.int(4), rng);
		else this.gen.buildOak(setW, x, y, z, 4 + rng.int(3), rng);
		if (this.blocksEntity) for (const [px, py, pz, id] of plan) if (B.list[id].solid && this.blocksEntity(px, py, pz, id)) return;
		this.setBlock(x, y, z, 0, { noNeighbor: true });
		for (const [px, py, pz, id] of plan) this.setBlock(px, py, pz, id);
	}

	/** Water runs on a fast tick and spreads far; lava on a slow one and only a little. */
	tickFluids(dt) {
		this._waterTick += dt;
		if (this._waterTick >= 0.25) { this._waterTick = 0; this.flowQueue(this.waterQueue, WATER_ID, 4, 48); }
		this._lavaTick += dt;
		if (this._lavaTick >= 1.0) { this._lavaTick = 0; this.flowQueue(this.lavaQueue, LAVA_ID, 2, 16); }
	}

	/** A fluid block placed or generated by the world is a source; blocks it spread into are not. */
	isSource(x, y, z) {
		const m = this.getMeta(x, y, z);
		return !(m && m.flow);
	}

	/** Water on a lava source makes obsidian, on spreading lava plain cobblestone - the classic generator. */
	hardenLava(x, y, z) {
		if (this.getBlock(x, y, z) !== LAVA_ID) return;
		const stone = blkId(this.isSource(x, y, z) ? 'obsidian' : 'cobble');
		// not around a player or a mob standing in the lava: it is tried again on the next slow tick
		if (this.blocksEntity && this.blocksEntity(x, y, z, stone)) { this.lavaQueue.push([x, y, z, 0]); return; }
		this.setBlock(x, y, z, stone);
		if (this.onLavaHarden) this.onLavaHarden(x, y, z);
	}

	flowQueue(queue, id, maxDepth, budget) {
		const other = id === WATER_ID ? LAVA_ID : WATER_ID;
		while (queue.length > 0 && budget > 0) {
			const [x, y, z, depth] = queue.shift();
			budget--;
			if (this.getBlock(x, y, z) !== id) continue;
			// wherever the two fluids touch, the lava turns to stone
			let hardened = false;
			for (const d of DIRS) {
				if (this.getBlock(x + d[0], y + d[1], z + d[2]) !== other) continue;
				if (id === LAVA_ID) { this.hardenLava(x, y, z); hardened = true; break; }
				this.hardenLava(x + d[0], y + d[1], z + d[2]);
			}
			if (hardened) continue;
			// flows down if it can, otherwise spreads sideways a limited distance
			const flowMeta = { flow: true };
			const canEnter = (n) => n === 0 || ((B.list[n] || {}).replaceable && !(B.list[n] || {}).fluid);
			const below = this.getBlock(x, y - 1, z);
			if (y > 0 && canEnter(below)) {
				this.setBlock(x, y - 1, z, id, { noNeighbor: true, meta: flowMeta });
				queue.push([x, y - 1, z, 0]);
				continue;
			}
			if (depth >= maxDepth) continue;
			for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
				const n = this.getBlock(x + dx, y, z + dz);
				if (!canEnter(n)) continue;
				this.setBlock(x + dx, y, z + dz, id, { noNeighbor: true, meta: flowMeta });
				queue.push([x + dx, y, z + dz, depth + 1]);
			}
		}
	}

	/** Pressure plates fire when the player steps on them; they re-arm once stepped off. */
	tickPlates(dt, player) {
		this._plateTick += dt;
		if (this._plateTick < 0.1) return;
		this._plateTick = 0;
		if (this.plates.size === 0 || !player) return;
		const px = player.pos.x, pz = player.pos.z, bb = player.body.aabb();
		for (const [key, [x, y, z]] of this.plates) {
			if (Math.abs(x + 0.5 - px) > 24 || Math.abs(z + 0.5 - pz) > 24) continue;
			const ent = this.entities.get(key);
			if (!ent) { this.plates.delete(key); continue; }
			const on = bb.x1 > x && bb.x0 < x + 1 && bb.z1 > z && bb.z0 < z + 1 && bb.y0 < y + 0.08 && bb.y1 > y;
			if (on && !ent.pressed) { ent.pressed = true; if (this.onPlatePress) this.onPlatePress(x, y, z); }
			else if (!on && ent.pressed) ent.pressed = false;
		}
	}

	tickFalling(dt) {
		for (let i = this.falling.length - 1; i >= 0; i--) {
			const f = this.falling[i];
			f.vy -= 22 * dt;
			f.y += f.vy * dt;
			if (f.mesh) f.mesh.position.set(f.x, f.y + 0.5, f.z);
			const bx = Math.floor(f.x), bz = Math.floor(f.z);
			if (f.y < 0.5) {
				this.setBlock(bx, 0, bz, f.id);
				if (f.mesh) this.group.remove(f.mesh);
				this.falling.splice(i, 1);
				continue;
			}
			const checkY = Math.floor(f.y - 0.02);
			const below = this.getBlock(bx, checkY, bz);
			if (isSolid(below)) {
				// never inside a player or a mob: it settles on top of them instead, or comes
				// back down as its item when there is no room for that
				let restY = checkY + 1, room = true;
				while (this.blocksEntity && this.blocksEntity(bx, restY, bz, f.id)) {
					if (++restY > checkY + 4 || restY >= WORLD_H || isSolid(this.getBlock(bx, restY, bz))) { room = false; break; }
				}
				if (room) {
					// resting on a body there is air underneath: the block has to stay, so it must
					// not run its own "gravity block over air falls" update again (its neighbours still do)
					const onBody = restY !== checkY + 1;
					this.setBlock(bx, restY, bz, f.id, onBody ? { noNeighbor: true } : undefined);
					if (onBody) for (const d of DIRS) this.neighborUpdate(bx + d[0], restY + d[1], bz + d[2]);
				} else if (this.onNaturalDrop) for (const d of blockDrops(f.id, this.rng, null)) this.onNaturalDrop(f.x, f.y + 0.5, f.z, d);
				if (f.mesh) this.group.remove(f.mesh);
				this.falling.splice(i, 1);
			}
		}
	}

	tickScheduled(player) {
		const now = this.timeMs;
		for (let i = this.scheduled.length - 1; i >= 0; i--) {
			const s = this.scheduled[i];
			if (s.at > now) continue;
			this.scheduled.splice(i, 1);
			if (s.type === 'leafdecay') {
				const id = this.getBlock(s.x, s.y, s.z);
				if (id !== blkId('leaves_oak') && id !== blkId('leaves_pine')) continue;
				if (this.hasLogNearby(s.x, s.y, s.z, 4)) continue;
				const drops = blockDrops(id, this.rng, null);
				this.setBlock(s.x, s.y, s.z, 0);
				for (const d of drops) this.onNaturalDrop && this.onNaturalDrop(s.x + 0.5, s.y + 0.5, s.z + 0.5, d);
			}
		}
	}
	hasLogNearby(x, y, z, r) {
		for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) for (let dz = -r; dz <= r; dz++) {
			if (Math.abs(dx) + Math.abs(dy) + Math.abs(dz) > r + 2) continue;
			const id = this.getBlock(x + dx, y + dy, z + dz);
			if (id === blkId('log_oak') || id === blkId('log_pine')) return true;
		}
		return false;
	}

	tickSpawners(dt, player) {
		if (difficultyOf(this).hostiles === 0) return;   // nothing comes out of a spawner on peaceful
		for (const [key, ent] of this.entities) {
			if (ent.type !== 'spawner') continue;
			const [x, y, z] = key.split(',').map(Number);
			const dx = player.pos.x - x, dz = player.pos.z - z;
			const dist = Math.sqrt(dx * dx + dz * dz);
			if (dist > 12 || dist < 2) continue;
			ent.cooldown -= dt;
			if (ent.cooldown > 0) continue;
			ent.cooldown = 15;
			if (this.onSpawnerTrigger) this.onSpawnerTrigger(x, y, z, ent.kind);
		}
	}

	/* ---------------------------------------------------------- streaming */
	update(playerPos, loading) {
		// a corrupted position must not send the generator to "chunk NaN": planning a
		// village at NaN coordinates once hung the page in a loop (NaN !== NaN)
		if (!Number.isFinite(playerPos.x) || !Number.isFinite(playerPos.z)) return;
		const pcx = Math.floor(playerPos.x / CHUNK), pcz = Math.floor(playerPos.z / CHUNK);
		const R = this.renderDist;
		const t0 = performance.now();
		// generate in rings (the first part of the per-frame streaming budget)
		let gen = loading ? 12 : this.genBudget;
		for (let r = 0; r <= R + 1 && gen > 0; r++) {
			for (let dx = -r; dx <= r && gen > 0; dx++) {
				for (let dz = -r; dz <= r && gen > 0; dz++) {
					if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
					if (!loading && performance.now() - t0 > this.streamBudget * 0.4) break;
					const c = this.chunks.get(ckey(pcx + dx, pcz + dz));
					if (!c || !c.generated) {
						this.ensureChunk(pcx + dx, pcz + dz);
						gen--;
					}
				}
			}
		}
		// mesh dirty chunks (nearest first), require generated neighbors.
		// chunks whose neighbors don't exist yet are re-queued (never dropped),
		// and a scan cap bounds the work per frame.
		let mesh = loading ? 10 : this.meshBudget;
		let scanned = 0;
		while (this.dirtyQueue.length > 0 && mesh > 0 && scanned < 48) {
			// a time budget instead of a fixed count: a chunk that is slow to mesh must
			// not turn into a long frame (that is what stutter while walking was)
			if (!loading && performance.now() - t0 > this.streamBudget) break;
			const k = this.dirtyQueue.shift();
			this.dirtySet.delete(k);
			scanned++;
			const c = this.chunks.get(k);
			if (!c || !c.generated) continue;
			const cx = ckeyX(k), cz = ckeyZ(k);
			const n1 = this.chunks.get(ckey(cx + 1, cz)), n2 = this.chunks.get(ckey(cx - 1, cz));
			const n3 = this.chunks.get(ckey(cx, cz + 1)), n4 = this.chunks.get(ckey(cx, cz - 1));
			if (!(n1 && n2 && n3 && n4 && n1.generated && n2.generated && n3.generated && n4.generated)) {
				// neighbors still generating: push to the back and keep going
				if (!this.dirtySet.has(k)) {
					this.dirtySet.add(k);
					this.dirtyQueue.push(k);
				}
				continue;
			}
			Mesher.buildChunk(this, c);
			mesh--;
		}
		// unload far chunks
		if (!loading && this._unloadTimer === undefined) this._unloadTimer = 0;
		if (!loading) {
			this._unloadTimer -= 1 / 60;
			if (this._unloadTimer <= 0) {
				this._unloadTimer = 2;
				for (const [k, c] of this.chunks) {
					const cx = ckeyX(k), cz = ckeyZ(k);
					if (Math.max(Math.abs(cx - pcx), Math.abs(cz - pcz)) > R + 2) {
						Mesher.disposeChunk(c);
						this.chunks.delete(k);
						this._lastKey = '';
					}
				}
			}
		}
	}

	/** Chunks ready around a position? (used to gate physics) */
	readyAround(x, z) {
		const cx = Math.floor(x / CHUNK), cz = Math.floor(z / CHUNK);
		for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
			const c = this.chunks.get(ckey(cx + dx, cz + dz));
			if (!c || !c.generated) return false;
		}
		return true;
	}

	dispose() {
		for (const [, c] of this.chunks) Mesher.disposeChunk(c);
		this.chunks.clear();
		this.scene.remove(this.group);
	}
}
