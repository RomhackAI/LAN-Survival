/* Projectiles: arrows, snowballs, eggs. Also TNT fuse entities & fishing bobber. */
'use strict';

class Projectiles {
	constructor(world, scene) {
		this.world = world;
		this.scene = scene;
		this.list = [];
		this.tnts = [];
		this.group = new THREE.Group();
		scene.add(this.group);
	}

	spawnArrow(x, y, z, dir, speed, damage, owner, opts) {
		// opts.shooter: the mob that fired - an arrow must not hit the one holding the bow
		const mesh = new THREE.Mesh(
			new THREE.BoxGeometry(0.06, 0.06, 0.55),
			new THREE.MeshBasicMaterial({ color: 0x8a6a3a })
		);
		const tip = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 0.09), new THREE.MeshBasicMaterial({ color: 0xd8d8e0 }));
		tip.position.z = -0.3;
		mesh.add(tip);
		this.group.add(mesh);
		this.list.push({
			type: 'arrow', x, y, z, vx: dir.x * speed, vy: dir.y * speed, vz: dir.z * speed,
			damage, owner, mesh, life: 0, stuck: false, pickup: !(opts && opts.noPickup),
			shooter: opts ? opts.shooter : null, ownerType: opts && opts.shooter ? opts.shooter.type : undefined,
		});
	}

	spawnBall(type, x, y, z, dir, speed, owner, opts) {
		const colors = { snowball: 0xf0f4fa, egg: 0xf0e8d8, potion: 0xc060d0, pearl: 0x1e6680, eye: 0x3fa890 };
		const geo = type === 'pearl' || type === 'eye' ? new THREE.SphereGeometry(0.16, 8, 6) : new THREE.SphereGeometry(0.12, 6, 5);
		const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: colors[type] || 0xffffff }));
		this.group.add(mesh);
		this.list.push({
			type, x, y, z, vx: dir.x * speed, vy: dir.y * speed, vz: dir.z * speed,
			damage: 0, owner, mesh, life: 0,
			target: opts ? opts.target : null, flyT: opts ? opts.flyT : 0,   // eye of ender: where to fly and for how long
		});
	}

	/** An eye of endner rises, homes toward its stronghold for a while, then sinks back
	    down - usually in one piece, ready to be thrown again from where it landed. */
	updateEye(i, p, dt, drops, effects) {
		if (p.target && p.life < p.flyT) {
			const dx = p.target.x - p.x, dz = p.target.z - p.z, d = Math.hypot(dx, dz) || 1;
			p.vx += (dx / d * 7 - p.vx) * Math.min(1, dt * 3);
			p.vz += (dz / d * 7 - p.vz) * Math.min(1, dt * 3);
			p.vy += (1.5 - p.vy) * Math.min(1, dt * 2);
		} else {
			p.vy -= 12 * dt;
			p.vx *= (1 - 2 * dt); p.vz *= (1 - 2 * dt);
		}
		p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
		p.mesh.position.set(p.x, p.y, p.z);
		if (effects && Math.random() < dt * 14) effects.burst(p.x, p.y, p.z, [150, 240, 190], 1, 0.4, 0.3, { g: -0.6, life: 0.7 });
		const fx = Math.floor(p.x), fz = Math.floor(p.z);
		const inRock = OPAQUE[this.world.getBlock(fx, Math.floor(p.y), fz)] === 1;
		const settled = p.life > p.flyT && SOLID[this.world.getBlock(fx, Math.floor(p.y - 0.15), fz)] === 1;
		if (inRock || settled || p.life > p.flyT + 8) {
			if (drops && Math.random() < 0.8) drops.spawn(p.x, Math.max(1, p.y - 0.4), p.z, { id: 'eye_of_ender', count: 1, dur: 0 }, { pickupDelay: 1.5, vel: { x: 0, y: 2, z: 0 } });
			else { Sfx.play('break', 0.8); if (effects) effects.burst(p.x, p.y, p.z, [150, 240, 190], 10, 2, 2, { g: 2, life: 0.8 }); }
			this.remove(i);
		}
	}

	/** Ignite TNT at a block position. */
	igniteTnt(x, y, z, world, fuse) {
		const id = world.getBlock(x, y, z);
		if (id !== blkId('tnt')) return;
		world.setBlock(x, y, z, 0);
		const mesh = Mesher.makeBlockMesh(blkId('tnt'));
		mesh.position.set(x + 0.5, y + 0.5, z + 0.5);
		this.group.add(mesh);
		this.tnts.push({ x: x + 0.5, y: y + 0.5, z: z + 0.5, t: fuse !== undefined ? fuse : 4, mesh, vy: 2.5 });
		Sfx.play('fuse', 1);
	}

	update(dt, player, mobs, drops, effects) {
		// --- tnt ---
		for (let i = this.tnts.length - 1; i >= 0; i--) {
			const t = this.tnts[i];
			t.t -= dt;
			t.vy -= 20 * dt;
			t.y += t.vy * dt;
			const below = this.world.getBlock(Math.floor(t.x), Math.floor(t.y - 0.5), Math.floor(t.z));
			if (t.vy < 0 && isSolid(below) && t.y < Math.floor(t.y) + 1) t.y = Math.floor(t.y) + 1, t.vy = 0;
			t.mesh.position.set(t.x, t.y, t.z);
			const flash = Math.sin(t.t * 12) > 0;
			t.mesh.material.color.setScalar(flash ? 2.2 : 1);
			if (t.t <= 0) {
				this.group.remove(t.mesh);
				this.tnts.splice(i, 1);
				explode(this.world, drops, player, mobs, t.x, t.y, t.z, 3.6, true);
				effects && effects.burst(t.x, t.y, t.z, [255, 200, 90], 40, 8, 6);
			}
		}

		// --- projectiles ---
		const cam = this.scene.userData.camera;
		for (let i = this.list.length - 1; i >= 0; i--) {
			const p = this.list[i];
			p.life += dt;
			if (p.life > 20) { this.remove(i); continue; }
			if (p.type === 'eye') { this.updateEye(i, p, dt, drops, effects); continue; }
			if (p.stuck) {
				if (p.owner === 'player' && p.pickup) {
					// arrow stuck in ground: player can pick it up by touching
					const px = player.body.pos;
					const dx = px.x - p.x, dy = px.y + 0.8 - p.y, dz = px.z - p.z;
					if (dx * dx + dy * dy + dz * dz < 1) {
						if (player.inv.add('arrow', 1) === 0) { Sfx.play('pop', 1); this.remove(i); }
					}
				}
				continue;
			}
			p.vy -= 20 * dt;
			const steps = 3;
			let hit = false;
			for (let s = 0; s < steps && !hit; s++) {
				p.x += p.vx * dt / steps; p.y += p.vy * dt / steps; p.z += p.vz * dt / steps;
				// block hit
				const bx = Math.floor(p.x), by = Math.floor(p.y), bz = Math.floor(p.z);
				const id = this.world.getBlock(bx, by, bz);
				if (id !== 0 && SOLID[id] && !(B.list[id] || {}).fluid) {
					if (p.type === 'arrow') {
						p.stuck = true;
						p.life = 0;
						Sfx.play('arrow_hit', 1);
					} else if (p.type === 'pearl') {
						// ender pearl: teleport the thrower to the landing spot
						if (p.owner === 'player' && player && !player.dead) {
							const back = { x: p.x - p.vx * 0.03, y: p.y - p.vy * 0.03 + 0.9, z: p.z - p.vz * 0.03 };
							player.body.pos.x = back.x; player.body.pos.y = Math.max(1, back.y); player.body.pos.z = back.z;
							player.body.vel = { x: 0, y: 0, z: 0 };
							player.damage(2, 'pearl');
							Sfx.play('teleport', 1);
							this.scene.userData.camera && null;
						}
						hit = true;
					} else {
						if (p.type === 'egg') Sfx.play('pop', 0.6);
						hit = true;
					}
					break;
				}
				// mob hit
				if (mobs) {
					for (const m of mobs.mobs) {
						if (m === p.shooter) continue;   // it starts inside its own archer
						if (p.owner === 'mob' && m.def.passive === false && m.type === p.ownerType) continue;
						const mb = m.body;
						if (p.x > mb.pos.x - mb.hw - 0.15 && p.x < mb.pos.x + mb.hw + 0.15 &&
							p.z > mb.pos.z - mb.hw - 0.15 && p.z < mb.pos.z + mb.hw + 0.15 &&
							p.y > mb.pos.y - 0.1 && p.y < mb.pos.y + m.def.h + 0.15) {
							if (p.owner === 'player' || p.owner === 'mob') {
								const dxn = p.vx, dzn = p.vz;
								const l = Math.hypot(dxn, dzn) || 1;
								const wasAlive = m.dieT < 0;
								if (p.type === 'arrow') m.takeDamage(p.damage, { x: dxn / l, z: dzn / l }, player);
								else m.takeDamage(1, { x: dxn / l, z: dzn / l }, player);
								if (p.owner === 'player' && !m.def.passive && this.onHitMob) this.onHitMob(m, wasAlive && m.dieT >= 0);
								if (p.type === 'snowball') m.body.vel.y += 4;
								if (p.type === 'potion') m.addEffect && m.addEffect(p.potion);
								hit = true;
							}
							break;
						}
					}
				}
				// player hit (mob arrows)
				if (!hit && p.owner === 'mob' && !player.dead) {
					const pb = player.body;
					if (p.x > pb.pos.x - 0.45 && p.x < pb.pos.x + 0.45 && p.z > pb.pos.z - 0.45 && p.z < pb.pos.z + 0.45 && p.y > pb.pos.y && p.y < pb.pos.y + 1.9) {
						if (player.damage(p.damage, 'arrow')) {}
						const l = Math.hypot(p.vx, p.vz) || 1;
						pb.vel.x += p.vx / l * 4; pb.vel.z += p.vz / l * 4; pb.vel.y += 2;
						hit = true;
					}
				}
			}
			if (hit) { this.remove(i); continue; }
			// orient & move mesh
			if (p.type === 'arrow') {
				const len = Math.hypot(p.vx, p.vy, p.vz) || 1;
				p.mesh.position.set(p.x, p.y, p.z);
				p.mesh.lookAt(p.x + p.vx / len, p.y + p.vy / len, p.z + p.vz / len);
			} else {
				p.mesh.position.set(p.x, p.y, p.z);
			}
		}
	}

	remove(i) {
		const p = this.list[i];
		this.group.remove(p.mesh);
		this.list.splice(i, 1);
	}

	clear() {
		for (const p of this.list) this.group.remove(p.mesh);
		this.list.length = 0;
		for (const t of this.tnts) this.group.remove(t.mesh);
		this.tnts.length = 0;
	}
}

