/* Particles, explosions, damage flash. */
'use strict';

class Effects {
	constructor(scene) {
		this.scene = scene;
		this.capacity = 600;
		this.geometry = new THREE.PlaneGeometry(0.14, 0.14);
		this.material = new THREE.MeshBasicMaterial({ vertexColors: false, side: THREE.DoubleSide });
		this.mesh = new THREE.InstancedMesh(this.geometry, this.material, this.capacity);
		this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
		this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.capacity * 3), 3);
		this.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
		this.mesh.frustumCulled = false;
		scene.add(this.mesh);
		this.parts = [];
		this._m = new THREE.Matrix4();
		this._q = new THREE.Quaternion();
		this._c = new THREE.Color();
		for (let i = 0; i < this.capacity; i++) this.hideInstance(i);
	}

	hideInstance(i) {
		this._m.makeScale(0, 0, 0);
		this.mesh.setMatrixAt(i, this._m);
	}

	/** Burst of colored particles (rgb: [r,g,b] 0..255). opts: {g, life}. */
	burst(x, y, z, rgb, n, spread, up, opts) {
		opts = opts || {};
		for (let i = 0; i < n; i++) {
			if (this.parts.length >= this.capacity) break;
			this.parts.push({
				x: x + (Math.random() - 0.5) * 0.7, y: y + (Math.random() - 0.5) * 0.7, z: z + (Math.random() - 0.5) * 0.7,
				vx: (Math.random() - 0.5) * (spread || 3), vy: (up || 2) * (0.5 + Math.random()), vz: (Math.random() - 0.5) * (spread || 3),
				life: (opts.life || 0.6) * (0.7 + Math.random() * 0.6), age: 0,
				grav: opts.g !== undefined ? opts.g : 16,   // gravity; 'g' is the green colour channel
				r: (rgb[0] / 255) * (0.75 + Math.random() * 0.4), g: (rgb[1] / 255) * (0.75 + Math.random() * 0.4), b: (rgb[2] / 255) * (0.75 + Math.random() * 0.4),
			});
		}
	}

	blockParticles(x, y, z, blockId) {
		const def = B.list[blockId];
		if (!def) return;
		const tileName = def.tiles.top || def.tiles.all || def.tiles.side;
		const rgb = TileAvg[tileName] || [128, 128, 128];
		this.burst(x + 0.5, y + 0.5, z + 0.5, rgb, 14, 2.5, 2.5);
	}

	fireParticles(x, y, z) {
		this.burst(x, y, z, [255, 150, 40], 3, 0.6, 1.6);
	}

	heartParticles(x, y, z) {
		this.burst(x, y, z, [255, 80, 120], 5, 0.5, 1.2);
	}

	update(dt) {
		const cam = this.scene.userData.camera;
		let write = 0;
		for (let i = this.parts.length - 1; i >= 0; i--) {
			const p = this.parts[i];
			p.age += dt;
			if (p.age >= p.life) { this.parts.splice(i, 1); continue; }
		}
		for (let i = 0; i < this.parts.length; i++) {
			const p = this.parts[i];
			p.vy -= p.grav * dt;
			p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
			const scale = Math.max(0.05, 1 - p.age / p.life) * 0.9;
			this._q.setFromAxisAngle(new THREE.Vector3(0.2, 1, 0.1).normalize(), p.age * 4);
			if (cam) this._q.copy(cam.quaternion);   // billboard
			this._m.compose(new THREE.Vector3(p.x, p.y, p.z), this._q, new THREE.Vector3(scale, scale, scale));
			this.mesh.setMatrixAt(write, this._m);
			this.mesh.setColorAt(write, this._c.setRGB(p.r, p.g, p.b));
			write++;
		}
		for (let i = write; i < this.capacity; i++) this.hideInstance(i);
		this.mesh.count = Math.max(1, write);
		this.mesh.instanceMatrix.needsUpdate = true;
		this.mesh.instanceColor.needsUpdate = true;
	}
}

