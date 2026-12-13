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
		// The player wears what everything else that walks wears: a painted skin (see the skin kit in
		// mobs.js) - brown hair parted on one side, blue eyes with a glint in them, a teal shirt with
		// its collar and folds, a belt, navy trousers with creases, shoes with laces - every face
		// shaded by its direction and into the round.
		const SKINC = 0xdcae82, HAIR = 0x3a2820, SHIRT = 0x0f9d9a, PANTS = 0x3a4288, SHOE = 0x26262c;
		const hairPx = (F, s, x, y, k = 1) => F.px(x, y, tone(HAIR, k * (0.84 + hash01(x, y, s) * 0.3)));
		const hairRows = (F, s, n) => { for (let y = 0; y < n; y++) for (let x = 0; x < F.W; x++) hairPx(F, s, x, y); };
		const fold = (F, x, y, len, k) => { for (let i = 0; i < len; i++) F.shade(x + (i >> 1), y + i, k); };
		const shirt = (F, s) => { for (let y = 0; y < F.H; y++) for (let x = 0; x < F.W; x++) F.px(x, y, tone(SHIRT, 0.95 + hash01(x, y, s) * 0.09)); };
		// the sleeve of the short shirt comes halfway down the arm, turned up once
		const sleeve = (F, s) => {
			for (let y = 0; y < 7; y++) for (let x = 0; x < F.W; x++) F.px(x, y, tone(SHIRT, 0.95 + hash01(x, y, s) * 0.09));
			for (let x = 0; x < F.W; x++) { F.px(x, 7, tone(SHIRT, 1.16)); F.px(x, 8, tone(SHIRT, 0.8)); }
		};
		const shoe = SOCK(SHOE, 3);
		// the head stands on its neck, and turns from there
		const head = mkMesh(g, [{ w: 0.5, h: 0.5, d: 0.5, skin: hide('player-head', SKINC, { cell: 6, dark: 0.96, light: 1.03, jitter: 0.015, detail: {
			front: (F, s) => {
				// hair parted on the left: a sweep over the brow, a short sideburn on each temple
				for (let x = 0; x < F.W; x++) { const n = x < 8 ? 3 : 2; for (let y = 0; y < n; y++) hairPx(F, s, x, y); }
				F.px(0, 3, HAIR); F.px(0, 4, HAIR); F.px(F.W - 1, 3, HAIR);
				F.rect(2, 3, 3, 1, 0x2c1c14); F.rect(7, 3, 3, 1, 0x2c1c14);                       // brows
				eyes(F, 4, 4, 0x3a78b8, { dark: 0x0c1420 });
				F.rect(5, 6, 2, 1, tone(SKINC, 0.95)); F.rect(5, 7, 2, 1, tone(SKINC, 0.86));       // the nose
				mouth(F, 9, 4, 7, 0x8a4a40);
				F.px(3, 8, tone(SKINC, 0.82)); F.px(8, 8, tone(SKINC, 0.82));                     // the corners of a smile
				F.px(1, 7, tone(SKINC, 1.06)); F.px(F.W - 2, 7, tone(SKINC, 1.06));
			},
			back: (F, s) => { hairRows(F, s, 7); F.rect(0, 5, 3, 2, SKINC); F.rect(F.W - 3, 5, 3, 2, SKINC); },   // short over the nape
			left: (F, s) => { hairRows(F, s, 4); F.rect(0, 4, 1, 3, HAIR); },                     // the sideburns are at the front edges
			right: (F, s) => { hairRows(F, s, 4); F.rect(F.W - 1, 4, 1, 3, HAIR); },
			top: (F, s) => { hairRows(F, s, F.H); F.vline(8, 0, F.H - 1, tone(HAIR, 1.3)); for (let y = 1; y < F.H; y += 2) fold(F, 2, y, 3, 1.14); },
			bottom: (F) => F.fill(tone(SKINC, 0.8)),
		} }), y: 0.25 }], 0, 1.5, 0);
		const body = mkPart(g, 0.5, 0.74, 0.28, hide('player-body', SHIRT, { cell: 5, dark: 0.95, light: 1.04, jitter: 0.02, detail: {
			front: (F) => {
				F.rect(5, 0, 2, 1, SKINC); F.px(4, 1, SKINC); F.px(7, 1, SKINC);                   // the neck in an open collar
				F.hline(1, 2, 4, tone(SHIRT, 0.78)); F.hline(1, 7, 9, tone(SHIRT, 0.78)); F.hline(2, 0, 3, tone(SHIRT, 0.86)); F.hline(2, 8, 11, tone(SHIRT, 0.86));
				fold(F, 3, 5, 4, 1.1); fold(F, 8, 6, 4, 1.1); fold(F, 5, 9, 4, 0.92); fold(F, 1, 10, 4, 0.92);   // folds in the cloth
				F.rect(0, F.H - 3, F.W, 3, 0x3a2a20); F.rect(5, F.H - 3, 2, 2, 0xc8c8d0);         // the belt and its buckle
			},
			back: (F) => { F.hline(2, 0, F.W - 1, tone(SHIRT, 0.86)); fold(F, 3, 5, 5, 1.08); fold(F, 8, 8, 4, 0.92); F.rect(0, F.H - 3, F.W, 3, 0x3a2a20); },
			left: (F) => { fold(F, 2, 5, 4, 1.06); F.rect(0, F.H - 3, F.W, 3, 0x34261c); },
			right: (F) => { fold(F, 2, 7, 4, 0.94); F.rect(0, F.H - 3, F.W, 3, 0x34261c); },
			bottom: (F) => F.fill(tone(PANTS, 0.8)),
		} }), 0, 1.11, 0);
		const armSkin = hide('player-arm', SKINC, { cell: 4, dark: 0.95, light: 1.04, jitter: 0.02, detail: {
			front: (F, s) => { sleeve(F, s); for (let x = 1; x < F.W - 1; x += 2) F.px(x, F.H - 3, tone(SKINC, 0.86)); },   // knuckles
			back: sleeve, left: sleeve, right: sleeve,
			top: (F, s) => { for (let y = 0; y < F.H; y++) for (let x = 0; x < F.W; x++) F.px(x, y, tone(SHIRT, 0.88 + hash01(x, y, s) * 0.14)); },
			bottom: (F) => F.fill(tone(SKINC, 0.84)),                                                // the palm
		} });
		const legSkin = hide('player-leg', PANTS, { cell: 4, dark: 0.94, light: 1.05, jitter: 0.02, detail: {
			front: (F) => { F.vline(Math.round(F.W / 2), 0, F.H - 6, tone(PANTS, 1.08)); F.rect(0, F.H - 5, F.W, 2, tone(PANTS, 0.84)); shoe.front(F); F.px(2, F.H - 2, 0xd8d8d8); F.px(F.W - 3, F.H - 2, 0xd8d8d8); },   // a crease, the cuff, laces
			back: (F) => { F.rect(0, F.H - 5, F.W, 2, tone(PANTS, 0.84)); shoe.back(F); },
			left: (F) => { shoe.left(F); F.vline(1, 0, F.H - 6, tone(PANTS, 1.06)); },
			right: (F) => { shoe.right(F); F.vline(F.W - 2, 0, F.H - 6, tone(PANTS, 1.06)); },
			bottom: (F) => F.fill(0x141418),
		} });
		const legs = [], arms = [];
		for (const x of [-0.13, 0.13]) legs.push(mkMesh(g, [{ w: 0.24, h: 0.78, d: 0.24, skin: legSkin, y: -0.39 }], x, 0.78, 0));
		for (const x of [-0.35, 0.35]) arms.push(mkMesh(g, [{ w: 0.2, h: 0.72, d: 0.2, skin: armSkin, y: -0.36 }], x, 1.44, 0));
		// the first-person hand wears the same shirt and skin
		const bare = hide('player-forearm', SKINC, { cell: 4, dark: 0.95, light: 1.04, jitter: 0.02, detail: {
			front: (F, s) => { for (let x = 1; x < F.W - 1; x += 2) F.px(x, 3, tone(SKINC, 0.9)); },     // the veins and sinews of the back of a hand
			bottom: (F) => F.fill(tone(SKINC, 0.86)),
		} });
		this.playerSkins = { sleeve: hide('player-sleeve', SHIRT, { cell: 4, dark: 0.94, light: 1.05, jitter: 0.02, detail: {
			front: (F, s) => { shirt(F, s); F.hline(F.H - 2, 0, F.W - 1, tone(SHIRT, 1.14)); F.hline(F.H - 1, 0, F.W - 1, tone(SHIRT, 0.78)); fold(F, 1, 3, 3, 1.08); },
			back: shirt, left: shirt, right: shirt,
			top: (F, s) => { for (let y = 0; y < F.H; y++) for (let x = 0; x < F.W; x++) F.px(x, y, tone(SHIRT, 0.84 + hash01(x, y, s) * 0.14)); },
		} }), bare };
		this.playerModel = g;
		this.playerModel.rotation.order = 'YXZ';                  // it leans forward about its own sideways axis, whichever way it faces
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
				// the stride follows the distance walked and eases in and out with the speed: legs and
				// arms swing against each other, arms a little out from the body
				const hSpeed = Math.hypot(b.vel.x, b.vel.z), t = performance.now() / 1000;
				this._pmPhase = (this._pmPhase || 0) + dt * hSpeed * 6.4;
				this._pmStride = (this._pmStride || 0) + (Math.min(1, hSpeed / 3.2) - (this._pmStride || 0)) * Math.min(1, dt * 8);
				const swing = Math.sin(this._pmPhase) * 0.8 * this._pmStride;
				const air = !b.onGround && !p.flying, swim = b.inWater, sneak = this.input.sneak && !p.flying && !air;
				const { legs, arms, head } = this.playerModelParts;
				for (let i = 0; i < 2; i++) {
					const s = i === 0 ? swing : -swing, kick = swim ? Math.sin(t * 7 + i * 3.1) * 0.5 : 0;
					legs[i].rotation.x = s + (air ? 0.22 : 0) + (swim ? 0.3 + kick : 0);
					arms[i].rotation.x = -s * 0.85 + (sneak ? 0.4 : 0) - (air ? 0.55 : 0) - (swim ? 1.1 - kick : 0);
					arms[i].rotation.z = (i === 0 ? -1 : 1) * (0.045 + Math.sin(t * 1.5) * 0.012 + (air ? 0.3 : 0) + (swim ? 0.25 : 0) + (sneak ? 0.14 : 0));
				}
				// the head follows the view; sneaking, sprinting or swimming leans the figure forward
				head.rotation.x = -p.pitch;
				this.playerModel.rotation.x = (sneak ? -0.32 : 0) + (p.sprinting ? -0.1 : 0) + (swim ? -0.55 : 0);
				this.playerModel.position.y += (sneak ? -0.2 : 0) + Math.abs(Math.sin(this._pmPhase)) * 0.03 * this._pmStride;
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
		const p = this.player;
		const stack = p.heldStack();
		const id = stack ? stack.id : null;
		// The hand is a small rig hanging from the camera. Its root is the fist; an arm runs back from
		// the fist to a shoulder below the bottom right corner of the view; whatever is held hangs on
		// to the fist. The whole rig is drawn over the world (no depth test, after everything else)
		// and takes the light of the place it is in.
		if (!this.handRoot) {
			const root = this.handRoot = new THREE.Group(), S = this.playerSkins;
			this.heldGroup.add(root);
			// the arm: a teal sleeve, then the bare forearm. The fist is a part of its own, drawn after
			// whatever is held, so that it closes over the handle
			root.add(this.handArm = mkMesh(root, [{ w: 0.112, h: 0.27, d: 0.112, skin: S.sleeve, y: -0.135 }, { w: 0.092, h: 0.10, d: 0.092, skin: S.bare, y: -0.32 }], 0, 0.37, 0, true));
			root.add(this.handFist = mkMesh(root, [{ w: 0.118, h: 0.105, d: 0.108, skin: S.bare, y: -0.006 }, { w: 0.04, h: 0.052, d: 0.048, skin: S.bare, x: -0.038, y: 0.044, z: 0.042 }], 0, 0, 0));
			root.add(this.handItem = new THREE.Group());
			for (const m of [this.handArm, this.handFist]) { setTint(m.material, 0xffffff); m.material.depthTest = false; }
			this.handArm.renderOrder = 10;
			this.handFist.renderOrder = 12;
			// where the hand rests and which way the arm runs, in the camera's frame: the fist sits in
			// the lower right corner, the sleeve leaves the frame behind it
			const R = this.handRest = { at: new THREE.Vector3(0.41, -0.39, -0.70), dir: new THREE.Vector3(0.52, -0.56, 0.58).normalize(), size: 0.86 };
			root.scale.setScalar(R.size);
			root.position.copy(R.at);
			root.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), R.dir);
			this.handRestQuat = root.quaternion.clone();
			root.updateMatrix();
			this.handRestMatrix = root.matrix.clone();
			this.handScratch = { q: new THREE.Quaternion(), e: new THREE.Euler(), m: new THREE.Matrix4() };
			this._heldGeo = new Map();
		}
		const root = this.handRoot, R = this.handRest;
		if (id !== this.lastHeld) {
			this.lastHeld = id;
			this.equipT = 0;                      // the new item rises into the view
			const holder = this.handItem;
			holder.clear();
			const mats = this.handMats = [this.handArm.material, this.handFist.material];
			// a thing built in the camera's frame (where the hand rests) is hung on the fist where it stands
			const hang = (thing, order, glow) => {
				const K = this.handScratch;
				thing.updateMatrix();
				K.m.copy(this.handRestMatrix).invert().multiply(thing.matrix);
				K.m.decompose(thing.position, thing.quaternion, thing.scale);
				thing.traverse((o) => {
					if (!o.isMesh) return;
					o.renderOrder = order;
					o.material.depthTest = false;
					if (!o.material.userData.base) setTint(o.material, 0xffffff);
					if (glow) o.material.userData.glow = true;
					mats.push(o.material);
				});
				holder.add(thing);
			};
			if (id) {
				const def = item(id);
				const place = def && def.place && B.map[def.place];
				if (id === 'torch') {
					// a real torch: a stick the fist holds low, coal at its top, a flame that keeps its light
					const stick = new THREE.Group();
					mkMesh(stick, [{ w: 0.042, h: 0.26, d: 0.042, skin: hide('held-torch', 0x8a6234, { cell: 2, dark: 0.88, light: 1.06, detail: { front: (F) => F.rect(0, 0, F.W, 3, 0x2a2420), top: () => {}, bottom: (F) => F.fill(0x5a4024) } }), y: 0.13 }], 0, 0, 0);
					mkMesh(stick, [{ w: 0.055, h: 0.06, d: 0.055, skin: hide('held-torch-flame', 0xffc040, { form: 0, detail: { top: (F) => F.fill(0xfff0b0), bottom: () => {} } }), y: 0.29 }], 0, 0, 0);
					stick.position.set(R.at.x - 0.005, R.at.y - 0.06, R.at.z + 0.02);
					stick.rotation.set(-0.06, 0.3, 0.06);
					hang(stick, 11, false);
					const flame = stick.children[1];
					flame.material.userData.glow = true;          // it is a light of its own: the dark does not dim it
				} else if (place && ['cube', 'liquid', 'slab', 'chest', 'cactus'].includes(place.shape)) {
					// a block: a cube turned to show three faces, resting over the fist
					const mesh = Mesher.makeBlockMesh(blkId(def.place));
					if (mesh) {
						mesh.scale.setScalar(0.22);
						mesh.position.set(R.at.x - 0.02, R.at.y + 0.10, R.at.z - 0.05);
						mesh.rotation.set(0.1, Math.PI / 4 + 0.15, 0.04);
						hang(mesh, 11, false);
					}
				} else {
					// anything else: its icon, given depth - every pixel of the picture a tile, with walls
					// where it meets an empty one - so that a tool has a handle you can see the side of
					const cv = itemIconCanvas(id);
					let geo = cv && this._heldGeo.get(id);
					if (cv && geo === undefined) {
						const N = cv.width, M = cv.height, data = cv.getContext('2d').getImageData(0, 0, N, M).data;
						const on = (x, y) => x >= 0 && y >= 0 && x < N && y < M && data[(y * N + x) * 4 + 3] > 60;
						// what the picture holds, and the way it wants to be held. A tool or a weapon is drawn
						// along the diagonal with its handle at the lower left: turned round (every pixel moved
						// to its mirror place) the handle comes to the lower right, where the fist is, and
						// the head points up toward the middle of the view. Anything else stands as drawn,
						// held from below - a bow in the middle of its belly.
						let x0 = N, x1 = -1, y0 = M, y1 = -1, uMin = 1e9, uMax = -1e9, tMin = 1e9, tMax = -1e9;
						let gx = 0, gy = 0, gn = 0;
						for (let y = 0; y < M; y++) for (let x = 0; x < N; x++) {
							if (!on(x, y)) continue;
							x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
							uMin = Math.min(uMin, x + y); uMax = Math.max(uMax, x + y); tMin = Math.min(tMin, x - y); tMax = Math.max(tMax, x - y);
						}
						if (x1 < 0) this._heldGeo.set(id, geo = null);          // nothing drawn: nothing held up
						else {
							const weapon = /(sword|axe|pickaxe|shovel|hoe)$/.test(id);
							const turn = weapon && uMax - uMin <= 9 && tMax - tMin >= 14;
							for (let y = 0; y < M; y++) for (let x = 0; x < N; x++) {
								if (!on(x, y)) continue;
								const take = turn ? Math.hypot(x, M - y) < N * 0.45 : id === 'bow' ? y >= M * 0.3 && y <= M * 0.7 && !on(x - 1, y) : y >= y0 + (y1 - y0) * 0.62;
								if (take) { gx += (turn ? N - 1 - x : x) + 0.5; gy += y + 0.5; gn++; }
							}
							if (!gn) { for (let y = 0; y < M; y++) for (let x = 0; x < N; x++) if (on(x, y)) { gx += (turn ? N - 1 - x : x) + 0.5; gy += y + 0.5; gn++; } }
							// a bow is held by the middle of its belly, so that its limbs stand up and down
							// out of the fist; everything else is hung from the part the fist closes on
							const grip = id === 'bow' ? [N / 2, M / 2] : [gx / gn, gy / gn];
							const px = (x) => (turn ? N - 1 - x : x);
							const SIZE = (weapon ? 0.30 : id === 'bow' ? 0.38 : 0.24) / Math.max(x1 - x0 + 1, y1 - y0 + 1), T = SIZE * 0.9, e = 0.03;   // a pixel across and nearly that deep; inset so edges do not bleed
							const pos = [], uvs = [], col = [], idx = [];
							const vert = (X, Y, Z, u, v, l) => { pos.push(X, Y, Z); uvs.push(u, v); col.push(l, l, l); return pos.length / 3 - 1; };
							const quad = (a, b, c, d) => { idx.push(a, b, c, a, c, d); };
							for (let y = 0; y < M; y++) for (let x = 0; x < N; x++) {
								if (!on(x, y)) continue;
								const X0 = (px(x) - N / 2) * SIZE, X1 = X0 + SIZE, Y0 = (M / 2 - y - 1) * SIZE, Y1 = Y0 + SIZE;
								const u0 = (x + e) / N, u1 = (x + 1 - e) / N, v0 = 1 - (y + 1 - e) / M, v1 = 1 - (y + e) / M, um = (x + 0.5) / N, vm = 1 - (y + 0.5) / M;
								// the front of the tile (toward the camera) and its back
								let a = vert(X0, Y0, T, u0, v0, 1), b = vert(X1, Y0, T, u1, v0, 1), c = vert(X1, Y1, T, u1, v1, 1), d = vert(X0, Y1, T, u0, v1, 1);
								quad(a, b, c, d);
								a = vert(X1, Y0, 0, u1, v0, 0.84); b = vert(X0, Y0, 0, u0, v0, 0.84); c = vert(X0, Y1, 0, u0, v1, 0.84); d = vert(X1, Y1, 0, u1, v1, 0.84);
								quad(a, b, c, d);
								// walls where this pixel meets an empty one, lit by the way they face
								for (const w of [[1, 0, X1, Y0, X1, Y1, 0.8], [-1, 0, X0, Y1, X0, Y0, 0.8], [0, -1, X1, Y1, X0, Y1, 1.0], [0, 1, X0, Y0, X1, Y0, 0.6]]) {
									if (on(turn ? x - w[0] : x + w[0], y + w[1])) continue;
									const A = vert(w[2], w[3], T, um, vm, w[6]), B = vert(w[2], w[3], 0, um, vm, w[6]), C = vert(w[4], w[5], 0, um, vm, w[6]), D = vert(w[4], w[5], T, um, vm, w[6]);
									quad(A, B, C, D);
								}
							}
							geo = new THREE.BufferGeometry();
							geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
							geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
							geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
							geo.setIndex(idx);
							geo.userData.grip = [(grip[0] - N / 2) * SIZE, (M / 2 - grip[1]) * SIZE];
							geo.userData.turn = turn;
							this._heldGeo.set(id, geo);
						}
					}
					if (geo) {
						const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: itemIconTexture(id), vertexColors: true }));
						// the fist closes on the grip; the rest of the icon stands up from it
						mesh.rotation.set(0.07, geo.userData.turn ? 0.3 : id === 'bow' ? 0.12 : -0.16, id === 'bow' ? 0.4 : geo.userData.turn ? 0.16 : 0.1);   // turned to show the depth of it
						const v = new THREE.Vector3(-geo.userData.grip[0], -geo.userData.grip[1], 0).applyEuler(mesh.rotation);
						mesh.position.set(R.at.x + v.x, R.at.y + v.y + 0.01, R.at.z + v.z - 0.02);
						hang(mesh, 11, false);
					}
				}
			}
		}
		// --- the pose of the hand: a swing in an arc with a turn in it, a bob with each step and with
		// the breath, a little hang-back when the view swings round; it rises into view on a change
		if (this.swingT < 1) this.swingT += dt * 3.6;
		const s = Math.min(1, this.swingT), arc = Math.sin(s * Math.PI);
		this.equipT = Math.min(1, this.equipT + dt * 3.2);
		const eq = (1 - this.equipT) * (1 - this.equipT);
		const b = p.body, moving = Math.min(1, Math.hypot(b.vel.x, b.vel.z) / 4), t = performance.now() / 1000;
		let dyaw = p.yaw - (this._handYaw === undefined ? p.yaw : this._handYaw), dpitch = p.pitch - (this._handPitch === undefined ? p.pitch : this._handPitch);
		dyaw = ((dyaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
		this._handYaw = p.yaw; this._handPitch = p.pitch;
		const follow = Math.min(1, dt * 9);
		this._handLagX = (this._handLagX || 0) + (Math.max(-0.07, Math.min(0.07, -(dt > 1e-4 ? dyaw / dt : 0) * 0.016)) - (this._handLagX || 0)) * follow;
		this._handLagY = (this._handLagY || 0) + (Math.max(-0.05, Math.min(0.05, (dt > 1e-4 ? dpitch / dt : 0) * 0.01)) - (this._handLagY || 0)) * follow;
		let x = R.at.x - arc * (0.2 + 0.05 * s) + Math.sin(t * 0.9) * 0.004 - Math.sin(p.bob) * 0.012 * moving + this._handLagX;
		let y = R.at.y - arc * 0.13 - eq * 0.5 + Math.sin(t * 1.5) * 0.006 + Math.abs(Math.sin(p.bob)) * 0.02 * moving + this._handLagY;
		let z = R.at.z - arc * 0.1 * (1.3 - s);
		let rx = -arc * 0.85 - eq * 0.9, ry = arc * 0.55, rz = -arc * 0.35;
		// eating: the hand comes up to the mouth and nibbles; a bow: it draws back toward the eye
		if (this.eatT > 0) {
			const k = Math.min(1, this.eatT * 5), nib = Math.abs(Math.sin(this.eatT * 21));
			x += ((0.17 - x)) * k; y += ((-0.3 - y)) * k; z += ((-0.5 - z) * k) + nib * 0.07;
			rx += (0.5 - rx) * k * 0.6 + Math.sin(this.eatT * 21) * 0.2; rz += 0.6 * k;
		}
		if (this.bowCharge >= 0) {
			const k = Math.min(1, this.bowCharge);
			x -= k * 0.2; y += k * 0.06; z += k * 0.12; ry -= k * 0.45; rx += k * 0.15;
		}
		root.position.set(x, y, z);
		root.quaternion.setFromEuler(this.handScratch.e.set(rx, ry, rz)).multiply(this.handRestQuat);
		// held item brightness follows the world light around you
		{
			const e = p.eye();
			const bx = Math.floor(e.x), by = Math.max(0, Math.floor(e.y)), bz = Math.floor(e.z);
			const u = Mesher.uniforms();
			const sky = this.world.getSky(bx, by, bz) / 15 * u.uDay.value;
			const bl = this.world.getBlockLight(bx, by, bz) / 15;
			let light = Math.max(0.3, Math.max(sky, bl));
			if (id === 'torch' || id === 'lantern') light = 1.0;
			for (const m of this.handMats) {
				if (m.userData.glow) m.color.copy(m.userData.base);
				else m.color.copy(m.userData.base).multiplyScalar(light);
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
