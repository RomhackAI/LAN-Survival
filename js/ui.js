/* All DOM UI: HUD, inventory/crafting/furnace/chest/creative screens, menus. */
'use strict';

const UI = {
	game: null,
	cursor: null,          // stack held by the mouse
	open: null,             // current screen name
	craft: null,            // {grid: [], w}
	chestKey: null,
	furnaceKey: null,
	tableGrid: null,
	dirty: true,
	toastT: 0,
	_heartImgs: [], _hungerImgs: [], _armorImgs: [], _airImgs: [],
	_hotbarSlots: [],
	_settings: null,

	init(game) {
		this.game = game;
		const $ = (id) => document.getElementById(id);
		this.els = {
			hud: $('hud'), hotbar: $('hotbar'), hearts: $('hearts'), armorRow: $('armorRow'),
			hunger: $('hunger'), airRow: $('airRow'), toast: $('toast'), itemName: $('itemName'),
			debug: $('debug'), vignette: $('vignette'), waterOverlay: $('waterOverlay'),
			dayHud: $('dayHud'),
			title: $('titleScreen'), settings: $('settingsScreen'), pause: $('pauseScreen'),
			death: $('deathScreen'), inv: $('invScreen'), table: $('tableScreen'),
			furnace: $('furnaceScreen'), chest: $('chestScreen'), creative: $('creativeScreen'),
			trades: $('tradeScreen'),
			sign: $('signScreen'), loading: $('loadingScreen'), loadBar: $('loadBar'), loadText: $('loadText'),
			tooltip: $('tooltip'), cursorItem: $('cursorItem'), crosshair: $('crosshair'),
			sleepFade: $('sleepFade'), titleWorlds: $('titleWorlds'),
			adv: $('advScreen'), help: $('helpScreen'),
		};
		this._settings = this.loadSettings();
		this.buildHotbar();
		this.buildStats();
		this.bindTitle();
		this.bindPause();
		this.bindSettings();
		this.bindGlobal();
	},

	/* ================================================================ settings */
	loadSettings() {
		const def = { renderDist: 6, fov: 75, sens: 1.0, invertY: false, volume: 0.6, showFps: false, coords: true, compass: true, goalHints: true };
		try { return Object.assign(def, JSON.parse(localStorage.getItem('wsSettings') || '{}')); }
		catch (e) { return def; }
	},
	saveSettings() { localStorage.setItem('wsSettings', JSON.stringify(this._settings)); },
	get settings() { return this._settings; },

	/* ================================================================ HUD */
	buildHotbar() {
		const hb = this.els.hotbar;
		hb.innerHTML = '';
		this._hotbarSlots = [];
		for (let i = 0; i < 9; i++) {
			const el = document.createElement('div');
			el.className = 'slot hotslot';
			const img = document.createElement('img');
			img.draggable = false;
			const cnt = document.createElement('span');
			cnt.className = 'count';
			const dur = document.createElement('div');
			dur.className = 'durbar';
			const key = document.createElement('span');
			key.className = 'slotkey';
			key.textContent = String(i + 1);
			el.append(img, cnt, dur, key);
			hb.appendChild(el);
			this._hotbarSlots.push({ el, img, cnt, dur });
		}
	},

	buildStats() {
		const mkRow = (parent, n) => {
			const arr = [];
			for (let i = 0; i < n; i++) {
				const img = document.createElement('img');
				img.draggable = false;
				parent.appendChild(img);
				arr.push(img);
			}
			return arr;
		};
		this._heartImgs = mkRow(this.els.hearts, 10);
		this._hungerImgs = mkRow(this.els.hunger, 10);
		this._armorImgs = mkRow(this.els.armorRow, 10);
		this._airImgs = mkRow(this.els.airRow, 10);
	},

	updateHUD(player) {
		// hearts
		for (let i = 0; i < 10; i++) {
			const v = player.hp - i * 2;
			this._heartImgs[i].src = v >= 2 ? ICONS.heartFull : v >= 1 ? ICONS.heartHalf : ICONS.heartEmpty;
			this._heartImgs[i].className = player.hp <= 4 ? 'shake' : '';
		}
		// hunger
		for (let i = 0; i < 10; i++) {
			const v = player.hunger - i * 2;
			this._hungerImgs[9 - i].src = v >= 2 ? ICONS.foodFull : v >= 1 ? ICONS.foodHalf : ICONS.foodEmpty;
		}
		// armor
		const ap = player.armorPoints();
		for (let i = 0; i < 10; i++) {
			this._armorImgs[i].style.visibility = ap > i * 2 ? 'visible' : 'hidden';
		}
		// air
		const showAir = player.air < player.maxAir - 0.1;
		this.els.airRow.style.display = showAir ? 'flex' : 'none';
		if (showAir) for (let i = 0; i < 10; i++) {
			this._airImgs[9 - i].src = player.air >= i + 1 ? ICONS.bubble : ICONS.bubbleEmpty;
			this._airImgs[9 - i].style.visibility = player.air >= i + 1 ? 'visible' : 'hidden';
		}
		// hotbar
		for (let i = 0; i < 9; i++) {
			const s = player.inv.get(i);
			const hs = this._hotbarSlots[i];
			hs.el.classList.toggle('selected', i === player.selected);
			this.renderStackInto(hs.img, hs.cnt, hs.dur, s);
		}
	},

	renderStackInto(img, cnt, dur, s) {
		if (s) {
			img.src = itemIconURL(s.id) || '';
			img.style.display = 'block';
			cnt.textContent = s.count > 1 ? s.count : '';
			const def = item(s.id);
			if (def && def.maxDur && s.dur < def.maxDur) {
				dur.style.display = 'block';
				const f = s.dur / def.maxDur;
				dur.style.transform = 'scaleX(' + Math.max(0.05, f).toFixed(3) + ')';
				dur.style.background = f > 0.5 ? '#5ae05a' : f > 0.2 ? '#e0c04a' : '#e05050';
			} else dur.style.display = 'none';
		} else {
			img.style.display = 'none';
			cnt.textContent = '';
			dur.style.display = 'none';
		}
	},

	toast(msg) {
		this.els.toast.textContent = msg;
		this.els.toast.style.opacity = '1';
		this.toastT = Math.max(2.4, 1.2 + msg.length * 0.045);   // a long line gets the time to be read
	},
	itemNameToast(name) {
		this.els.itemName.textContent = name;
		this.els.itemName.style.opacity = '1';
		this._itemNameT = 1.6;
	},
	tick(dt) {
		if (this.toastT > 0) {
			this.toastT -= dt;
			if (this.toastT <= 0) this.els.toast.style.opacity = '0';
		}
		if (this._itemNameT > 0) {
			this._itemNameT -= dt;
			if (this._itemNameT <= 0) this.els.itemName.style.opacity = '0';
		}
	},

	showHUD(v) { this.els.hud.style.display = v ? 'block' : 'none'; },

	/* ================================================================ title */
	bindTitle() {
		const g = this.game;
		document.getElementById('btnNewWorld').onclick = () => {
			const name = (document.getElementById('worldName').value || 'New World').slice(0, 24);
			const seedStr = document.getElementById('worldSeed').value.trim();
			let seed = 0;
			if (seedStr) {
				if (/^-?\d+$/.test(seedStr)) seed = parseInt(seedStr) >>> 0;
				else { for (let i = 0; i < seedStr.length; i++) seed = (Math.imul(seed, 31) + seedStr.charCodeAt(i)) >>> 0; }
			} else seed = (Math.random() * 0xffffffff) >>> 0;
			const mode = document.getElementById('worldMode').value;
			const difficulty = document.getElementById('worldDifficulty').value;
			this.game.startWorld({ name, seed, mode, difficulty });
		}
		const diffSel = document.getElementById('worldDifficulty');
		const diffBlurbTitle = () => { document.getElementById('difficultyBlurb').textContent = DIFFICULTY[diffSel.value].blurb; };
		diffSel.onchange = diffBlurbTitle;
		diffBlurbTitle();
		document.getElementById('btnSettings').onclick = () => { this._settingsBack = 'title'; this.show('settings'); };
		document.getElementById('btnSettingsBack').onclick = () => this.backFromSettings();
		document.getElementById('btnControls').onclick = () => { this.buildHelpScreen('title'); this.show('help'); };
	},

	/** The settings screen opens from the title and from the pause menu: go back where you came from. */
	backFromSettings() {
		if (this._settingsBack === 'pause' && this.game.state === 'paused') this.show('pause');
		else this.show('title');
	},

	async refreshWorlds() {
		const list = await SaveDB.listWorlds();
		const box = this.els.titleWorlds;
		box.innerHTML = '';
		if (list.length === 0) {
			box.innerHTML = '<div class="dim">No saved worlds yet - create one below!</div>';
			return;
		}
		for (const w of list) {
			const row = document.createElement('div');
			row.className = 'worldRow';
			const info = document.createElement('div');
			info.className = 'worldInfo';
			const when = w.playedAt ? new Date(w.playedAt).toLocaleString() : '?';
			const pos = w.playerPos ? `${Math.floor(w.playerPos.x)}, ${Math.floor(w.playerPos.y)}, ${Math.floor(w.playerPos.z)}` : '?';
			info.innerHTML = `<b>${escapeHtml(w.name)}</b><span class="dim">${w.mode} · ${DIFFICULTY[w.difficulty || 'normal'].label} | seed ${w.seed} | ${when}<br>at ${pos}</span>`;
			const play = document.createElement('button');
			play.textContent = 'Play';
			play.onclick = async () => {
				const data = await SaveDB.loadWorld(w.name);
				if (data) this.game.startWorld({ name: w.name, seed: w.seed, mode: data.mode, save: data });
			};
			const del = document.createElement('button');
			del.textContent = '✕';
			del.className = 'danger';
			del.onclick = async () => { await SaveDB.deleteWorld(w.name); this.refreshWorlds(); };
			row.append(info, play, del);
			box.appendChild(row);
		}
	},

	/* ================================================================ pause */
	bindPause() {
		document.getElementById('btnResume').onclick = () => this.game.setPaused(false);
		document.getElementById('btnPauseSettings').onclick = () => { this._settingsBack = 'pause'; this.show('settings'); };
		document.getElementById('btnAdv').onclick = () => { this.buildAdvancementsScreen(); this.show('adv'); };
		document.getElementById('btnPauseHelp').onclick = () => { this.buildHelpScreen('pause'); this.show('help'); };
		document.getElementById('btnQuit').onclick = () => this.game.quitToTitle();
		document.getElementById('btnRespawn').onclick = () => this.game.respawnPlayer();
		document.getElementById('btnDeathTitle').onclick = () => this.game.quitToTitle();
	},

	bindSettings() {
		const s = this._settings;
		const bindRange = (id, key, fmt, cb) => {
			const el = document.getElementById(id);
			const out = document.getElementById(id + 'Val');
			el.value = s[key];
			out.textContent = fmt(s[key]);
			el.oninput = () => {
				s[key] = parseFloat(el.value);
				out.textContent = fmt(s[key]);
				this.saveSettings();
				if (cb) cb(s[key]);
			};
		};
		bindRange('setDist', 'renderDist', (v) => v + ' chunks', (v) => this.game.applySettings());
		bindRange('setFov', 'fov', (v) => v + '°', () => this.game.applySettings());
		bindRange('setSens', 'sens', (v) => v.toFixed(1) + 'x');
		bindRange('setVol', 'volume', (v) => Math.round(v * 100) + '%', (v) => Sfx.setVolume(v));
		const inv = document.getElementById('setInvert');
		inv.checked = s.invertY;
		inv.onchange = () => { s.invertY = inv.checked; this.saveSettings(); };
		const bindCheck = (id, key) => {
			const el = document.getElementById(id);
			el.checked = !!s[key];
			el.onchange = () => { s[key] = el.checked; this.saveSettings(); };
		};
		bindCheck('setCoords', 'coords');
		bindCheck('setCompass', 'compass');
		bindCheck('setGoal', 'goalHints');
		const diff = document.getElementById('setDifficulty');
		const blurb = document.getElementById('setDifficultyBlurb');
		diff.onchange = () => {
			const w = this.game.world;
			if (!w) return;
			w.difficulty = diff.value;                  // changeable at any time; saved with the world
			w.saveDirty = true;
			this.game.mobs.applyDifficulty();          // Peaceful clears the monsters at once
			blurb.textContent = DIFFICULTY[diff.value].blurb;
			if (this.game.player) this.game.player.changed = true;
		};
		// the select follows the current world each time the screen opens
		this._onShownSettings = () => {
			diff.value = (this.game.world && this.game.world.difficulty) || 'normal';
			blurb.textContent = DIFFICULTY[diff.value].blurb + (this.game.world ? ' - applies at once' : '');
		};
	},

	/* ================================================================ screens */
	show(name) {
		this.close();
		this.open = name;
		const map = { title: this.els.title, settings: this.els.settings, pause: this.els.pause, death: this.els.death, inv: this.els.inv, table: this.els.table, furnace: this.els.furnace, chest: this.els.chest, creative: this.els.creative, trades: this.els.trades, loading: this.els.loading, sign: this.els.sign, adv: this.els.adv, help: this.els.help };
		if (map[name]) map[name].classList.remove('hidden');
		if (name === 'settings' && this._onShownSettings) this._onShownSettings();
		this.game.onScreenChanged(name);
	},

	close() {
		if (this.open === 'inv' || this.open === 'table') this.returnCraftItems();
		if (this.cursor) {
			const left = this.game.player.inv.addStack(this.cursor);
			if (left > 0) this.game.dropStack(this.cursor);
			this.cursor = null;
			this.renderCursor();
		}
		for (const el of [this.els.title, this.els.settings, this.els.pause, this.els.death, this.els.inv, this.els.table, this.els.furnace, this.els.chest, this.els.creative, this.els.trades, this.els.sign, this.els.adv, this.els.help])
			el.classList.add('hidden');
		const wasOpen = this.open;
		this.open = null;
		this._hoverSlot = null;   // (_gather and _countRefresh stay: show() runs this right after a screen was built)
		this.hideTooltip();   // a slot that disappears under the mouse never gets its mouseleave
		// chestKey and furnaceKey are left alone: show() calls close() right after a screen was
		// built, and clearing them here once kept the furnace's flame and progress bar still
		// for good. They are only read while their own screen is open.
		if (wasOpen === 'trades') this._trader = null;
		if (wasOpen) this.game.onScreenChanged(null);
	},

	bindGlobal() {
		const self = this;
		document.addEventListener('mousedown', (e) => {
			self._btns = self._btns || {};
			self._btns[e.button] = true;
			// clicking outside the panel with an item on the cursor drops it (MC-style)
			if (self.open && self.cursor && !e.target.closest('.panel') && !e.target.closest('button') && !e.target.closest('input')) {
				const left = self.game.player.inv.addStack(self.cursor);
				if (left > 0) self.game.dropStack(self.cursor);
				self.cursor = null;
				self.drag = null;
				self.renderCursor();
				self.refreshOpen();
			}
		});
		document.addEventListener('mouseup', (e) => {
			if (self._btns) self._btns[e.button] = false;
			self.dragEnd();
		});
		document.addEventListener('mousemove', (e) => {
			if (this.cursor) {
				this.els.cursorItem.style.left = (e.clientX - 20) + 'px';
				this.els.cursorItem.style.top = (e.clientY - 20) + 'px';
			}
			this._tipX = e.clientX; this._tipY = e.clientY;
			if (this.open && (this._tooltipStack || this._bookTip)) this.placeTooltip();
		});
	},

	renderCursor() {
		const el = this.els.cursorItem;
		if (this.cursor) {
			el.style.display = 'block';
			el.innerHTML = '';
			const img = document.createElement('img');
			img.src = itemIconURL(this.cursor.id) || '';
			el.appendChild(img);
			if (this.cursor.count > 1) {
				const c = document.createElement('span');
				c.className = 'count';
				c.textContent = this.cursor.count;
				el.appendChild(c);
			}
		} else el.style.display = 'none';
	},

	/* ================================================================ slot factory */
	/**
	 * Create a slot element bound to get/set. opts:
	 *   filter(stack) → can this stack be placed here?
	 *   output → only take, never place
	 *   onTake(stack) → called when contents removed (craft results)
	 *   quick → quick-move destination
	 *
	 * Mouse model (Minecraft-style):
	 *   - click a stack → pick it up (follows the cursor), click elsewhere → place
	 *   - drag a stack (hold LMB, move, release) → moves the whole stack
	 *   - drag across several slots → spreads items one per slot
	 *   - right-click → take half / place one; right-drag → one per slot
	 *   - shift-click → quick move; double-click → gather every stack of that kind
	 *   - 1–9 over a slot → swap it with that hotbar slot; Q / Ctrl+Q over a slot → drop one / all
	 *   opts also take: label (shown when the slot is empty), ghost (item icon faintly shown
	 *   in an empty slot), hotbar (the hotbar index this slot is, if it is one)
	 */
	mkSlot(getFn, setFn, opts) {
		opts = opts || {};
		const el = document.createElement('div');
		el.className = 'slot';
		const img = document.createElement('img');
		img.draggable = false;
		const cnt = document.createElement('span');
		cnt.className = 'count';
		const dur = document.createElement('div');
		dur.className = 'durbar';
		el.append(img, cnt, dur);
		let ghost = null;
		if (opts.ghost) {
			ghost = document.createElement('img');
			ghost.className = 'ghost';
			ghost.src = itemIconURL(opts.ghost) || '';
			ghost.draggable = false;
			el.appendChild(ghost);
		}
		const self = this;
		if (opts.hotbar !== undefined) el._hot = opts.hotbar;
		const refresh = () => {
			self.renderStackInto(img, cnt, dur, getFn());
			if (ghost) ghost.style.display = getFn() ? 'none' : 'block';
			if (el._hot !== undefined && self.game.player) el.classList.toggle('selected', el._hot === self.game.player.selected);
		};
		el._get = getFn; el._set = setFn; el._opts = opts; el._refresh = refresh;

		el.addEventListener('mousedown', (e) => {
			e.preventDefault();
			// no stopPropagation: the document-level listeners track mouse buttons
			// for the drag system (see bindGlobal)
			if (e.button === 0) self.slotClick(el, getFn, setFn, opts, false, e.shiftKey, e.detail >= 2);
			else if (e.button === 2) self.slotClick(el, getFn, setFn, opts, true, false, false);
			refresh();
			self.game.audioNudge();
		});
		el.addEventListener('mouseenter', () => {
			self._hoverSlot = el;
			self._tooltipStack = getFn();
			self.showTooltip(self._tooltipStack, opts.label);
			if (self.drag && el !== self.drag.from && self._btnHeld(self.drag.btn)) self.dragEnter(el);
		});
		el.addEventListener('mouseleave', () => {
			if (self._hoverSlot === el) self._hoverSlot = null;
			self._tooltipStack = null;
			self.els.tooltip.style.display = 'none';
		});
		refresh();
		return el;
	},

	/* ================================================================ container screen pieces */
	/** A labelled, recessed group of slots. `caption` may be a string or null for none. */
	mkTray(caption, ...children) {
		const tray = document.createElement('div');
		tray.className = 'tray';
		if (caption !== null && caption !== undefined) {
			const c = document.createElement('div');
			c.className = 'trayCaption';
			c.appendChild(typeof caption === 'string' ? document.createTextNode(caption) : caption);
			tray.appendChild(c);
		}
		tray.append(...children);
		return tray;
	},

	/** The top row of a container screen: its name on the left, then (optionally) a note, then buttons. */
	mkHead(titleText, ...tools) {
		const head = document.createElement('div');
		head.className = 'invHead';
		const title = document.createElement('div');
		title.className = 'panelTitle';
		title.textContent = titleText;
		const spacer = document.createElement('div');
		spacer.className = 'spacer';
		head.append(title, spacer, ...tools);
		return head;
	},

	/** A small toolbar button for a container screen. */
	mkTool(text, onClick, title) {
		const b = document.createElement('button');
		b.className = 'tbtn';
		b.textContent = text;
		if (title) b.title = title;
		b.onclick = (e) => { e.preventDefault(); onClick(); };
		b.onmousedown = (e) => e.preventDefault();
		return b;
	},

	/** The key hints under a screen: one unbreakable unit per hint, wrapping as a whole. */
	mkFoot(pairs) {
		const f = document.createElement('div');
		f.className = 'invFoot';
		for (const [key, text] of pairs) {
			const h = document.createElement('span');
			h.className = 'hint';
			const k = document.createElement('kbd'); k.textContent = key;
			h.append(k, document.createTextNode(text));
			f.appendChild(h);
		}
		return f;
	},

	/** The player's 27 inventory slots with the hotbar under them, in one labelled tray.
	    quickMove: { main, hot } - where a shift-click sends a stack from each part. */
	invTray(player, quickMove) {
		const main = document.createElement('div');
		main.className = 'invGrid';
		for (let i = 9; i < 36; i++) {
			const idx = i;
			main.appendChild(this.mkSlot(() => player.inv.get(idx), (s) => player.inv.set(idx, s), { quickMove: quickMove && quickMove.main }));
		}
		const hb = document.createElement('div');
		hb.className = 'invGrid hotrow';
		for (let i = 0; i < 9; i++) {
			const idx = i;
			hb.appendChild(this.mkSlot(() => player.inv.get(idx), (s) => player.inv.set(idx, s), { quickMove: quickMove && quickMove.hot, hotbar: idx }));
		}
		return this.mkTray('Inventory', main, hb);
	},

	/** The hints every container screen shares. */
	CONTAINER_HINTS: [['Shift-click', 'move a stack'], ['1–9', 'swap with hotbar'], ['2× click', 'gather'], ['Q', 'drop one']],

	/** A key pressed while a container screen is open and the mouse is over a slot. */
	screenKey(e) {
		if (e.repeat || !this.game.player) return;
		if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;   // typing in the recipe search or on a sign
		if (e.code.startsWith('Digit')) {
			const n = Number(e.code.slice(5));
			if (n >= 1 && n <= 9 && this.hotbarSwap(n - 1)) e.preventDefault();
		} else if (e.code === 'KeyQ') {
			if (this.dropHovered(e.ctrlKey || e.metaKey)) e.preventDefault();
		}
	},

	/** Swap the slot under the mouse with hotbar slot n. */
	hotbarSwap(n) {
		const el = this._hoverSlot, player = this.game.player;
		if (!el || !player || !el.isConnected || el.offsetParent === null || el._opts.output || el._hot === n) return false;
		const cur = el._get(), hb = player.inv.get(n);
		if (hb && el._opts.filter && !el._opts.filter(hb)) return false;
		el._set(hb || null);
		player.inv.set(n, cur || null);
		this.hideTooltip();
		this.showTooltip(el._get(), el._opts.label);
		this.refreshOpen();
		this.game.markInvChanged();
		Sfx.play('click', 0.6);
		return true;
	},

	/** Drop one item (or the whole stack) from the slot under the mouse. */
	dropHovered(all) {
		const el = this._hoverSlot;
		if (!el || !el.isConnected || el.offsetParent === null || el._opts.output) return false;
		const s = el._get();
		if (!s) return false;
		const n = all ? s.count : 1;
		this.game.dropStack({ id: s.id, count: n, dur: s.dur });
		s.count -= n;
		el._set(s.count > 0 ? s : null);
		this.hideTooltip();
		this.showTooltip(el._get(), el._opts.label);
		this.refreshOpen();
		this.game.markInvChanged();
		return true;
	},

	/** Pull every stack of the cursor's item from the open containers onto the cursor. */
	gatherIntoCursor() {
		const S = this.cursor;
		if (!S) return;
		const max = itemStackMax(S.id);
		for (const arr of this._gather || []) {
			for (let i = 0; i < arr.length && S.count < max; i++) {
				const s = arr[i];
				if (!s || s.id !== S.id || item(s.id)?.maxDur) continue;
				const n = Math.min(max - S.count, s.count);
				S.count += n; s.count -= n;
				if (s.count <= 0) arr[i] = null;
			}
		}
		this.renderCursor();
	},

	/** Stack up and order runs of slots as one: equal stacks merged, then blocks, food, tools,
	    combat, materials and the rest, by name. ranges: [[array, from, to], ...] */
	sortRanges(ranges) {
		const all = [];
		for (const [arr, from, to] of ranges) for (let i = from; i < to; i++) { if (arr[i]) all.push(arr[i]); arr[i] = null; }
		const out = [];
		for (const s of all) {
			const max = itemStackMax(s.id);
			if (!item(s.id)?.maxDur) {
				const t = out.find((m) => m.id === s.id && m.count < max);
				if (t) { const n = Math.min(max - t.count, s.count); t.count += n; s.count -= n; if (s.count <= 0) continue; }
			}
			out.push(s);
		}
		const rank = { blocks: 0, food: 1, tools: 2, combat: 3, materials: 4, misc: 5 };
		out.sort((a, b) => (rank[item(a.id)?.category] ?? 6) - (rank[item(b.id)?.category] ?? 6) || itemLabel(a.id).localeCompare(itemLabel(b.id)) || b.count - a.count);
		let k = 0;
		for (const [arr, from, to] of ranges) for (let i = from; i < to && k < out.length; i++) arr[i] = out[k++];
		this.refreshOpen();
		this.game.markInvChanged();
		Sfx.play('click', 0.7);
	},

	/** Is the given mouse button currently held? */
	_btnHeld(btn) {
		this._btns = this._btns || {};
		return !!this._btns[btn];
	},

	/** A slot was entered while dragging: deposit one item (spread). */
	dragEnter(el) {
		const S = this.cursor;
		if (!S || el._opts.output) return;
		if (el._opts.filter && !el._opts.filter(S)) return;
		const cur = el._get();
		const max = itemStackMax(S.id);
		if (!cur) {
			el._set({ id: S.id, count: 1, dur: S.dur });
			S.count -= 1;
			this.drag.set.add(el);
		} else if (cur.id === S.id && cur.count < max && !item(S.id)?.maxDur) {
			cur.count += 1;
			S.count -= 1;
			this.drag.set.add(el);
		}
		if (S.count <= 0) { this.cursor = null; this.dragEnd(); }
		this.renderCursor();
		this.refreshOpen();
	},

	/** Finish a drag (on mouseup). */
	dragEnd() {
		if (!this.drag) return;
		const drag = this.drag;
		this.drag = null;
		// single-target left drag: move the whole remaining stack there
		if (drag.btn === 0 && drag.set.size === 1 && this._hoverSlot && drag.set.has(this._hoverSlot)) {
			const el = this._hoverSlot;
			const S = this.cursor;
			if (S && !el._opts.output && !(el._opts.filter && !el._opts.filter(S))) {
				const cur = el._get();
				if (!cur) { el._set(S); this.cursor = null; }
				else if (cur.id === S.id && !item(S.id)?.maxDur) {
					const max = itemStackMax(S.id);
					const n = Math.min(max - cur.count, S.count);
					cur.count += n; S.count -= n;
					el._set(cur);
					if (S.count <= 0) this.cursor = null;
				}
			}
		}
		this.renderCursor();
		this.refreshOpen();
		this.game.markInvChanged();
	},

	slotClick(el, getFn, setFn, opts, rightBtn, shift, dbl) {
		const cur = getFn();
		const S = this.cursor;
		if (opts.output) {
			// take-only (craft result / furnace output)
			if (!cur) return;
			if (shift) { opts.quickAll && opts.quickAll(); }
			else if (!S) { this.cursor = cur; setFn(null); opts.onTake && opts.onTake(); }
			else if (S.id === cur.id && S.count + cur.count <= itemStackMax(cur.id)) {
				S.count += cur.count; setFn(null); opts.onTake && opts.onTake();
			}
			this.renderCursor();
			this.refreshOpen();
			return;
		}
		// the second click of a double-click, with something in hand, over an empty slot or the
		// same item: every stack of that kind in the open containers joins the cursor
		if (dbl && !rightBtn && S && (!cur || (cur.id === S.id && !item(S.id)?.maxDur))) {
			if (S.count < itemStackMax(S.id)) {
				if (cur) {
					const n = Math.min(itemStackMax(S.id) - S.count, cur.count);
					S.count += n; cur.count -= n;
					setFn(cur.count > 0 ? cur : null);
				}
				this.gatherIntoCursor();
			}
			this.refreshOpen();
			this.game.markInvChanged();
			return;
		}
		if (shift && cur && opts.quickMove) {
			opts.quickMove(cur, () => setFn(null));
			this.refreshOpen();
			return;
		}
		if (!rightBtn) {
			if (!S && cur) {
				this.cursor = cur; setFn(null);
				this.drag = { btn: 0, from: el, set: new Set() };   // drag starts with the pickup
			}
			else if (S && !cur) {
				if (!opts.filter || opts.filter(S)) { setFn(S); this.cursor = null; this.drag = null; }
			}
			else if (S && cur) {
				if (S.id === cur.id && !item(S.id)?.maxDur) {
					const max = itemStackMax(S.id);
					const n = Math.min(max - cur.count, S.count);
					cur.count += n; S.count -= n;
					if (S.count <= 0) this.cursor = null;
					setFn(cur);
					this.drag = null;
				} else if (!opts.filter || opts.filter(S)) {
					setFn(S); this.cursor = cur;
					this.drag = { btn: 0, from: el, set: new Set() };
				}
			}
		} else {
			if (!S && cur) {
				const take = Math.ceil(cur.count / 2);
				this.cursor = { id: cur.id, count: take, dur: cur.dur };
				cur.count -= take;
				setFn(cur.count > 0 ? cur : null);
				this.drag = null;
			} else if (S) {
				if (!cur) {
					if (!opts.filter || opts.filter(S)) {
						setFn({ id: S.id, count: 1, dur: S.dur });
						S.count -= 1;
						if (S.count <= 0) this.cursor = null;
						this.drag = { btn: 2, from: el, set: new Set() };   // right-drag spreads
					}
				} else if (cur.id === S.id && cur.count < itemStackMax(S.id) && !item(S.id)?.maxDur) {
					cur.count += 1; S.count -= 1;
					if (S.count <= 0) this.cursor = null;
					setFn(cur);
					this.drag = { btn: 2, from: el, set: new Set() };
				}
			}
		}
		this.renderCursor();
		this.refreshOpen();
		this.game.markInvChanged();
	},

	/** The tooltip of a stack (or of an empty slot's `label`), kept inside the window. */
	showTooltip(s, label) {
		const t = this.els.tooltip;
		if (!this.open) { t.style.display = 'none'; return; }
		if (!s) {
			if (!label) { t.style.display = 'none'; return; }
			t.innerHTML = `<b>${escapeHtml(label)}</b>`;
			this.placeTooltip();
			return;
		}
		const def = item(s.id);
		if (!def) { t.style.display = 'none'; return; }
		let html = `<b>${escapeHtml(def.label)}</b>`;
		if (def.tool) html += `<br>${cap(def.tool.kind)} | ${def.tool.damage} damage | speed ${def.tool.speed}x`;
		if (def.armor) html += `<br>+${def.armor.points} armor`;
		if (def.food) html += `<br>Restores ${def.food.hunger / 2} hunger - hold the right mouse button to eat`;
		if (getSmeltResult(s.id)) html += `<br><span class="dim">Smelts into ${escapeHtml(itemLabel(getSmeltResult(s.id).id))}</span>`;
		if (def.place && (B.map[def.place]?.label || def.place) !== def.label) html += `<br><span class="dim">Places ${escapeHtml(B.map[def.place]?.label || def.place)}</span>`;
		if (def.maxDur) html += `<br><span class="${s.dur / def.maxDur < 0.25 ? 'warn' : 'dim'}">Durability ${s.dur}/${def.maxDur}</span>`;
		if (fuelOf(s.id)) html += `<br><span class="dim">Fuel: about ${Math.round(fuelOf(s.id) / 8)} items smelted</span>`;
		t.innerHTML = html;
		t.style.display = 'block';
		this.placeTooltip();
	},

	/** Put the tooltip where the mouse is, unless that would push it off the window. */
	placeTooltip() {
		const t = this.els.tooltip;
		if (t.style.display !== 'block') return;
		const x = this._tipX === undefined ? 0 : this._tipX, y = this._tipY === undefined ? 0 : this._tipY;
		t.style.left = Math.max(4, Math.min(x + 14, window.innerWidth - t.offsetWidth - 8)) + 'px';
		t.style.top = Math.max(4, Math.min(y + 14, window.innerHeight - t.offsetHeight - 8)) + 'px';
	},

	/* ================================================================ inventory screens */
	buildInventoryScreen(player, table) {
		const w = table ? 3 : 2;
		this.craft = { grid: new Array(w * w).fill(null), w };
		this._gather = [player.inv.slots];
		this._countRefresh = null;
		const panel = document.createElement('div');
		panel.className = 'panel';
		const screenEl = table ? this.els.table : this.els.inv;
		screenEl.innerHTML = '';
		screenEl.appendChild(panel);
		// both crafting screens hold a recipe book; only the one being built may stay in the document
		(this.els[table ? 'inv' : 'table']).innerHTML = '';

		// a shift-click wears a piece of armour when its slot is free, then moves between the hotbar and the inventory
		const wear = (stack) => {
			const def = item(stack.id);
			if (def && def.armor && !player.armor.get(def.armor.slot)) { player.armor.set(def.armor.slot, stack); return true; }
			return false;
		};
		const toHotbar = (stack, clear) => { if (wear(stack)) { clear(); return; } if (this.moveToRange(player, stack, 0, 9) === 0) clear(); };
		const toMain = (stack, clear) => { if (wear(stack)) { clear(); return; } if (this.moveToRange(player, stack, 9, 36) === 0) clear(); };

		const head = this.mkHead(table ? 'Crafting Table' : 'Inventory', this.mkTool('Sort', () => this.sortRanges([[player.inv.slots, 9, 36]]), 'Stack up and sort the inventory (the hotbar is left alone)'));
		const body = document.createElement('div');
		body.className = 'craftBody';
		panel.append(head, body);

		const wrap = document.createElement('div');
		wrap.className = 'invLayout';
		// in creative mode, offer a shortcut to the full item palette
		if (player.isCreative() && !table) {
			const crBtn = document.createElement('button');
			crBtn.textContent = '⤳ Creative';
			crBtn.className = 'switchBtn';
			crBtn.onclick = () => {
				UI.close();
				UI.buildCreativeScreen(player);
				UI.show('creative');
			};
			wrap.appendChild(crBtn);
		}
		// top row: the armour, and the crafting grid leading to its result
		const top = document.createElement('div');
		top.className = 'invTop';
		if (!table) {
			const armorBox = document.createElement('div');
			armorBox.className = 'armorBox';
			const labels = ['Helmet', 'Chestplate', 'Leggings', 'Boots'];
			for (let i = 0; i < 4; i++) {
				// an empty slot shows a faint outline of the piece that goes there
				armorBox.appendChild(this.mkSlot(() => player.armor.get(i), (s) => player.armor.set(i, s), {
					filter: (s) => item(s.id) && item(s.id).armor && item(s.id).armor.slot === i,
					// shift-clicking an armour slot puts the piece back into the inventory
					quickMove: (stack, clear) => { if (this.moveToRange(player, stack, 0, 36) === 0) clear(); },
					label: labels[i],
					ghost: ['iron_helmet', 'iron_chestplate', 'iron_leggings', 'iron_boots'][i],
				}));
			}
			top.appendChild(this.mkTray('Armor', armorBox));
		}
		// craft grid
		const craftBox = document.createElement('div');
		craftBox.className = 'craftBox';
		const grid = document.createElement('div');
		grid.className = 'craftGrid';
		grid.style.gridTemplateColumns = `repeat(${w}, var(--slot))`;
		for (let i = 0; i < w * w; i++) {
			const idx = i;
			grid.appendChild(this.mkSlot(
				() => this.craft.grid[idx],
				(s) => { this.craft.grid[idx] = s; this.updateCraftResult(player); },
				{}
			));
		}
		craftBox.appendChild(grid);
		const arrow = document.createElement('div');
		arrow.className = 'craftArrowIcon';
		craftBox.appendChild(arrow);
		// result slot
		const res = this.mkSlot(
			() => this.craftResult,
			() => {},
			{
				output: true,
				label: 'Crafting result',
				onTake: () => { consumeGrid(this.craft.grid, w); this.updateCraftResult(player); },
				quickAll: () => {
					let guard = 0;
					while (this.craftResult && guard++ < 64) {
						const left = player.inv.add(this.craftResult.id, this.craftResult.count);
						if (left > 0) break;
						consumeGrid(this.craft.grid, w);
						this.updateCraftResult(player);
						if (!this.craftResult) break;
					}
					Sfx.play('craft', 1);
				},
			}
		);
		res.classList.add('resultSlot');
		craftBox.appendChild(res);
		// the caption line carries a button that takes everything back out of the grid
		const caption = document.createDocumentFragment();
		caption.append('Crafting');
		const gap = document.createElement('div');
		gap.className = 'spacer';
		caption.append(gap, this.mkTool('Return', () => { this.returnCraftItems(); this.updateCraftResult(player); this.game.markInvChanged(); }, 'Take everything back out of the grid'));
		top.appendChild(this.mkTray(caption, craftBox));
		wrap.appendChild(top);

		wrap.appendChild(this.invTray(player, { main: toHotbar, hot: toMain }));
		body.appendChild(wrap);
		this.attachRecipeBook(head, body, player, table);
		panel.appendChild(this.mkFoot(this.CONTAINER_HINTS));
		this.updateCraftResult(player);
	},

	moveToRange(player, stack, a, b) {
		let count = stack.count;
		const max = itemStackMax(stack.id);
		if (!item(stack.id)?.maxDur) {
			for (let i = a; i < b && count > 0; i++) {
				const s = player.inv.get(i);
				if (s && s.id === stack.id && s.count < max) {
					const n = Math.min(max - s.count, count);
					s.count += n; count -= n;
				}
			}
		}
		for (let i = a; i < b && count > 0; i++) {
			if (!player.inv.get(i)) {
				player.inv.set(i, { id: stack.id, count, dur: stack.dur });
				count = 0;
			}
		}
		return count;
	},

	updateCraftResult(player) {
		// matchRecipe returns {out, count}; the slot/cursor system needs a real
		// stack shape {id, count, dur} or the result renders blank & unusable
		const r = matchRecipe(this.craft.grid, this.craft.w);
		this.craftResult = r ? { id: r.out, count: r.count, dur: item(r.out)?.maxDur || 0 } : null;
		this.refreshOpen();
	},

	returnCraftItems() {
		if (!this.craft) return;
		for (let i = 0; i < this.craft.grid.length; i++) {
			const s = this.craft.grid[i];
			if (s) {
				const left = this.game.player.inv.addStack(s);
				if (left > 0) this.game.dropStack({ id: s.id, count: left, dur: s.dur });
				this.craft.grid[i] = null;
			}
		}
		this.craftResult = null;
	},

	/* ================================================================ furnace */
	buildFurnaceScreen(player, key) {
		this.furnaceKey = key;
		const ent = this.game.world.entities.get(key);
		this._gather = [player.inv.slots];
		this._countRefresh = null;
		const panel = document.createElement('div');
		panel.className = 'panel';
		this.els.furnace.innerHTML = '';
		this.els.furnace.appendChild(panel);
		panel.appendChild(this.mkHead(ent && ent.variant === 'smoker' ? 'Smoker' : ent && ent.variant === 'blast' ? 'Blast Furnace' : 'Furnace'));
		const wrap = document.createElement('div');
		wrap.className = 'furnaceLayout';

		// shift-click: smeltable things go into the input, fuel into the fuel slot, the rest to the other inventory part
		const backToInv = (stack, clear) => { if (player.inv.addStack(stack) === 0) clear(); };
		const furnaceMove = (to) => (stack, clear) => {
			const put = (slot) => { if (ent[slot]) { if (ent[slot].id !== stack.id || item(stack.id)?.maxDur || ent[slot].count + stack.count > itemStackMax(stack.id)) return false; ent[slot].count += stack.count; } else ent[slot] = stack; clear(); return true; };
			if (getSmeltResult(stack.id, ent.variant) && put('input')) return;
			if (fuelOf(stack.id) > 0 && put('fuel')) return;
			const left = this.moveToRange(player, stack, to, to + (to === 0 ? 9 : 27));
			if (left === 0) clear();
		};

		const col = document.createElement('div');
		col.className = 'furnaceCol';
		col.appendChild(this.mkSlot(() => ent.input, (s) => { ent.input = s; }, { quickMove: backToInv, label: 'Input: what is to be smelted' }));
		const flame = document.createElement('div');
		flame.className = 'flameBar';
		flame.innerHTML = '<div class="flameFill"></div>';
		col.appendChild(flame);
		col.appendChild(this.mkSlot(() => ent.fuel, (s) => { ent.fuel = s; }, { filter: (s) => fuelOf(s.id) > 0, quickMove: backToInv, label: 'Fuel: coal, planks, wood, a lava bucket...' }));
		const mid = document.createElement('div');
		mid.className = 'furnaceMid';
		const arrow = document.createElement('div');
		arrow.className = 'progressArrow';
		arrow.innerHTML = '<div class="progressFill"></div>';
		mid.appendChild(arrow);
		const row = document.createElement('div');
		row.className = 'furnaceRow';
		row.append(col, mid, this.mkSlot(() => ent.output, (s) => { ent.output = s; }, { output: true, label: 'Result', quickAll: () => { if (ent.output) { player.inv.addStack(ent.output); ent.output = null; } } }));
		wrap.appendChild(this.mkTray('Smelting', row));
		wrap.appendChild(this.invTray(player, { main: furnaceMove(0), hot: furnaceMove(9) }));
		panel.appendChild(wrap);
		panel.appendChild(this.mkFoot(this.CONTAINER_HINTS.concat([['Shift-click', 'ore in, fuel under']])));
	},

	updateFurnace() {
		if (this.open !== 'furnace' || !this.furnaceKey) return;
		const ent = this.game.world.entities.get(this.furnaceKey);
		if (!ent) return;
		const panel = this.els.furnace;
		const flame = panel.querySelector('.flameFill');
		if (flame) flame.style.height = (ent.burnMax > 0 ? Math.max(0, ent.burn / ent.burnMax) * 28 : 0) + 'px';
		const fill = panel.querySelector('.progressFill');
		if (fill) fill.style.width = Math.min(1, ent.cook / 10) * 60 + 'px';
	},

	/* ================================================================ chest */
	buildChestScreen(player, key) {
		this.chestKey = key;
		const ent = this.game.world.entities.get(key);
		const panel = document.createElement('div');
		panel.className = 'panel';
		this.els.chest.innerHTML = '';
		this.els.chest.appendChild(panel);
		const isDouble = ent && ent.pair && this.game.world.entities.has(ent.pair);
		const other = isDouble ? this.game.world.entities.get(ent.pair) : null;
		const n = isDouble ? 54 : 27;
		const parts = isDouble ? [ent, other] : [ent];
		this._gather = [player.inv.slots, ...parts.map((p) => p.items)];
		// stack a pile into the chest (on top of equal stacks first); returns what did not fit
		const addToChest = (stack) => {
			let count = stack.count;
			const max = itemStackMax(stack.id);
			if (!item(stack.id)?.maxDur) {
				for (let k = 0; k < n && count > 0; k++) {
					const inv2 = k < 27 ? ent : other;
					const s = inv2.items[k % 27];
					if (s && s.id === stack.id && s.count < max) {
						const nn = Math.min(max - s.count, count);
						s.count += nn; count -= nn;
					}
				}
			}
			for (let k = 0; k < n && count > 0; k++) {
				const inv2 = k < 27 ? ent : other;
				if (!inv2.items[k % 27]) {
					inv2.items[k % 27] = { id: stack.id, count, dur: stack.dur };
					count = 0;
				}
			}
			return count;
		};
		const toChest = (stack, clear) => { if (addToChest(stack) === 0) clear(); };
		const afterMove = (moved) => { if (moved) Sfx.play('click', 0.7); this.refreshOpen(); this.game.markInvChanged(); };
		// everything out of the chest, or the whole inventory (the hotbar stays) into it, or tidy it up
		const takeAll = () => {
			let moved = false;
			for (const part of parts) for (let i = 0; i < 27; i++) {
				const s = part.items[i];
				if (!s) continue;
				const left = player.inv.addStack(s);
				part.items[i] = left > 0 ? { id: s.id, count: left, dur: s.dur } : null;
				if (left < s.count) moved = true;
			}
			afterMove(moved);
		};
		const storeAll = () => {
			let moved = false;
			for (let i = 9; i < 36; i++) {
				const s = player.inv.get(i);
				if (!s) continue;
				const left = addToChest(s);
				player.inv.set(i, left > 0 ? { id: s.id, count: left, dur: s.dur } : null);
				if (left < s.count) moved = true;
			}
			afterMove(moved);
		};
		const count = document.createElement('span');
		count.className = 'invCount';
		this._countRefresh = () => {
			let used = 0;
			for (const part of parts) for (let i = 0; i < 27; i++) if (part.items[i]) used++;
			count.textContent = `${used} / ${n} used`;
		};
		this._countRefresh();
		panel.appendChild(this.mkHead(isDouble ? 'Large Chest' : 'Chest', count,
			this.mkTool('Take all', takeAll, 'Move everything from the chest into the inventory'),
			this.mkTool('Store all', storeAll, 'Move the inventory into the chest (the hotbar stays)'),
			this.mkTool('Sort', () => this.sortRanges(parts.map((p) => [p.items, 0, 27])), 'Stack up and sort the chest')));
		const wrap = document.createElement('div');
		wrap.className = 'invLayout';
		const chestGrid = document.createElement('div');
		chestGrid.className = 'invGrid chestGrid';
		for (let i = 0; i < n; i++) {
			const part = i < 27 ? ent : other;
			const localIdx = i % 27;
			chestGrid.appendChild(this.mkSlot(
				() => part.items[localIdx],
				(s) => { part.items[localIdx] = s; },
				{ quickMove: (stack, clear) => { if (player.inv.addStack(stack) === 0) clear(); } }
			));
		}
		wrap.appendChild(this.mkTray(null, chestGrid));
		wrap.appendChild(this.invTray(player, { main: toChest, hot: toChest }));
		panel.appendChild(wrap);
		panel.appendChild(this.mkFoot(this.CONTAINER_HINTS.concat([['Shift-click', 'chest ↔ inventory']])));
	},

	/* ================================================================ creative */
	buildCreativeScreen(player) {
		this._gather = [player.inv.slots];
		this._countRefresh = null;
		const panel = document.createElement('div');
		panel.className = 'panel';
		this.els.creative.innerHTML = '';
		this.els.creative.appendChild(panel);

		// header: title + a button to the survival inventory (armor, crafting)
		const head = document.createElement('div');
		head.className = 'creativeHead';
		const title = document.createElement('span');
		title.className = 'panelTitle';
		title.textContent = 'Creative Inventory';
		title.style.display = 'inline-block';
		title.style.margin = '0';
		const invBtn = document.createElement('button');
		invBtn.textContent = 'Inventory ⤳';
		invBtn.className = 'switchBtn';
		invBtn.onclick = () => {
			UI.close();
			UI.buildInventoryScreen(player, false);
			UI.show('inv');
		};
		head.append(title, invBtn);
		panel.appendChild(head);

		const search = document.createElement('input');
		search.type = 'text';
		search.placeholder = 'Search items...';
		search.className = 'searchBox';
		search.value = this._creativeSearch || '';
		search.oninput = () => { this._creativeSearch = search.value; this.fillCreativeGrid(player); };
		panel.appendChild(search);
		const grid = document.createElement('div');
		grid.className = 'creativeGrid';
		grid.id = 'creativeGrid';
		panel.appendChild(grid);

		// the full player inventory below the palette: everything in one place
		const main = document.createElement('div');
		main.className = 'invGrid';
		for (let i = 9; i < 36; i++) {
			const idx = i;
			main.appendChild(this.mkSlot(() => player.inv.get(idx), (s) => player.inv.set(idx, s), {}));
		}
		panel.appendChild(main);
		const hb = document.createElement('div');
		hb.className = 'invGrid hotrow';
		for (let i = 0; i < 9; i++) {
			const idx = i;
			hb.appendChild(this.mkSlot(() => player.inv.get(idx), (s) => player.inv.set(idx, s), {}));
		}
		panel.appendChild(hb);
		this.fillCreativeGrid(player);
	},

	fillCreativeGrid(player) {
		const grid = document.getElementById('creativeGrid');
		if (!grid) return;
		grid.innerHTML = '';
		const q = (this._creativeSearch || '').toLowerCase();
		const cats = ['blocks', 'tools', 'combat', 'food', 'materials', 'misc'];
		for (const def of I.list) {
			if (q && !def.label.toLowerCase().includes(q) && !def.name.includes(q)) continue;
			const el = document.createElement('div');
			el.className = 'slot creativeSlot';
			const img = document.createElement('img');
			img.draggable = false;
			img.src = itemIconURL(def.name) || '';
			const cnt = document.createElement('span');
			cnt.className = 'count';
			el.append(img, cnt);
			el.addEventListener('mousedown', (e) => {
				e.preventDefault();
				const max = itemStackMax(def.name);
				if (e.shiftKey) {
					player.inv.add(def.name, max === 1 ? 1 : max);
				} else if (e.button === 0) {
					if (this.cursor && this.cursor.id === def.name) {
						this.cursor.count = Math.min(max, this.cursor.count + (max === 1 ? 0 : 1));
					} else this.cursor = { id: def.name, count: max === 1 ? 1 : max, dur: def.maxDur || 0 };
				} else if (e.button === 2) {
					this.cursor = { id: def.name, count: 1, dur: def.maxDur || 0 };
				}
				this.renderCursor();
				this.game.audioNudge();
			});
			el.addEventListener('mouseenter', () => this.showTooltip({ id: def.name, count: 1, dur: def.maxDur || 0 }));
			el.addEventListener('mouseleave', () => this.showTooltip(null));
			grid.appendChild(el);
		}
	},

	/* ================================================================ sign */
	openSign(key, text) {
		this._signKey = key;
		this.show('sign');
		const ta = document.getElementById('signText');
		ta.value = text || '';
		const btn = document.getElementById('signSave');
		btn.onclick = () => {
			const ent = this.game.world.entities.get(this._signKey);
			if (ent) { ent.text = ta.value.slice(0, 120); this.game.world.saveDirty = true; this.game.refreshSigns(); }
			this.close();
		};
		const cancel = document.getElementById('signCancel');
		cancel.onclick = () => this.close();
	},

	/* ================================================================ trading */
	_trader: null,

	/** Right-clicking a villager opens their offers. */
	buildTradeScreen(mob) {
		this._trader = mob;
		const panel = document.createElement('div');
		panel.className = 'panel';
		this.els.trades.innerHTML = '';
		this.els.trades.appendChild(panel);
		const title = document.createElement('div');
		title.className = 'panelTitle';
		title.textContent = `${VILLAGER_TITLES[mob.profession] || 'Villager'}${mob.name ? ' ' + mob.name : ''}`;
		panel.appendChild(title);
		const hint = document.createElement('div');
		hint.className = 'dim small tradeHint';
		hint.textContent = 'Sell crops and goods for emeralds, spend emeralds on their wares.';
		panel.appendChild(hint);
		const list = document.createElement('div');
		list.className = 'tradeList';
		list.id = 'tradeList';
		panel.appendChild(list);
		this.refreshTrades();
	},

	refreshTrades() {
		const list = document.getElementById('tradeList');
		if (!list || !this._trader) return;
		const mob = this._trader;
		const p = this.game.player;
		list.innerHTML = '';
		for (const trade of (VILLAGER_TRADES[mob.profession] || [])) {
			const [give, giveN, get, getN] = trade;
			const have = p.inv.count(give);
			const row = document.createElement('div');
			row.className = 'tradeRow' + (have < giveN ? ' unavailable' : '');
			const icon = (id, n) => {
				const wrap = document.createElement('span');
				wrap.className = 'tradeItem';
				const img = document.createElement('img');
				img.src = itemIconURL(id) || '';
				img.title = itemLabel(id);
				const c = document.createElement('span');
				c.className = 'count';
				c.textContent = n > 1 ? n : '';
				wrap.append(img, c);
				return wrap;
			};
			row.appendChild(icon(give, giveN));
			const arrow = document.createElement('span');
			arrow.className = 'craftArrow';
			arrow.textContent = '→';
			row.appendChild(arrow);
			row.appendChild(icon(get, getN));
			const haveLbl = document.createElement('span');
			haveLbl.className = 'tradeHave dim';
			haveLbl.textContent = `${itemLabel(give)}: ${have}/${giveN}`;
			row.appendChild(haveLbl);
			const btn = document.createElement('button');
			btn.textContent = 'Trade';
			btn.disabled = have < giveN;
			btn.onclick = () => this.executeTrade(trade);
			row.appendChild(btn);
			list.appendChild(row);
		}
		// what the player can spend
		const foot = document.createElement('div');
		foot.className = 'tradeFoot';
		foot.textContent = `You have ${p.inv.count('emerald')} emerald${p.inv.count('emerald') === 1 ? '' : 's'}`;
		list.appendChild(foot);
	},

	executeTrade(trade) {
		const mob = this._trader;
		const p = this.game.player;
		if (!mob || mob.dead) { this.close(); return; }
		const [give, giveN, get, getN] = trade;
		if (p.inv.count(give) < giveN) { Sfx.play('villager_no', 1); return; }
		p.inv.remove(give, giveN);
		const left = p.inv.add(get, getN);
		if (left > 0) this.game.dropStack({ id: get, count: left, dur: item(get)?.maxDur || 0 });   // inventory full
		Sfx.play('trade', 1);
		Advancements.flag(this.game, 'traded');
		this.game._lastStatsChanged = true;
		this.refreshTrades();
	},

	/* ================================================================ refresh */
	refreshOpen() {
		if (!this.open) return;
		const containers = [this.els.inv, this.els.table, this.els.furnace, this.els.chest, this.els.creative, this.els.trades];
		for (const c of containers) {
			if (c.classList.contains('hidden')) continue;
			c.querySelectorAll('.slot').forEach((el) => { if (el._refresh) el._refresh(); });
		}
		// the recipe book's "can make it" highlighting follows the inventory
		if (this.open === 'inv' || this.open === 'table') this.renderRecipeEntries();
		if (this._countRefresh) this._countRefresh();
	},

	debugText(txt) { this.els.debug.innerHTML = txt; },
	setDebugVisible(v) { this.els.debug.style.display = v ? 'block' : 'none'; },
	setDayHud(text) { if (this.els.dayHud) this.els.dayHud.textContent = text; },

	/* ================================================================ minimap */
	minimapVisible: false,

	toggleMinimap() {
		this.minimapVisible = !this.minimapVisible;
		const el = document.getElementById('minimap');
		el.style.display = this.minimapVisible ? 'block' : 'none';
	},

	updateMinimap(game) {
		if (!this.minimapVisible) return;
		const el = document.getElementById('minimap');
		const ctx = el.getContext('2d');
		const w = el.width, h = el.height;
		const p = game.player.pos;
		const gen = game.world.gen;
		const R = 55;   // blocks visible from center
		const img = ctx.createImageData(w, h);
		const data = img.data;
		for (let py = 0; py < h; py += 2) {
			for (let px = 0; px < w; px += 2) {
				const bx = Math.floor(p.x + (px - w / 2) / (w / 2) * R);
				const bz = Math.floor(p.z + (py - h / 2) / (h / 2) * R);
				const hgt = gen.heightAt(bx, bz);
				const biome = gen.biomeAt(bx, bz);
				let r, g, b;
				if (hgt < SEA) {   // water, darker with depth
					const d = Math.min(1, (SEA - hgt) / 10);
					r = 40 - 20 * d; g = 90 - 45 * d; b = 180 - 80 * d;
				} else if (biome === 'desert' || biome === 'beach') { r = 218; g = 203; b = 150; }
				else if (biome === 'snowy' || (biome === 'mountains' && hgt > 54)) { r = 235; g = 240; b = 246; }
				else if (biome === 'mountains' && hgt > 48) { r = 130; g = 130; b = 132; }
				else if (biome === 'ocean') { r = 100; g = 110; b = 90; }
				else { r = 96; g = 158; b = 60; }   // grass
				// height shading
				const sh = 0.75 + Math.min(1, hgt / 48) * 0.35;
				r = Math.min(255, r * sh); g = Math.min(255, g * sh); b = Math.min(255, b * sh);
				// fill the 2x2 pixel block
				for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
					const i = ((py + dy) * w + (px + dx)) * 4;
					data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 235;
				}
			}
		}
		ctx.putImageData(img, 0, 0);
		// player arrow
		ctx.save();
		ctx.translate(w / 2, h / 2);
		ctx.rotate(-game.player.yaw);
		ctx.fillStyle = '#ffffff';
		ctx.strokeStyle = '#101418';
		ctx.lineWidth = 2;
		ctx.beginPath();
		ctx.moveTo(0, -7); ctx.lineTo(5, 6); ctx.lineTo(0, 3); ctx.lineTo(-5, 6);
		ctx.closePath();
		ctx.fill(); ctx.stroke();
		ctx.restore();
		// north indicator
		ctx.fillStyle = 'rgba(255,255,255,0.9)';
		ctx.font = 'bold 11px monospace';
		ctx.textAlign = 'center';
		ctx.fillText('N', w / 2, 12);
	},
	flashDamage() {
		this.els.vignette.style.opacity = '0.55';
		setTimeout(() => { this.els.vignette.style.opacity = '0'; }, 180);
	},
	setUnderwater(v) { this.els.waterOverlay.style.opacity = v ? '0.35' : '0'; },
	setInLava(v) { document.getElementById('lavaOverlay').style.opacity = v ? '1' : '0'; },
	setClickHint(v) {
		const el = document.getElementById('clickHint');
		if (this._clickHintShown === !!v) return;
		this._clickHintShown = !!v;
		el.classList.toggle('shown', !!v);
	},
	setOnFire(v) { document.getElementById('fireOverlay').classList.toggle('on', !!v); },
	showLoading(v, text) {
		this.els.loading.classList.toggle('hidden', !v);
		if (text) this.els.loadText.textContent = text;
	},
	setLoadProgress(f) { this.els.loadBar.style.width = Math.round(f * 100) + '%'; },
	sleepFade(cb) {
		this.els.sleepFade.style.opacity = '1';
		setTimeout(() => { cb(); setTimeout(() => { this.els.sleepFade.style.opacity = '0'; }, 400); }, 700);
	},
};