/* ------------------------------------------------------------------ weather visuals */
/** Rain streaks + snow flakes around the player, plus lightning flashes. */
class RainSystem {
	constructor(scene, world) {
		this.world = world;
		this.count = 340;
		// rain: instanced vertical streaks
		const geo = new THREE.PlaneGeometry(0.045, 0.55);
		this.rainMat = new THREE.MeshBasicMaterial({ color: 0xaec6e0, transparent: true, opacity: 0.0, depthWrite: false, side: THREE.DoubleSide });
		this.rain = new THREE.InstancedMesh(geo, this.rainMat, this.count);
		this.rain.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
		this.rain.frustumCulled = false;
		scene.add(this.rain);
		// snow: soft round points
		const cv = document.createElement('canvas');
		cv.width = 16; cv.height = 16;
		const ctx = cv.getContext('2d');
		const grad = ctx.createRadialGradient(8, 8, 1, 8, 8, 8);
		grad.addColorStop(0, 'rgba(255,255,255,0.95)');
		grad.addColorStop(1, 'rgba(255,255,255,0)');
		ctx.fillStyle = grad;
		ctx.fillRect(0, 0, 16, 16);
		const tex = new THREE.CanvasTexture(cv);
		const sg = new THREE.BufferGeometry();
		sg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.count * 3), 3));
		this.snowMat = new THREE.PointsMaterial({ map: tex, size: 0.22, transparent: true, opacity: 0, depthWrite: false });
		this.snow = new THREE.Points(sg, this.snowMat);
		this.snow.frustumCulled = false;
		scene.add(this.snow);
		this.drops = [];
		for (let i = 0; i < this.count; i++) this.drops.push({ x: 0, y: -999, z: 0, vy: 20 });
		this._m = new THREE.Matrix4();
	}

	spawn(d, px, py, pz, slow) {
		d.x = px + (Math.random() - 0.5) * 26;
		d.z = pz + (Math.random() - 0.5) * 26;
		d.y = py + 10 + Math.random() * 8;
		d.vy = slow ? 1.6 + Math.random() * 1.4 : 19 + Math.random() * 7;
	}

	update(dt, playerPos, intensity, snow) {
		const active = Math.floor(this.count * intensity);
		const t = performance.now() / 1000;
		this.rainMat.opacity = snow ? 0 : 0.42 * intensity;
		this.snowMat.opacity = snow ? 0.85 * intensity : 0;
		const px = playerPos.x, py = playerPos.y, pz = playerPos.z;
		const posArr = this.snow.geometry.attributes.position.array;
		for (let i = 0; i < this.count; i++) {
			const d = this.drops[i];
			if (i >= active) {
				if (d.y > -900) { d.y = -999; this._m.makeScale(0, 0, 0); this.rain.setMatrixAt(i, this._m); posArr[i * 3 + 1] = -999; }
				continue;
			}
			if (d.y < -900 || d.y < py - 6) this.spawn(d, px, py, pz, snow);
			d.y -= d.vy * dt;
			if (snow) {
				d.x += Math.sin(t * 0.8 + i * 1.7) * 0.5 * dt;
				d.z += Math.cos(t * 0.6 + i * 2.3) * 0.4 * dt;
			}
			// stop at the first solid block (roofs shelter the rain)
			const bx = Math.floor(d.x), by = Math.floor(d.y), bz = Math.floor(d.z);
			const id = this.world.getBlock(bx, by, bz);
			if ((id !== 0 && SOLID[id]) || d.y < 0) {
				this.spawn(d, px, py, pz, snow);
				continue;
			}
			if (snow) {
				posArr[i * 3] = d.x; posArr[i * 3 + 1] = d.y; posArr[i * 3 + 2] = d.z;
				this._m.makeScale(0, 0, 0);
				this.rain.setMatrixAt(i, this._m);
			} else {
				this._m.makeTranslation(d.x, d.y, d.z);
				this.rain.setMatrixAt(i, this._m);
				posArr[i * 3 + 1] = -999;
			}
		}
		this.rain.count = this.count;
		this.rain.instanceMatrix.needsUpdate = true;
		this.snow.geometry.attributes.position.needsUpdate = true;
	}
}

/* ------------------------------------------------------------------ explosions */
/** Explode: destroy blocks, damage + knockback entities. Returns hit info. */
function explode(world, drops, player, mobs, x, y, z, power, breakBlocks) {
	Sfx.play('explosion', 1);
	const radius = power;
	if (breakBlocks) {
		const destroyed = [];
		const r = Math.ceil(radius);
		for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) for (let dz = -r; dz <= r; dz++) {
			const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
			if (dist > radius) continue;
			const bx = Math.floor(x) + dx, by = Math.floor(y) + dy, bz = Math.floor(z) + dz;
			const id = world.getBlock(bx, by, bz);
			if (id === 0) continue;
			const def = B.list[id];
			if (!def || def.hardness < 0 || def.name === 'obsidian' || def.name === 'bedrock' || def.blastProof) continue;
			// TNT caught in a blast goes off a moment later (chain reaction)
			if (def.name === 'tnt' && world.onTntChain) { world.onTntChain(bx, by, bz); continue; }
			// edge falloff: more likely to survive at the rim
			if (Math.random() < dist / radius * 0.55) continue;
			destroyed.push([bx, by, bz, id]);
		}
		for (const [bx, by, bz, id] of destroyed) {
			world.setBlock(bx, by, bz, 0);
			if (Math.random() < 0.28) {
				const dropsArr = blockDrops(id, world.rng, { tool: 'pickaxe', tier: 3 });
				for (const dp of dropsArr) drops.spawn(bx + 0.5, by + 0.5, bz + 0.5, { id: dp.item, count: dp.count, dur: item(dp.item)?.maxDur || 0 });
			}
		}
	}
	// entity damage & knockback
	const entities = [];
	if (player && !player.isCreative()) entities.push({ e: player, isPlayer: true });
	if (mobs) for (const m of mobs.mobs) entities.push({ e: m, isPlayer: false });
	for (const { e, isPlayer } of entities) {
		const p = isPlayer ? e.body.pos : e.body.pos;
		const dx = p.x - x, dy = (p.y + 0.9) - y, dz = p.z - z;
		const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
		if (dist > radius * 2) continue;
		const dmg = Math.max(0, Math.round((1 - dist / (radius * 2)) * power * 7));
		if (dmg > 0) {
			if (isPlayer) e.damage(dmg, 'explosion');
			else e.takeDamage(dmg, { x: dx / dist, z: dz / dist }, null);
		}
		const kb = 14 * (1 - dist / (radius * 2));
		e.body.vel.x += (dx / (dist || 1)) * kb;
		e.body.vel.y += (dy / (dist || 1)) * kb * 0.6 + 2;
		e.body.vel.z += (dz / (dist || 1)) * kb;
	}
}