/* ------------------------------------------------------------------ fishing */
class Fishing {
	constructor(projectiles) {
		this.proj = projectiles;
		this.active = false;
		this.state = 'idle';   // idle | casting | waiting | biting | reeling
		this.timer = 0;
		this.bobber = null;
		this.line = null;
	}

	cast(scene) {
		if (this.active) return false;
		this.active = true;
		this.state = 'casting';
		this.timer = 0.5;
		const geo = new THREE.SphereGeometry(0.09, 6, 5);
		this.bobber = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xd03030 }));
		scene.add(this.bobber);
		this.bobber.visible = false;
		return true;
	}

	/** Called each frame with the bobber target position (raycast hit water). */
	update(dt, scene, world, player, drops, effects, hitPos, hasWater) {
		if (!this.active) return;
		this.timer -= dt;
		if (this.state === 'casting') {
			if (this.timer <= 0) {
				if (!hasWater) { this.reel(null, player, drops); return; }
				this.state = 'waiting';
				this.timer = 3 + Math.random() * 10;
				this.bobber.visible = true;
				this.bobPos = hitPos;
				Sfx.play('splash', 0.7);
			}
		} else if (this.state === 'waiting') {
			if (this.bobber) this.bobber.position.set(this.bobPos.x, this.bobPos.y + 0.05 + Math.sin(performance.now() / 300) * 0.04, this.bobPos.z);
			if (this.timer <= 0) {
				this.state = 'biting';
				this.timer = 1.6;
				Sfx.play('pop', 1);
				if (this.bobber) this.bobber.position.y += 0.15;
			}
		} else if (this.state === 'biting') {
			if (this.bobber) this.bobber.position.y = this.bobPos.y - 0.12;
			if (this.timer <= 0) {
				this.state = 'waiting';
				this.timer = 3 + Math.random() * 8;
			}
		}
	}

	/** Reel in: catch if biting. Returns true if something was caught. */
	reel(lootTable, player, drops) {
		if (!this.active) return false;
		let caught = false;
		if (this.state === 'biting') {
			caught = true;
			const r = Math.random();
			let got;
			if (r < 0.55) got = { id: Math.random() < 0.75 ? 'fish' : 'salmon', count: 1 };
			else if (r < 0.8) got = { id: ['string', 'bone', 'leather', 'stick', 'bowl'][Math.floor(Math.random() * 5)], count: 1 };
			else if (r < 0.92) got = { id: 'ink_sac', count: 1 };
			else got = { id: 'name_tag', count: 1 };
			const p = player.body.pos;
			drops.spawn(p.x, p.y + 1.2, p.z, { id: got.id, count: got.count, dur: item(got.id)?.maxDur || 0 }, { pickupDelay: 0.3 });
			Sfx.play('pop', 1);
		}
		if (this.bobber) { this.bobber.parent && this.bobber.parent.remove(this.bobber); this.bobber = null; }
		this.active = false;
		this.state = 'idle';
		return caught;
	}
}
