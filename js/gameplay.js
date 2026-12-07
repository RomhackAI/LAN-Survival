/* Playability systems: difficulty levels, the recipe book, advancements (goals that
   guide a new player), waypoints and the compass - and the screens that go with them.
   Loaded after ui.js: the new screens are attached to the UI object at the end. */
'use strict';

/* ================================================================ difficulty */
const DIFFICULTY = {
	peaceful: { label: 'Peaceful', blurb: 'No monsters. Health regenerates, hunger never runs out.', damage: 0, hostiles: 0, starveAt: 20 },
	easy: { label: 'Easy', blurb: 'Fewer, weaker monsters. Starving can never take you below five hearts.', damage: 0.6, hostiles: 14, starveAt: 10 },
	normal: { label: 'Normal', blurb: 'The game as it is meant to be played.', damage: 1, hostiles: 24, starveAt: 2 },
	hard: { label: 'Hard', blurb: 'More monsters, and they hit harder. Starving kills.', damage: 1.5, hostiles: 34, starveAt: 0 },
};
const difficultyOf = (world) => DIFFICULTY[(world && world.difficulty) || 'normal'] || DIFFICULTY.normal;

/* ================================================================ recipes as the recipe book sees them */
/** A recipe's ingredient groups, each with how many it needs: [{ ids, n }]. */
function recipeNeeds(rec) {
	const needs = new Map();
	for (const ing of (rec.shapeless ? rec.shapeless : rec.shape.flat())) {
		if (!ing) continue;
		const k = ing.join('|');
		const e = needs.get(k);
		if (e) e.n++; else needs.set(k, { ids: ing, n: 1 });
	}
	return [...needs.values()];
}

/** Does the recipe fit in a w x w crafting grid? */
function recipeFits(rec, w) {
	if (rec.shapeless) return rec.shapeless.length <= w * w;
	if (rec.shape.length > w) return false;
	for (const row of rec.shape) if (row.length > w) return false;
	return true;
}

/** How many of each item the player carries. */
function inventoryCounts(player) {
	const c = {};
	for (const s of player.inv.slots) if (s) c[s.id] = (c[s.id] || 0) + s.count;
	return c;
}

/** Can every ingredient group be met? Groups may share items, so the stock is reserved group by group. */
function planIngredients(counts, needs) {
	const plan = [];
	for (const e of needs) {
		let best = null, bestN = 0;
		for (const id of e.ids) { const n = counts[id] || 0; if (n > bestN) { bestN = n; best = id; } }
		if (!best || bestN < e.n) return null;
		counts[best] -= e.n;
		plan.push([best, e.n]);
	}
	return plan;
}
const canCraft = (counts, needs) => planIngredients(Object.assign({}, counts), needs) !== null;

/** Take one set of ingredients out of the inventory. */
function consumeIngredients(player, rec) {
	const plan = planIngredients(inventoryCounts(player), recipeNeeds(rec));
	if (!plan) return false;
	for (const [id, n] of plan) player.inv.remove(id, n);
	return true;
}

/** Lay the recipe out in the crafting grid, top-left, taking the items from the inventory.
    Returns true when everything was placed. */
function fillRecipeGrid(player, rec, grid, w) {
	const counts = inventoryCounts(player);
	const taken = [];
	const cell = (i, ing) => {
		if (!ing) { grid[i] = null; return true; }
		let best = null, bestN = 0;
		for (const id of ing) { const n = counts[id] || 0; if (n > bestN) { bestN = n; best = id; } }
		if (!best) return false;
		counts[best]--;
		player.inv.remove(best, 1);
		taken.push(best);
		grid[i] = { id: best, count: 1, dur: item(best)?.maxDur || 0 };
		return true;
	};
	let ok = true;
	if (rec.shapeless) {
		for (let i = 0; i < w * w; i++) ok = cell(i, rec.shapeless[i]) && ok;
	} else {
		for (let r = 0; r < w; r++) for (let c = 0; c < w; c++) ok = cell(r * w + c, rec.shape[r] && rec.shape[r][c]) && ok;
	}
	if (!ok) { for (const id of taken) player.inv.add(id, 1); grid.fill(null); }
	return ok;
}

/* ================================================================ advancements */
/* Goals in Minecraft's spirit. The "start" tab doubles as a gentle tutorial: while
   there is an unearned one, the HUD shows it as the current goal. `has` = any of the
   listed items in the inventory; `flag` = an event (Advancements.flag(game, name)). */
