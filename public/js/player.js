/* Player: FPV movement (voxel physics), survival stats, inventory. */
'use strict';

class Player {
	constructor(world) {
		this.world = world;
		this.body = new VoxelBody(world, 0.3, 1.8);
		this.eyeH = 1.62;
		this.yaw = 0; this.pitch = 0;
		this.hp = 20; this.maxHp = 20;
		this.hunger = 20; this.saturation = 5;
		this.air = 10; this.maxAir = 10;
		this.gameMode = 'survival';
		this.inv = new Inv(36);        // 0-8 hotbar, 9-35 main
		this.armor = new Inv(4);       // helmet, chest, legs, boots
		this.selected = 0;
		this.spawn = { x: 0, y: 40, z: 0 };
		this.dead = false;
		this.flying = false;
		this.effects = { regen: 0, poison: 0, hunger: 0 };
		this.exhaustion = 0;
		this.regenTimer = 0; this.starveTimer = 0; this.poisonTimer = 0;
		this.suffocateTimer = 0; this.touchTimer = 0; this.drownTimer = 0;
		this.fallStart = null;
		this.walkTime = 0;
		this.bob = 0;
		this.lastSpaceTap = 0;
		this.changed = true;   // stats dirty flag for HUD
		this.onGroundPrev = false;
		this.adv = {};             // advancements earned (id -> time)
		this.advFlags = {};        // event flags since the world was loaded
		this.waypoint = null;      // the marker the player dropped with B
		this.deathPoint = null;    // where their things were dropped
		this.peaceT = 0;
		this.wallHit = false;      // pressed against a wall on the last move
		this.leaping = false;      // jumped out of a fluid on this frame
	}

	get pos() { return this.body.pos; }
	eye() {
		// after stepping up onto a slab the eye catches up over a few frames instead of jumping
		return { x: this.body.pos.x, y: this.body.pos.y + this.eyeH - (this.stepSmooth || 0), z: this.body.pos.z };
	}
	lookDir() {
		const cp = Math.cos(this.pitch);
		return {
			x: -Math.sin(this.yaw) * cp,
			y: Math.sin(this.pitch),
			z: -Math.cos(this.yaw) * cp,
		};
	}
	heldStack() { return this.inv.get(this.selected); }
	isCreative() { return this.gameMode === 'creative'; }

	setGameMode(m) {
		this.gameMode = m;
		if (m !== 'creative') this.flying = false;
		this.changed = true;
	}

