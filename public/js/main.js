/* Game bootstrap + main loop: rendering, input, mining, placing, camera. */
'use strict';

class Game {
	constructor() {
		this.canvas = document.getElementById('game');
		this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true });
		this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
		this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
		this.scene = new THREE.Scene();
		this.scene.background = new THREE.Color(0.53, 0.72, 0.94);
		this.camera = new THREE.PerspectiveCamera(75, 16 / 9, 0.08, 700);
		this.scene.userData.camera = this.camera;
		this.scene.fog = new THREE.Fog(0x87b0e0, 40, 90);
		this.state = 'title';
		this.keys = {};
		this.input = { fwd: false, back: false, left: false, right: false, space: false, sneak: false, sprint: false, spaceTapped: false };
		this.mouse = { lmb: false, rmb: false };
		this.cameraMode = 0;        // 0 = FPV, 1 = bird's eye
		this.birdYaw = 0; this.birdPitch = 0.9; this.birdDist = 12;
		this.mining = null;         // {x,y,z,progress,time}
		this.attackCd = 0;
		this.placeCd = 0;
		this.eatT = 0;
		this.bowCharge = -1;
		this.lastHeld = Symbol('none');   // force the (empty) hand to be built on the first frame
		this.swingT = 1;
		this.lastHp = 20;
		this.shakeT = 0;
		this.saveTimer = 0;
		this.playTime = 0;
		this.debugOn = false;
		this.fps = 0; this._fpsAcc = 0; this._fpsN = 0;
		this.debugTimer = 0;
		this._signMeshes = new Map();
		this._lastStatsChanged = true;

		// textures & icons
		buildAtlas();
		buildCracks();
		registerBlockItems();
		buildHudIcons();
		// crisp pixel art up close, mipmapped + anisotropic at distance (no shimmer)
		atlasTexture.magFilter = THREE.NearestFilter;
		atlasTexture.minFilter = THREE.NearestMipmapLinearFilter;
		atlasTexture.generateMipmaps = true;
		atlasTexture.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
		atlasTexture.needsUpdate = true;

		UI.init(this);
		this.applySettings();
		this.bindInput();
		this.buildWorldHelpers();

		window.addEventListener('resize', () => this.resize());
		this.resize();

		this.last = performance.now();
		requestAnimationFrame((t) => this.loop(t));
	}

	resize() {
		const w = window.innerWidth, h = window.innerHeight;
		this.renderer.setSize(w, h, false);
		this.camera.aspect = w / h;
		this.camera.updateProjectionMatrix();
	}

	applySettings() {
		const s = UI.settings;
		this.camera.fov = s.fov;
		this.camera.updateProjectionMatrix();
		Sfx.setVolume(s.volume);
		if (this.world) this.world.renderDist = s.renderDist;
	}

	audioNudge() { Sfx.init(); Sfx.resume(); }

	/** Capture the mouse. Browsers only allow it right after a user gesture and reject
	    silently otherwise (or with a promise rejection, which must be swallowed). */
	lockPointer() {
		try {
			const r = this.canvas.requestPointerLock();
			if (r && typeof r.catch === 'function') r.catch(() => {});
		} catch (e) { /* not allowed right now: the next click on the canvas will do it */ }
	}

	/* ================================================================ input */
	bindInput() {
		const canvas = this.canvas;
		document.addEventListener('keydown', (e) => {
			this.audioNudge();
			if (e.repeat) return;
			this.keys[e.code] = true;
			// double-tap W to sprint (as well as holding R)
			if (e.code === 'KeyW') {
				const now = performance.now();
				if (now - (this._lastW || 0) < 300) this.sprintLatch = true;
				this._lastW = now;
			}
			if (this.state !== 'playing') {
				// from the pause menu: Esc backs out of help, advancements and settings one step at a time
				if (e.code === 'Escape' && this.world && this.state === 'paused') {
					if (UI.open === 'help') UI.backFromHelp();
					else if (UI.open === 'adv') UI.show('pause');
					else if (UI.open === 'settings') UI.backFromSettings();   // back to the pause menu it came from
					else if (UI.open === 'pause') this.setPaused(false);
				}
				return;
			}
			// screens first
			if (UI.open) {
				if (e.code === 'Escape' || ((e.code === 'KeyE' || e.code === 'KeyI') && UI.open !== 'sign') || (e.code === 'KeyL' && UI.open === 'adv')) { UI.close(); e.preventDefault(); }
				else UI.screenKey(e);   // 1-9 swap with the hotbar, Q drops: the slot under the mouse
				return;
			}
			if (this.player && this.player.dead) return;
			switch (e.code) {
				case 'KeyE': case 'KeyI':
					if (this.player.isCreative()) {
						UI.buildCreativeScreen(this.player);
						UI.show('creative');
					} else {
						UI.buildInventoryScreen(this.player, false);
						UI.show('inv');
					}
					break;
				case 'Escape': this.setPaused(true); break;
				case 'KeyQ': this.dropHeld(); break;
				case 'KeyF': this.cameraMode = (this.cameraMode + 1) % 3; break;
				case 'KeyM': UI.toggleMinimap(); break;
				case 'KeyL': UI.buildAdvancementsScreen(); UI.show('adv'); break;
				case 'KeyB': UI.toast(Nav.toggleWaypoint(this)); break;
				case 'F3': this.debugOn = !this.debugOn; UI.setDebugVisible(this.debugOn); e.preventDefault(); break;
				case 'Digit1': case 'Digit2': case 'Digit3': case 'Digit4': case 'Digit5':
				case 'Digit6': case 'Digit7': case 'Digit8': case 'Digit9':
					this.selectSlot(parseInt(e.code.slice(5)) - 1);
					break;
				case 'Space': this.input.spaceTapped = true; this._jumpQueued = 0.14; break;   // a quick tap still jumps, even between two frames
			}
			e.preventDefault();
		});
		document.addEventListener('keyup', (e) => { this.keys[e.code] = false; });
		window.addEventListener('contextmenu', (e) => e.preventDefault());

		const locked = () => document.pointerLockElement === canvas;
		canvas.addEventListener('mousedown', (e) => {
			this.audioNudge();
			if (this.state !== 'playing' || UI.open || (this.player && this.player.dead)) {
				if (!locked() && this.state === 'playing' && !UI.open) this.lockPointer();
				return;
			}
			if (!locked()) { this.lockPointer(); return; }
			if (e.button === 0) { this.mouse.lmb = true; this.primaryAction(); }
			else if (e.button === 2) { this.mouse.rmb = true; this.useAction(); }
			else if (e.button === 1) { this.pickBlock(); e.preventDefault(); }		});
		document.addEventListener('mouseup', (e) => {
			if (e.button === 0) { this.mouse.lmb = false; this.mining = null; }
			if (e.button === 2) {
				this.mouse.rmb = false;
				this.eatT = 0;
				if (this.bowCharge >= 0) { this.fireBow(); }
			}
		});
		document.addEventListener('mousemove', (e) => {
			if (!locked() || this.state !== 'playing' || UI.open) return;
			const s = UI.settings;
			const mx = e.movementX * 0.0022 * s.sens;
			const my = e.movementY * 0.0022 * s.sens * (s.invertY ? -1 : 1);
			if (this.cameraMode === 1) {
				this.birdYaw -= mx;
				this.birdPitch = Math.max(0.25, Math.min(1.45, this.birdPitch + my * 0.8));
			} else {
				// first-person and over-the-shoulder both aim the player directly
				this.player.yaw -= mx;
				this.player.pitch = Math.max(-1.55, Math.min(1.55, this.player.pitch - my));
			}
		});
		window.addEventListener('wheel', (e) => {
			if (this.state !== 'playing' || UI.open) return;
			const dir = e.deltaY > 0 ? 1 : -1;
			if (this.cameraMode === 1) {
				this.birdDist = Math.max(3, Math.min(42, this.birdDist + dir * 1.6));
			} else {
				this.selectSlot((this.player.selected + dir + 9) % 9);
			}
		}, { passive: true });
		// pointer lock loss → pause
		document.addEventListener('pointerlockchange', () => {
			if (!locked() && this.state === 'playing' && !UI.open && this.player && !this.player.dead && !this._suppressPause) {
				this.setPaused(true);
			}
		});
		// a refused lock request is not an error (it simply needs a click)
		document.addEventListener('pointerlockerror', () => {});
	}

	selectSlot(i) {
		if (!this.player || i === this.player.selected) return;
		this.player.selected = i;
		const s = this.player.heldStack();
		if (s) UI.itemNameToast(itemLabel(s.id));
		this._lastStatsChanged = true;
	}

	dropHeld() {
		const s = this.player.heldStack();
		if (!s) return;
		const drop = { id: s.id, count: 1, dur: s.dur };
		s.count -= 1;
		if (s.count <= 0) this.player.inv.set(this.player.selected, null);
		this.dropStack(drop, true);
	}

	dropStack(stack, thrown) {
		const eye = this.player.eye();
		const dir = this.player.lookDir();
		this.drops.spawn(eye.x + dir.x * 0.4, eye.y - 0.2, eye.z + dir.z * 0.4, stack, {
			pickupDelay: thrown ? 1.4 : 0.8,
			vel: thrown ? { x: dir.x * 7, y: dir.y * 7 + 2, z: dir.z * 7 } : undefined,
		});
	}

	markInvChanged() { this._lastStatsChanged = true; }

	/* ================================================================ world */
	buildWorldHelpers() {
		// selection wireframe (white reads well in dark caves)
		const geo = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.002, 1.002, 1.002));
		this.selBox = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0xf2f2f2, transparent: true, opacity: 0.9 }));
		this.selBox.visible = false;
		this.scene.add(this.selBox);
		// crack overlay
		this.crackMats = crackTextures.map((t) => new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
		this.crackMesh = new THREE.Mesh(new THREE.BoxGeometry(1.004, 1.004, 1.004), this.crackMats[0]);
		this.crackMesh.visible = false;
		this.scene.add(this.crackMesh);
		// held item view
		this.heldGroup = new THREE.Group();
		this.camera.add(this.heldGroup);
		this.scene.add(this.camera);
	}

	async startWorld(opts) {
		this.setPaused(false, true);
		this.state = 'loading';
		UI.showHUD(false);
		UI.showLoading(true, 'Generating world...');
		UI.show('loading');

		// clean previous
		this.disposeWorld();

		this.worldName = opts.name;
		this.world = new World(opts.seed, this.scene);
		this.world.difficulty = opts.save ? (opts.save.difficulty || 'normal') : (DIFFICULTY[opts.difficulty] ? opts.difficulty : 'normal');
		this.world.renderDist = UI.settings.renderDist;
		this.player = new Player(this.world);
		this.drops = new DropManager(this.world, this.scene);
		this.effects = new Effects(this.scene);
		this.projectiles = new Projectiles(this.world, this.scene);
		this.fishing = new Fishing(this.projectiles);
		this.mobs = new MobManager(this.world, this.scene, this.drops, this.effects);
		this.daynight = new DayNight(this.scene, this.camera);
		this.rain = new RainSystem(this.scene, this.world);
		this.playTime = 0;

		this.world.onNaturalDrop = (x, y, z, stack) => this.drops.spawn(x, y, z, stack);
		this.world.onWeatherStart = (type) => {
			UI.toast(type === 'storm' ? 'A thunderstorm rolls in...' : 'It starts to rain...');
		};
		this.world.onSpawnerTrigger = (x, y, z, kind) => {
			const type = MOB_DEFS[kind] ? kind : 'zombie';   // dungeons hold zombies, skeletons or spiders; mineshafts cave spiders
			if (this.mobs.nearCount(x, z, 9) < 5 && this.mobs.hostileCount() < difficultyOf(this.world).hostiles) {
				for (let i = 0; i < 2; i++) {
					const a = Math.random() * Math.PI * 2;
					this.mobs.spawn(type, x + Math.cos(a) * 2.5, y + 1, z + Math.sin(a) * 2.5);
				}
			}
		};
		// a pressure plate sets off any TNT hidden right below it
		this.world.onPlatePress = (x, y, z) => {
			Sfx.play('click', 1);
			for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) for (let dy = -2; dy <= -1; dy++) {
				if (this.world.getBlock(x + dx, y + dy, z + dz) === blkId('tnt')) this.projectiles.igniteTnt(x + dx, y + dy, z + dz, this.world, 0.5 + Math.random());
			}
		};
		// TNT caught in an explosion goes off a moment later
		this.world.onTntChain = (x, y, z) => this.projectiles.igniteTnt(x, y, z, this.world, 0.25 + Math.random() * 0.5);
		this.projectiles.onHitMob = (mob, killed) => { Advancements.flag(this, 'arrowhit'); if (killed) Advancements.flag(this, 'killed'); };
		// solid blocks must never appear inside a player or a mob: falling sand settles on top
		// of them instead, lava does not turn to stone around them, a tree waits for them to move
		this.world.blocksEntity = (x, y, z, id) => this.entityBlocks({ x, y, z }, B.list[id], null);
		this.mobs.onBred = () => Advancements.flag(this, 'bred');
		this.world.onLavaHarden = (x, y, z) => {
			const p = this.player.pos;
			if (Math.hypot(x - p.x, z - p.z) > 24) return;
			Sfx.play('sizzle', 0.8);
			this.effects.burst(x + 0.5, y + 0.8, z + 0.5, [210, 210, 220], 8, 1.5, 2.5);
		};

		let saveData = opts.save || null;
		if (saveData) {
			deserializeWorld(saveData, this.world, this.player);
			this.playTime = saveData.playTime || 0;
			UI.showLoading(true, 'Loading world...');
		} else {
			const sp = this.world.gen.findSpawn();
			this.player.body.pos = { x: sp.x, y: sp.y + 1, z: sp.z };
			this.player.spawn = { ...this.player.body.pos };
			this.player.setGameMode(opts.mode === 'creative' ? 'creative' : 'survival');
			this.spawnVillage = sp.village || null;
		}

		// generate spawn area (async chunks per frame)
		await this.generateAround(this.player.body.pos, saveData ? 200 : 150);

		// place player on the real surface
		if (!saveData) {
			const p = this.player.body.pos;
			const y = this.findGround(Math.floor(p.x), Math.floor(p.z), Math.floor(p.y) + 6);
			this.player.body.pos.y = y + 0.01;
			this.player.spawn = { ...this.player.body.pos };
		}
		// starting items (survival)
		if (!saveData && this.player.gameMode === 'survival') {
			// nothing: punch trees, Minecraft-style
		}
		// animals around the player from the first moment, in a loaded world as much as in a new one
		this.mobs.initialPopulate(this.player);
		if (!saveData) this.mobs.populateVillages(this.player, this.world.rng);
		this.mobs.applyDifficulty();   // a Peaceful world starts without a monster in it
		this.buildPlayerModel();

		this.state = 'playing';
		UI.showLoading(false);
		UI.close();
		UI.showHUD(true);
		this._lastStatsChanged = true;
		this.lastHp = this.player.hp;
		this.world.saveDirty = false;
		if (this.spawnVillage) {
			// a line that says where you are and where to look next
			const fresh = !saveData && Advancements.nextGoal(this.player);
			UI.toast('You wake up beside a village at dawn.' + (fresh ? ' Your first goal is at the top left.' : ' Right-click a villager to trade.'));
			this.spawnVillage.found = true;
			if (!saveData) Advancements.flag(this, 'found:village');
			this.spawnVillage = null;
		} else if (!saveData && Advancements.nextGoal(this.player)) {
			UI.toast('You wake at dawn. Your first goal is at the top left - E opens your inventory and the recipe book.');
		}
		this.playTime = 0;
		this._portalLock = false;
		this.lockPointer();   // usually refused (the click on "create world" was too long ago), but harmless
	}

	findGround(x, z, fromY) {
		for (let y = Math.min(fromY, WORLD_H - 2); y > 1; y--) {
			if (isSolid(this.world.getBlock(x, y, z))) return y + 1;
		}
		return 30;
	}

	generateAround(pos, budgetMs) {
		return new Promise((resolve) => {
			const target = UI.settings.renderDist;
			const total = (target * 2 + 1) * (target * 2 + 1);
			const step = () => {
				const t0 = performance.now();
				let err = null;
				while (performance.now() - t0 < budgetMs) {
					try { this.world.update(pos, true); }
					catch (e) { console.error('[world.update]', e); err = e; break; }
				}
				let meshed = 0;
				for (const [, c] of this.world.chunks) if (c.meshed) meshed++;
				UI.setLoadProgress(Math.min(1, meshed / total));
				if (err) { console.error('loading aborted:', err); resolve(); return; }
				if (this.world.readyAround(pos.x, pos.z) && meshed > Math.min(total, 30)) {
					resolve();
				} else requestAnimationFrame(step);
			};
			step();
		});
	}

	// build the visible player model (shown in third-person / bird's-eye views)
	buildPlayerModel() {
		if (this.playerModel) { this.scene.add(this.playerModel); return; }
		const g = new THREE.Group();
		// The player wears what everything else that walks wears: a painted skin - hair and a
		// face, a teal shirt with rolled-up sleeves, trousers and shoes - every face of every
		// part shaded by its direction (see the skin kit in mobs.js).
		const SKINC = 0xd9a97a, HAIR = 0x3b2a1e, SHIRT = 0x0f9d9a, PANTS = 0x353a86, SHOE = 0x26262c;
		const hairRows = (F, s, n) => { for (let y = 0; y < n; y++) for (let x = 0; x < F.W; x++) F.px(x, y, tintc(rgbOf(HAIR), 0.86 + hash01(x, y, s) * 0.26)); };
		const sleeve = (F, s) => {
			for (let y = 0; y < 9; y++) for (let x = 0; x < F.W; x++) F.px(x, y, tintc(rgbOf(SHIRT), 0.94 + hash01(x, y, s) * 0.1));
			F.hline(8, 0, F.W - 1, tintc(rgbOf(SHIRT), 0.78));   // the hem
		};
		// on the left side of the head the face is at the left edge of the skin, on the right side at the right edge
		const head = mkPart(g, 0.48, 0.48, 0.48, hide('player-head', SKINC, { cell: 6, dark: 0.95, light: 1.04, jitter: 0.02, detail: {
			front: (F, s) => {
				for (let x = 0; x < F.W; x++) { const n = x < F.W / 2 ? 3 : 2; for (let y = 0; y < n; y++) F.px(x, y, tintc(rgbOf(HAIR), 0.86 + hash01(x, y, s) * 0.26)); }   // parted hair
				F.rect(2, 5, 1, 2, 0xf6f6f2); F.rect(3, 5, 1, 2, 0x2f5490);          // eyes: white, iris
				F.rect(8, 5, 1, 2, 0x2f5490); F.rect(9, 5, 1, 2, 0xf6f6f2);
				F.rect(5, 7, 2, 2, tintc(rgbOf(SKINC), 0.84));                          // the nose
				F.rect(4, 10, 4, 1, tintc(rgbOf(SKINC), 0.64));                          // the mouth
			},
			back: (F, s) => hairRows(F, s, 8),
			left: (F, s) => { hairRows(F, s, 4); F.vline(0, 4, 6, HAIR); },
			right: (F, s) => { hairRows(F, s, 4); F.vline(F.W - 1, 4, 6, HAIR); },
			top: (F, s) => { for (let y = 0; y < F.H; y++) for (let x = 0; x < F.W; x++) F.px(x, y, tintc(rgbOf(HAIR), 0.8 + hash01(x, y, s) * 0.3)); F.vline(Math.round(F.W / 2), 0, F.H - 1, tintc(rgbOf(HAIR), 1.25)); },
			bottom: (F) => F.fill(tintc(rgbOf(SKINC), 0.8)),
		} }), 0, 1.78, 0);
		const body = mkPart(g, 0.52, 0.72, 0.3, hide('player-body', SHIRT, { cell: 5, dark: 0.92, light: 1.06, jitter: 0.03, detail: {
			front: (F) => {
				F.rect(4, 0, 4, 1, SKINC);                                      // the neck, above the collar
				F.hline(1, 3, 8, tintc(rgbOf(SHIRT), 0.8));
				F.rect(Math.round(F.W / 2) - 1, 4, 1, 3, tintc(rgbOf(SHIRT), 1.12));   // folds in the cloth
				F.rect(2, 9, 3, 1, tintc(rgbOf(SHIRT), 1.08));
				F.rect(0, F.H - 2, F.W, 2, tintc(rgbOf(PANTS), 0.9));              // the belt
			},
			back: (F) => F.rect(0, F.H - 2, F.W, 2, tintc(rgbOf(PANTS), 0.9)),
			bottom: (F) => F.fill(tintc(rgbOf(PANTS), 0.8)),
		} }), 0, 1.14, 0);
		const armSkin = hide('player-arm', SKINC, { cell: 4, dark: 0.94, light: 1.05, jitter: 0.03, detail: {
			front: sleeve, back: sleeve, left: sleeve, right: sleeve,
			top: (F, s) => { for (let y = 0; y < F.H; y++) for (let x = 0; x < F.W; x++) F.px(x, y, tintc(rgbOf(SHIRT), 0.9 + hash01(x, y, s) * 0.14)); },
			bottom: (F) => F.fill(tintc(rgbOf(SKINC), 0.85)),                       // the hand
		} });
		const legSkin = hide('player-leg', PANTS, { cell: 4, dark: 0.9, light: 1.08, jitter: 0.03, detail: Object.assign({ bottom: (F) => F.fill(SHOE) }, SOCK(SHOE, 3)) });
		const legs = [mkPart(g, 0.24, 0.78, 0.24, legSkin, -0.13, 0.78, 0, true), mkPart(g, 0.24, 0.78, 0.24, legSkin, 0.13, 0.78, 0, true)];
		const arms = [mkPart(g, 0.2, 0.72, 0.2, armSkin, -0.36, 1.44, 0, true), mkPart(g, 0.2, 0.72, 0.2, armSkin, 0.36, 1.44, 0, true)];
		this.playerModel = g;
		this.playerModelParts = { legs, arms, head };
		this.playerModelMats = [];
		g.traverse((o) => { if (o.material) this.playerModelMats.push(o.material); });
		this._pmLightT = 0;
		this.scene.add(g);
	}

	disposeWorld() {
		if (!this.world) return;
		this.world.dispose();
		this.mobs && this.mobs.clear();
		this.drops && this.drops.clear();
		this.projectiles && this.projectiles.clear();
		if (this.rain) { this.rain.rain.parent && this.rain.rain.parent.remove(this.rain.rain); this.rain.snow.parent && this.rain.snow.parent.remove(this.rain.snow); }
		if (this.playerModel) { this.scene.remove(this.playerModel); }
		for (const [, m] of this._signMeshes) this.scene.remove(m);
		this._signMeshes.clear();
		this.world = null; this.player = null;
	}

	quitToTitle() {
		const saved = this.world ? this.saveNow() : Promise.resolve(false);
		this.disposeWorld();
		this.state = 'title';
		UI.close();
		UI.showHUD(false);
		if (document.pointerLockElement) { this._suppressPause = true; document.exitPointerLock(); setTimeout(() => this._suppressPause = false, 100); }
		// list the worlds once the save has landed: the one just left has to be in the list
		saved.then(() => { if (this.state === 'title') UI.refreshWorlds(); });
		UI.show('title');
	}

	setPaused(v, silent) {
		if (this.state !== 'playing' && v) return;
		if (v) {
			if (UI.open && UI.open !== 'pause' && UI.open !== 'settings') UI.close();
			UI.show('pause');
			this.saveNow();
			if (document.pointerLockElement) { this._suppressPause = true; document.exitPointerLock(); setTimeout(() => this._suppressPause = false, 100); }
			this.state = 'paused';
		} else {
			UI.close();
			this.state = 'playing';
			if (!silent) this.lockPointer();
		}
	}

	respawnPlayer() {
		this.player.respawn();
		this._deathHandled = false;
		this.lastHp = this.player.hp;
		UI.close();
		this.state = 'playing';
		// make sure spawn area is loaded
		if (!this.world.readyAround(this.player.pos.x, this.player.pos.z)) {
			this.generateAround(this.player.pos, 120);
		}
		const p = this.player.pos;
		this.player.body.pos.y = this.findGround(Math.floor(p.x), Math.floor(p.z), Math.floor(p.y) + 6) + 0.01;
		this.lockPointer();
	}

	saveNow() {
		if (!this.world) return Promise.resolve(false);
		const data = serializeWorld(this.worldName, this.world, this.player, { playTime: this.playTime });
		const done = SaveDB.saveWorld(data);
		this.world.saveDirty = false;
		return done;
	}

	/* ================================================================ actions */
	rayBlock(fluids) {
		const eye = this.player.eye();
		const dir = this.player.lookDir();
		const reach = this.player.isCreative() ? 5.5 : 4.5;
		return this.world.raycast(eye.x, eye.y, eye.z, dir.x, dir.y, dir.z, reach, { fluids });
	}

	rayMob() {
		const eye = this.player.eye();
		const dir = this.player.lookDir();
		const hit = this.mobs.raycast(eye, dir, 3.6);
		if (!hit) return null;
		// mob must be closer than the targeted block
		const bHit = this.rayBlock(false);
		if (bHit && bHit.dist < hit.dist) return null;
		return hit.mob;
	}

	primaryAction() {
		// attack a mob?
		const mob = this.rayMob();
		if (mob) { this.attackMob(mob); return; }
		// else start digging (handled by loop while lmb held)
		this.mining = null;
		this.swing();
	}

	attackMob(mob) {
		if (this.attackCd > 0) return;
		this.attackCd = 0.32;
		this.swing();
		const stack = this.player.heldStack();
		const tool = stack ? item(stack.id) : null;
		let dmg = 1;
		if (tool && tool.tool) dmg = tool.tool.damage;
		else if (tool && tool.armor) dmg = 1;
		// critical hit while falling
		const crit = !this.player.body.onGround && this.player.body.vel.y < -0.5;
		if (crit) dmg = Math.round(dmg * 1.5);
		const p = this.player.body.pos;
		const dx = mob.pos.x - p.x, dz = mob.pos.z - p.z;
		const l = Math.hypot(dx, dz) || 1;
		const wasAlive = mob.dieT < 0;
		mob.takeDamage(dmg, { x: dx / l, z: dz / l }, this.player);
		if (wasAlive && mob.dieT >= 0 && !mob.def.passive) Advancements.flag(this, 'killed');
		if (crit) this.effects.burst(mob.pos.x, mob.pos.y + mob.def.h * 0.8, mob.pos.z, [255, 240, 120], 8, 1.5, 1.5);
		// durability
		if (stack && (tool.tool || tool.armor)) {
			if (this.player.inv.damageTool(this.player.selected, 1)) Sfx.play('break', 1);
		}
		this.player.exhaustion += 0.1;
		this._lastStatsChanged = true;
	}

	swing() { this.swingT = 0; }

	/** RMB: entity → block → item. */
	useAction() {
		this.placeCd = 0.22;
		const sneak = this.input.sneak;
		const held = this.player.heldStack();
		const heldDef = held ? item(held.id) : null;

		if (!sneak) {
			const mob = this.rayMob();
			if (mob && this.mobInteract(mob, held)) return;
			const hit = this.rayBlock(false);
			if (hit && this.blockInteract(hit, held)) return;
		}
		this.itemUse(held, heldDef);
	}

	mobInteract(mob, held) {
		// feed an animal its food: it falls in love, and two in love make a baby
		if (held && mob.def.breed && mob.def.breed.includes(held.id) && !mob.baby && !(mob.loveT > 0) && !(mob.breedCd > 0)) {
			mob.loveT = 20;                          // in love: it seeks out another in love, and they breed
			this.consumeHeld();
			if (this.effects.heartParticles) this.effects.heartParticles(mob.pos.x, mob.pos.y + mob.def.h + 0.3, mob.pos.z);
			Sfx.play(mob.def.sound || 'pop', 1);
			this._lastStatsChanged = true;
			return true;
		}
		// villagers trade
		if (mob.type === 'villager') {
			if (UI.open !== 'trades') {
				Sfx.play('villager', 1);
				UI.buildTradeScreen(mob);
				UI.show('trades');
			}
			return true;
		}
		// tame wolf with bone
		if (mob.type === 'wolf' && held && held.id === 'bone' && !mob.tamed) {
			held.count -= 1;
			if (held.count <= 0) this.player.inv.set(this.player.selected, null);
			if (Math.random() < 0.34) {
				mob.tamed = true; mob.angry = 0;
				this.effects.heartParticles(mob.pos.x, mob.pos.y + 0.9, mob.pos.z);
				UI.toast(mob.name ? `${mob.name} is tamed!` : 'The wolf is tamed!');
				Advancements.flag(this, 'tamed');
			}
			this._lastStatsChanged = true;
			return true;
		}
		if (mob.type === 'wolf' && mob.tamed && !held) {
			mob.sitting = !mob.sitting;
			return true;
		}
		// shear sheep
		if (mob.type === 'sheep' && !mob.sheared && held && held.id === 'shears') {
			mob.sheared = true;
			mob.woolTimer = 90;
			if (mob.parts.body) mob.parts.body.scale.set(0.6, 0.6, 0.7);
			const n = 1 + (Math.random() * 3 | 0);
			this.drops.spawn(mob.pos.x, mob.pos.y + 0.8, mob.pos.z, { id: 'wool', count: n, dur: 0 });
			if (this.player.inv.damageTool(this.player.selected, 1)) Sfx.play('break', 1);
			Sfx.play('sheep', 1);
			return true;
		}
		// milk cow
		if (mob.type === 'cow' && held && held.id === 'bucket' && mob.def.milkable) {
			this.player.inv.set(this.player.selected, { id: 'milk_bucket', count: 1, dur: 0 });
			Sfx.play('cow', 1);
			this._lastStatsChanged = true;
			return true;
		}
		// name tag
		if (held && held.id === 'name_tag' && !item(held.id)?.place) {
			const name = prompt('Name this mob:', mob.name || '');
			if (name !== null && name.trim()) {
				mob.name = name.trim().slice(0, 16);
				held.count -= 1;
				if (held.count <= 0) this.player.inv.set(this.player.selected, null);
			}
			return true;
		}
		return false;
	}

	blockInteract(hit, held) {
		const def = B.list[hit.id];
		if (!def) return false;
		const w = this.world;
		// an eye of ender dropped into a frame fills it; the twelfth opens the portal
		if (def.frame) {
			if (!held || held.id !== 'eye_of_ender' || def.name === 'end_portal_frame_eye') return false;
			w.setBlock(hit.x, hit.y, hit.z, blkId('end_portal_frame_eye'));
			this.consumeHeld();
			Sfx.play('pop', 1);
			this.effects.burst(hit.x + 0.5, hit.y + 1.1, hit.z + 0.5, [150, 240, 190], 8, 1.5, 1.5, { g: -1, life: 0.9 });
			this.checkEndPortal(hit.x, hit.z);
			return true;
		}
		if (!def.interact) return false;
		const key = bkey(hit.x, hit.y, hit.z);
		switch (def.interact) {
			case 'crafting':
				UI.buildInventoryScreen(this.player, true);
				UI.show('table');
				Sfx.play('click', 1);
				return true;
			case 'furnace': case 'smoker': case 'blast': {
				const ent = w.entities.get(key);
				if (!ent) return false;
				UI.buildFurnaceScreen(this.player, key);
				UI.show('furnace');
				Sfx.play('chest', 1);
				return true;
			}
			case 'chest': {
				const ent = w.entities.get(key);
				if (!ent) return false;
				UI.buildChestScreen(this.player, key);
				UI.show('chest');
				Sfx.play('chest', 1);
				return true;
			}
			case 'door': {
				const meta = w.getMeta(hit.x, hit.y, hit.z) || {};
				const open = !meta.open;
				const otherName = def.name === 'door' ? 'door_top' : 'door';
				const oy = def.name === 'door' ? hit.y + 1 : hit.y - 1;
				w.setMeta(hit.x, hit.y, hit.z, { ...meta, open });
				const other = w.getMeta(hit.x, oy, hit.z);
				if (w.getBlock(hit.x, oy, hit.z) === blkId(otherName)) {
					w.setMeta(hit.x, oy, hit.z, { ...(other || {}), open });
				}
				Sfx.play('door', 1);
				return true;
			}
			case 'trapdoor': {
				const meta = w.getMeta(hit.x, hit.y, hit.z) || {};
				w.setMeta(hit.x, hit.y, hit.z, { ...meta, open: !meta.open });
				Sfx.play('door', 1);
				return true;
			}
			case 'bed':
				this.trySleep(hit);
				return true;
			case 'sign': {
				const ent = w.entities.get(key);
				if (!ent) return false;
				UI.openSign(key, ent.text);
				return true;
			}
			case 'tnt':
				if (held && held.id === 'flint_and_steel') {
					this.projectiles.igniteTnt(hit.x, hit.y, hit.z, w, 4);
					if (this.player.inv.damageTool(this.player.selected, 1)) Sfx.play('break', 1);
					return true;
				}
				return false;
		}
		return false;
	}

	/** If all twelve frames of this stronghold's portal hold an eye, open it. */
	checkEndPortal(x, z) {
		const w = this.world;
		const sh = w.gen.getStronghold(Math.floor(x / STRONGHOLD_REGION), Math.floor(z / STRONGHOLD_REGION));
		if (!sh || !sh.portal || sh.portal.open) return;
		const P = sh.portal;
		for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) {
			const m = Math.max(Math.abs(a), Math.abs(b));
			if (m !== 2 || (Math.abs(a) === 2 && Math.abs(b) === 2)) continue;   // the ring of twelve, corners excepted
			if (w.getBlock(P.x + a, P.y, P.z + b) !== blkId('end_portal_frame_eye')) return;
		}
		P.open = true;
		for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) w.setBlock(P.x + a, P.y, P.z + b, blkId('end_portal'));
		Sfx.play('levelup', 1);
		Advancements.flag(this, 'portal');
		UI.toast('The end portal opens with a sigh of ancient air.');
	}

	/** Standing on an open end portal. It is the one way back home this world knows. */
	updateEndPortal() {
		const p = this.player, w = this.world;
		if (this._portalLock || p.dead || !w.readyAround(p.pos.x, p.pos.z)) return;
		const id = w.getBlock(Math.floor(p.pos.x), Math.floor(p.pos.y + 0.05), Math.floor(p.pos.z));
		if (id !== blkId('end_portal')) return;
		this._portalLock = true;
		Sfx.play('teleport', 1);
		this.effects.burst(p.pos.x, p.pos.y + 1, p.pos.z, [150, 240, 200], 24, 3, 3, { g: -1, life: 1.2 });
		UI.sleepFade(() => {
			const s = p.spawn;
			p.body.pos.x = s.x; p.body.pos.z = s.z; p.body.vel = { x: 0, y: 0, z: 0 };
			p.body.pos.y = this.findGround(Math.floor(s.x), Math.floor(s.z), Math.floor(s.y) + 8) + 0.01;
			UI.toast('The ancient portal carries you home.');
			setTimeout(() => { this._portalLock = false; }, 2000);
		});
	}

	trySleep(hit) {
		if (!this.daynight.isNight()) { UI.toast('You can only sleep at night'); return; }
		// monsters nearby?
		for (const m of this.mobs.mobs) {
			if (m.def.passive) continue;
			const d = Math.hypot(m.pos.x - hit.x, m.pos.z - hit.z);
			if (d < 11) { UI.toast('You may not rest now, there are monsters nearby'); return; }
		}
		UI.sleepFade(() => {
			this.world.time = 0.02;
			this.player.spawn = { x: hit.x + 0.5, y: hit.y + 1, z: hit.z + 0.5 };
			Advancements.flag(this, 'slept');
			UI.toast('You slept through the night. Spawn point set.');
		});
	}

	itemUse(held, heldDef) {
		if (!held) return;
		const w = this.world;
		const eye = this.player.eye();
		const dir = this.player.lookDir();

		// milk: drink
		if (heldDef.drink_milk) {
			this.player.effects = { regen: 0, poison: 0, hunger: 0 };
			this.player.inv.set(this.player.selected, { id: 'bucket', count: 1, dur: 0 });
			Sfx.play('eat', 1);
			UI.toast('Effects cleared');
			this._lastStatsChanged = true;
			return;
		}
		// seeds on farmland
		if (heldDef.plant) {
			const hit = this.rayBlock(false);
			if (hit && hit.face[1] === 1 && w.getBlock(hit.x, hit.y, hit.z) === blkId('farmland') && w.getBlock(hit.x, hit.y + 1, hit.z) === 0) {
				w.setBlock(hit.x, hit.y + 1, hit.z, blkId(heldDef.plant));
				this.consumeHeld();
				Sfx.play('place', 1);
			}
			return;
		}
		// hoe: till
		if (heldDef.tool && heldDef.tool.kind === 'hoe') {
			const hit = this.rayBlock(false);
			if (hit && hit.face[1] === 1) {
				const id = w.getBlock(hit.x, hit.y, hit.z);
				if ((id === blkId('grass') || id === blkId('dirt') || id === blkId('snow_grass')) && w.getBlock(hit.x, hit.y + 1, hit.z) === 0) {
					w.setBlock(hit.x, hit.y, hit.z, blkId('farmland'));
					if (this.player.inv.damageTool(this.player.selected, 1)) Sfx.play('break', 1);
					Sfx.play('dig_grass', 1);
				}
			}
			return;
		}
		// bone meal
		if (held.id === 'bone_meal') {
			const hit = this.rayBlock(false);
			if (hit) {
				const id = w.getBlock(hit.x, hit.y, hit.z);
				const name = B.list[id].name;
				let used = false;
				if (name.startsWith('wheat_') && name !== 'wheat_3') { w.setBlock(hit.x, hit.y, hit.z, blkId('wheat_3')); used = true; }
				else if (name === 'sapling_oak' || name === 'sapling_pine') { w.growTree(hit.x, hit.y, hit.z, name === 'sapling_pine'); used = true; }
				if (used) {
					this.effects.burst(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5, [190, 240, 160], 12, 1.5, 1.2);
					this.consumeHeld();
				}
			}
			return;
		}
		// buckets: fill from either fluid, pour either fluid
		if (held.id === 'bucket') {
			const hit = this.rayBlock(true);
			if (hit && B.list[hit.id].fluid) {
				w.setBlock(hit.x, hit.y, hit.z, 0);
				this.player.inv.set(this.player.selected, { id: B.list[hit.id].lava ? 'lava_bucket' : 'water_bucket', count: 1, dur: 0 });
				Sfx.play('splash', B.list[hit.id].lava ? 0.6 : 1);
				this._lastStatsChanged = true;
			}
			return;
		}
		if (held.id === 'water_bucket') { this.pourBucket('water'); return; }
		if (held.id === 'lava_bucket') { this.pourBucket('lava'); return; }
		// bow / crossbow
		if (held.id === 'bow' || held.id === 'crossbow') {
			if (this.player.inv.count('arrow') > 0 || this.player.isCreative()) this.bowCharge = 0;
			return;
		}
		// throwables
		if (held.id === 'snowball' || held.id === 'egg' || held.id === 'ender_pearl') {
			const ptype = held.id === 'snowball' ? 'snowball' : held.id === 'egg' ? 'egg' : 'pearl';
			this.projectiles.spawnBall(ptype, eye.x + dir.x * 0.4, eye.y, eye.z + dir.z * 0.4, dir, 20, 'player');
			this.consumeHeld();
			Sfx.play('bow', 0.7);
			return;
		}
		// an eye of ender rises and flies toward the nearest stronghold's portal room
		if (held.id === 'eye_of_ender') {
			const sh = w.gen.nearestStronghold(eye.x, eye.z, 1600);
			const target = sh && sh.portal ? { x: sh.portal.x + 0.5, y: Math.min(WORLD_H - 6, sh.y + 14), z: sh.portal.z + 0.5 } : null;
			const dist = target ? Math.hypot(target.x - eye.x, target.z - eye.z) : 0;
			this.projectiles.spawnBall('eye', eye.x + dir.x * 0.4, eye.y, eye.z + dir.z * 0.4, dir, 6, 'player', { target, flyT: target ? Math.min(5, 1 + dist / 9) : 0.6 });
			this.consumeHeld();
			Sfx.play('teleport', 0.6);
			if (!target) UI.toast('The eye flies up... and falls back. No stronghold answers.');
			else {
				const compass = ['south', 'east', 'north', 'west'][Math.round(((Math.atan2(target.x - eye.x, target.z - eye.z) + Math.PI * 2) % (Math.PI * 2)) / (Math.PI / 2)) % 4];
				const far = dist > 40 ? ` The stronghold lies some ${Math.round(dist / 10) * 10} blocks ${compass}.` : ' It hovers right here - dig down!';
				UI.toast('The eye pulls ' + compass + '.' + far);
			}
			return;
		}
		// fishing rod
		if (held.id === 'fishing_rod') {
			if (!this.fishing.active) {
				if (this.fishing.cast(this.scene)) Sfx.play('bow', 0.6);
			} else {
				this.fishing.reel(null, this.player, this.drops);
			}
			return;
		}
		// food → eating is a hold, handled in loop
		if (heldDef.food) return;
		// block placement
		if (heldDef.place) {
			const hit = this.rayBlock(false);
			if (hit) this.placeBlock(hit, held, heldDef);
			return;
		}
	}

	waterQueuePush(t) { this.world.waterQueue.push([t.x, t.y, t.z, 0]); }

	/** Empty a bucket of water or lava where the player is looking. */
	pourBucket(kind) {
		const w = this.world, hit = this.rayBlock(false);
		if (!hit) return;
		const t = this.placementTarget(hit);
		if (!t) return;
		w.setBlock(t.x, t.y, t.z, blkId(kind));
		(kind === 'lava' ? w.lavaQueue : w.waterQueue).push([t.x, t.y, t.z, 0]);
		if (!this.player.isCreative()) this.player.inv.set(this.player.selected, { id: 'bucket', count: 1, dur: 0 });
		Sfx.play(kind === 'lava' ? 'sizzle' : 'splash', 1);
	}

	consumeHeld() {
		if (this.player.isCreative()) return;
		const s = this.player.heldStack();
		if (!s) return;
		s.count -= 1;
		if (s.count <= 0) this.player.inv.set(this.player.selected, null);
		this._lastStatsChanged = true;
	}

	/** Where a placed block would go, given a ray hit. */
	placementTarget(hit) {
		const w = this.world;
		// clicking a replaceable block (tall grass) replaces it in place
		const hitDef = B.list[hit.id];
		if (hitDef && hitDef.replaceable) return { x: hit.x, y: hit.y, z: hit.z };
		const t = { x: hit.x + hit.face[0], y: hit.y + hit.face[1], z: hit.z + hit.face[2] };
		if (t.y < 0 || t.y >= WORLD_H) return null;
		const tid = w.getBlock(t.x, t.y, t.z);
		if (tid !== 0 && !(B.list[tid] || {}).replaceable) return null;
		return t;
	}

	placeBlock(hit, held, heldDef) {
		const w = this.world;
		const t = this.placementTarget(hit);
		if (!t) return;
		const def = B.map[heldDef.place];
		if (!def) return;

		const facing = this.facingFromYaw();
		const meta = {};

		// support checks
		const belowId = w.getBlock(t.x, t.y - 1, t.z);
		if (def.support === 'torch') {
			if (hit.face[1] === 1 && canSupportTop(w.getBlock(hit.x, hit.y, hit.z))) {
				// floor torch: no meta
			} else if (hit.face[1] === 0) return;
			else {
				// wall torch: attach to the block we hit
				meta.wall = [-hit.face[0], -hit.face[2]];
				if (w.getBlock(t.x + meta.wall[0], t.y, t.z + meta.wall[1]) === 0) return;
			}
		} else if (def.support === 'soil') {
			if (!(belowId === blkId('grass') || belowId === blkId('dirt') || belowId === blkId('snow_grass') || (def.name === 'sugar_cane' && belowId === blkId('sugar_cane')))) {
				if (def.name === 'sugar_cane') return;
			}
			if (def.name === 'sapling_oak' || def.name === 'sapling_pine' || def.name === 'flower_poppy' || def.name === 'flower_dandelion' || def.name === 'flower_blue' || def.name === 'mushroom_brown' || def.name === 'mushroom_red') {
				if (!(belowId === blkId('grass') || belowId === blkId('dirt') || belowId === blkId('snow_grass'))) return;
			}
			if (def.name === 'sugar_cane' && belowId !== blkId('sugar_cane')) {
				// needs adjacent water
				const nearWater = w.getBlock(t.x + 1, t.y - 1, t.z) === blkId('water') || w.getBlock(t.x - 1, t.y - 1, t.z) === blkId('water') || w.getBlock(t.x, t.y - 1, t.z + 1) === blkId('water') || w.getBlock(t.x, t.y - 1, t.z - 1) === blkId('water');
				if (!nearWater) return;
			}
		} else if (def.support === 'floor' || def.support === 'any') {
			if (!isSolid(belowId) && def.support === 'floor') return;
		} else if (def.support === 'wall') {
			const wall = [-hit.face[0], -hit.face[2]];
			if (hit.face[1] !== 0 || !isSolid(w.getBlock(t.x + wall[0], t.y, t.z + wall[1]))) return;
			meta.facing = this.facingFromWall(wall);
		} else if (def.support === 'sand') {
			if (!(belowId === blkId('sand') || belowId === blkId('cactus'))) return;
		}

		// facing metadata for front blocks
		if (def.frontTile || def.interact === 'chest' || def.name === 'furnace' || def.name === 'smoker' || def.name === 'blast_furnace' || def.name === 'pumpkin' || def.name === 'barrel') {
			meta.facing = facing;
		}
		if (def.shape === 'stairs') meta.facing = facing;   // stairs ascend toward the facing side
		if (def.shape === 'door') {
			const above = w.getBlock(t.x, t.y + 1, t.z);
			if (above !== 0 && !(B.list[above] || {}).replaceable) return;
			w.setBlock(t.x, t.y, t.z, blkId('door'), { meta: { facing, open: false } });
			w.setBlock(t.x, t.y + 1, t.z, blkId('door_top'), { meta: { facing, open: false } });
			this.consumeHeld();
			Sfx.play('place', 1);
			return;
		}
		if (def.name === 'bed') {
			const d = [[0, 0, 1], [1, 0, 0], [0, 0, -1], [-1, 0, 0]][facing];
			const footX = t.x + d[0], footZ = t.z + d[2];
			const footId = w.getBlock(footX, t.y, footZ);
			if (footId !== 0 && !(B.list[footId] || {}).replaceable) return;
			if (!isSolid(w.getBlock(t.x, t.y - 1, t.z)) || !isSolid(w.getBlock(footX, t.y - 1, footZ))) return;
			if (this.entityBlocks(t, B.map.bed, { facing }) || this.entityBlocks({ x: footX, y: t.y, z: footZ }, B.map.bed_foot, { facing })) return;
			w.setBlock(t.x, t.y, t.z, blkId('bed'), { meta: { facing } });
			w.setBlock(footX, t.y, footZ, blkId('bed_foot'), { meta: { facing } });
			this.consumeHeld();
			Sfx.play('place', 1);
			return;
		}
		if (def.shape === 'slab') {
			// clicking top face → bottom slab; bottom face → top slab; side → by hit height
			if (hit.face[1] === 1) meta.half = 'bottom';
			else if (hit.face[1] === -1) meta.half = 'top';
			else {
				const eye = this.player.eye();
				const dir = this.player.lookDir();
				const hy = eye.y + dir.y * hit.dist;
				meta.half = (hy - Math.floor(hy)) > 0.5 ? 'top' : 'bottom';
			}
		}

		// never inside the player or a mob - checked against the box the block will really have
		// (a slab placed in the upper half of a cell used to be tested against the lower half)
		if (this.entityBlocks(t, def, meta)) return;
		w.setBlock(t.x, t.y, t.z, def.id, { meta: Object.keys(meta).length ? meta : undefined });
		this.consumeHeld();
		this.swing();
		Sfx.play('place', 1);
		// a pumpkin set on a T of iron blocks wakes a golem
		if (def.name === 'pumpkin' && this.tryGolem(t.x, t.y, t.z)) Sfx.play('place', 1);
	}

	facingFromYaw() {
		const yaw = this.player.yaw;
		const dx = -Math.sin(yaw), dz = -Math.cos(yaw);
		if (Math.abs(dx) > Math.abs(dz)) return dx > 0 ? 1 : 3;
		return dz > 0 ? 0 : 2;
	}
	facingFromWall(wall) {
		// ladder faces away from the wall
		if (wall[0] === 1) return 3;
		if (wall[0] === -1) return 1;
		if (wall[1] === 1) return 2;
		return 0;
	}

	/** Would a block of this kind, with this meta, in this cell stand inside the player or a mob?
	    It asks the world for the block's real collision boxes, the same ones physics uses. */
	entityBlocks(t, def, meta) {
		if (!def || !def.solid) return false;
		const boxes = [];
		this.world.blockBoxes(def, meta || null, t.x, t.y, t.z, boxes);
		const ents = [this.player.body, ...this.mobs.mobs.map((m) => m.body)];
		for (const b of ents) {
			const bb = b.aabb();
			for (const bx of boxes) {
				if (bb.x1 > bx[0] && bb.x0 < bx[3] && bb.y1 > bx[1] && bb.y0 < bx[4] && bb.z1 > bx[2] && bb.z0 < bx[5]) return true;
			}
		}
		return false;
	}

	/** Four blocks of iron in a T with a pumpkin for a head make an iron golem - the pumpkin
	    goes on last. The blocks are used up, as in Minecraft. */
	tryGolem(x, y, z) {
		const w = this.world, iron = blkId('iron_block');
		if (w.getBlock(x, y - 1, z) !== iron || w.getBlock(x, y - 2, z) !== iron || w.getBlock(x - 1, y - 2, z) !== iron || w.getBlock(x + 1, y - 2, z) !== iron) return false;
		// Room for the body. The pumpkin's own cell is the only one above the pattern, so this is
		// nearly always met; it stops the iron being spent on a golem that could not stand up.
		const boxes = w.getCollisionBoxes(x + 0.05, y - 2, z + 0.05, x + 0.95, y + 0.8, z + 0.95);
		if (boxes.length !== 3) return false;
		for (const [dx, dy] of [[0, 0], [0, -1], [0, -2], [-1, -2], [1, -2]]) w.setBlock(x + dx, y + dy, z, 0);
		const m = this.mobs.spawn('iron_golem', x + 0.5, y - 2 + 0.01, z + 0.5);
		if (m.dead) return false;
		m.home = null;
		this.effects.heartParticles(x + 0.5, y + 0.6, z + 0.5);
		Sfx.play('golem', 1);
		UI.toast('The iron rises: a golem is born.');
		Advancements.flag(this, 'golem');
		return true;
	}

	pickBlock() {
		const hit = this.rayBlock(false);
		if (!hit) return;
		const name = B.list[hit.id].name;
		if (!I.map[name]) return;
		// put it in the hotbar (creative behavior)
		const existing = this.player.inv.findStack(name);
		if (existing !== -1 && existing < 9) { this.selectSlot(existing); return; }
		const slot = this.player.selected;
		this.player.inv.set(slot, { id: name, count: itemStackMax(name) === 1 ? 1 : 64, dur: item(name)?.maxDur || 0 });
		this.selectSlot(slot);
		this._lastStatsChanged = true;
	}

	fireBow() {
		const charge = this.bowCharge;
		this.bowCharge = -1;
		if (charge < 0.2) return;
		if (!this.player.isCreative() && this.player.inv.remove('arrow', 1) === false) return;
		const eye = this.player.eye();
		const dir = this.player.lookDir();
		const speed = 12 + charge * 26;
		const dmg = Math.max(1, Math.round(charge * 8));
		this.projectiles.spawnArrow(eye.x + dir.x * 0.3, eye.y - 0.1, eye.z + dir.z * 0.3, dir, speed, dmg, 'player');
		Sfx.play('bow', 1);
		const held = this.player.heldStack();
		if (held && held.id === 'bow' && this.player.inv.damageTool(this.player.selected, 1)) Sfx.play('break', 1);
	}

	/* ================================================================ mining */
	updateMining(dt) {
		if (!this.mouse.lmb || UI.open || this.player.dead) { this.mining = null; this.crackMesh.visible = false; return; }
		this.attackCd -= 0;
		const mob = this.rayMob();
		if (mob) { this.attackMob(mob); this.mining = null; this.crackMesh.visible = false; return; }
		const hit = this.rayBlock(false);
		if (!hit) { this.mining = null; this.crackMesh.visible = false; return; }
		const def = B.list[hit.id];
		if (def.hardness < 0) { this.mining = null; this.crackMesh.visible = false; return; }

		const key = bkey(hit.x, hit.y, hit.z);
		if (!this.mining || this.mining.key !== key) {
			const stack = this.player.heldStack();
			const toolDef = stack ? item(stack.id) : null;
			const tool = toolDef && toolDef.tool ? { kind: toolDef.tool.kind, tier: toolDef.tool.tier, speed: toolDef.tool.speed } : null;
			this.mining = { key, x: hit.x, y: hit.y, z: hit.z, progress: 0, time: this.breakTime(def, tool) };
		}
		this.mining.progress += dt;
		this.swingT = Math.min(this.swingT, 0.4);   // keep swinging while digging

		if (this.mining.progress >= this.mining.time) {
			this.breakBlockAt(hit.x, hit.y, hit.z);
			this.mining = null;
			this.crackMesh.visible = false;
		} else {
			const stage = Math.min(7, Math.floor(this.mining.progress / this.mining.time * 8));
			this.crackMesh.material = this.crackMats[stage];
			this.crackMesh.position.set(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
			this.crackMesh.visible = true;
		}
	}

	breakTime(def, tool) {
		if (this.player.isCreative()) return 0.05;
		let speed = 1;
		if (tool && def.tool && tool.kind === def.tool) speed = tool.speed;
		else if (tool && tool.kind === 'sword' && (def.mat === 'plant' || def.name === 'wool')) speed = 5;
		else if (tool && tool.kind === 'shears' && (def.name.startsWith('leaves') || def.name.startsWith('wool') || def.web)) speed = def.web ? 15 : 8;
		let t = def.hardness * 1.5 / speed;
		if (def.minTier >= 0 && !(tool && tool.kind === 'pickaxe' && tool.tier >= def.minTier)) t = def.hardness * 5;
		return Math.max(0.05, t);
	}

	breakBlockAt(x, y, z) {
		const w = this.world;
		const id = w.getBlock(x, y, z);
		if (id === 0) return;
		const def = B.list[id];
		const key = bkey(x, y, z);
		const creative = this.player.isCreative();

		// container contents drop out
		const ent = w.entities.get(key);
		if (ent && !creative) {
			if (ent.type === 'chest') {
				for (const s of ent.items) if (s) this.drops.spawn(x + 0.5, y + 0.5, z + 0.5, s);
			} else if (ent.type === 'furnace') {
				for (const s of [ent.input, ent.fuel, ent.output]) if (s) this.drops.spawn(x + 0.5, y + 0.5, z + 0.5, s);
			}
		}

		w.setBlock(x, y, z, 0);
		this.effects.blockParticles(x, y, z, id);
		Sfx.play(Sfx.digSound(def.mat), 1);
		if (!creative && def.name.startsWith('deepslate')) Advancements.flag(this, 'deepslate');

		if (!creative) {
			const stack = this.player.heldStack();
			const toolDef = stack ? item(stack.id) : null;
			const tool = toolDef && toolDef.tool ? { tool: toolDef.tool.kind, tier: toolDef.tool.tier } : null;
			let drops = blockDrops(id, w.rng, tool);
			// shears collect leaves & wool
			if (toolDef && toolDef.tool && toolDef.tool.kind === 'shears' && (def.name.startsWith('leaves'))) {
				drops = [{ item: def.name, count: 1 }];
			}
			// a cobweb only gives up its string to a blade or shears
			if (def.web && toolDef && toolDef.tool && (toolDef.tool.kind === 'sword' || toolDef.tool.kind === 'shears')) drops = [{ item: 'string', count: 1 }];
			for (const d of drops) {
				this.drops.spawn(x + 0.5, y + 0.4, z + 0.5, { id: d.item, count: d.count, dur: item(d.item)?.maxDur || 0 });
			}
			// tool durability
			if (stack && toolDef && (toolDef.tool)) {
				if (this.player.inv.damageTool(this.player.selected, 1)) Sfx.play('break', 1);
			}
			this.player.exhaustion += 0.005;
		}
	}

	/* ================================================================ eating */
	updateEating(dt) {
		if (!this.mouse.rmb || UI.open || this.player.dead) { this.eatT = 0; return; }
		const held = this.player.heldStack();
		const def = held ? item(held.id) : null;
		if (!def || !def.food || this.player.hunger >= 20) { this.eatT = 0; return; }
		this.eatT += dt;
		this.swingT = Math.min(this.swingT, 0.5);
		if (Math.random() < dt * 5) {
			Sfx.play('eat', 0.7);
			this.effects.burst(this.player.eye().x, this.player.eye().y - 0.2, this.player.eye().z, [200, 150, 80], 2, 0.5, 0.8);
		}
		if (this.eatT >= 1.5) {
			this.eatT = 0;
			if (this.player.eat(this.player.selected)) Advancements.flag(this, 'ate');
			this._lastStatsChanged = true;
		}
	}

	/* ================================================================ signs */
	refreshSigns() {
		for (const [key, ent] of this.world.entities) {
			if (ent.type !== 'sign') continue;
			const [x, y, z] = key.split(',').map(Number);
			const chunk = this.world.chunks.get(ckey(x >> 4, z >> 4));
			if (!chunk || !chunk.generated) continue;
			if (!ent.text) continue;
			let m = this._signMeshes.get(key);
			if (!m) {
				const cv = document.createElement('canvas');
				cv.width = 256; cv.height = 128;
				const tex = new THREE.CanvasTexture(cv);
				tex.magFilter = THREE.LinearFilter;
				m = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 0.7), new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide }));
				m.userData = { cv, tex };
				this.scene.add(m);
				this._signMeshes.set(key, m);
			}
			// (re)draw text
			const { cv, tex } = m.userData;
			const ctx = cv.getContext('2d');
			ctx.clearRect(0, 0, 256, 128);
			ctx.fillStyle = '#6a5230';
			ctx.fillRect(0, 0, 256, 128);
			ctx.strokeStyle = '#4a3820';
			ctx.lineWidth = 8;
			ctx.strokeRect(0, 0, 256, 128);
			ctx.fillStyle = '#201608';
			ctx.font = 'bold 26px monospace';
			ctx.textAlign = 'center';
			const words = (ent.text || '').split(' ');
			const lines = [];
			let line = '';
			for (const word of words) {
				if ((line + ' ' + word).trim().length > 14) { lines.push(line.trim()); line = word; }
				else line += ' ' + word;
			}
			if (line.trim()) lines.push(line.trim());
			lines.slice(0, 4).forEach((l, i) => ctx.fillText(l, 128, 34 + i * 28));
			tex.needsUpdate = true;
			const meta = this.world.getMeta(x, y, z);
			const f = meta ? meta.facing || 0 : 0;
			const d = [[0, 0, 1], [1, 0, 0], [0, 0, -1], [-1, 0, 0]][f];
			m.position.set(x + 0.5 + d[0] * 0.52, y + 0.75, z + 0.5 + d[2] * 0.52);
			m.rotation.y = Math.atan2(d[0], d[2]);
		}
	}

	/* ================================================================ camera */
	updateCamera(dt) {
		const p = this.player;
		if (this.cameraMode === 0) {
			const bobAmt = Math.min(0.06, Math.abs(Math.sin(p.bob)) * 0.055);
			const eye = p.eye();
			this.camera.position.set(eye.x, eye.y + bobAmt, eye.z);
			this.camera.rotation.order = 'YXZ';
			this.camera.rotation.set(p.pitch, p.yaw, 0);
			const targetFov = UI.settings.fov + (p.sprinting ? 6 : 0);
			this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 8);
			this.camera.updateProjectionMatrix();
		} else if (this.cameraMode === 1) {
			// bird's eye orbit
			const target = new THREE.Vector3(p.pos.x, p.pos.y + 1.2, p.pos.z);
			this._birdTarget = this._birdTarget || target.clone();
			this._birdTarget.lerp(target, Math.min(1, dt * 6));
			const cp = Math.cos(this.birdPitch);
			const off = new THREE.Vector3(Math.sin(this.birdYaw) * cp, Math.sin(this.birdPitch), Math.cos(this.birdYaw) * cp).multiplyScalar(this.birdDist);
			this.camera.position.copy(this._birdTarget).add(off);
			this.camera.lookAt(this._birdTarget);
			this.camera.fov += (UI.settings.fov - this.camera.fov) * Math.min(1, dt * 8);
			this.camera.updateProjectionMatrix();
			// keep movement aligned with view
			p.yaw = this.birdYaw;
		} else {
			// mode 2: over-the-shoulder third person (camera collision-checked)
			const eye = p.eye();
			const dir = p.lookDir();
			let dist = 3.4;
			const back = this.world.raycast(eye.x, eye.y, eye.z, -dir.x, -dir.y, -dir.z, dist + 0.4, {});
			if (back) dist = Math.max(0.4, back.dist - 0.45);
			this.camera.position.set(eye.x - dir.x * dist, eye.y - dir.y * dist + 0.12, eye.z - dir.z * dist);
			this.camera.rotation.order = 'YXZ';
			this.camera.rotation.set(p.pitch, p.yaw, 0);
			const targetFov = UI.settings.fov + (p.sprinting ? 6 : 0);
			this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 8);
			this.camera.updateProjectionMatrix();
		}
		// visible player model + held viewmodel only make sense in some modes
		if (this.playerModel) {
			this.playerModel.visible = this.cameraMode !== 0;
			this.heldGroup.visible = this.cameraMode === 0;
			if (this.playerModel.visible) {
				const b = p.body;
				this.playerModel.position.set(b.pos.x, b.pos.y, b.pos.z);
				this.playerModel.rotation.y = p.yaw;
				const hSpeed = Math.hypot(b.vel.x, b.vel.z);
				const swing = Math.sin(p.bob * 3.1) * 0.75 * Math.min(1, hSpeed / 4);
				const { legs, arms, head } = this.playerModelParts;
				for (let i = 0; i < 2; i++) {
					legs[i].rotation.x = i === 0 ? swing : -swing;
					arms[i].rotation.x = i === 0 ? -swing * 0.8 : swing * 0.8;
				}
				head.rotation.x = -p.pitch * 0.6;
				// the model stands in the same light as everything else: darker in the evening, in shade and underground
				this._pmLightT -= dt;
				if (this._pmLightT <= 0 && this.playerModelMats) {
					this._pmLightT = 0.25;
					const bx = Math.floor(b.pos.x), by = Math.floor(b.pos.y + 1.2), bz = Math.floor(b.pos.z);
					const sky = this.world.getSky(bx, by, bz) / 15 * Mesher.uniforms().uDay.value;
					const bl = this.world.getBlockLight(bx, by, bz) / 15;
					const bright = Math.max(0.2, Math.max(sky, bl));
					for (const m of this.playerModelMats) m.color.copy(m.userData.base).multiplyScalar(bright);
				}
			}
		}
		if (this.shakeT > 0) {
			this.shakeT -= dt;
			this.camera.position.x += (Math.random() - 0.5) * this.shakeT * 0.4;
			this.camera.position.y += (Math.random() - 0.5) * this.shakeT * 0.4;
		}
	}

	updateHeldView(dt) {
		const stack = this.player.heldStack();
		const id = stack ? stack.id : null;
		if (id !== this.lastHeld) {
			this.lastHeld = id;
			this.heldGroup.clear();
			if (id) {
				const def = item(id);
				let mesh = null;
				if (def.place && B.map[def.place] && ['cube', 'liquid', 'slab', 'chest', 'cactus'].includes(B.map[def.place].shape)) {
					mesh = Mesher.makeBlockMesh(blkId(def.place));
					mesh.scale.set(0.26, 0.26, 0.26);
					mesh.rotation.y = 0.6;
				} else {
					const tex = itemIconTexture(id);
					if (tex) {
						mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.38, 0.38), new THREE.MeshBasicMaterial({ map: tex, transparent: true, alphaTest: 0.1, side: THREE.DoubleSide }));
						mesh.rotation.y = -0.5;
						mesh.rotation.z = 0.3;
					}
				}
				if (mesh) {
					mesh.position.set(0.44, -0.38, -0.72);
					mesh.renderOrder = 10;
					mesh.material.depthTest = false;
					this.heldGroup.add(mesh);
					this.heldMesh = mesh;
				}
			} else {
				// bare hand: a forearm rising from the lower right corner, each of its faces
				// shaded like a block so it reads as an arm rather than a flat orange card
				const skin = new THREE.Color(0xd8a878);
				const shade = [0.8, 0.8, 1.0, 0.64, 0.93, 0.93];   // +x -x +y -y +z -z: the order of BoxGeometry's groups
				const armMats = shade.map((k) => {
					const m = new THREE.MeshBasicMaterial({ color: skin.clone().multiplyScalar(k) });
					m.depthTest = false;
					m.userData.base = skin.clone();
					m.userData.k = k;
					return m;
				});
				const arm = new THREE.Mesh(new THREE.BoxGeometry(0.105, 0.105, 0.4), armMats);
				arm.renderOrder = 10;
				arm.userData.pose = { x: 0.47, y: -0.52, z: -0.64 };   // the hand swings about its own corner, not the item's
				arm.userData.rotX = -1.15;
				this.heldGroup.add(arm);
				this.heldMesh = arm;
			}
		}
		// swing animation
		if (this.swingT < 1) this.swingT += dt * 3.5;
		const sw = Math.sin(Math.min(1, this.swingT) * Math.PI);
		// items share one pose at the lower right; the bare hand has a corner of its own
		const pose = (this.heldMesh && this.heldMesh.userData.pose) || { x: 0.44, y: -0.38, z: -0.72 };
		if (this.heldMesh) {
			this.heldMesh.position.set(pose.x - sw * 0.18, pose.y - sw * 0.12, pose.z + sw * 0.1);
			this.heldMesh.rotation.x = (this.heldMesh.userData.rotX || 0) - sw * 0.9;
		}
		// bow charge
		if (this.bowCharge >= 0) {
			this.bowCharge = Math.min(1, this.bowCharge + dt);
			if (this.heldMesh) this.heldMesh.position.x = pose.x - this.bowCharge * 0.12;
		}
		// eat wobble
		if (this.eatT > 0 && this.heldMesh) {
			this.heldMesh.position.x = pose.x - Math.abs(Math.sin(this.eatT * 20)) * 0.1;
		}
		// held item brightness follows the world light around you
		if (this.heldMesh) {
			const e = this.player.eye();
			const bx = Math.floor(e.x), by = Math.max(0, Math.floor(e.y)), bz = Math.floor(e.z);
			const u = Mesher.uniforms();
			const sky = this.world.getSky(bx, by, bz) / 15 * u.uDay.value;
			const bl = this.world.getBlockLight(bx, by, bz) / 15;
			let b = Math.max(0.3, Math.max(sky, bl));
			const held = this.player.heldStack();
			if (held && (held.id === 'torch' || held.id === 'lantern')) b = 1.0;
			// the hand keeps its skin colour and only darkens with the light
			const mats = Array.isArray(this.heldMesh.material) ? this.heldMesh.material : [this.heldMesh.material];
			for (const m of mats) {
				if (!m || !m.color) continue;
				const base = m.userData.base;
				if (base) m.color.copy(base).multiplyScalar((m.userData.k || 1) * b);
				else m.color.setScalar(b);
			}
		}
	}

	/* ================================================================ loop */
	loop(t) {
		requestAnimationFrame((tt) => this.loop(tt));
		const dt = Math.min(0.05, (t - this.last) / 1000);
		this.last = t;
		try {
			this._loop(dt);
		} catch (e) {
			if (!this._loopErr) { this._loopErr = 0; }
			this._loopErr++;
			console.error('[loop]', e);
			if (this._loopErr < 3) window.__errors && window.__errors.push('loop: ' + String(e));
		}
	}

	_loop(dt) {
		this._fpsAcc += dt; this._fpsN++;
		if (this._fpsAcc > 0.5) { this.fps = Math.round(this._fpsN / this._fpsAcc); this._fpsAcc = 0; this._fpsN = 0; }

		if (this.state === 'title' || this.state === 'paused') {
			this.renderFrame(dt);
			return;
		}		if (this.state === 'loading') return;

		const p = this.player;
		const w = this.world;

		// gather input
		this.input.fwd = !!this.keys.KeyW || !!this.keys.ArrowUp;
		this.input.back = !!this.keys.KeyS || !!this.keys.ArrowDown;
		this.input.left = !!this.keys.KeyA || !!this.keys.ArrowLeft;
		this.input.right = !!this.keys.KeyD || !!this.keys.ArrowRight;
		this.input.space = !!this.keys.Space;
		this.input.sneak = !!this.keys.ShiftLeft || !!this.keys.ShiftRight;
		if (!this.input.fwd) this.sprintLatch = false;
		this.input.sprint = !!this.keys.KeyR || !!this.sprintLatch;
		this.input.jumpQueued = this._jumpQueued > 0;
		if (this._jumpQueued > 0) this._jumpQueued -= dt;

		// advance the day/night clock (the sun actually moves now)
		const prevTime = w.time;
		w.time = (w.time + dt / DAY_LENGTH) % 1;
		if (w.time < prevTime) {
			w.day = (w.day || 1) + 1;
			UI.toast(`Day ${w.day}`);
		}
		// the first sunset is when a new player needs a pointer (once per sitting is enough)
		if (prevTime < 0.46 && w.time >= 0.46 && !this._sunsetTold && p.gameMode === 'survival') {
			this._sunsetTold = true;
			UI.toast('The sun is setting. Monsters come out in the dark: place torches, or sleep in a bed to skip the night.');
		}

		// physics runs only when the chunks under the player exist -
		// otherwise you'd fall through ungenerated terrain
		if (w.readyAround(p.pos.x, p.pos.z)) {
			if (!UI.open && !p.dead) {
				p.update(dt, this.input);
			} else if (p.dead) {
				this.onPlayerDied();
			}
		} else {
			p.body.vel.x = 0; p.body.vel.y = Math.max(0, p.body.vel.y); p.body.vel.z = 0;
		}
		// absolute safety: never let the player sink below the world
		if (p.pos.y < -10) {
			p.pos.y = 60;
			p.body.vel.y = 0;
			const gy = this.findGround(Math.floor(p.pos.x), Math.floor(p.pos.z), 70);
			p.pos.y = gy + 0.01;
		}
		this.input.spaceTapped = false;

		// world streaming & ticking
		w.update(p.pos, false);
		w.tick(dt, p);
		this.daynight.update(dt, w, p.pos);

		const ctx = { player: p, dayNight: this.daynight, effects: this.effects, mobs: this.mobs, drops: this.drops, projectiles: this.projectiles };
		this.mobs.update(dt, ctx);
		this.drops.update(dt, p);
		this.projectiles.update(dt, p, this.mobs, this.drops, this.effects);
		this.effects.update(dt);
		this.updateMining(dt);
		this.updateEating(dt);
		if (this.attackCd > 0) this.attackCd -= dt;
		if (this.placeCd > 0) this.placeCd -= dt;
		// holding the right button keeps placing blocks (as in Minecraft); using items,
		// containers and mobs stays one click per press
		if (this.mouse.rmb && !UI.open && !p.dead && this.placeCd <= 0 && this.bowCharge < 0 && this.eatT <= 0) {
			const held = p.heldStack(), def = held ? item(held.id) : null;
			if (def && def.place) {
				const hit = this.rayBlock(false);
				if (hit) { this.placeBlock(hit, held, def); this.placeCd = 0.24; }
			}
		}
		// without the mouse captured the view cannot turn: say so, instead of letting
		// clicks into the world go missing
		UI.setClickHint(!navigator.webdriver && this.state === 'playing' && !UI.open && !p.dead && document.pointerLockElement !== this.canvas);

		// fishing
		if (this.fishing.active) {
			const eye = p.eye();
			const dir = p.lookDir();
			const hit = w.raycast(eye.x, eye.y, eye.z, dir.x, dir.y, dir.z, 24, { fluids: true });
			const hasWater = hit && B.list[hit.id].fluid;
			this.fishing.update(dt, this.scene, w, p, this.drops, this.effects, hit ? { x: hit.x + 0.5, y: hit.y + 0.9, z: hit.z + 0.5 } : null, hasWater);
		}

		// selection box
		const selHit = this.rayBlock(false);
		if (selHit && !UI.open && !p.dead) {
			this.selBox.visible = true;
			this.selBox.position.set(selHit.x + 0.5, selHit.y + 0.5, selHit.z + 0.5);
		} else this.selBox.visible = false;

		// water fog / overlay follows the camera: in third-person and bird's-eye views
		// the player can be submerged while the camera is dry (or the other way round)
		let under = p.body.headInWater;
		if (this.cameraMode !== 0) {
			const cp = this.camera.position;
			under = w.isWater(cp.x, cp.y, cp.z);
		}
		// ... and so does the lava fog
		let inLava = p.body.headInLava;
		if (this.cameraMode !== 0) inLava = w.getBlock(Math.floor(this.camera.position.x), Math.floor(this.camera.position.y), Math.floor(this.camera.position.z)) === blkId('lava');
		UI.setUnderwater(under && !inLava);
		UI.setInLava(inLava);
		const u = Mesher.uniforms();
		if (inLava) {
			u.uFogNear.value = 0; u.uFogFar.value = 3;
			u.uFogColor.value.setRGB(0.75, 0.22, 0.02);
		} else if (under) {
			u.uFogNear.value = 1; u.uFogFar.value = 14;
			u.uFogColor.value.setRGB(0.1, 0.25, 0.5);
		} else {
			const R = UI.settings.renderDist * 16;
			u.uFogNear.value = R * 0.55; u.uFogFar.value = R * 1.0;
			u.uFogColor.value.copy(this.daynight.u.uFogColor.value);
		}
		this.scene.fog.color.copy(u.uFogColor.value);
		this.scene.fog.near = u.uFogNear.value;
		this.scene.fog.far = u.uFogFar.value;

		// held torch / lantern lights the area around you (shader point light)
		const heldNow = p.heldStack();
		if (heldNow && (heldNow.id === 'torch' || heldNow.id === 'lantern')) {
			const e = p.eye();
			u.uLightPos.value.set(e.x, e.y + 0.1, e.z);
			u.uLightLevel.value = heldNow.id === 'torch' ? 0.85 : 1.0;
		} else {
			u.uLightLevel.value = 0;
		}

		// damage feedback
		if (p.hp < this.lastHp) { UI.flashDamage(); this.shakeT = 0.3; }
		this.lastHp = p.hp;

		this.updateCamera(dt);
		this.updateHeldView(dt);

		// HUD updates
		if (p.changed || this._lastStatsChanged) {
			UI.updateHUD(p);
			p.changed = false;
			this._lastStatsChanged = false;
		}
		UI.tick(dt);
		// on fire: flames lick up from the bottom of the view and sparks drift past the camera
		UI.setOnFire(p.fireT > 0 && !inLava);
		if (p.fireT > 0 && Math.random() < dt * 14) {
			const e = p.eye(), a = Math.random() * Math.PI * 2;
			this.effects.burst(e.x + Math.cos(a) * 0.7, e.y - 0.9 + Math.random() * 0.5, e.z + Math.sin(a) * 0.7, Math.random() < 0.5 ? [255, 170, 50] : [255, 110, 20], 1, 0.4, 1.6, { g: -2, life: 0.7 });
		}

		// discovering a structure or a village for the first time
		this._discTimer = (this._discTimer || 0) - dt;
		if (this._discTimer <= 0) {
			this._discTimer = 0.5;
			let found = null;
			if (this.playTime > 4) {
				for (const v of w.gen.villagesNear(p.pos.x, p.pos.z, 34)) if (!v.found) { v.found = true; found = 'a village'; Advancements.flag(this, 'found:village'); break; }
				for (const st of Structures.discoverNear(w.gen, p.pos.x, p.pos.y, p.pos.z)) { st.found = true; Advancements.flag(this, 'found:' + st.type); found = found || STRUCTURE_INFO[st.type].title; }
			}
			if (found) { UI.toast('You discover ' + found + '.'); Sfx.play('levelup', 0.5); }
		}
		// goals that depend on what you hold, the death marker, the goal hint, cobwebs
		Advancements.checkInventory(this);
		Nav.tick(this);
		UI.updateGoal(this);
		if (p.body.inWeb) Advancements.flag(this, 'webbed');
		this._compassT = (this._compassT || 0) - dt;
		if (this._compassT <= 0) { this._compassT = 0.1; UI.updateCompass(this); }
		this.updateEndPortal();

		// day & clock HUD + minimap
		const dayText = `Day ${w.day || 1} · ${this.daynight.clockText()}`;
		if (dayText !== this._dayText) { this._dayText = dayText; UI.setDayHud(dayText); }
		this._mapTimer = (this._mapTimer || 0) - dt;
		if (this._mapTimer <= 0) { this._mapTimer = 0.4; UI.updateMinimap(this); }
		if (this.debugOn) this.updateDebug();

		// signs + furnace UI refresh
		this._signTimer = (this._signTimer || 0) - dt;
		if (this._signTimer <= 0) { this._signTimer = 1; this.refreshSigns(); }
		UI.updateFurnace();

		// ambient flame & smoke particles from torches, campfires, lit furnaces
		this._emitTimer = (this._emitTimer || 0) - dt;
		if (this._emitTimer <= 0) {
			this._emitTimer = 0.22;
			let spawned = 0;
			for (const [, c] of w.chunks) {
				if (!c.emitters || c.emitters.length === 0 || !c.meshed) continue;
				const dx = c.cx * 16 + 8 - p.pos.x, dz = c.cz * 16 + 8 - p.pos.z;
				if (dx * dx + dz * dz > 1000) continue;   // within ~32 blocks
				for (const [ex, ey, ez, kind] of c.emitters) {
					if (spawned > 14) break;
					if (kind === 'lava') {
						// lava is everywhere down deep: only the odd ember, so it does not snow sparks
						if (Math.random() < 0.06) { this.effects.burst(ex + 0.5, ey + 0.95, ez + 0.5, [255, 150, 30], 1, 0.6, 2.2, { g: 5, life: 0.8 }); spawned++; }
					} else if (Math.random() < 0.3) {
						if (kind === 'flame') {
							this.effects.burst(ex + 0.5, ey + 0.78, ez + 0.5, [255, 170, 60], 1, 0.18, 1.1, { g: -1, life: 0.55 });
						} else {
							this.effects.burst(ex + 0.5, ey + 1.0, ez + 0.5, [80, 80, 85], 1, 0.25, 1.0, { g: -1.6, life: 1.8 });
						}
						spawned++;
					}
				}
			}
		}

		// ---- weather: rain / snow visuals, lightning, thunder, rain sound ----
		const weather = w.weather;
		const coldBiome = ['snowy', 'mountains'].includes(w.gen.biomeAt(Math.floor(p.pos.x), Math.floor(p.pos.z)));
		this.rain.update(dt, p.pos, weather.intensity, coldBiome);
		if (weather.type === 'storm' && weather.intensity > 0.4) {
			if (Math.random() < dt / 7) {
				this.daynight.flash = 1.0;
				const delay = 400 + Math.random() * 1800;
				setTimeout(() => Sfx.play('thunder', 1), delay);
			}
		}
		this._rainSfx = (this._rainSfx || 0) - dt;
		if (this._rainSfx <= 0 && weather.intensity > 0.25) {
			this._rainSfx = 0.9;
			const sky = w.getSky(Math.floor(p.pos.x), Math.floor(p.pos.y + 2), Math.floor(p.pos.z));
			Sfx.play('rain', 0.35 * weather.intensity * (sky >= 12 ? 1 : 0.35));
		}

		// ---- fireflies at night in forest / plains ----
		if (this.daynight.dayFactor < 0.22 && Math.random() < dt * 1.5) {
			const biome = w.gen.biomeAt(Math.floor(p.pos.x), Math.floor(p.pos.z));
			if (biome === 'forest' || biome === 'plains') {
				const a = Math.random() * Math.PI * 2;
				const d = 5 + Math.random() * 10;
				const fx = p.pos.x + Math.cos(a) * d, fz = p.pos.z + Math.sin(a) * d;
				const fy = w.gen.heightAt(Math.floor(fx), Math.floor(fz)) + 1.5 + Math.random() * 2;
				this.effects.burst(fx, fy, fz, [200, 255, 130], 1, 0.2, 0.25, { g: 0, life: 3.5 });
			}
		}

		// autosave
		this.playTime += dt;
		this.saveTimer += dt;
		if (this.saveTimer > 20 && w.saveDirty) {
			this.saveTimer = 0;
			this.saveNow();
		}

		this.renderFrame(dt);
	}

	onPlayerDied() {
		if (this._deathHandled) return;
		this._deathHandled = true;
		// scatter inventory and armour
		const p = this.player;
		let dropped = 0;
		for (let i = 0; i < p.inv.slots.length; i++) {
			const s = p.inv.get(i);
			if (s) {
				this.drops.spawn(p.pos.x, p.pos.y + 0.8, p.pos.z, s, { pickupDelay: 2 });
				p.inv.set(i, null);
				dropped++;
			}
		}
		for (let i = 0; i < 4; i++) {
			const s = p.armor.get(i);
			if (s) {
				this.drops.spawn(p.pos.x, p.pos.y + 0.8, p.pos.z, s, { pickupDelay: 2 });
				p.armor.set(i, null);
				dropped++;
			}
		}
		// a marker on the compass and minimap leads back to the dropped inventory
		const info = document.getElementById('deathInfo');
		if (dropped > 0) {
			const at = { x: Math.floor(p.pos.x) + 0.5, y: Math.floor(p.pos.y), z: Math.floor(p.pos.z) + 0.5 };
			p.deathPoint = at;
			if (info) info.textContent = `Your items were dropped at ${Math.floor(at.x)}, ${Math.floor(at.y)}, ${Math.floor(at.z)} - a ✖ on the compass and the minimap marks the spot.`;
		} else if (info) info.textContent = 'Your pockets were empty - nothing was lost.';
		Advancements.flag(this, 'died');
		UI.show('death');
		if (document.pointerLockElement) { this._suppressPause = true; document.exitPointerLock(); setTimeout(() => this._suppressPause = false, 100); }
	}

	renderFrame(dt) {
		this.renderer.render(this.scene, this.camera);
	}

	updateDebug() {
		this.debugTimer -= 1 / 60;
		if (this.debugTimer > 0) return;
		this.debugTimer = 0.25;
		const p = this.player || { pos: { x: 0, y: 0, z: 0 } };
		const w = this.world;
		const bx = Math.floor(p.pos.x), by = Math.floor(p.pos.y), bz = Math.floor(p.pos.z);
		const biome = w ? w.gen.biomeAt(bx, bz) : '-';
		const sky = w ? w.getSky(bx, by + 1, bz) : 0;
		const bl = w ? w.getBlockLight(bx, by + 1, bz) : 0;
		let meshed = 0;
		if (w) for (const [, c] of w.chunks) if (c.meshed) meshed++;
		UI.debugText(
			`WebSurvival | ${this.fps} fps<br>` +
			`XYZ ${p.pos.x.toFixed(1)} / ${p.pos.y.toFixed(1)} / ${p.pos.z.toFixed(1)}<br>` +
			`chunk ${bx >> 4}, ${bz >> 4} | biome ${biome} | day ${w.day || 1}<br>` +
			`light sky ${sky} block ${bl} | time ${this.daynight ? this.daynight.clockText() : '-'}${this.daynight && this.daynight.isNight() ? ' (night)' : ''}<br>` +
			`chunks ${meshed} | mobs ${this.mobs ? this.mobs.mobs.length : 0} | drops ${this.drops ? this.drops.drops.length : 0}<br>` +
			`mode ${this.player ? this.player.gameMode : '-'} | camera ${this.cameraMode === 0 ? 'first person' : this.cameraMode === 1 ? "bird's eye" : 'third person'}<br>` +
			this.debugStructures()
		);
	}

	/** F3: the closest structure and how far away it is. */
	debugStructures() {
		if (!this.world || !this.player) return '';
		const p = this.player.pos;
		let best = null, bestD = Infinity;
		for (const st of this.world.gen.structuresNear(p.x, p.z, 600)) {
			const d = Math.hypot(st.cx - p.x, st.cz - p.z);
			if (d < bestD) { bestD = d; best = st; }
		}
		if (!best) return 'no structure within 600 blocks';
		const compass = ['S', 'E', 'N', 'W'][Math.round(((Math.atan2(best.cx - p.x, best.cz - p.z) + Math.PI * 2) % (Math.PI * 2)) / (Math.PI / 2)) % 4];
		return `nearest: ${STRUCTURE_INFO[best.type].title.replace(/^(a|an) /, '')} ${Math.round(bestD)} blocks ${compass} (${best.type === 'stronghold' || best.type === 'mineshaft' ? 'y ' + best.y : 'surface'})`;
	}

	onScreenChanged(name) {
		// release pointer lock while a screen is open...
		if (name && document.pointerLockElement) {
			this._suppressPause = true;
			document.exitPointerLock();
			setTimeout(() => this._suppressPause = false, 100);
		} else if (!name) {
			// ...and take it straight back when the screen closes (closing happens inside
			// a key press or click, which is the gesture the browser insists on). Should
			// the browser still refuse, the hint asks for a click.
			this._suppressPause = true;
			if (this.state === 'playing' && this.player && !this.player.dead) this.lockPointer();
			setTimeout(() => this._suppressPause = false, 150);
		}
	}
}