const ADVANCEMENTS = [
	// --- getting started, in order
	{ id: 'wood', tab: 'start', title: 'Getting Wood', desc: 'Hold the left mouse button on a tree trunk until a log drops', icon: 'log_oak', has: ['log_oak', 'log_pine'] },
	{ id: 'planks', tab: 'start', title: 'Woodwork', desc: 'Press E and craft planks from your log (or use the recipe book)', icon: 'planks', has: ['planks'] },
	{ id: 'table', tab: 'start', title: 'Benchmarking', desc: 'Craft a crafting table from four planks and place it', icon: 'crafting_table', has: ['crafting_table'] },
	{ id: 'pick', tab: 'start', title: 'Time to Mine!', desc: 'Craft a pickaxe: three planks over two sticks', icon: 'wood_pickaxe', has: ['wood_pickaxe', 'stone_pickaxe', 'iron_pickaxe', 'gold_pickaxe', 'diamond_pickaxe'] },
	{ id: 'stone_pick', tab: 'start', title: 'Getting an Upgrade', desc: 'Mine stone and craft a stone pickaxe', icon: 'stone_pickaxe', has: ['stone_pickaxe', 'iron_pickaxe', 'gold_pickaxe', 'diamond_pickaxe'] },
	{ id: 'sword', tab: 'start', title: 'Armed and Ready', desc: 'Craft a sword before night falls', icon: 'wood_sword', has: ['wood_sword', 'stone_sword', 'iron_sword', 'gold_sword', 'diamond_sword'] },
	{ id: 'furnace', tab: 'start', title: 'Hot Topic', desc: 'Craft a furnace from eight cobblestone', icon: 'furnace', has: ['furnace'] },
	{ id: 'torch', tab: 'start', title: 'Let There Be Light', desc: 'Craft torches from coal and sticks - monsters keep away from light', icon: 'torch', has: ['torch'] },
	{ id: 'iron', tab: 'start', title: 'Acquire Hardware', desc: 'Find iron ore underground and smelt it into an ingot', icon: 'iron_ingot', has: ['iron_ingot'] },
	{ id: 'iron_pick', tab: 'start', title: "Isn't It Iron Pick", desc: 'Craft an iron pickaxe', icon: 'iron_pickaxe', has: ['iron_pickaxe', 'diamond_pickaxe'] },
	{ id: 'deepslate', tab: 'start', title: 'We Need to Go Deeper', desc: 'Dig down to the deepslate layer, below y=15', icon: 'deepslate', flag: 'deepslate' },
	{ id: 'diamond', tab: 'start', title: 'DIAMONDS!', desc: 'Mine a diamond with an iron pickaxe', icon: 'diamond', has: ['diamond'] },
	{ id: 'lava', tab: 'start', title: 'Into Fire', desc: 'Scoop up lava with a bucket', icon: 'lava_bucket', has: ['lava_bucket'] },
	{ id: 'portal', tab: 'start', title: 'The End?', desc: 'Follow an eye of ender to a stronghold and open its portal with twelve eyes', icon: 'eye_of_ender', flag: 'portal' },
	// --- staying alive
	{ id: 'eat', tab: 'life', title: 'A Balanced Diet', desc: 'Eat something', icon: 'bread', flag: 'ate' },
	{ id: 'sleep', tab: 'life', title: 'Sweet Dreams', desc: 'Sleep in a bed to skip the night (the village houses have beds)', icon: 'bed', flag: 'slept' },
	{ id: 'hunter', tab: 'life', title: 'Monster Hunter', desc: 'Slay a hostile monster', icon: 'iron_sword', flag: 'killed' },
	{ id: 'arrow', tab: 'life', title: 'Take Aim', desc: 'Hit a monster with an arrow', icon: 'bow', flag: 'arrowhit' },
	{ id: 'armor', tab: 'life', title: 'Suit Up', desc: 'Wear a full suit of armour', icon: 'iron_chestplate', armor: true },
	{ id: 'trade', tab: 'life', title: 'What a Deal!', desc: 'Trade with a villager', icon: 'emerald', flag: 'traded' },
	{ id: 'tame', tab: 'life', title: 'Best Friends Forever', desc: 'Tame a wolf with bones', icon: 'bone', flag: 'tamed' },
	{ id: 'bred', tab: 'life', title: 'The Parrots and the Bats', desc: 'Breed two animals with their favourite food', icon: 'wheat', flag: 'bred' },
	{ id: 'golem', tab: 'life', title: 'Hired Help', desc: 'Build an iron golem from four blocks of iron and a pumpkin', icon: 'iron_block', flag: 'golem' },
	{ id: 'web', tab: 'life', title: 'Sticky Situation', desc: 'Walk into a cobweb', icon: 'cobweb', flag: 'webbed' },
	{ id: 'respawn', tab: 'life', title: 'Post Mortem', desc: 'Die and respawn', icon: 'rotten_flesh', flag: 'died' },
	// --- exploring the world
	{ id: 'village', tab: 'world', title: 'Join the Village', desc: 'Discover a village', icon: 'emerald', flag: 'found:village' },
	{ id: 'well', tab: 'world', title: 'Mirage', desc: 'Discover a desert well', icon: 'sandstone', flag: 'found:desert_well' },
	{ id: 'pyramid', tab: 'world', title: 'Temple Raider', desc: 'Discover a desert pyramid - and mind the pressure plate', icon: 'chiseled_sandstone', flag: 'found:desert_pyramid' },
	{ id: 'igloo', tab: 'world', title: 'Frozen Shelter', desc: 'Discover an igloo', icon: 'snow_block', flag: 'found:igloo' },
	{ id: 'outpost', tab: 'world', title: "Raider's Watch", desc: 'Discover a pillager outpost', icon: 'crossbow', flag: 'found:pillager_outpost' },
	{ id: 'ruined_portal', tab: 'world', title: 'Broken Portal', desc: 'Discover a ruined portal', icon: 'crying_obsidian', flag: 'found:ruined_portal' },
	{ id: 'mineshaft', tab: 'world', title: 'Spelunker', desc: 'Discover an abandoned mineshaft', icon: 'fence', flag: 'found:mineshaft' },
	{ id: 'stronghold', tab: 'world', title: "The Keeper's Secret", desc: 'Discover a stronghold', icon: 'stone_bricks', flag: 'found:stronghold' },
];
const ADV_TABS = [{ id: 'start', title: 'Getting Started' }, { id: 'life', title: 'Survival' }, { id: 'world', title: 'Exploration' }];