	/* ---------------------------------------------------------- movement */
	update(dt, input) {
		if (this.dead) return;
		const b = this.body;
		if (!isFinite(b.pos.x) || !isFinite(b.pos.y) || !isFinite(b.pos.z) || !isFinite(b.vel.x) || !isFinite(b.vel.y) || !isFinite(b.vel.z)) {
			// a corrupted position should never happen; if it does, stand the player back
			// on solid ground instead of leaving them stuck in an invalid state
			if (!this._nanLogged) {
				this._nanLogged = true;
				console.error('Player NaN state', JSON.stringify({ pos: b.pos, vel: b.vel }), new Error('trace').stack);
				window.__errors && window.__errors.push('Player NaN: pos=' + JSON.stringify(b.pos) + ' vel=' + JSON.stringify(b.vel));
			}
			b.pos = { x: this.spawn.x, y: this.spawn.y, z: this.spawn.z };
			if (!isFinite(b.pos.x)) b.pos = { x: 0.5, y: 50, z: 0.5 };
			b.vel = { x: 0, y: 0, z: 0 };
			this.fallStart = null;
			return;
		}
		b.sample();
		const creative = this.isCreative();

		// double-space fly toggle in creative
		if (input.spaceTapped) {
			const now = performance.now();
			if (creative && now - this.lastSpaceTap < 280) { this.flying = !this.flying; b.vel.y = 0; }
			this.lastSpaceTap = now;
		}

		// wish direction (camera-relative, yaw only)
		const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
		let wx = 0, wz = 0;
		if (input.fwd) { wx += -sin; wz += -cos; }
		if (input.back) { wx += sin; wz += cos; }
		if (input.left) { wx += -cos; wz += sin; }
		if (input.right) { wx += cos; wz += -sin; }
		const wl = Math.hypot(wx, wz);
		if (wl > 0) { wx /= wl; wz /= wl; }

		const sprinting = input.sprint && input.fwd && !input.sneak && (this.hunger > 6 || creative) && !b.inWater && !b.inLava;
		const sneaking = input.sneak && !this.flying;
		this.sprinting = sprinting;
		// jump feel: a press slightly too early still fires on landing, and one just after
		// walking off an edge still counts as a jump from the ground
		if (input.space || input.jumpQueued) this.jumpBuffer = 0.14; else this.jumpBuffer = Math.max(0, (this.jumpBuffer || 0) - dt);
		if (b.onGround) this.coyote = 0.1; else this.coyote = Math.max(0, (this.coyote || 0) - dt);
		this.stepSmooth = Math.max(0, (this.stepSmooth || 0) - dt * 4.5);

		let speed = 4.3;
		if (sprinting) speed = 5.6;
		if (sneaking) speed = 1.3;
		if (!this.flying) { if (b.inWater) speed = 2.4; else if (b.inLava) speed = 1.2; }
		if (this.flying) speed = sprinting ? 21 : 11;

		// horizontal velocity control
		const accel = b.onGround || this.flying ? 40 : 10;
		const target = { x: wx * speed, z: wz * speed };
		b.vel.x += (target.x - b.vel.x) * Math.min(1, accel * dt);
		b.vel.z += (target.z - b.vel.z) * Math.min(1, accel * dt);
		if (b.onLadder && !this.flying) { b.vel.x *= 0.6; b.vel.z *= 0.6; }

		// vertical
		// In a fluid a jump still jumps, wherever there is something to push against at the
		// surface: the bottom under your feet in shallow water, or - once you have floated
		// high enough - a bank you are pressing against that is too high to step onto. Swimming
		// up alone only bobs you at the surface, so a pool with a rim a block above the water
		// could not be left at all - and nor could any lava, which did not even allow the step
		// up onto a level bank.
		const fluid = b.inWater || b.inLava;
		const fx = Math.floor(b.pos.x), fz = Math.floor(b.pos.z), feetCell = Math.floor(b.pos.y + 0.2);
		const above = fluid ? this.world.getBlock(fx, feetCell + 1, fz) : 0;
		const atSurface = fluid && above !== WATER_ID && above !== LAVA_ID;
		// a leap lasts until the body is out of the fluid, or falling back into it
		this.leaping = this.leaping && fluid && b.vel.y > 0;
		const fromBank = this.wallHit && b.pos.y >= feetCell + 0.6;    // high enough in the surface cell to clear a rim
		if (!this.flying && fluid && input.space && atSurface && (b.onGround || fromBank)) {
			b.vel.y = 9.4;
			this.leaping = true;
			this.jumpBuffer = 0; this.coyote = 0;
			this.exhaustion += 0.1;
		}
		if (this.flying) {
			b.vel.y += ((input.space ? 9 : 0) + (input.sneak ? -9 : 0) - b.vel.y) * Math.min(1, 14 * dt);
		} else if (fluid && !this.leaping) {
			// swimming; lava is thicker, so you sink and rise more slowly in it
			const drag = b.inLava ? 0.55 : 1;
			b.vel.y -= 6 * dt * drag;
			if (b.vel.y < -2.2 * drag) b.vel.y = -2.2 * drag;
			if (input.space) b.vel.y = Math.min(b.vel.y + 24 * dt * drag, 3.2 * drag);
			b.vel.y *= (1 - 1.6 * dt);
			this.fallStart = null;
		} else if (b.onLadder && !this.leaping) {
			if (input.space) b.vel.y = 2.6;
			else if (input.sneak) b.vel.y = -2.2;
			else b.vel.y = Math.max(b.vel.y, -1.6);
			this.fallStart = null;
		} else {
			b.vel.y -= 28 * dt;
			if (b.vel.y < -60) b.vel.y = -60;
			if (this.jumpBuffer > 0 && (b.onGround || this.coyote > 0)) {
				b.vel.y = 8.4;
				b.onGround = false;
				this.coyote = 0;
				this.jumpBuffer = 0;
				this.exhaustion += sprinting ? 0.2 : 0.05;
			}
		}

		// fall tracking
		if (!b.onGround && !this.flying && !b.inWater && !b.inLava && !b.onLadder) {
			if (this.fallStart === null || b.pos.y > this.fallStart) this.fallStart = b.pos.y;
		}

		// move & resolve
		const preX = b.pos.x, preZ = b.pos.z, preY = b.pos.y;
		const wasGround = b.onGround;
		b.onGround = false;
		const sneakSave = sneaking && wasGround && !this.flying;
		const targetEye = sneaking ? 1.32 : 1.62;
		this.eyeH += (targetEye - this.eyeH) * Math.min(1, dt * 14);
		// cobwebs hold you: you drop slowly instead of falling, and there is no fall damage
		if (b.inWeb) { b.vel.x *= 0.12; b.vel.z *= 0.12; if (b.vel.y < -0.4) b.vel.y = -0.4; this.fallStart = null; }
		const hit = b.move(dt);
		this.wallHit = !!(hit.x || hit.z);
		if (b.stepUp) this.stepSmooth = Math.min(0.6, (this.stepSmooth || 0) + b.stepUp);
		if (sneakSave && !this.groundBelow()) {
			// undo horizontal movement that would walk off an edge
			b.pos.x = preX; b.pos.z = preZ;
			b.vel.x = 0; b.vel.z = 0;
		}

		// landing → fall damage
		if (b.onGround && !wasGround && this.fallStart !== null) {
			const dist = this.fallStart - b.pos.y;
			this.fallStart = null;
			if (dist > 3.5 && !creative && !b.inWater && !b.inLava) {
				const dmg = Math.floor(dist - 3);
				if (dmg > 0) { this.damage(dmg, 'fall'); Sfx.play('thud', 1); }
			}
		}
		if (b.onGround) this.fallStart = null;

		// view bob
		const hSpeed = Math.hypot(b.vel.x, b.vel.z);
		if (b.onGround && hSpeed > 0.5) this.bob += dt * hSpeed * 1.8; else this.bob *= 0.9;
		if (hSpeed > 0.1 && b.onGround) {
			this.exhaustion += dt * (sprinting ? 0.09 : 0.018);
		}

		if (!creative) this.updateStats(dt);
	}

