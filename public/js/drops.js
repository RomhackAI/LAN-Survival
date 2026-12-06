/* Item drop entities: pop out of blocks, bob, magnet to the player. */
'use strict';

class DropManager {
	constructor(world, scene) {
		this.world = world;
		this.scene = scene;
		this.drops = [];
		this.group = new THREE.Group();
		scene.add(this.group);
	}

	/** stack: {id, count, dur}. opts: {pickupDelay, vel, thrown} */
	spawn(x, y, z, stack, opts) {
		opts = opts || {};
		if (this.drops.length > 300) {
			const old = this.drops.shift();
			this.removeMesh(old);
		}
		const def = item(stack.id);
		let mesh;
		if (def && def.place && B.map[def.place] && ['cube', 'liquid'].includes(B.map[def.place].shape)) {
			mesh = Mesher.makeBlockMesh(blkId(def.place));
			mesh.scale.set(0.28, 0.28, 0.28);
		} else {
			const tex = itemIconTexture(stack.id);
			if (!tex) return;
			mesh = new THREE.Mesh(
				new THREE.PlaneGeometry(0.42, 0.42),
				new THREE.MeshBasicMaterial({ map: tex, transparent: true, alphaTest: 0.1, side: THREE.DoubleSide })
			);
		}
		mesh.position.set(x, y, z);
		this.group.add(mesh);
		const d = {
			stack: { id: stack.id, count: stack.count, dur: stack.dur },
			body: new VoxelBody(this.world, 0.125, 0.25),
			mesh,
			age: 0,
			pickupDelay: opts.pickupDelay !== undefined ? opts.pickupDelay : 0.6,
			spin: Math.random() * Math.PI * 2,
			lightTimer: 0,
		};
		d.body.pos = { x, y, z };
		const v = opts.vel || { x: (Math.random() - 0.5) * 3, y: 3 + Math.random() * 2, z: (Math.random() - 0.5) * 3 };
		d.body.vel = { x: v.x, y: v.y, z: v.z };
		this.drops.push(d);
		return d;
	}

	removeMesh(d) { if (d.mesh) { this.group.remove(d.mesh); } }

	update(dt, player) {
		for (let i = this.drops.length - 1; i >= 0; i--) {
			const d = this.drops[i];
			d.age += dt;
			if (d.age > 300) { this.removeMesh(d); this.drops.splice(i, 1); continue; }
			if (d.pickupDelay > 0) d.pickupDelay -= dt;

			const p = player.body.pos;
			const dx = p.x - d.body.pos.x, dy = (p.y + 0.8) - d.body.pos.y, dz = p.z - d.body.pos.z;
			const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);

			// magnet
			if (d.pickupDelay <= 0 && !player.dead && dist < 1.9) {
				const pull = 8 / Math.max(0.4, dist);
				d.body.vel.x += dx * pull * dt * 6;
				d.body.vel.z += dz * pull * dt * 6;
				d.body.vel.y += dy * pull * dt * 4;
			} else {
				d.body.vel.x *= (1 - 6 * dt);
				d.body.vel.z *= (1 - 6 * dt);
			}
			d.body.vel.y -= 20 * dt;
			d.body.onGround = false;
			d.body.move(dt);

			// anything that falls into lava burns up
			if (this.world.getBlock(Math.floor(d.body.pos.x), Math.floor(d.body.pos.y + 0.1), Math.floor(d.body.pos.z)) === LAVA_ID) {
				d.burnT = (d.burnT || 0) + dt;
				if (d.burnT > 0.4) { Sfx.play('sizzle', 0.6); this.removeMesh(d); this.drops.splice(i, 1); continue; }
			}

			// pickup
			if (d.pickupDelay <= 0 && !player.dead && dist < 0.9) {
				const left = player.inv.addStack(d.stack);
				if (left === 0) {
					Sfx.play('pop', 1);
					this.removeMesh(d);
					this.drops.splice(i, 1);
					continue;
				} else d.stack.count = left;
			}

			// render
			d.spin += dt * 1.8;
			d.mesh.position.set(d.body.pos.x, d.body.pos.y + 0.18 + Math.sin(d.age * 2.5) * 0.05, d.body.pos.z);
			if (d.mesh.geometry && d.mesh.geometry.attributes && d.mesh.geometry.attributes.position && d.mesh.geometry.attributes.position.count === 4) {
				d.mesh.rotation.y = d.spin;
			} else {
				d.mesh.rotation.y = d.spin;
			}

			// light tint
			d.lightTimer -= dt;
			if (d.lightTimer <= 0) {
				d.lightTimer = 0.3;
				const bx = Math.floor(d.body.pos.x), by = Math.floor(d.body.pos.y), bz = Math.floor(d.body.pos.z);
				const sky = this.world.getSky(bx, by, bz) / 15 * Mesher.uniforms().uDay.value;
				const bl = this.world.getBlockLight(bx, by, bz) / 15;
				const b = Math.max(0.15, Math.max(sky, bl));
				if (d.mesh.material.color) d.mesh.material.color.setScalar(b);
			}
		}
	}

	/** Merge nearby same-item drops (called occasionally). */
	mergeNearby() {
		for (let i = 0; i < this.drops.length; i++) {
			const a = this.drops[i];
			for (let j = this.drops.length - 1; j > i; j--) {
				const b = this.drops[j];
				if (a.stack.id !== b.stack.id) continue;
				const max = itemStackMax(a.stack.id);
				if (a.stack.count + b.stack.count > max) continue;
				const dx = a.body.pos.x - b.body.pos.x, dy = a.body.pos.y - b.body.pos.y, dz = a.body.pos.z - b.body.pos.z;
				if (dx * dx + dy * dy + dz * dz < 1.2) {
					a.stack.count += b.stack.count;
					this.removeMesh(b);
					this.drops.splice(j, 1);
				}
			}
		}
	}

	clear() {
		for (const d of this.drops) this.removeMesh(d);
		this.drops.length = 0;
	}
}