const Advancements = {
	list: ADVANCEMENTS,
	tabs: ADV_TABS,
	earned(player, id) { return !!(player.adv && player.adv[id]); },

	/** The goal the HUD points at: the first open one of the guided start that comes after the
	    furthest goal already earned. Things can be earned out of order (chest loot, trades),
	    and someone holding an iron pickaxe should not be told to punch a tree. */
	nextGoal(player) {
		let last = -1;
		for (let i = 0; i < ADVANCEMENTS.length; i++) if (ADVANCEMENTS[i].tab === 'start' && this.earned(player, ADVANCEMENTS[i].id)) last = i;
		for (let i = last + 1; i < ADVANCEMENTS.length; i++) {
			const a = ADVANCEMENTS[i];
			if (a.tab === 'start' && !this.earned(player, a.id)) return a;
		}
		// nothing is open beyond the last earned goal: the gaps left behind are what remains
		for (const a of ADVANCEMENTS) if (a.tab === 'start' && !this.earned(player, a.id)) return a;
		return null;
	},

	/** Fire an event flag and award everything that waited for it. */
	flag(game, name) {
		const p = game.player;
		if (!p) return;
		p.advFlags = p.advFlags || {};
		if (p.advFlags[name]) return;
		p.advFlags[name] = true;
		for (const a of ADVANCEMENTS) if (a.flag === name) this.grant(game, a);
	},

	/** Check everything that depends on what the player holds or wears. */
	checkInventory(game) {
		const p = game.player;
		if (!p) return;
		const counts = inventoryCounts(p);
		for (const s of p.armor.slots) if (s) counts[s.id] = (counts[s.id] || 0) + 1;
		for (const a of ADVANCEMENTS) {
			if (this.earned(p, a.id)) continue;
			if (a.has && a.has.some((id) => counts[id] > 0)) this.grant(game, a);
			else if (a.armor && p.armor.slots.every((s) => s && item(s.id) && item(s.id).armor)) this.grant(game, a);
		}
	},

	grant(game, a) {
		const p = game.player;
		if (!p || this.earned(p, a.id)) return;
		p.adv = p.adv || {};
		p.adv[a.id] = Date.now();
		if (game.world) game.world.saveDirty = true;
		UI.advancementToast(a);
		Sfx.play('levelup', 0.8);
	},
};