	groundBelow() {
		const b = this.body;
		const boxes = this.world.getCollisionBoxes(b.pos.x - 0.3, b.pos.y - 0.08, b.pos.z - 0.3, b.pos.x + 0.3, b.pos.y, b.pos.z + 0.3);
		return boxes.length > 0;
	}

	/* ---------------------------------------------------------- stats */
	updateStats(dt) {
		// exhaustion → hunger
		if (this.exhaustion >= 4) {
			this.exhaustion -= 4;
			if (this.saturation > 0) this.saturation = Math.max(0, this.saturation - 1);
			else this.hunger = Math.max(0, this.hunger - 1);
			this.changed = true;
		}
		this.exhaustion += dt * 0.005;

		// regen / starve
		this.regenTimer += dt;
		if (this.regenTimer >= 4) {
			this.regenTimer = 0;
			if (this.hunger >= 18 && this.hp < this.maxHp) { this.hp = Math.min(this.maxHp, this.hp + 1); this.exhaustion += 3; this.changed = true; }
			// starving never takes you below the difficulty's floor
			if (this.hunger <= 0 && this.hp > difficultyOf(this.world).starveAt) { this.hp -= 1; this.changed = true; }
		}
		// peaceful: wounds close on their own and hunger refills
		if (difficultyOf(this.world).damage === 0) {
			this.peaceT += dt;
			if (this.peaceT > 0.6) {
				this.peaceT = 0;
				if (this.hp < this.maxHp) { this.hp += 1; this.changed = true; }
				else if (this.hunger < 20) { this.hunger += 1; this.saturation = Math.min(this.hunger, this.saturation + 1); this.changed = true; }
			}
		}

		// drowning
		if (this.body.headInWater) {
			this.air -= dt;
			if (this.air <= 0) {
				this.drownTimer += dt;
				if (this.drownTimer > 1) { this.drownTimer = 0; this.damage(2, 'drown'); }
			}
			this.changed = true;
		} else if (this.air < this.maxAir) {
			this.air = Math.min(this.maxAir, this.air + dt * 4);
			this.changed = true;
		}

		// lava burns, and keeps you burning for a moment after you get out - water puts the fire out
		if (this.body.inLava) {
			this.lavaT = (this.lavaT || 0) + dt;
			this.fireT = 4;
			if (this.lavaT > 0.5) { this.lavaT = 0; this.damage(4, 'lava'); }
		}
		if (this.fireT > 0) {
			if (this.body.inWater) this.fireT = 0;
			else {
				this.fireT -= dt;
				this.burnTick = (this.burnTick || 0) + dt;
				if (this.burnTick > 1) { this.burnTick = 0; this.damage(1, 'fire'); }
			}
		}

		// suffocation
		const e = this.eye();
		const headBlock = this.world.getBlock(Math.floor(e.x), Math.floor(e.y), Math.floor(e.z));
		if (OPAQUE[headBlock]) {
			this.suffocateTimer += dt;
			if (this.suffocateTimer > 0.5) { this.suffocateTimer = 0; this.damage(1, 'suffocate'); }
		}

		// cactus / campfire contact
		this.touchTimer += dt;
		if (this.touchTimer > 0.5) {
			const p = this.body.pos;
			let hurt = false;
			for (const [dx, dz] of [[0.31, 0], [-0.31, 0], [0, 0.31], [0, -0.31], [0.31, 0.31], [-0.31, -0.31], [0.31, -0.31], [-0.31, 0.31]]) {
				const id = this.world.getBlock(Math.floor(p.x + dx), Math.floor(p.y + 0.5), Math.floor(p.z + dz));
				if (B.list[id] && B.list[id].hurts) { hurt = true; break; }
			}
			if (!hurt) {
				// and so does what you stand on: campfires, magma...
				const below = this.world.getBlock(Math.floor(p.x), Math.floor(p.y - 0.2), Math.floor(p.z));
				if (below === blkId('campfire') || (B.list[below] && B.list[below].hurts)) hurt = true;
			}
			if (hurt) { this.damage(1, 'cactus'); }
			this.touchTimer = 0;
		}

		// effects
		if (this.effects.regen > 0) {
			this.effects.regen -= dt;
			this.poisonTimer2 = (this.poisonTimer2 || 0) + dt;
			if (this.poisonTimer2 > 0.4) { this.poisonTimer2 = 0; this.hp = Math.min(this.maxHp, this.hp + 1); this.changed = true; }
		}
		if (this.effects.poison > 0) {
			this.effects.poison -= dt;
			this.poisonTimer = this.poisonTimer || 0;
			this.poisonTimer += dt;
			if (this.poisonTimer > 1.2) { this.poisonTimer = 0; if (this.hp > 1) { this.hp -= 1; this.changed = true; } }
		}
		if (this.effects.hunger > 0) {
			this.effects.hunger -= dt;
			this.exhaustion += dt * 0.15;
		}
	}