/* ------------------------------------------------------------------ boot */
window.addEventListener('load', () => {
	window.game = new Game();
	UI.show('title');
	UI.refreshWorlds();
	// expose internals for debugging / testing (execute_script can't see lexical globals)
	Object.assign(window, { B, I, RECIPES, UI, World, WorldGen, Player, Inv, Mesher, Sfx, Game, MOB_DEFS, Mob, MobManager, DropManager, Effects, DayNight, Projectiles, SaveDB, blk, blkId, item, blockDrops, matchRecipe, getSmeltResult, serializeWorld, deserializeWorld, CHUNK, WORLD_H, SEA, SOLID, OPAQUE, RNG, hash3i, noise2, fbm2, VILLAGER_TRADES, VILLAGER_TITLES, TileIndex, atlasCanvas, tileUV, tileUVByName, Structures, STRUCTURE_INFO, LOOT, DEEPSLATE_TOP, LAVA_LEVEL, STRONGHOLD_REGION, SURFACE_REGION, MINESHAFT_REGION, ckey, Advancements, ADVANCEMENTS, DIFFICULTY, difficultyOf, Nav, recipeNeeds, recipeFits, fillRecipeGrid, consumeIngredients, bearingOf, ckeyX, ckeyZ });
});
window.addEventListener('beforeunload', () => {
	if (window.game && window.game.world) window.game.saveNow();
});