/* tiny helper */
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

/* HUD icons (drawn once) */
const ICONS = {};
function buildHudIcons() {
	ICONS.heartFull = makeIcon((P) => {
		for (let y = 3; y < 13; y++) for (let x = 2; x < 14; x++) {
			const dx = x < 8 ? x - 4 : x - 11, dy = y - 8;
			const d = Math.hypot(dx, dy);
			if (d < 4.6) P.px(x, y, d > 3.4 ? [60, 10, 10] : [220, 40, 40]);
		}
		P.px(5, 5, [255, 120, 120]); P.px(6, 5, [255, 120, 120]);
	}, 1).toDataURL();
	ICONS.heartHalf = makeIcon((P) => {
		for (let y = 3; y < 13; y++) for (let x = 2; x < 14; x++) {
			const dx = x < 8 ? x - 4 : x - 11, dy = y - 8;
			const d = Math.hypot(dx, dy);
			if (d < 4.6) P.px(x, y, x < 8 ? (d > 3.4 ? [60, 10, 10] : [220, 40, 40]) : [30, 30, 30]);
		}
		P.px(5, 5, [255, 120, 120]);
	}, 2).toDataURL();
	ICONS.heartEmpty = makeIcon((P) => {
		for (let y = 3; y < 13; y++) for (let x = 2; x < 14; x++) {
			const dx = x < 8 ? x - 4 : x - 11, dy = y - 8;
			const d = Math.hypot(dx, dy);
			if (d < 4.6) P.px(x, y, [35, 30, 30]);
		}
	}, 3).toDataURL();
	ICONS.foodFull = makeIcon((P) => {
		P.rect(5, 3, 6, 6, [190, 120, 60]);
		P.rect(4, 4, 8, 4, [170, 100, 50]);
		P.rect(6, 9, 4, 5, [230, 220, 200]);
		P.px(6, 4, [220, 150, 90]);
	}, 4).toDataURL();
	ICONS.foodHalf = makeIcon((P) => {
		P.rect(5, 3, 6, 6, [110, 75, 45]);
		P.rect(6, 9, 4, 5, [160, 150, 130]);
	}, 5).toDataURL();
	ICONS.foodEmpty = makeIcon((P) => {
		P.rect(5, 3, 6, 6, [70, 55, 40]);
		P.rect(6, 9, 4, 5, [90, 85, 75]);
	}, 6).toDataURL();
	ICONS.armor = makeIcon((P) => {
		P.rect(4, 5, 8, 6, [200, 200, 210]);
		P.rect(5, 3, 6, 2, [200, 200, 210]);
		P.rect(4, 9, 2, 2, [170, 170, 180]); P.rect(10, 9, 2, 2, [170, 170, 180]);
		P.px(5, 4, [240, 240, 245]);
	}, 7).toDataURL();
	ICONS.bubble = makeIcon((P) => {
		for (let y = 3; y < 13; y++) for (let x = 3; x < 13; x++) if (Math.hypot(x - 8, y - 8) < 4.6) P.px(x, y, [200, 230, 255]);
		P.px(6, 6, [255, 255, 255]);
	}, 8).toDataURL();
	ICONS.bubbleEmpty = ICONS.bubble;
}