	armorPoints() {
		let pts = 0;
		for (const s of this.armor.slots) if (s && item(s.id) && item(s.id).armor) pts += item(s.id).armor.points;
		return Math.min(20, pts);
	}

	damage(n, type) {
		if (this.dead || this.isCreative()) return;
		// difficulty: monsters' blows are weaker on Easy and never land on Peaceful
		const D = difficultyOf(this.world);
		if (type === 'mob' || type === 'arrow') {
			if (D.damage === 0) return;
			n = Math.max(0.5, Math.round(n * D.damage * 2) / 2);   // whole hearts and halves only
		}
		if (type !== 'drown' && type !== 'starve' && type !== 'suffocate') {
			// armor reduces physical damage
			const pts = this.armorPoints();
			if (pts > 0) {
				n = Math.max(1, n * (1 - pts * 0.03));
				// damage a random armor piece
				const pieces = [];
				for (let i = 0; i < 4; i++) if (this.armor.get(i)) pieces.push(i);
				if (pieces.length > 0) {
					const i = pieces[(Math.random() * pieces.length) | 0];
					if (this.armor.damageTool(i, 1)) Sfx.play('break', 1);
				}
			}
		}
		n = Math.max(1, Math.round(n));
		this.hp -= n;
		this.changed = true;
		Sfx.play('hurt', 1);
		if (this.hp <= 0) { this.hp = 0; this.dead = true; }
	}