/* ================================================================ finding your way */
/** Compass bearing (radians, clockwise from north = -z) of a world direction. */
const bearingOf = (dx, dz) => Math.atan2(dx, -dz);
/** The direction the camera looks, as a bearing. */
function cameraBearing(game) {
	const v = game.camera.getWorldDirection(Nav._v || (Nav._v = new THREE.Vector3()));
	return bearingOf(v.x, v.z);
}
const Nav = {
	_v: null,
	/** Where the player respawns ("home"): the bed when they have one, else the world spawn. */
	home(game) {
		const p = game.player;
		return p.spawn ? { x: p.spawn.x, y: p.spawn.y, z: p.spawn.z, kind: 'home' } : null;
	},
	/** The markers for the compass and the minimap: home, the player's waypoint, the last death. */
	markers(game) {
		const p = game.player, out = [];
		const home = this.home(game);
		if (home) out.push(home);
		if (p.waypoint) out.push({ x: p.waypoint.x, y: p.waypoint.y, z: p.waypoint.z, kind: 'waypoint' });
		if (p.deathPoint) out.push({ x: p.deathPoint.x, y: p.deathPoint.y, z: p.deathPoint.z, kind: 'death' });
		return out;
	},
	/** Drop a waypoint where you stand (or clear it when you stand on it). Returns a toast text. */
	toggleWaypoint(game) {
		const p = game.player, w = p.waypoint;
		if (w && Math.hypot(w.x - p.pos.x, w.z - p.pos.z) < 3) { p.waypoint = null; return 'Waypoint cleared.'; }
		p.waypoint = { x: Math.floor(p.pos.x) + 0.5, y: Math.floor(p.pos.y), z: Math.floor(p.pos.z) + 0.5 };
		if (game.world) game.world.saveDirty = true;
		return `Waypoint set at ${Math.floor(p.waypoint.x)}, ${Math.floor(p.waypoint.z)} (◆ on the compass). Press B again there to clear it.`;
	},
	/** Forget the death marker once the player has come back for their things. */
	tick(game) {
		const p = game.player, d = p.deathPoint;
		if (d && Math.hypot(d.x - p.pos.x, d.z - p.pos.z) < 3) p.deathPoint = null;
	},
};