	heal(n) { this.hp = Math.min(this.maxHp, this.hp + n); this.changed = true; }

	/** Eat food; returns true if consumed. */
	eat(slotIdx) {
		const s = this.inv.get(slotIdx);
		if (!s) return false;
		const def = item(s.id);
		if (!def || !def.food) return false;
		const f = def.food;
		this.hunger = Math.min(20, this.hunger + f.hunger);
		this.saturation = Math.min(this.hunger, this.saturation + (f.sat || 1));
		if (f.effect === 'regen') this.effects.regen = 5;
		if (f.effect === 'poison') this.effects.poison = 4;
		if (f.effect === 'hunger') this.effects.hunger = 20;
		if (f.effect === 'poison030' && Math.random() < 0.3) this.effects.poison = 4;
		if (f.consume_to) this.inv.add(f.consume_to, 1);
		s.count -= 1;
		if (s.count <= 0) this.inv.set(slotIdx, null);
		this.changed = true;
		Sfx.play('burp', 1);
		return true;
	}

	die() {
		this.dead = true;
		this.hp = 0;
		this.changed = true;
	}

	respawn() {
		// Everything the death left behind is left behind: a player who died in lava came back
		// still on fire (the flames only tick while you live, so they waited on the death screen),
		// and a fall begun before death was charged on landing after it.
		this.dead = false;
		this.hp = this.maxHp;
		this.hunger = 20; this.saturation = 5;
		this.air = this.maxAir;
		this.effects = { regen: 0, poison: 0, hunger: 0 };
		this.fireT = 0; this.lavaT = 0; this.burnTick = 0;
		this.fallStart = null;
		this.suffocateTimer = 0; this.touchTimer = 0; this.drownTimer = 0;
		this.poisonTimer = 0; this.poisonTimer2 = 0;
		this.jumpBuffer = 0; this.coyote = 0;
		this.wallHit = false; this.leaping = false;
		this.body.pos.x = this.spawn.x; this.body.pos.y = this.spawn.y; this.body.pos.z = this.spawn.z;
		this.body.vel = { x: 0, y: 0, z: 0 };
		this.body.onGround = false;
		this.changed = true;
	}

	serialize() {
		return {
			pos: { ...this.body.pos }, yaw: this.yaw, pitch: this.pitch,
			hp: this.hp, hunger: this.hunger, saturation: this.saturation, air: this.air,
			gameMode: this.gameMode, spawn: { ...this.spawn },
			inv: this.inv.slots, armor: this.armor.slots, selected: this.selected,
			adv: this.adv, waypoint: this.waypoint, deathPoint: this.deathPoint,
		};
	}
	deserialize(d) {
		if (!d) return;
		this.body.pos = { ...d.pos };
		this.yaw = d.yaw || 0; this.pitch = d.pitch || 0;
		this.hp = d.hp ?? 20; this.hunger = d.hunger ?? 20; this.saturation = d.saturation ?? 5;
		this.air = d.air ?? 10;
		this.gameMode = d.gameMode || 'survival';
		if (d.spawn) this.spawn = { ...d.spawn };
		this.inv.slots = d.inv || new Array(36).fill(null);
		this.armor.slots = d.armor || new Array(4).fill(null);
		this.selected = d.selected || 0;
		this.adv = d.adv || {};
		this.waypoint = d.waypoint || null;
		this.deathPoint = d.deathPoint || null;
		this.changed = true;
	}
}