/* ================================================================ the screens */
Object.assign(UI, {
	_advTab: 'start',

	/* ---------------------------------------------------------------- toasts */
	advancementToast(a) {
		const el = document.getElementById('advToast');
		el.innerHTML = `<img src="${itemIconURL(a.icon) || ''}" alt=""><span><small>Advancement made!</small><b>${escapeHtml(a.title)}</b></span>`;
		el.classList.add('shown');
		clearTimeout(this._advToastT);
		this._advToastT = setTimeout(() => el.classList.remove('shown'), 4200);
	},

	/* ---------------------------------------------------------------- goal hint */
	updateGoal(game) {
		const el = document.getElementById('goal');
		const p = game.player;
		const goal = UI.settings.goalHints && !game.debugOn ? Advancements.nextGoal(p) : null;
		// behind an open screen it would only ghost through the panel
		el.classList.toggle('shown', !!goal && !this.open);
		if (!goal || this._goalId === goal.id) return;
		this._goalId = goal.id;
		el.innerHTML = `<img src="${itemIconURL(goal.icon) || ''}" alt=""><span><small>Goal</small><b>${escapeHtml(goal.title)}</b> — ${escapeHtml(goal.desc)}</span>`;
	},

	/* ---------------------------------------------------------------- recipe book */
	/** Add the recipe book toggle to a crafting screen. The book itself is rebuilt on every refresh. */
	attachRecipeBook(head, body, player, table) {
		this._book = { player, w: table ? 3 : 2, open: this._bookOpen !== false, tab: 'all', search: '' };
		const btn = document.createElement('button');
		btn.textContent = 'Recipes';
		btn.className = 'tbtn bookToggle';
		btn.title = 'Show or hide the recipe book';
		btn.onclick = () => { this._book.open = !this._book.open; this._bookOpen = this._book.open; this.refreshRecipeBook(); };
		head.appendChild(btn);
		const book = document.createElement('div');
		book.className = 'recipeBook';
		body.appendChild(book);
		// every lookup goes through the book itself: the other crafting screen may still hold
		// an old, hidden book earlier in the document, and a document-wide query would find that
		this._book.el = book;
		this._book.btn = btn;
		this.refreshRecipeBook();
	},

	refreshRecipeBook() {
		const book = this._book;
		const el = book && book.el;
		if (!book || !el) return;
		const player = book.player, w = book.w;
		this.hideTooltip();
		el.classList.toggle('hidden', !book.open);
		if (book.btn) book.btn.classList.toggle('on', book.open);
		if (!book.open) return;
		el.innerHTML = '';
		const search = document.createElement('input');
		search.type = 'text';
		search.placeholder = 'Search recipes...';
		search.className = 'searchBox bookSearch';
		search.value = book.search;
		search.oninput = () => { book.search = search.value.toLowerCase(); this.renderRecipeEntries(); };
		el.appendChild(search);
		const tabs = document.createElement('div');
		tabs.className = 'bookTabs';
		for (const [id, title] of [['all', 'All'], ['blocks', 'Blocks'], ['tools', 'Tools'], ['combat', 'Combat'], ['food', 'Food'], ['materials', 'Misc'], ['smelt', 'Furnace']]) {
			const b = document.createElement('button');
			b.textContent = title;
			b.className = 'bookTab' + (book.tab === id ? ' on' : '');
			b.onclick = () => { book.tab = id; this.refreshRecipeBook(); };
			tabs.appendChild(b);
		}
		el.appendChild(tabs);
		const grid = document.createElement('div');
		grid.className = 'recipeGrid';
		grid.id = 'recipeGrid';
		el.appendChild(grid);
		book.grid = grid;
		const foot = document.createElement('div');
		foot.className = 'dim small bookFoot';
		foot.textContent = book.tab === 'smelt' ? 'What a furnace turns into what.' : 'Click a recipe to lay it out in the grid. Shift-click to craft as many as you can.';
		el.appendChild(foot);
		this.renderRecipeEntries();
	},

	renderRecipeEntries() {
		const book = this._book;
		const grid = book && book.grid;
		if (!book || !grid) return;
		const player = book.player, w = book.w;
		// the entries are rebuilt, so the one under the mouse never gets its mouseleave:
		// its tooltip passes to the entry that takes its place
		const hovered = this._hoverRecipe;
		this.hideTooltip();
		grid.innerHTML = '';
		const counts = inventoryCounts(player);
		const q = book.search;
		const label = (id) => { const d = I.map[id]; return d ? d.label.toLowerCase() : id; };
		const keep = (el, key, tip) => { el._recipeKey = key; el._recipeTip = tip; if (hovered === key) this.showRecipeTip(el); return el; };
		if (book.tab === 'smelt') {
			for (const [input, out] of Object.entries(SMELT)) {
				if (q && !label(input).includes(q) && !label(out).includes(q)) continue;
				const tip = `${itemLabel(input)} → ${itemLabel(out)}`;
				const e = keep(this.recipeIcon(out, 1, tip), out, tip);
				e.classList.add('smeltEntry');
				e.insertBefore(this.recipeIcon(input, 1, itemLabel(input)), e.firstChild);
				grid.appendChild(e);
			}
			return;
		}
		for (const rec of RECIPES) {
			const def = I.map[rec.out];
			if (!def) continue;
			if (book.tab !== 'all' && (def.category || 'misc') !== book.tab) continue;
			if (q && !label(rec.out).includes(q)) continue;
			const needs = recipeNeeds(rec);
			const fits = recipeFits(rec, w);
			const ok = fits && canCraft(counts, needs);
			const names = needs.map((e) => `${e.n} × ${e.ids.length > 1 ? 'any ' + e.ids.map(itemLabel).join('/') : itemLabel(e.ids[0])}`);
			const tip = `<b>${escapeHtml(def.label)}</b>${rec.count > 1 ? ' × ' + rec.count : ''}<br>${names.map(escapeHtml).join('<br>')}${fits ? '' : '<br><i>Needs a crafting table (3×3)</i>'}`;
			const el = keep(this.recipeIcon(rec.out, rec.count, tip), rec.out, tip);
			if (!ok) el.classList.add(fits ? 'unavailable' : 'inactive');
			el.onmousedown = (ev) => {
				ev.preventDefault();
				if (!fits) { this.toast('That recipe needs a crafting table'); return; }
				if (!canCraft(inventoryCounts(player), needs)) { Sfx.play('villager_no', 0.8); return; }
				if (ev.shiftKey) this.craftFromBook(player, rec);
				else this.fillFromBook(player, rec);
			};
			grid.appendChild(el);
		}
	},

	/** Show the tooltip of a recipe entry, where the mouse last was (kept on screen). */
	showRecipeTip(el) {
		if (!el) return;
		const t = this.els.tooltip;
		this._bookTip = el._recipeTip;
		this._hoverRecipe = el._recipeKey;
		t.innerHTML = el._recipeTip;
		t.style.display = 'block';
		const x = this._tipX === undefined ? 0 : this._tipX, y = this._tipY === undefined ? 0 : this._tipY;
		t.style.left = Math.max(4, Math.min(x + 14, window.innerWidth - t.offsetWidth - 8)) + 'px';
		t.style.top = Math.max(4, Math.min(y + 14, window.innerHeight - t.offsetHeight - 8)) + 'px';
	},

	/** Hide the shared tooltip, whatever was showing it. */
	hideTooltip() {
		this._bookTip = null;
		this._hoverRecipe = null;
		this._tooltipStack = null;
		if (this.els.tooltip) this.els.tooltip.style.display = 'none';
	},

	/** A square icon button with a count and a tooltip, in the slot style. */
	recipeIcon(id, count, tipHtml) {
		const el = document.createElement('div');
		el.className = 'slot recipeEntry';
		const img = document.createElement('img');
		img.src = itemIconURL(id) || '';
		img.draggable = false;
		const c = document.createElement('span');
		c.className = 'count';
		c.textContent = count > 1 ? count : '';
		el.append(img, c);
		el.addEventListener('mouseenter', () => { this.hideTooltip(); this.showRecipeTip(el); });
		el.addEventListener('mousemove', (ev) => { this._tipX = ev.clientX; this._tipY = ev.clientY; this.showRecipeTip(el); });
		el.addEventListener('mouseleave', () => { if (this._bookTip) this.hideTooltip(); });
		return el;
	},

	/** Lay a recipe out in the grid, using items from the inventory. */
	fillFromBook(player, rec) {
		const w = this.craft.w;
		// whatever lies in the grid goes back to the inventory first
		this.returnCraftItems();
		if (this.cursor) { const left = player.inv.addStack(this.cursor); if (left > 0) this.game.dropStack(this.cursor); this.cursor = null; this.renderCursor(); }
		if (!fillRecipeGrid(player, rec, this.craft.grid, w)) { this.toast('You are missing some of the ingredients'); this.game.markInvChanged(); return; }
		this.updateCraftResult(player);
		Sfx.play('click', 0.7);
	},

	/** Craft a recipe straight into the inventory as often as the ingredients allow. */
	craftFromBook(player, rec) {
		let n = 0;
		while (n < 128 && consumeIngredients(player, rec)) {
			const left = player.inv.add(rec.out, rec.count || 1);
			if (left > 0) { this.game.dropStack({ id: rec.out, count: left, dur: item(rec.out)?.maxDur || 0 }); break; }
			n++;
		}
		if (n > 0) Sfx.play('craft', 1);
		this.game.markInvChanged();
		this.refreshOpen();
	},

	/* ---------------------------------------------------------------- advancements */
	buildAdvancementsScreen() {
		const screen = document.getElementById('advScreen');
		const player = this.game.player;
		const earned = ADVANCEMENTS.filter((a) => Advancements.earned(player, a.id)).length;
		screen.innerHTML = '';
		const panel = document.createElement('div');
		panel.className = 'panel wide';
		const head = document.createElement('div');
		head.className = 'creativeHead';
		const title = document.createElement('span');
		title.className = 'panelTitle';
		title.style.margin = '0';
		title.textContent = `Advancements — ${earned} of ${ADVANCEMENTS.length}`;
		const close = document.createElement('button');
		close.textContent = 'Close (L)';
		close.className = 'switchBtn';
		close.onclick = () => this.close();
		head.append(title, close);
		panel.appendChild(head);
		const tabs = document.createElement('div');
		tabs.className = 'bookTabs';
		for (const t of ADV_TABS) {
			const b = document.createElement('button');
			const n = ADVANCEMENTS.filter((a) => a.tab === t.id && Advancements.earned(player, a.id)).length;
			b.textContent = `${t.title} ${n}/${ADVANCEMENTS.filter((a) => a.tab === t.id).length}`;
			b.className = 'bookTab' + (this._advTab === t.id ? ' on' : '');
			b.onclick = () => { this._advTab = t.id; this.buildAdvancementsScreen(); };
			tabs.appendChild(b);
		}
		panel.appendChild(tabs);
		const grid = document.createElement('div');
		grid.className = 'advGrid';
		const next = Advancements.nextGoal(player);
		for (const a of ADVANCEMENTS) {
			if (a.tab !== this._advTab) continue;
			const card = document.createElement('div');
			const done = Advancements.earned(player, a.id);
			card.className = 'advCard' + (done ? ' earned' : ' locked') + (!done && next && next.id === a.id ? ' next' : '');
			if (!done && next && next.id === a.id) card.title = 'This is your current goal';
			const img = document.createElement('img');
			img.src = itemIconURL(a.icon) || '';
			img.draggable = false;
			const text = document.createElement('div');
			const h = document.createElement('b');
			h.textContent = a.title;
			const d = document.createElement('div');
			d.className = 'dim small';
			d.textContent = a.desc;
			text.append(h, d);
			card.append(img, text);
			grid.appendChild(card);
		}
		panel.appendChild(grid);
		const foot = document.createElement('div');
		foot.className = 'dim small';
		foot.textContent = this._advTab === 'start'
			? 'The next open goal here is shown at the top left while you play.'
			: 'Walk up to structures to discover them. The compass at the top of the screen shows north, your home and your waypoint.';
		panel.appendChild(foot);
		screen.appendChild(panel);
	},

	/* ---------------------------------------------------------------- how to play */
	buildHelpScreen(back) {
		const screen = document.getElementById('helpScreen');
		this._helpBack = back || 'title';
		const KEYS = [
			['Moving around', [
				['W A S D', 'Move'], ['Mouse', 'Look around (click the game first)'], ['Space', 'Jump, swim up'],
				['Shift', 'Sneak: you cannot fall off edges'], ['R or W W', 'Sprint (hold R, or double-tap W)'],
				['F', 'Camera: first person, shoulder, bird\'s eye'], ['M', 'Toggle the minimap'],
			]],
			['Playing', [
				['Left mouse', 'Dig (hold it) / attack'], ['Right mouse', 'Place, use, eat, trade (hold to keep placing)'],
				['1–9, wheel', 'Hotbar; in a screen: swap the slot under the mouse'], ['E', 'Inventory, 2×2 crafting, the recipe book'],
				['Right-click a table', '3×3 crafting'], ['Q', 'Drop one; in a screen: from the slot under the mouse'],
				['Shift-click', 'Move a stack; wear armour; craft as many as possible'], ['B', 'Drop or clear a waypoint'],
				['L', 'Advancements and your current goal'], ['F3', 'Debug overlay'], ['Esc', 'Pause and save'],
			]],
		];
		screen.innerHTML = '';
		const panel = document.createElement('div');
		panel.className = 'panel wide help';
		const h = document.createElement('h2');
		h.textContent = 'How to play';
		panel.appendChild(h);
		const cols = document.createElement('div');
		cols.className = 'helpCols';
		const guide = document.createElement('div');
		const controls = document.createElement('div');
		cols.append(guide, controls);
		panel.appendChild(cols);
		const sect = (title, parent) => { const e = document.createElement('h3'); e.textContent = title; parent.appendChild(e); return e; };
		sect('Your first day', guide);
		const steps = document.createElement('ol');
		for (const s of [
			'Punch a tree for wood. Press E: one log makes four planks, four planks make a crafting table.',
			'Place the table, right-click it, and craft a pickaxe (three planks over two sticks), then a sword.',
			'Mine stone for better tools and a furnace. Coal and sticks make torches - monsters only spawn in the dark.',
			'Kill animals for meat, or breed them with their favourite food. Trade with the villagers, and sleep in a bed to skip the night.',
			'Find iron underground (you need a stone pickaxe), diamonds below y=16 - and watch out for lava down there.',
		]) { const li = document.createElement('li'); li.textContent = s; steps.appendChild(li); }
		guide.appendChild(steps);
		sect('Good to know', guide);
		const tips = document.createElement('ul');
		for (const s of [
			'Your current goal sits at the top left; L lists all of them.',
			'The compass shows north, your home (⌂) and a waypoint you drop with B (◆). A ✖ marks where you died.',
			'The recipe book lights up what you can make. Click one to use it.',
			'Double-click a stack to gather it all; Sort tidies the rest.',
			'Four blocks of iron under a pumpkin make an iron golem. It guards the village - so never hit a villager in front of one.',
			'You cannot get lost for good: home is always on the compass, and the pause menu can lower the difficulty.',
		]) { const li = document.createElement('li'); li.textContent = s; tips.appendChild(li); }
		guide.appendChild(tips);
		sect('Controls', controls);
		for (const [title, rows] of KEYS) {
			const box = document.createElement('div');
			const h = document.createElement('div');
			h.className = 'dim small';
			h.textContent = title;
			box.appendChild(h);
			const table = document.createElement('table');
			table.className = 'keys';
			for (const [k, v] of rows) {
				const tr = document.createElement('tr');
				const kd = document.createElement('td'); kd.innerHTML = `<b>${escapeHtml(k)}</b>`;
				const vd = document.createElement('td'); vd.textContent = v;
				tr.append(kd, vd);
				table.appendChild(tr);
			}
			box.appendChild(table);
			controls.appendChild(box);
		}
		const backBtn = document.createElement('button');
		backBtn.textContent = 'Back';
		backBtn.className = 'primary';
		backBtn.onclick = () => this.backFromHelp();
		panel.appendChild(backBtn);
		screen.appendChild(panel);
	},

	backFromHelp() {
		if (this._helpBack === 'pause' && this.game.state === 'paused') this.show('pause');
		else if (this._helpBack === 'play' && this.game.state === 'playing') { this.close(); }
		else this.show('title');
	},

	/* ---------------------------------------------------------------- compass, coordinates, markers */
	updateCompass(game) {
		const el = document.getElementById('compass');
		const coords = document.getElementById('coords');
		const p = game.player.pos;
		coords.textContent = `X ${Math.floor(p.x)}  Y ${Math.floor(p.y)}  Z ${Math.floor(p.z)}`;
		coords.classList.toggle('hidden', !UI.settings.coords);
		const show = UI.settings.compass;
		el.classList.toggle('hidden', !show);
		if (!show) return;
		const ctx = el.getContext('2d'), W = el.width, H = el.height;
		const heading = cameraBearing(game);
		ctx.clearRect(0, 0, W, H);
		ctx.fillStyle = 'rgba(10, 12, 16, 0.55)';
		ctx.fillRect(0, 0, W, H);
		const half = Math.PI / 2;                 // the strip shows 180 degrees
		const px = (W / 2) / half;                // pixels per radian
		const names = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
		ctx.textAlign = 'center';
		const place = (bearing) => {
			let rel = bearing - heading;
			while (rel > Math.PI) rel -= Math.PI * 2;
			while (rel < -Math.PI) rel += Math.PI * 2;
			return Math.abs(rel) > half ? null : W / 2 + rel * px;
		};
		for (let k = -4; k <= 4; k++) {
			const x = place(k * Math.PI / 4);
			if (x === null) continue;
			ctx.fillStyle = 'rgba(255,255,255,0.92)';
			ctx.font = 'bold 13px monospace';
			ctx.fillText(names[(k % 8 + 8) % 8], x, H - 6);
			const t = place((k + 0.5) * Math.PI / 4);   // the half-way tick, unlabelled
			if (t !== null) { ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.fillRect(t - 0.5, H - 12, 1, 6); }
		}
		// markers: home, waypoint, last death - above the direction letters
		for (const m of Nav.markers(game)) {
			const d = Math.hypot(m.x - p.x, m.z - p.z);
			if (d < 1) continue;                                   // standing on it: nothing to point at
			let rel = bearingOf(m.x - p.x, m.z - p.z) - heading;
			while (rel > Math.PI) rel -= Math.PI * 2;
			while (rel < -Math.PI) rel += Math.PI * 2;
			const outside = Math.abs(rel) > half;
			const lim = half - 12 / px;                  // pinned markers stay fully inside the strip
			const x = W / 2 + Math.max(-lim, Math.min(lim, rel)) * px;
			ctx.globalAlpha = outside ? 0.5 : 1;
			ctx.font = '14px monospace';
			ctx.fillStyle = m.kind === 'home' ? '#f2e6a0' : m.kind === 'waypoint' ? '#8ad8ff' : '#ff6a5a';
			ctx.fillText(m.kind === 'home' ? '⌂' : m.kind === 'waypoint' ? '◆' : '✖', x, 14);
			if (!outside) {
				ctx.font = '10px monospace';
				ctx.fillStyle = 'rgba(255,255,255,0.8)';
				ctx.fillText(d >= 10 ? Math.round(d / 10) * 10 + 'm' : Math.round(d) + 'm', x, 25);
			}
			ctx.globalAlpha = 1;
		}
		// the centre notch
		ctx.fillStyle = '#fff';
		ctx.fillRect(W / 2 - 1, 0, 2, 4);
	},

	/** Markers on the minimap (drawn after the terrain). */
	drawMapMarkers(game) {
		const el = document.getElementById('minimap');
		const ctx = el.getContext('2d'), w = el.width, h = el.height, R = 55;
		const p = game.player.pos;
		ctx.textAlign = 'center';
		for (const m of Nav.markers(game)) {
			let mx = w / 2 + (m.x - p.x) / R * (w / 2), my = h / 2 + (m.z - p.z) / R * (h / 2);
			const outside = mx < 8 || mx > w - 8 || my < 8 || my > h - 8;
			mx = Math.max(8, Math.min(w - 8, mx)); my = Math.max(8, Math.min(h - 8, my));
			ctx.globalAlpha = outside ? 0.5 : 1;
			ctx.font = 'bold 12px monospace';
			ctx.lineWidth = 3;
			ctx.strokeStyle = 'rgba(0,0,0,0.8)';
			const glyph = m.kind === 'home' ? '⌂' : m.kind === 'waypoint' ? '◆' : '✖';
			ctx.strokeText(glyph, mx, my + 4);
			ctx.fillStyle = m.kind === 'home' ? '#f2e6a0' : m.kind === 'waypoint' ? '#8ad8ff' : '#ff6a5a';
			ctx.fillText(glyph, mx, my + 4);
			ctx.globalAlpha = 1;
		}
	},
});
// the minimap is drawn by the original method; add the markers on top of it
const _updateMinimap = UI.updateMinimap;
UI.updateMinimap = function (game) { _updateMinimap.call(this, game); this.drawMapMarkers(game); };
